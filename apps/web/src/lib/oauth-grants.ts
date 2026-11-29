import 'server-only';

import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * The connector clients a person has let in, and taking one back out.
 *
 * Read and revoked with the service role, keyed by the session's own user id,
 * the way write grants are: `oauth_tokens` is closed to the browser's roles,
 * and opening a policy on it would make the token table reachable with the key
 * the browser holds. The user id comes from the session, so this can only ever
 * describe or change the caller's own grants.
 */

export type ConnectedApp = {
  client_id: string;
  name: string;
  host: string;
  /** When the grant was last used to refresh, or first made: the newest row. */
  since: string;
};

const hostOf = (uri: string): string => {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
};

type TokenRow = {
  client_id: string;
  created_at: string;
  oauth_clients: { client_name: string | null; redirect_uris: string[] } | null;
};

export const connectedAppsFor = async (userId: string): Promise<ConnectedApp[]> => {
  const { data, error } = await supabaseAdmin()
    .from('oauth_tokens')
    .select('client_id, created_at, oauth_clients(client_name, redirect_uris)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error(`[artist-mcp] could not read connected apps for ${userId}: ${error.message}`);
    return [];
  }

  // One row per client: a client may hold more than one live grant, and the
  // person decides per application, not per token.
  const apps = new Map<string, ConnectedApp>();
  for (const row of (data ?? []) as unknown as TokenRow[]) {
    if (apps.has(row.client_id)) continue;
    const redirect = row.oauth_clients?.redirect_uris?.[0];
    apps.set(row.client_id, {
      client_id: row.client_id,
      name: row.oauth_clients?.client_name ?? 'An application',
      host: redirect ? hostOf(redirect) : 'unknown',
      since: row.created_at,
    });
  }
  return [...apps.values()];
};

/** Every grant this person gave this client, and every trace of its refreshes. */
export const revokeConnectedApp = async (userId: string, clientId: string): Promise<boolean> => {
  const db = supabaseAdmin();
  const tokens = await db
    .from('oauth_tokens')
    .delete()
    .eq('user_id', userId)
    .eq('client_id', clientId);
  if (tokens.error) {
    console.error(
      `[artist-mcp] could not revoke ${clientId} for ${userId}: ${tokens.error.message}`,
    );
    return false;
  }
  // Best effort: a missing table (before 20261129130000) or a failure here
  // leaves nothing that grants access, only hashes kept to spot a replay.
  await db.from('oauth_refresh_rotated').delete().eq('user_id', userId).eq('client_id', clientId);
  return true;
};
