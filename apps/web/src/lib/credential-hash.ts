import { createHash, createHmac, hkdfSync } from 'node:crypto';

/**
 * How a credential is stored: an HMAC under a key derived from
 * `TOKEN_ENCRYPTION_KEY`, prefixed with its scheme (0024). Someone holding only
 * the service-role key cannot compute one, so a row they write into a
 * credential table authenticates nobody.
 *
 * Credentials stored before this were a bare sha256. They are accepted until
 * `LEGACY_CREDENTIALS_UNTIL` (default below) and rehashed on the use that
 * matches them, so a grant in use converts without anyone reconnecting. After
 * the cutoff they are refused, which is what closes the service-role path.
 * No `@/` imports, so `scripts/credential-hash.test.mjs` loads it directly.
 */

export const CREDENTIAL_PREFIX = 'h1:';

/** Two weeks after this shipped, by the owner's decision. */
export const LEGACY_CREDENTIALS_UNTIL = '2026-12-14T00:00:00Z';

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

/** The form credentials were stored in before 0024. */
export const legacyHash = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

/** Whether a legacy-hashed user credential may still authenticate. */
export const legacyAccepted = (
  now: number = Date.now(),
  until: string = process.env.LEGACY_CREDENTIALS_UNTIL ?? LEGACY_CREDENTIALS_UNTIL,
): boolean => {
  const cutoff = Date.parse(until);
  return Number.isFinite(cutoff) && now < cutoff;
};
