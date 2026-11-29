import { hash, json, newSecret, oauthError } from '@/lib/oauth';
import { redirectHostAllowed } from '@/lib/oauth-redirects';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * RFC 7591 dynamic client registration, open because the connector clients have
 * no other way to get a client id. What keeps it safe is that a code can only
 * go to a redirect host this server serves (oauth-redirects.ts), and only after
 * a person signs in and approves.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RegistrationRequest = {
  client_name?: unknown;
  redirect_uris?: unknown;
  token_endpoint_auth_method?: unknown;
};

export const POST = async (request: Request): Promise<Response> => {
  let body: RegistrationRequest;
  try {
    body = (await request.json()) as RegistrationRequest;
  } catch {
    return oauthError('invalid_client_metadata', 'The request body is not JSON.');
  }

  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (uris.length === 0) {
    return oauthError('invalid_redirect_uri', 'At least one redirect_uri is required.');
  }
  // The host is what the consent screen's trust rests on, not the name the
  // registrant chose: see lib/oauth-redirects.ts.
  if (!uris.every((uri) => redirectHostAllowed(uri))) {
    return oauthError(
      'invalid_redirect_uri',
      'Every redirect_uri must be https on a host this server serves, or http on loopback.',
    );
  }

  const clientId = newSecret('client');

  // A secret only for a client that says it will use one: a public client
  // authenticates with PKCE.
  const wantsSecret = body.token_endpoint_auth_method === 'client_secret_post';
  const clientSecret = wantsSecret ? newSecret('secret') : null;

  const { error } = await supabaseAdmin()
    .from('oauth_clients')
    .insert({
      client_id: clientId,
      client_secret_hash: clientSecret === null ? null : hash(clientSecret),
      client_name: typeof body.client_name === 'string' ? body.client_name.slice(0, 200) : null,
      redirect_uris: uris,
    });

  if (error) {
    return oauthError('server_error', `Could not register the client: ${error.message}`, 500);
  }

  return json(
    {
      client_id: clientId,
      ...(clientSecret === null ? {} : { client_secret: clientSecret }),
      client_name: typeof body.client_name === 'string' ? body.client_name : undefined,
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: wantsSecret ? 'client_secret_post' : 'none',
    },
    201,
  );
};
