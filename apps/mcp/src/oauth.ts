/**
 * Getting and keeping provider credentials on this machine: consent in the
 * browser, the code caught by a loopback listener, the refresh token stored
 * locally (see tokens.ts).
 *
 * Whatever refresh token comes back is stored before anything else, which
 * handles a provider that may rotate and one (Google) that reuses without
 * branching on either. Google's Desktop client needs a client secret, which is
 * not secret: PKCE binds the code.
 */

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { platform } from 'node:os';
import { type WriteCapability } from './grants.js';

import { GraphError } from './client.js';
import { explainRefreshFailure } from './expiry.js';
import {
  type ProviderName,
  readProvider,
  saveProvider,
  updateClientSecret,
  updateRefreshToken,
} from './tokens.js';

/** Fixed: Microsoft matches redirect URIs exactly, port included. */
const REDIRECT_PORT = 8765;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;

/** How long to wait for the user to finish consenting before giving up. */
const CONSENT_TIMEOUT_MS = 5 * 60 * 1000;

export type ProviderConfig = {
  readonly label: string;
  readonly authorize: string;
  readonly token: string;
  readonly scope: string;
  readonly clientId: string;
  /**
   * Google alone needs a client secret; it is fetched at connect time and
   * cached with the tokens, not compiled in.
   */
  readonly needsClientSecret: boolean;
  readonly extraAuthParams: Readonly<Record<string, string>>;
};

/** Overridable so a development build can use a separate app registration. */
const env = (name: string, fallback: string): string => process.env[name] ?? fallback;

const SITE = 'https://artist-mcp.vercel.app';

/**
 * Where Google's client secret comes from: served openly by the production web
 * app rather than shipped in the public tarball, so it can be rotated without a
 * release.
 */
const configEndpoint = (): string => {
  const site = process.env.ARTIST_MCP_SITE ?? SITE;
  return `${site}/api/client-config`;
};

type GoogleClientConfig = {
  secret: string;
  /** Days a refresh token lives, when the deployment states a limit. */
  refreshTokenDays?: number;
};

/**
 * Fetched once and cached beside the tokens: Google demands the secret on every
 * refresh. The token lifetime rides on the same request.
 */
const fetchGoogleClientConfig = async (): Promise<GoogleClientConfig> => {
  let res: Response;
  try {
    res = await fetch(configEndpoint());
  } catch (cause) {
    throw new GraphError(`Could not reach ${configEndpoint()} to set up Google: ${cause}`, false);
  }

  const body = (await res.json().catch(() => ({}))) as {
    google_client_secret?: string;
    google_refresh_token_days?: unknown;
    error?: string;
  };

  if (!res.ok || typeof body.google_client_secret !== 'string') {
    throw new GraphError(
      `Could not get the Google client configuration: ${body.error ?? `HTTP ${res.status}`}`,
      false,
    );
  }

  const days = body.google_refresh_token_days;
  return {
    secret: body.google_client_secret,
    // A value that is not a usable number means no limit stated, never zero
    // days.
    refreshTokenDays: typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : undefined,
  };
};

const fetchGoogleClientSecret = async (): Promise<string> =>
  (await fetchGoogleClientConfig()).secret;

/**
 * When a connection made now will lapse, if the deployment states a limit.
 * Best-effort: a failure records no expiry rather than refusing consent.
 */
const statedExpiry = async (
  provider: ProviderName,
  known?: GoogleClientConfig,
): Promise<string | undefined> => {
  if (provider !== 'google') return undefined;

  let days: number | undefined;
  try {
    days = (known ?? (await fetchGoogleClientConfig())).refreshTokenDays;
  } catch {
    return undefined;
  }

  if (days === undefined) return undefined;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
};

/**
 * The extra scope each granted write needs, kept out of `PROVIDERS.scope` so a
 * write scope is asked for only behind a grant (`test/google-scopes`).
 * `calendar.events` allows update and delete too; the operation table does the
 * narrowing.
 */
export const WRITE_SCOPES: Readonly<
  Record<WriteCapability, { readonly provider: ProviderName; readonly scopes: readonly string[] }>
> = {
  'calendar-create': {
    provider: 'google',
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
  },
  // The same scope: Google has only one.
  'calendar-delete': {
    provider: 'google',
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
  },
  // `Notes.Create` creates pages and cannot modify or delete one, so Microsoft
  // does the narrowing.
  'onenote-create': { provider: 'microsoft', scopes: ['Notes.Create'] },
  // Creating a section is within `Notes.Create`; renaming or deleting one is
  // not.
  'onenote-create-section': { provider: 'microsoft', scopes: ['Notes.Create'] },
  // Enforced per app: a page another application created is refused with 403
  // 40006, one the musician wrote with 401 40003. Consent for it includes
  // Notes.Create.
  'onenote-edit': { provider: 'microsoft', scopes: ['Notes.ReadWrite.CreatedByApp'] },
};

/**
 * Asked at connect time and never widened: a refresh token carries the scopes
 * it was granted with.
 */
export const scopesFor = (
  provider: ProviderName,
  grants: readonly WriteCapability[] = [],
): string => {
  const base = PROVIDERS[provider].scope;
  if (grants.length === 0) return base;

  // Filtered by provider, or Microsoft would be asked for a Calendar scope.
  const extra = grants
    .map((name) => WRITE_SCOPES[name])
    .filter((entry) => entry !== undefined && entry.provider === provider)
    .flatMap((entry) => [...entry.scopes]);

  if (extra.length === 0) return base;
  return [...new Set([...base.split(' '), ...extra])].join(' ');
};

export const PROVIDERS: Readonly<Record<ProviderName, ProviderConfig>> = {
  microsoft: {
    label: 'Microsoft',
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    // offline_access is not optional: without it Microsoft returns no refresh
    // token and the connection dies within the hour.
    scope: 'offline_access Notes.Read',
    clientId: env('ARTIST_MCP_MS_CLIENT_ID', '4e484257-2c48-4088-84b9-60ea3ca82e88'),
    needsClientSecret: false,
    extraAuthParams: { response_mode: 'query' },
  },
  google: {
    label: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    // Events, not the whole calendar. calendarlist.readonly names which
    // calendars exist, so an absence on primary is not reported as an absence
    // everywhere.
    scope: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/calendar.events.readonly',
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    ].join(' '),
    clientId: env(
      'ARTIST_MCP_GOOGLE_CLIENT_ID',
      '993381632576-33o752gthtkehtcbhoe2djssi1kepm03.apps.googleusercontent.com',
    ),
    needsClientSecret: true,
    // Google's equivalent of offline_access. Without access_type=offline it
    // returns an access token and no refresh token; prompt=consent forces the
    // refresh token to be re-issued rather than only on the very first consent.
    extraAuthParams: { access_type: 'offline', prompt: 'consent' },
  },
};

/** RFC 7636 S256. */
const pkcePair = (): { verifier: string; challenge: string } => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

/** Best-effort: the URL is printed either way. */
/**
 * How to hand a URL to the desktop's browser, per platform. Windows uses
 * `rundll32 url.dll`, not `cmd /c start`, which reads `&` as a command
 * separator and cuts the authorize URL short.
 */
export const browserOpener = (
  os: string,
  url: string,
): { command: string; args: string[] } => {
  if (os === 'win32') return { command: 'rundll32', args: ['url.dll,FileProtocolHandler', url] };
  if (os === 'darwin') return { command: 'open', args: [url] };
  return { command: 'xdg-open', args: [url] };
};

const openBrowser = (url: string): void => {
  const { command, args } = browserOpener(platform(), url);
  try {
    // No `shell`, on any platform. A shell is what interpreted the URL.
    spawn(command, args, { detached: true, stdio: 'ignore' })
      .on('error', () => {})
      .unref();
  } catch {
    // Printed below regardless.
  }
};

/** Serves exactly one request, then stops listening. */
const awaitCode = (expectedState: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://localhost:${REDIRECT_PORT}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404).end('Not here.');
        return;
      }

      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const error = url.searchParams.get('error');
      const ok = code !== null && state === expectedState;

      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(
        ok
          ? 'Connected. Close this tab and return to your terminal.'
          : 'Something went wrong. Return to your terminal for the details.',
      );
      server.close();

      if (error !== null) {
        reject(new Error(`${error}: ${url.searchParams.get('error_description') ?? 'no detail'}`));
      } else if (state !== expectedState) {
        // Not the response we asked for, so the code in it is not ours to spend.
        reject(new Error('the response did not match this request and was discarded'));
      } else if (code === null) {
        reject(new Error('no authorization code came back'));
      } else {
        resolve(code);
      }
    });

    server.on('error', (err: NodeJS.ErrnoException) => {
      reject(
        err.code === 'EADDRINUSE'
          ? new Error(
              `Port ${REDIRECT_PORT} is already in use, and sign-in has to use exactly ` +
                'that port. Close whatever is using it and try again.',
            )
          : err,
      );
    });

    // Without this a closed browser tab leaves the command hanging forever.
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Timed out waiting for consent in the browser.'));
    }, CONSENT_TIMEOUT_MS);
    timer.unref();

    server.listen(REDIRECT_PORT);
  });

export type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  /** Seconds. */
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

/**
 * Both providers explain a 4xx in the body, so their words are used. Shared
 * with the hosted server, for which failures mean reconnect.
 */
/**
 * Appended by `postToken` to a failure the user can fix, and stripped by
 * `accessTokenFor` when it has something better to say.
 */
export const RECONNECT_SUFFIX = '. Reconnect needed.';

export const postToken = async (
  config: ProviderConfig,
  form: Record<string, string>,
  clientSecret?: string,
): Promise<TokenResponse> => {
  const body: Record<string, string> = { client_id: config.clientId, ...form };
  if (clientSecret !== undefined && clientSecret !== '') {
    body.client_secret = clientSecret;
  }

  let res: Response;
  try {
    res = await fetch(config.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
    });
  } catch (cause) {
    throw new GraphError(`Could not reach ${config.label} to sign in: ${cause}`, false);
  }

  const parsed = (await res.json().catch(() => ({}))) as TokenResponse;

  if (!res.ok) {
    // invalid_grant (expired or revoked) is the only failure the user can fix.
    const reconnect = parsed.error === 'invalid_grant';
    throw new GraphError(
      `${config.label} rejected the sign-in: ${parsed.error_description ?? parsed.error ?? res.status}` +
        (reconnect ? RECONNECT_SUFFIX : ''),
      reconnect,
    );
  }

  return parsed;
};

/**
 * Run consent for one provider and store what comes back. Resolves to when the
 * connection will lapse, if the provider states a limit.
 */
export const connect = async (
  provider: ProviderName,
  grants: readonly WriteCapability[] = [],
): Promise<string | undefined> => {
  const config = PROVIDERS[provider];
  const scope = scopesFor(provider, grants);

  // Before the browser opens, so a configuration problem is reported in the
  // terminal.
  let fetched: GoogleClientConfig | undefined;
  let clientSecret: string | undefined;
  if (config.needsClientSecret) {
    clientSecret = process.env.ARTIST_MCP_GOOGLE_CLIENT_SECRET;
    if (clientSecret === undefined) {
      fetched = await fetchGoogleClientConfig();
      clientSecret = fetched.secret;
    }
  }

  const { verifier, challenge } = pkcePair();
  const state = randomBytes(16).toString('base64url');

  const url = new URL(config.authorize);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...config.extraAuthParams,
  }).toString();

  // Listen before opening the browser, or a fast consent can arrive at a port
  // nothing is watching yet.
  const pending = awaitCode(state);

  console.error(`\nOpening your browser to connect ${config.label}.`);
  console.error('If it does not open, paste this into a browser yourself:\n');
  console.error(`  ${url}\n`);
  openBrowser(url.toString());

  const code = await pending;

  const tokens = await postToken(
    config,
    {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    },
    clientSecret,
  );

  if (tokens.refresh_token === undefined) {
    throw new Error(
      `${config.label} returned no refresh token, so this connection could not ` +
        'be kept. Nothing was stored.',
    );
  }

  // After the exchange: an abandoned consent leaves no trace.
  const expiresAt = await statedExpiry(provider, fetched);

  await saveProvider(provider, {
    refreshToken: tokens.refresh_token,
    scope: tokens.scope ?? scope,
    connectedAt: new Date().toISOString(),
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...(clientSecret === undefined ? {} : { clientSecret }),
  });

  return expiresAt;
};

/**
 * Exchange the stored refresh token for an access token. A refresh token that
 * comes back is stored before the access token is returned.
 */
export const accessTokenFor = async (provider: ProviderName): Promise<string> => {
  const config = PROVIDERS[provider];
  const stored = await readProvider(provider);

  if (stored === undefined) {
    throw new GraphError(
      `No ${config.label} connection on this machine. Run \`artist-mcp connect ${provider}\`.`,
      true,
    );
  }

  // Cached at connect time; fetched and written back here only for a connection
  // stored before it was cached.
  let clientSecret: string | undefined;
  if (config.needsClientSecret) {
    clientSecret = process.env.ARTIST_MCP_GOOGLE_CLIENT_SECRET ?? stored.clientSecret;
    if (clientSecret === undefined) {
      clientSecret = await fetchGoogleClientSecret();
      await updateClientSecret(provider, clientSecret);
    }
  }

  let tokens: TokenResponse;
  try {
    tokens = await postToken(
      config,
      {
        grant_type: 'refresh_token',
        refresh_token: stored.refreshToken,
        // What this connection carries, not what this build would ask for: a
        // refresh requesting more than the grant is rejected.
        scope: stored.scope,
      },
      clientSecret,
    );
  } catch (err) {
    if (err instanceof GraphError && err.reconnectNeeded) {
      // The generic advice is replaced, not added to.
      const reported = err.message.endsWith(RECONNECT_SUFFIX)
        ? err.message.slice(0, -RECONNECT_SUFFIX.length)
        : err.message;
      throw new GraphError(`${reported}. ${explainRefreshFailure(provider, stored)}`, true);
    }
    throw err;
  }

  if (tokens.refresh_token !== undefined && tokens.refresh_token !== stored.refreshToken) {
    await updateRefreshToken(provider, tokens.refresh_token);
  }

  if (tokens.access_token === undefined) {
    throw new GraphError(`${config.label} returned no access token.`, false);
  }

  return tokens.access_token;
};
