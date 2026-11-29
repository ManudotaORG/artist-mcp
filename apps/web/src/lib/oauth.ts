import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { credentialHash, legacyAccepted, legacyHash } from '@/lib/credential-hash';
import { getSiteUrl } from '@/lib/siteUrl';

/**
 * The authorization server: ChatGPT's connectors offer OAuth or no
 * authentication, and none would put a URL that reads mail on the open
 * internet. Resource and authorization server are one deployment.
 */

/** Long enough that guessing is not a strategy, short enough to paste. */
const SECRET_BYTES = 32;

/** Codes are redeemed within seconds of being issued. Minutes is already generous. */
export const CODE_TTL_MS = 5 * 60 * 1000;

/** Access tokens are cheap to refresh and expensive to leak. */
export const TOKEN_TTL_MS = 60 * 60 * 1000;

export const SCOPE = 'mcp';

export const issuer = (): string => getSiteUrl();

export const newSecret = (prefix: string): string =>
  `${prefix}_${randomBytes(SECRET_BYTES).toString('base64url')}`;

/**
 * Stored form of a credential: an HMAC under a key the database never holds
 * (credential-hash.ts). Throws when that key is not configured.
 */
export const hash = (value: string): string => credentialHash(value);

export { legacyAccepted, legacyHash };

/**
 * A redirect_uri must match a registered one whole; prefix matching would
 * accept `https://example.com/cb.evil.test`.
 */
export const redirectAllowed = (registered: string[], candidate: string): boolean =>
  registered.includes(candidate);

/**
 * RFC 7636 S256 only; "plain" can be replayed by anyone who saw the request, so
 * it is refused.
 */
export const verifierMatches = (verifier: string, challenge: string): boolean =>
  createHash('sha256').update(verifier).digest('base64url') === challenge;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      // Discovery documents are fetched cross-origin by clients that are not
      // browsers pretending otherwise; the errors are too.
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
      ...headers,
    },
  });

/** The shape RFC 6749 requires for failures, which clients parse rather than display. */
export const oauthError = (error: string, description: string, status = 400): Response =>
  json({ error, error_description: description }, status);
