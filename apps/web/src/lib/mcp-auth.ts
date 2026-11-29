import 'server-only';

import { hash } from '@/lib/oauth';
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
  // Matched by its HMAC only. Tokens stored as a bare sha256 before 0024 had
  // all expired (they last an hour), so a row in that form can only be one
  // written with the service role, and it authenticates nobody.
  return (found.data as string | null) ?? null;
};
