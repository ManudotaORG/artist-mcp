import 'server-only';

import { createHash } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Who a hosted request is acting for: a maintainer-issued key, or an OAuth
 * token for clients that cannot send a header. Both resolve to a user id and
 * are compared by hash.
 */

const BEARER = /^Bearer (.+)$/i;

export const userForRequest = async (request: Request): Promise<string | null> => {
  const header = request.headers.get('authorization');
  if (header === null) return null;

  const match = BEARER.exec(header.trim());
  if (match === null) return null;

  const key = match[1].trim();
  if (key === '') return null;

  // Unconfigured is not authenticated: fail closed, as a 401 rather than a 500.
  let db: ReturnType<typeof supabaseAdmin>;
  try {
    db = supabaseAdmin();
  } catch {
    return null;
  }

  const digest = createHash('sha256').update(key).digest('hex');

  // OAuth first, as the common case; both are checked.
  const oauth = await db.rpc('resolve_oauth_token', { p_token_hash: digest });
  if (!oauth.error && oauth.data) return oauth.data as string;

  const issued = await db.rpc('resolve_mcp_key', { p_key_hash: digest });

  // A failure to reach the database is not an authenticated request.
  if (issued.error) return null;

  return (issued.data as string | null) ?? null;
};
