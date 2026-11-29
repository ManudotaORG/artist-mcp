/**
 * Where an authorization code may be sent. Registration is open, so the
 * redirect's host is what is trusted, not the client's name: otherwise anyone
 * could register a client called "ChatGPT" with their own redirect. The hosts
 * are the connector clients this deployment serves, plus loopback;
 * `OAUTH_REDIRECT_HOSTS` replaces the list. Checked at registration, on the
 * consent page and when the code is issued. No `@/` imports, so its test loads
 * it directly.
 */

/** ChatGPT's connector callback, and Claude's on both of its domains. */
export const DEFAULT_REDIRECT_HOSTS = ['chatgpt.com', 'claude.ai', 'claude.com'];

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export const redirectHosts = (configured = process.env.OAUTH_REDIRECT_HOSTS): string[] =>
  configured === undefined
    ? DEFAULT_REDIRECT_HOSTS
    : configured
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean);

const parsed = (value: unknown): URL | null => {
  if (typeof value !== 'string') return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

/**
 * Exact host match, never a suffix. Credentials and fragments are refused too.
 */
export const redirectHostAllowed = (
  value: unknown,
  hosts: string[] = redirectHosts(),
): value is string => {
  const url = parsed(value);
  if (url === null || url.username || url.password || url.hash) return false;
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
  return url.protocol === 'https:' && hosts.includes(url.hostname.toLowerCase());
};

/** What the consent screen shows, so a person sees where the grant goes. */
export const redirectHostOf = (value: string): string => parsed(value)?.host ?? value;
