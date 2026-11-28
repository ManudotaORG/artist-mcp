import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Refreshes the Supabase session cookie on each request. Server Components
 * cannot write cookies, so without this an expired session is never renewed.
 */
export const proxy = async (request: NextRequest) => {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of list) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  await supabase.auth.getUser();

  return response;
};

/**
 * Only paths that use the cookie session. The excluded API routes and the
 * /.well-known rewrites are bearer-authenticated or anonymous: none of them
 * reads the session cookie, so running the refresh there was an invocation
 * spent before every MCP call for nothing (docs/usage-and-performance.md, V3).
 * /oauth/authorize is a page that does read the session, and stays matched.
 */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/mcp|api/oauth|api/well-known|api/client-config|\\.well-known).*)',
  ],
};
