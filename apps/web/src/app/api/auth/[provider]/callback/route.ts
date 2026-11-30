import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { postToken } from '@manudota/artist-mcp/oauth';
import { HANDOFF_COOKIE, decodeHandoff, isProvider, webClient } from '@/lib/connect';
import { where } from '@/lib/sealed';
import { getSiteUrl } from '@/lib/siteUrl';
import { sealForStorage } from '@/lib/stored-value';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Where the provider sends the person back and the token is stored. Checked
 * first: the person is signed in, the state matches the cookie, and the
 * cookie's provider matches the route.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async (
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
): Promise<Response> => {
  const { provider } = await params;
  const base = getSiteUrl();

  const done = (query: string) => {
    const response = NextResponse.redirect(new URL(`/?${query}`, base));
    // Spent or failed, it has no further use and should not outlive the round
    // trip it was created for.
    response.cookies.delete({ name: HANDOFF_COOKIE, path: '/api/auth' });
    return response;
  };
  const fail = (message: string) => done(`error=${encodeURIComponent(message)}`);

  if (!isProvider(provider)) return fail('Unknown provider.');

  const search = request.nextUrl.searchParams;

  // The provider reports refusal here too. "access_denied" is someone changing
  // their mind, which is not an error to apologise for.
  const providerError = search.get('error');
  if (providerError) {
    return fail(
      providerError === 'access_denied'
        ? 'Connection cancelled.'
        : `${provider} refused the connection: ${search.get('error_description') ?? providerError}`,
    );
  }

  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL('/sign-in', base));

  const store = await cookies();
  const handoff = decodeHandoff(store.get(HANDOFF_COOKIE)?.value);
  if (handoff === null) return fail('That connection attempt expired. Try again.');

  const state = search.get('state');
  // Compared against the value we issued, not anything in the URL.
  if (!state || state !== handoff.state) return fail('The connection could not be verified.');
  if (handoff.provider !== provider) return fail('The connection could not be verified.');

  const code = search.get('code');
  if (!code) return fail('The provider returned no authorization code.');

  const client = webClient(provider);
  if (client === null) return fail(`Connecting ${provider} is not configured on this deployment.`);

  let refreshToken: string | undefined;
  try {
    const tokens = await postToken(
      client.config,
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: client.redirectUri,
        code_verifier: handoff.verifier,
        // The package's config carries its own client id; this flow uses the
        // web registration instead, so it is overridden here.
        client_id: client.clientId,
      },
      client.clientSecret,
    );
    refreshToken = tokens.refresh_token;
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }

  // No refresh token would fail silently within the hour, so it is refused now.
  if (refreshToken === undefined) {
    return fail(
      `${provider} returned no refresh token, so this connection could not outlive the hour. ` +
        'Remove the app from your account security settings and try again.',
    );
  }

  // Sealed in Node, bound to this user and provider (0024 A); the key never
  // reaches the database.
  let sealed: string;
  try {
    sealed = sealForStorage(refreshToken, where.connection('refresh_token', user.id, provider));
  } catch (err) {
    console.error(
      `[artist-mcp] cannot seal a connection: ${err instanceof Error ? err.message : err}`,
    );
    return fail('This deployment cannot store connections.');
  }

  const { error } = await supabaseAdmin().rpc('set_connection_sealed', {
    p_user_id: user.id,
    p_provider: provider,
    p_refresh_token: sealed,
  });

  if (error) {
    console.error(
      `[artist-mcp] storing a ${provider} connection failed: ${error.code ?? ''} ${error.message}`,
    );
    return fail('Could not store the connection. Try again in a minute.');
  }

  return done(`connected=${provider}`);
};
