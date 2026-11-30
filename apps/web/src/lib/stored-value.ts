import 'server-only';

import { isSealed, open, seal } from '@/lib/sealed';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Opening a stored value in either form while both exist (0024, phase 1). A
 * sealed value opens in Node. A value stored before is a `pgp_sym_encrypt`
 * message, opened by `legacy_open` — the one call that still sends the key —
 * and reported as legacy so the caller can reseal it.
 */

export type Opened = { value: string; legacy: boolean };

const legacyKey = (): string => {
  const value = process.env.TOKEN_ENCRYPTION_KEY;
  if (!value) throw new Error('TOKEN_ENCRYPTION_KEY is not set on this deployment.');
  return value;
};

/** `stored` is the base64 the `*_stored` functions return. */
export const openStored = async (stored: string, aad: string): Promise<Opened> => {
  const bytes = Buffer.from(stored, 'base64');
  if (isSealed(bytes)) return { value: open(bytes, aad), legacy: false };
  const { data, error } = await supabaseAdmin().rpc('legacy_open', {
    p_value: stored,
    p_key: legacyKey(),
  });
  if (error || typeof data !== 'string') {
    // The code says why (a stale schema cache, a wrong key); the message is
    // not repeated, since Postgres's can quote the call.
    console.error(`[artist-mcp] legacy_open failed: ${error?.code ?? 'no text returned'}`);
    throw new Error('A stored value could not be opened.');
  }
  return { value: data, legacy: true };
};

/** A value sealed for where it will be stored, as base64 for the `*_sealed` functions. */
export const sealForStorage = (plaintext: string, aad: string): string =>
  seal(plaintext, aad).toString('base64');
