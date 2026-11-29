'use server';

import { redirect } from 'next/navigation';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { revokeConnectedApp } from '@/lib/oauth-grants';
import { getSiteUrl } from '@/lib/siteUrl';
import { supabaseServer } from '@/lib/supabase/server';
import { WRITE_CAPABILITIES, type WriteCapability } from '@manudota/artist-mcp/grants';

export const signIn = async (_prev: unknown, formData: FormData) => {
  const email = String(formData.get('email') ?? '').trim();
  if (!email) return { error: 'Enter your email address.' };

  const supabase = await supabaseServer();
  // Signup is disabled on the project, which is what enforces this; asking here
  // only makes a refusal arrive as a refusal rather than as an email that never
  // comes.
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${getSiteUrl()}/auth/confirm`, shouldCreateUser: false },
  });

  // Told what is true and what would change it, instead of Supabase's "signups
  // not allowed".
  if (error) {
    const closed = /signup|not allowed|disabled/i.test(error.message);
    return {
      error: closed
        ? 'That address is not set up for artist-mcp. Accounts are arranged directly — get in touch and we will add you.'
        : error.message,
    };
  }

  return { sent: true };
};

export const signOut = async () => {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect('/');
};

/**
 * Drop a hosted connection through disconnect_provider, security definer and
 * scoped by auth.uid(). The key and app grants go with the last connection. The
 * refresh token is deleted, not revoked at the provider.
 */
export const disconnect = async (formData: FormData) => {
  const provider = String(formData.get('provider') ?? '');
  if (provider !== 'microsoft' && provider !== 'google') {
    redirect('/?error=Unknown+provider.');
  }

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('disconnect_provider', { p_provider: provider });
  redirect(error ? `/?error=${encodeURIComponent(error.message)}` : `/?disconnected=${provider}`);
};

/**
 * Take a connector client's access away. Its next request is refused and it has
 * to ask again; nothing else changes.
 */
export const revokeApp = async (formData: FormData) => {
  const clientId = String(formData.get('client_id') ?? '');
  if (!clientId) redirect('/?error=Unknown+application.');

  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const revoked = await revokeConnectedApp(user.id, clientId);
  redirect(revoked ? '/?revoked=app' : '/?error=Could+not+revoke+that+application.');
};

/**
 * Turn writes on or off for this account: every capability in
 * WRITE_CAPABILITIES, as one decision. A capability added later is covered by a
 * switch already flipped, so adding one needs a migration clearing
 * write_grants. The service role, because set_write_grants is revoked from
 * `authenticated`; the user id comes from the session.
 */
export const setWriteGrant = async (formData: FormData) => {
  const wanted = String(formData.get('enabled') ?? '') === 'true';

  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const { error } = await supabaseAdmin().rpc('set_write_grants', {
    p_user_id: user.id,
    p_capabilities: wanted ? (Object.keys(WRITE_CAPABILITIES) as WriteCapability[]) : [],
  });

  if (error) redirect(`/?error=${encodeURIComponent(error.message)}`);
  // Granting takes effect when the connections are renewed, since a refresh
  // token keeps its scopes; withdrawing takes effect at once.
  redirect(wanted ? '/?writes=granted' : '/?writes=withdrawn');
};
