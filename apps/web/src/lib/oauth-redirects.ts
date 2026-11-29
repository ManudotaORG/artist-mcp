/**
 * Where an authorization code may be sent.
 *
 * Registration is open, as dynamic client registration has to be for the
 * connector clients to find this server on their own. Open registration with
 * any https redirect made the consent screen a phishing surface: anyone could
 * register a client called "ChatGPT" whose redirect was their own server, send
 * a signed-in musician the authorize link, and get a grant to their mail, notes
 * and calendar for one click. PKCE does not help — the attacker made the
 * challenge.
 *
 * So the redirect's host is what is trusted, not the name. The hosts are the
 * connector clients this deployment serves, and loopback for a client running
 * on the person's own machine, where a code cannot reach anyone else.
 * `OAUTH_REDIRECT_HOSTS` (comma-separated host names) replaces the list, so a
 * client that moves its callback is a configuration change and not a release.
 *
 * Checked at registration, on the consent page and again when the code is
 * issued, because a client registered before this existed is in the table.
 * No `@/` imports, so `scripts/oauth-redirects.test.mjs` can load it directly.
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
 * Exact host match, never a suffix: `chatgpt.com.example.net` and
 * `evil.chatgpt.com` are both refused. A URL carrying credentials or a fragment
 * is refused too, the first because it makes the host hard for a person to
 * read, the second because RFC 6749 forbids it on a redirect URI.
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
