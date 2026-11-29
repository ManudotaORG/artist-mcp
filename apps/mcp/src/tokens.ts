/**
 * This machine's provider credentials, in a 0600 file: safe from other accounts
 * on the computer, not from anything running as you. Writes go to a temporary
 * file renamed into place, so a crash leaves the old tokens or the new ones.
 */

import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type ProviderName = 'microsoft' | 'google';

export type StoredTokens = {
  refreshToken: string;
  /** Space-separated, exactly as the provider reported it when consent was given. */
  scope: string;
  /** ISO 8601. Only for showing the user how old a connection is. */
  connectedAt: string;
  /**
   * When the provider stops honouring this refresh token, if it said so: Google
   * expires tokens from an app in Testing after seven days. Absolute, and not
   * reset by a refresh, since Google reuses the token.
   */
  expiresAt?: string;
  /**
   * Google only, and not a secret despite the name (see oauth.ts). Cached so a
   * refresh does not depend on our web app.
   */
  clientSecret?: string;
};

type TokenFile = {
  /** Bump when the shape changes, so an old file is recognised rather than misread. */
  version: 1;
  providers: Partial<Record<ProviderName, StoredTokens>>;
};

const EMPTY: TokenFile = { version: 1, providers: {} };

/** Overridable so tests never touch the developer's real connections. */
export const tokensPath = (): string =>
  process.env.ARTIST_MCP_TOKENS ?? join(homedir(), '.artist-mcp', 'tokens.json');

/**
 * A missing file means not connected yet. A corrupt one is an error, not a
 * fresh start.
 */
export const loadTokens = async (): Promise<TokenFile> => {
  const path = tokensPath();

  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY, providers: {} };
    throw err;
  }

  let parsed: TokenFile;
  try {
    parsed = JSON.parse(raw) as TokenFile;
  } catch {
    throw new Error(
      `${path} is not valid JSON. Move it aside and reconnect — refusing to ` +
        'overwrite it, in case it can still be recovered.',
    );
  }

  if (parsed.version !== 1) {
    throw new Error(`${path} was written by a different version of this package (v${parsed.version}).`);
  }

  return { version: 1, providers: parsed.providers ?? {} };
};

/** The mode is set on the temporary file before it holds anything. */
const writeTokens = async (file: TokenFile): Promise<void> => {
  const path = tokensPath();
  const temp = `${path}.${process.pid}.tmp`;

  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(temp, `${JSON.stringify(file, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });

  try {
    // chmod explicitly: the mode above is masked by the umask.
    await chmod(temp, 0o600);
    await rename(temp, path);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
};

export const readProvider = async (provider: ProviderName): Promise<StoredTokens | undefined> => {
  const file = await loadTokens();
  return file.providers[provider];
};

/** Store one provider's tokens and leave the other's untouched. */
export const saveProvider = async (
  provider: ProviderName,
  tokens: StoredTokens,
): Promise<void> => {
  const file = await loadTokens();
  await writeTokens({ ...file, providers: { ...file.providers, [provider]: tokens } });
};

/** Update only the refresh token, keeping when the connection was made. */
export const updateRefreshToken = async (
  provider: ProviderName,
  refreshToken: string,
): Promise<void> => {
  const file = await loadTokens();
  const existing = file.providers[provider];

  if (existing === undefined) {
    throw new Error(`No stored ${provider} connection to update.`);
  }

  await writeTokens({
    ...file,
    providers: { ...file.providers, [provider]: { ...existing, refreshToken } },
  });
};

/** Cache the client secret against an existing connection. */
export const updateClientSecret = async (
  provider: ProviderName,
  clientSecret: string,
): Promise<void> => {
  const file = await loadTokens();
  const existing = file.providers[provider];
  if (existing === undefined) return;

  await writeTokens({
    ...file,
    providers: { ...file.providers, [provider]: { ...existing, clientSecret } },
  });
};

export const clearProvider = async (provider: ProviderName): Promise<void> => {
  const file = await loadTokens();
  const remaining = { ...file.providers };
  delete remaining[provider];
  await writeTokens({ ...file, providers: remaining });
};
