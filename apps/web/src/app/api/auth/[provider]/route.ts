import { NextResponse } from 'next/server';
import {
  HANDOFF_COOKIE,
  HANDOFF_MAX_AGE,
  encodeHandoff,
  isProvider,
  newState,
  pkce,
  webClient,
} from '@/lib/connect';
import { getSiteUrl } from '@/lib/siteUrl';
import { supabaseServer } from '@/lib/supabase/server';
import { writeGrantsFor } from '@/lib/write-grants';
import { scopesFor } from '@manudota/artist-mcp/oauth';

/**
 * Begin consent for a hosted connection, signed in first, so the token has an
 * account to attach to.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async (
  _request: Request,
  { params }: { params: Promise<{ provider: string }> },
): Promise<Response> => {
  const { provider } = await params;
  const base = getSiteUrl();
  const fail = (message: string) =>
    NextResponse.redirect(new URL(`/?error=${encodeURIComponent(message)}`, base));

  if (!isProvider(provider)) return fail('Unknown provider.');

  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL('/sign-in', base));

  const client = webClient(provider);
  if (client === null) {
    // Said here rather than at the provider, where the error would be about a
    // client id that does not exist and would read as our outage.
    return fail(`Connecting ${provider} is not configured on this deployment yet.`);
  }

  const { verifier, challenge } = pkce();
  const state = newState();

  const authorize = new URL(client.config.authorize);
  authorize.searchParams.set('client_id', client.clientId);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('redirect_uri', client.redirectUri);
  // The scope this user's grant earns: a user who never opted in holds a
  // read-only token, so a compromise of this service cannot write their
  // calendar (0002). Read here because a token keeps the scopes it was granted
  // with.
  authorize.searchParams.set('scope', scopesFor(provider, await writeGrantsFor(user.id)));
  authorize.searchParams.set('state', state);
  authorize.searchParams.set('code_challenge', challenge);
  authorize.searchParams.set('code_challenge_method', 'S256');
  // Without these the provider returns no refresh token, and the connection
  // dies within the hour.
  for (const [key, value] of Object.entries(client.config.extraAuthParams)) {
    authorize.searchParams.set(key, value);
  }

  const response = NextResponse.redirect(authorize.toString());
  response.cookies.set(HANDOFF_COOKIE, encodeHandoff({ provider, state, verifier }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: base.startsWith('https://'),
    path: '/api/auth',
    maxAge: HANDOFF_MAX_AGE,
  });
  return response;
};
