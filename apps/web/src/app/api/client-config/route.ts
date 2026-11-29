import { NextResponse } from 'next/server';

/**
 * Hands the installed MCP the Google client secret its Desktop client needs
 * (Google refuses the exchange without one). Deliberately unauthenticated: the
 * value reaches every install either way and is not a secret, since PKCE binds
 * the code. Served rather than shipped so it can be rotated. Nothing that needs
 * protecting may be served from here.
 */
/**
 * How long a Google refresh token survives: seven days while the app is in
 * Testing. Served rather than compiled in, so publishing the app is an
 * environment change. Unset means no stated limit.
 */
const refreshTokenDays = (): number | undefined => {
  const raw = process.env.GOOGLE_REFRESH_TOKEN_DAYS;
  if (raw === undefined || raw.trim() === '') return undefined;

  const days = Number(raw);
  // A misconfigured value is dropped rather than served.
  return Number.isFinite(days) && days > 0 ? days : undefined;
};

export const GET = () => {
  const googleClientSecret = process.env.GOOGLE_DESKTOP_CLIENT_SECRET;

  if (!googleClientSecret) {
    // 503: missing configuration, so the install treats it as "try later".
    return NextResponse.json(
      { error: 'This deployment has no Google desktop client configured.' },
      { status: 503 },
    );
  }

  const days = refreshTokenDays();

  return NextResponse.json(
    {
      google_client_secret: googleClientSecret,
      // Omitted rather than null when there is no limit.
      ...(days === undefined ? {} : { google_refresh_token_days: days }),
    },
    {
      // Cached at the edge: the value changes only when rotated.
      headers: { 'cache-control': 'public, max-age=300, s-maxage=3600' },
    },
  );
};
