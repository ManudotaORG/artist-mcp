import 'server-only';

import { open, seal } from '@/lib/sealed';

/**
 * Values the hosted tables hold, sealed in Node (0024 A). The functions that
 * read and write them see only bytes; none takes the key. `stored` and the
 * return of `sealForStorage` are base64, as the `*_stored` and `*_sealed`
 * functions pass them. A value in any other form, such as a `pgp_sym_encrypt`
 * message from before 0024, does not open: phase 3 removed the way to read
 * those, after the sweep left none.
 */

export const openStored = (stored: string, aad: string): string =>
  open(Buffer.from(stored, 'base64'), aad);

export const sealForStorage = (plaintext: string, aad: string): string =>
  seal(plaintext, aad).toString('base64');
