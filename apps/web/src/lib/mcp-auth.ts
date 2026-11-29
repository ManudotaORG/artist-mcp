import 'server-only';

import { hash, legacyAccepted, legacyHash } from '@/lib/oauth';
import { supabaseAdmin } from '@/lib/supabase/admin';

/** Who a hosted request is acting for: the user its OAuth access token resolves to. */

const BEARER = /^Bearer (.+)$/i;

export const userForRequest = async (request: Request): Promise<string | null> => {
  const header = request.headers.get('authorization');
  if (header === null) return null;

  const match = BEARER.exec(header.trim());
  if (match === null) return null;

  const token = match[1].trim();
  if (token === '') return null;

  // Unconfigured is not authenticated: fail closed, as a 401 rather than a 500.
  let db: ReturnType<typeof supabaseAdmin>;
  let stored: string;
  try {
    db = supabaseAdmin();
    stored = hash(token);
  } catch {
    return null;
  }

  const found = await db.rpc('resolve_oauth_token', { p_token_hash: stored });
  // A failure to reach the database is not an authenticated request.
  if (found.error) return null;
  if (found.data) return found.data as string;

  // A token issued before credentials were HMAC'd, until the cutoff: matched by
  // its old hash and rehashed in place, so the next request finds it directly.
  if (!legacyAccepted()) return null;
  const legacy = legacyHash(token);
  const old = await db.rpc('resolve_oauth_token', { p_token_hash: legacy });
  if (old.error || !old.data) return null;
  await db.from('oauth_tokens').update({ token_hash: stored }).eq('token_hash', legacy);
  return old.data as string;
};
