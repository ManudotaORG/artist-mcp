import {
  SCOPE,
  legacyAccepted,
  legacyHash,
  TOKEN_TTL_MS,
  hash,
  json,
  newSecret,
  oauthError,
  verifierMatches,
} from '@/lib/oauth';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Exchange a code for a token, or a refresh token for a fresh one. A code is
 * redeemed by a SQL function that marks it in the same statement that reads it,
 * so it cannot be spent twice.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const form = async (request: Request): Promise<URLSearchParams> => {
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = (await request.json()) as Record<string, string>;
    return new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)]));
  }
  return new URLSearchParams(await request.text());
};

const issue = async (userId: string, clientId: string) => {
  const db = supabaseAdmin();
  const accessToken = newSecret('at');
  const refreshToken = newSecret('rt');

  const { error } = await db.from('oauth_tokens').insert({
    token_hash: hash(accessToken),
    refresh_hash: hash(refreshToken),
    client_id: clientId,
    user_id: userId,
    scope: SCOPE,
    expires_at: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
  });
  if (error) return null;

  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: Math.floor(TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: SCOPE,
  };
};

/**
 * A registered secret must be presented; a public client authenticates with
 * PKCE alone. Compared by hash. A secret stored in the legacy form is still
 * accepted, with no cutoff (a client secret reaches no one's data), and
 * rehashed when it matches.
 */
const clientOk = async (clientId: string, presented: string | null) => {
  const db = supabaseAdmin();
  const { data } = await db
    .from('oauth_clients')
    .select('client_id, client_secret_hash')
    .eq('client_id', clientId)
    .maybeSingle();
  if (!data) return false;
  const expected = data.client_secret_hash as string | null;
  if (expected === null) return true;
  if (presented === null) return false;
  if (hash(presented) === expected) return true;
  if (legacyHash(presented) !== expected) return false;
  await db
    .from('oauth_clients')
    .update({ client_secret_hash: hash(presented) })
    .eq('client_id', clientId);
  return true;
};

export const POST = async (request: Request): Promise<Response> => {
  let params: URLSearchParams;
  try {
    params = await form(request);
  } catch {
    return oauthError('invalid_request', 'The request body could not be read.');
  }

  const clientId = params.get('client_id') ?? '';
  const clientSecret = params.get('client_secret');
  const grant = params.get('grant_type');

  if (!clientId) return oauthError('invalid_client', 'client_id is required.', 401);
  if (!(await clientOk(clientId, clientSecret))) {
    return oauthError('invalid_client', 'The client could not be authenticated.', 401);
  }

  const db = supabaseAdmin();

  if (grant === 'authorization_code') {
    const code = params.get('code') ?? '';
    const verifier = params.get('code_verifier') ?? '';
    const redirectUri = params.get('redirect_uri') ?? '';
    if (!code || !verifier) {
      return oauthError('invalid_request', 'code and code_verifier are required.');
    }

    // A code issued before credentials were HMAC'd is matched by its legacy
    // hash until the cutoff; codes live five minutes, so this matters only at
    // deploy time.
    const redeem = (codeHash: string) =>
      db.rpc('redeem_oauth_code', { p_code_hash: codeHash, p_client_id: clientId });
    let codeHash = hash(code);
    let { data, error } = await redeem(codeHash);
    if (!error && !(Array.isArray(data) ? data[0] : data) && legacyAccepted()) {
      codeHash = legacyHash(code);
      ({ data, error } = await redeem(codeHash));
    }
    if (error) return oauthError('server_error', error.message, 500);

    const row = Array.isArray(data) ? data[0] : data;
    // Covers unknown, expired, and already-redeemed alike. Distinguishing them
    // would tell an attacker which guesses were close.
    if (!row) return oauthError('invalid_grant', 'The code is not valid.');

    if (row.redirect_uri !== redirectUri) {
      return oauthError('invalid_grant', 'redirect_uri does not match the authorization request.');
    }

    if (!verifierMatches(verifier, row.code_challenge)) {
      return oauthError('invalid_grant', 'The code_verifier does not match the challenge.');
    }

    // Issued through a function that also records which grant this code made,
    // so a replay of the code revokes it. The plain insert below is the
    // PGRST202 fallback, until #300 removes it.
    const accessToken = newSecret('at');
    const refreshToken = newSecret('rt');
    const linked = await db.rpc('issue_from_code', {
      p_code_hash: codeHash,
      p_client_id: clientId,
      p_user_id: row.user_id as string,
      p_token_hash: hash(accessToken),
      p_refresh_hash: hash(refreshToken),
      p_access_expires_at: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
    });
    if (linked.error?.code !== 'PGRST202') {
      return linked.error
        ? oauthError('server_error', 'Could not issue a token.', 500)
        : json({
            access_token: accessToken,
            token_type: 'Bearer',
            expires_in: Math.floor(TOKEN_TTL_MS / 1000),
            refresh_token: refreshToken,
            scope: SCOPE,
          });
    }

    const issued = await issue(row.user_id as string, clientId);
    return issued === null
      ? oauthError('server_error', 'Could not issue a token.', 500)
      : json(issued);
  }

  if (grant === 'refresh_token') {
    const presented = params.get('refresh_token') ?? '';
    if (!presented) return oauthError('invalid_request', 'refresh_token is required.');

    // One function, so the old row is gone only if the new one was written; a
    // token presented after it was exchanged revokes its grant (see
    // 20261129130000 for the two-minute window).
    const accessToken = newSecret('at');
    const refreshToken = newSecret('rt');
    const rotate = (refreshHash: string) =>
      db.rpc('rotate_oauth_refresh', {
        p_refresh_hash: refreshHash,
        p_client_id: clientId,
        p_token_hash: hash(accessToken),
        p_new_refresh_hash: hash(refreshToken),
        p_access_expires_at: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
      });
    let rotated = await rotate(hash(presented));
    // A refresh token issued before credentials were HMAC'd, until the cutoff:
    // rotating it issues HMAC'd tokens, which is the conversion.
    const firstOutcome = Array.isArray(rotated.data) ? rotated.data[0]?.outcome : undefined;
    if (!rotated.error && firstOutcome === 'invalid' && legacyAccepted()) {
      rotated = await rotate(legacyHash(presented));
    }

    if (rotated.error?.code !== 'PGRST202') {
      if (rotated.error) return oauthError('server_error', 'Could not refresh the token.', 500);
      const row = (Array.isArray(rotated.data) ? rotated.data[0] : rotated.data) as
        { outcome: string; grant_user_id: string | null } | undefined;
      if (row?.outcome === 'reused') {
        // Someone holds a copy of a token this client already exchanged. The
        // grant is revoked; the person will be asked to connect again.
        console.error(
          `[oauth] refresh token reused after rotation; revoked the grant for user ${row.grant_user_id} on client ${clientId}`,
        );
      }
      if (row?.outcome !== 'rotated') {
        return oauthError('invalid_grant', 'The refresh token is not valid.');
      }
      return json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: Math.floor(TOKEN_TTL_MS / 1000),
        refresh_token: refreshToken,
        scope: SCOPE,
      });
    }

    // PGRST202: the function does not exist yet. The old path keeps clients
    // refreshing until #300 removes it.
    const { data, error } = await db
      .from('oauth_tokens')
      .delete()
      .in('refresh_hash', [hash(presented), legacyHash(presented)])
      .eq('client_id', clientId)
      .select('user_id')
      .maybeSingle();

    if (error) return oauthError('server_error', error.message, 500);
    if (!data) return oauthError('invalid_grant', 'The refresh token is not valid.');

    const issued = await issue(data.user_id as string, clientId);
    return issued === null
      ? oauthError('server_error', 'Could not issue a token.', 500)
      : json(issued);
  }

  return oauthError(
    'unsupported_grant_type',
    `grant_type ${grant ?? '(missing)'} is not supported.`,
  );
};
