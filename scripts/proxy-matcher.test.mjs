import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

/**
 * The proxy refreshes the Supabase session cookie, so it must run on every
 * path that reads that session and may skip the rest. Skipping a path that
 * needs it fails quietly — an expired session is simply never renewed — which
 * is why the list of session paths is asserted here rather than trusted.
 *
 * The matcher is read out of proxy.ts as text, because Next requires it to be
 * a literal there, and checked with Next's own matcher (the same code the
 * build uses), not a regex of ours.
 */

const root = new URL('..', import.meta.url).pathname;
const source = readFileSync(`${root}apps/web/src/proxy.ts`, 'utf8');
const require = createRequire(`${root}apps/web/package.json`);
const { unstable_doesMiddlewareMatch } = require('next/experimental/testing/server');

const literal = source.match(/matcher:\s*\[\s*'((?:[^'\\]|\\.)*)'/);
assert.ok(literal, 'proxy.ts must export config.matcher as a one-element array literal');
const matcher = literal[1].replaceAll('\\\\', '\\');

const matches = (url) =>
  unstable_doesMiddlewareMatch({ config: { matcher }, url: `https://artist-mcp.test${url}` });

// Every path that reads the cookie session through @/lib/supabase/server.
const sessionPaths = [
  '/',
  '/sign-in',
  '/aufgaben',
  '/aufgaben/vorschau',
  '/oauth/authorize?client_id=x&redirect_uri=y',
  '/auth/confirm?token_hash=x&type=email',
  '/api/auth/microsoft',
  '/api/auth/google/callback?code=x',
];

// Bearer-authenticated or anonymous: none reads the cookie session.
const sessionless = [
  '/api/mcp',
  '/api/oauth/token',
  '/api/oauth/register',
  '/api/well-known/oauth-authorization-server',
  '/api/well-known/oauth-protected-resource',
  '/api/client-config',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource/api/mcp',
  '/_next/static/chunks/app.js',
  '/favicon.ico',
];

test('the proxy runs on every path that uses the cookie session', () => {
  for (const path of sessionPaths) assert.equal(matches(path), true, path);
});

test('the proxy skips paths that use no cookie session', () => {
  for (const path of sessionless) assert.equal(matches(path), false, path);
});
