import { NextRequest, NextResponse } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { getSiteUrl } from '@/lib/siteUrl';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * Where the magic link lands: verifies the token and sets the session. Accepts
 * `?code=` (Supabase's default template) and `?token_hash=` (a custom one).
 */
/**
 * Only a path on this site, never one starting with `//`, which a browser reads
 * as another domain.
 */
const safeNext = (value: string | null): string => {
  if (value === null) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
};

export const GET = async (request: NextRequest) => {
  const params = request.nextUrl.searchParams;
  const base = getSiteUrl();
  const next = safeNext(params.get('next'));

  const fail = (message: string) =>
    NextResponse.redirect(new URL(`/?error=${encodeURIComponent(message)}`, base));

  // Supabase reports link problems (expired, already used) here.
  const linkError = params.get('error_description') ?? params.get('error');
  if (linkError) return fail(linkError);

  const supabase = await supabaseServer();

  const code = params.get('code');
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return error ? fail(error.message) : NextResponse.redirect(new URL(next, base));
  }

  const tokenHash = params.get('token_hash');
  const type = params.get('type') as EmailOtpType | null;
  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    return error ? fail(error.message) : NextResponse.redirect(new URL(next, base));
  }

  return fail('Invalid sign-in link.');
};
