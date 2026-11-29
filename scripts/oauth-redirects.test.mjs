import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_REDIRECT_HOSTS,
  redirectHostAllowed,
  redirectHostOf,
  redirectHosts,
} from '../apps/web/src/lib/oauth-redirects.ts';

/**
 * The phishing route through open registration: a client named after a real
 * one, whose redirect is the attacker's own server. Registration used to accept
 * any https URL, so this is the case that would have caught it.
 */
test('a redirect to a host this deployment does not serve is refused', () => {
  assert.equal(redirectHostAllowed('https://evil.example/callback'), false);
  assert.equal(redirectHostAllowed('https://chatgpt.com.evil.example/cb'), false);
  assert.equal(redirectHostAllowed('https://evil.chatgpt.com/cb'), false);
  assert.equal(redirectHostAllowed('https://user@chatgpt.com/cb'), false);
  assert.equal(redirectHostAllowed('https://chatgpt.com/cb#fragment'), false);
  assert.equal(redirectHostAllowed('http://chatgpt.com/cb'), false);
  assert.equal(redirectHostAllowed('javascript:alert(1)'), false);
  assert.equal(redirectHostAllowed('not a url'), false);
  assert.equal(redirectHostAllowed(42), false);
});

test('the connector clients and loopback are accepted', () => {
  assert.equal(redirectHostAllowed('https://chatgpt.com/connector_platform_oauth_redirect'), true);
  assert.equal(redirectHostAllowed('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(redirectHostAllowed('https://claude.com/api/mcp/auth_callback'), true);
  assert.equal(redirectHostAllowed('https://CHATGPT.com/cb'), true);
  assert.equal(redirectHostAllowed('http://localhost:33418/callback'), true);
  assert.equal(redirectHostAllowed('http://127.0.0.1:8080/cb'), true);
  assert.equal(redirectHostAllowed('http://[::1]:8080/cb'), true);
});

test('OAUTH_REDIRECT_HOSTS replaces the list rather than adding to it', () => {
  assert.deepEqual(redirectHosts(undefined), DEFAULT_REDIRECT_HOSTS);
  assert.deepEqual(redirectHosts(' Example.org , ,other.test'), ['example.org', 'other.test']);
  const hosts = redirectHosts('example.org');
  assert.equal(redirectHostAllowed('https://example.org/cb', hosts), true);
  assert.equal(redirectHostAllowed('https://chatgpt.com/cb', hosts), false);
  assert.equal(redirectHostAllowed('http://localhost:1/cb', redirectHosts('')), true);
  assert.equal(redirectHostAllowed('https://chatgpt.com/cb', redirectHosts('')), false);
});

test('the consent screen names the host, port included', () => {
  assert.equal(redirectHostOf('https://chatgpt.com/connector_platform_oauth_redirect'), 'chatgpt.com');
  assert.equal(redirectHostOf('http://localhost:33418/callback'), 'localhost:33418');
});

/**
 * The check is only as good as the places that ask it. Registration, the
 * consent page and the code issuance each have to, because a client registered
 * before the check existed is still in the table.
 */
test('registration, the consent page and code issuance all check the host', async () => {
  const { readFileSync } = await import('node:fs');
  for (const file of [
    'app/api/oauth/register/route.ts',
    'app/oauth/authorize/page.tsx',
    'app/oauth/authorize/actions.ts',
  ]) {
    const source = readFileSync(new URL(`../apps/web/src/${file}`, import.meta.url), 'utf8');
    assert.match(source, /redirectHostAllowed\(/, `${file} does not check the redirect host`);
  }
});

test('no page may be framed', async () => {
  const { readFileSync } = await import('node:fs');
  const config = readFileSync(new URL('../apps/web/next.config.ts', import.meta.url), 'utf8');
  assert.match(config, /source: '\/:path\*'[\s\S]*?frame-ancestors 'none'/);
});
