import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Values sealed in Node, so the database only ever stores bytes and no SQL
 * function needs the key (0024 A). AES-256-GCM, with associated data naming
 * the row a value belongs to: a ciphertext copied into another row fails to
 * open.
 *
 * Format: `AMC1`, a one-byte key id length, the key id, a 12-byte IV, the
 * ciphertext, a 16-byte tag. A legacy `pgp_sym_encrypt` message starts 0xC3
 * or 0x8C, never `A`, so both forms can be told apart while they coexist.
 *
 * The ring is `TOKEN_ENCRYPTION_KEYS="k1:<secret>,k0:<secret>"`, the first
 * sealing new values. Without it the ring is one key, `k0`, from
 * `TOKEN_ENCRYPTION_KEY` — so setting the variable later must keep
 * `k0:<that value>` in it until every value is resealed. Each secret is put
 * through HKDF under a label of its own, so the same secret never serves as
 * both the HMAC pepper (credential-hash.ts) and a sealing key.
 *
 * No `@/` imports, so a test can load it directly.
 */

const MAGIC = Buffer.from('AMC1', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const INFO = 'artist-mcp/seal/v1';
const TEXT_PREFIX = 'amc1:';

export type KeyRing = { current: string; keys: Map<string, Buffer> };

const derive = (secret: string): Buffer =>
  Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), INFO, 32));

const rings = new Map<string, KeyRing>();

/** The ring from the environment, or from the values given (tests). */
export const keyRing = (
  configured: string | undefined = process.env.TOKEN_ENCRYPTION_KEYS,
  master: string | undefined = process.env.TOKEN_ENCRYPTION_KEY,
): KeyRing => {
  const ringed = configured !== undefined && configured.trim() !== '';
  if (!ringed && !master) throw new Error('TOKEN_ENCRYPTION_KEY is not configured.');
  // The master value is taken whole, never parsed as a ring: it may hold
  // commas or colons.
  const cacheKey = ringed ? `ring\n${configured}` : `master\n${master}`;
  const cached = rings.get(cacheKey);
  if (cached) return cached;

  const keys = new Map<string, Buffer>();
  let current: string | undefined;
  if (!ringed) {
    keys.set('k0', derive(master as string));
    current = 'k0';
  }
  for (const part of ringed ? (configured as string).split(',') : []) {
    const at = part.indexOf(':');
    const id = part.slice(0, at).trim();
    const secret = part.slice(at + 1);
    if (at <= 0 || secret === '' || Buffer.byteLength(id) > 255 || keys.has(id)) {
      throw new Error('TOKEN_ENCRYPTION_KEYS is malformed: expected "id:secret,id:secret".');
    }
    keys.set(id, derive(secret));
    current ??= id;
  }
  const ring = { current: current as string, keys };
  rings.set(cacheKey, ring);
  return ring;
};

export const isSealed = (value: Buffer): boolean =>
  value.length > MAGIC.length && value.subarray(0, MAGIC.length).equals(MAGIC);

export const seal = (plaintext: string, aad: string, ring: KeyRing = keyRing()): Buffer => {
  const id = Buffer.from(ring.current, 'utf8');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', ring.keys.get(ring.current) as Buffer, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([MAGIC, Buffer.from([id.length]), id, iv, body, cipher.getAuthTag()]);
};

/** Throws on a value sealed for another row, under an unknown key, or altered. */
export const open = (sealed: Buffer, aad: string, ring: KeyRing = keyRing()): string => {
  if (!isSealed(sealed)) throw new Error('Not a sealed value.');
  const idLength = sealed[MAGIC.length];
  const idEnd = MAGIC.length + 1 + idLength;
  const id = sealed.subarray(MAGIC.length + 1, idEnd).toString('utf8');
  const key = ring.keys.get(id);
  if (key === undefined)
    throw new Error(`Sealed under key ${id}, which this deployment does not hold.`);
  if (sealed.length < idEnd + IV_BYTES + TAG_BYTES) throw new Error('A sealed value is truncated.');
  const iv = sealed.subarray(idEnd, idEnd + IV_BYTES);
  const tag = sealed.subarray(sealed.length - TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(sealed.subarray(idEnd + IV_BYTES, sealed.length - TAG_BYTES)),
    decipher.final(),
  ]).toString('utf8');
};

/** The key id a sealed value names, so a sweep can find what an old key holds. */
export const sealedKeyId = (sealed: Buffer): string | null =>
  isSealed(sealed)
    ? sealed.subarray(MAGIC.length + 1, MAGIC.length + 1 + sealed[MAGIC.length]).toString('utf8')
    : null;

/** For a text column: `amc1:` and base64. Anything else is a legacy plaintext value. */
export const sealText = (plaintext: string, aad: string, ring?: KeyRing): string =>
  TEXT_PREFIX + seal(plaintext, aad, ring).toString('base64');

export const isSealedText = (value: string): boolean => value.startsWith(TEXT_PREFIX);

export const openText = (value: string, aad: string, ring?: KeyRing): string =>
  open(Buffer.from(value.slice(TEXT_PREFIX.length), 'base64'), aad, ring);

/**
 * Where a value belongs. Each names its table, column and row, so no two
 * places share associated data.
 */
export const where = {
  connection: (column: 'refresh_token' | 'access_token', userId: string, provider: string) =>
    `connections.${column}:${userId}:${provider}`,
  taskPage: (userId: string, pageId: string) => `task_view_pages.tasks:${userId}:${pageId}`,
  /**
   * A write-log row is bound by what stays plaintext beside it. Rows recorded
   * without a write id (page creates, calendar writes) are bound by operation
   * and target alone, which is all that tells them apart.
   */
  writeAudit: (
    column: 'summary' | 'pre_image' | 'wrote',
    userId: string,
    entry: { write_id?: string | null; status?: string | null; operation: string; target: string },
  ) =>
    `write_audit.${column}:${userId}:${entry.write_id ?? '-'}:${entry.status ?? '-'}:` +
    `${entry.operation}:${entry.target}`,
};
