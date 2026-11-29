import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { PROVIDERS, type ProviderConfig } from '@manudota/artist-mcp/oauth';
import { getSiteUrl } from '@/lib/siteUrl';

/**
 * Connecting a provider to a hosted account from the web, reusing the package's
 * endpoints, scopes and exchange with a web redirect.
 *
 * Google uses a separate registration from the package: the package's desktop
 * secret is served openly, which a web client that can keep a secret must not
 * share. Microsoft is one registration for both surfaces, which is what makes
 * Notes.ReadWrite.CreatedByApp cover the same pages on both;
 * ARTIST_MCP_WEB_MS_CLIENT_ID and the package's client id must stay the same
 * value.
 *
 * Unconfigured, connecting is refused.
 */

export type ProviderName = 'microsoft' | 'google';

export type WebClient = {
  config: ProviderConfig;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

const ENV: Record<ProviderName, { id: string; secret: string }> = {
  microsoft: {
    id: 'ARTIST_MCP_WEB_MS_CLIENT_ID',
    secret: 'ARTIST_MCP_WEB_MS_CLIENT_SECRET',
  },
  google: {
    id: 'ARTIST_MCP_WEB_GOOGLE_CLIENT_ID',
    secret: 'ARTIST_MCP_WEB_GOOGLE_CLIENT_SECRET',
  },
};

export const isProvider = (value: string): value is ProviderName =>
  value === 'microsoft' || value === 'google';

/** Where the provider sends the person back, registered with them exactly. */
export const redirectUriFor = (provider: ProviderName): string =>
  `${getSiteUrl()}/api/auth/${provider}/callback`;

/** Null when this deployment has no web client for the provider. */
export const webClient = (provider: ProviderName): WebClient | null => {
  const names = ENV[provider];
  const clientId = process.env[names.id];
  const clientSecret = process.env[names.secret];
  if (!clientId || !clientSecret) return null;

  return {
    config: PROVIDERS[provider],
    clientId,
    clientSecret,
    redirectUri: redirectUriFor(provider),
  };
};

/**
 * RFC 7636 S256. With a confidential client too: the verifier proves the
 * redeemer is the session that asked.
 */
export const pkce = (): { verifier: string; challenge: string } => {
  const verifier = randomBytes(32).toString('base64url');
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
  };
};

export const newState = (): string => randomBytes(16).toString('base64url');

/**
 * The cookie carrying state and verifier between the two halves of the flow:
 * httpOnly, sameSite lax so it survives the redirect back, short-lived.
 */
export const HANDOFF_COOKIE = 'artist_mcp_connect';
export const HANDOFF_MAX_AGE = 10 * 60;

export type Handoff = { provider: ProviderName; state: string; verifier: string };

export const encodeHandoff = (value: Handoff): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

export const decodeHandoff = (raw: string | undefined): Handoff | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString()) as Handoff;
    if (!isProvider(parsed.provider) || !parsed.state || !parsed.verifier) return null;
    return parsed;
  } catch {
    return null;
  }
};
