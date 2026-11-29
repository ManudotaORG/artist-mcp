import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { register } from 'node:module';
import { beforeEach, test } from 'node:test';

/**
 * The service-role path 0024 closes: someone holding only the service-role key
 * writes a credential row, hashed the only way they can (a bare sha256, the
 * form used before 0024), and presents the token. The real token route and
 * `userForRequest` run here against an in-memory database
 * (`fixtures/fake-supabase-admin.mjs`); each forged case has a control row
 * stored the app's own way, so a refusal is the hash and not a broken fixture.
 *
 * A client secret in the legacy form is still accepted, on purpose: client
 * authentication alone yields no token without a code or refresh token, both
 * HMAC'd, and the service role could make any client public anyway.
 */

register('./fixtures/web-modules.mjs', import.meta.url);
process.env.TOKEN_ENCRYPTION_KEY = 'test-master-key';

const { POST } = await import('../apps/web/src/app/api/oauth/token/route.ts');
const { userForRequest } = await import('../apps/web/src/lib/mcp-auth.ts');
const { credentialHash, CREDENTIAL_PREFIX } = await import('../apps/web/src/lib/credential-hash.ts');

const sha256 = (v) => createHash('sha256').update(v).digest('hex');
const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
const VERIFIER = 'v'.repeat(64);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const HOUR = 60 * 60 * 1000;

let db;
beforeEach(() => {
  globalThis.__fakeSupabase = {
    clients: [{ client_id: 'public', client_secret_hash: null }],
    codes: [],
    tokens: [],
    asked: [],
  };
  db = globalThis.__fakeSupabase;
});

const token = (params) =>
  POST(
    new Request('http://localhost/api/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    }),
  );

const bearer = (value) =>
  userForRequest(new Request('http://localhost/api/mcp', { headers: { authorization: `Bearer ${value}` } }));

const noLegacyLookups = () =>
  assert.ok(
    db.asked.every((h) => h.startsWith(CREDENTIAL_PREFIX)),
    `looked a credential up in its legacy form: ${db.asked.join(', ')}`,
  );

test('an access token row forged as sha256 authenticates nobody at /api/mcp', async () => {
  const expires_at = Date.now() + HOUR;
  db.tokens.push({ token_hash: sha256('at_forged'), client_id: 'public', user_id: USER, expires_at });
  db.tokens.push({ token_hash: credentialHash('at_real'), client_id: 'public', user_id: USER, expires_at });

  assert.equal(await bearer('at_forged'), null);
  assert.equal(await bearer('at_real'), USER, 'control: an HMAC row resolves');
  noLegacyLookups();
  assert.equal(db.tokens[0].token_hash, sha256('at_forged'), 'and is not rehashed into a real one');
});

test('a refresh token row forged as sha256 is refused, and nothing is issued', async () => {
  const expires_at = Date.now() - HOUR;
  db.tokens.push({ token_hash: 'x', refresh_hash: sha256('rt_forged'), client_id: 'public', user_id: USER, expires_at });
  db.tokens.push({ token_hash: 'y', refresh_hash: credentialHash('rt_real'), client_id: 'public', user_id: USER, expires_at });

  const forged = await token({ grant_type: 'refresh_token', client_id: 'public', refresh_token: 'rt_forged' });
  assert.equal(forged.status, 400);
  assert.equal((await forged.json()).error, 'invalid_grant');
  assert.equal(db.tokens[0].refresh_hash, sha256('rt_forged'), 'the forged row was not rotated');

  const real = await token({ grant_type: 'refresh_token', client_id: 'public', refresh_token: 'rt_real' });
  assert.equal(real.status, 200, 'control: an HMAC refresh token rotates');
  noLegacyLookups();
});

test('an authorization code row forged as sha256 is refused, and nothing is issued', async () => {
  const code = (hash) => ({
    code_hash: hash,
    client_id: 'public',
    user_id: USER,
    redirect_uri: REDIRECT,
    code_challenge: CHALLENGE,
    redeemed: false,
  });
  db.codes.push(code(sha256('code_forged')), code(credentialHash('code_real')));
  const exchange = (c) =>
    token({ grant_type: 'authorization_code', client_id: 'public', code: c, code_verifier: VERIFIER, redirect_uri: REDIRECT });

  const forged = await exchange('code_forged');
  assert.equal(forged.status, 400);
  assert.equal((await forged.json()).error, 'invalid_grant');
  assert.equal(db.codes[0].redeemed, false);
  assert.equal(db.tokens.length, 0);

  const real = await exchange('code_real');
  assert.equal(real.status, 200, 'control: an HMAC code is exchanged');
  noLegacyLookups();
});

test('a client secret stored as sha256 is still accepted, and rehashed', async () => {
  db.clients.push({ client_id: 'confidential', client_secret_hash: sha256('cs_secret') });
  const asClient = (secret) =>
    token({ grant_type: 'refresh_token', client_id: 'confidential', client_secret: secret, refresh_token: 'rt_none' });

  assert.equal((await asClient('cs_wrong')).status, 401);
  // Past client authentication, the unknown refresh token is what refuses it.
  const res = await asClient('cs_secret');
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_grant');
  assert.equal(db.clients[1].client_secret_hash, credentialHash('cs_secret'));
});
