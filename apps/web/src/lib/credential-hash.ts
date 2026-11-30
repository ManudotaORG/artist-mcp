import { createHash, createHmac, hkdfSync } from 'node:crypto';

/**
 * How a credential is stored: an HMAC under a key derived from
 * `TOKEN_ENCRYPTION_KEY`, prefixed with its scheme (0024). Someone holding only
 * the service-role key cannot compute one, so a row they write into a
 * credential table authenticates nobody.
 *
 * User credentials (codes, access and refresh tokens) are matched by their
 * HMAC only. The bare sha256 they were stored in before is still accepted for
 * a client secret, which on its own reaches no one's data; see `clientOk` in
 * the token route.
 * No `@/` imports, so `scripts/credential-hash.test.mjs` loads it directly.
 */

export const CREDENTIAL_PREFIX = 'h1:';

const INFO = 'artist-mcp/credential-hmac/v1';

const peppers = new Map<string, Buffer>();

const pepperFor = (master: string): Buffer => {
  let pepper = peppers.get(master);
  if (pepper === undefined) {
    pepper = Buffer.from(
      hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.alloc(0), INFO, 32),
    );
    peppers.set(master, pepper);
  }
  return pepper;
};

/** The stored form of a credential. Throws when no master key is configured. */
export const credentialHash = (
  value: string,
  master: string | undefined = process.env.TOKEN_ENCRYPTION_KEY,
): string => {
  if (!master) throw new Error('TOKEN_ENCRYPTION_KEY is not configured.');
  return CREDENTIAL_PREFIX + createHmac('sha256', pepperFor(master)).update(value).digest('hex');
};

/** The form credentials were stored in before 0024; still read for client secrets. */
export const legacyHash = (value: string): string =>
  createHash('sha256').update(value).digest('hex');
