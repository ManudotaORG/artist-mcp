import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * What the database enforces, asked of a real Postgres rather than read from the
 * migrations' text.
 *
 * Reading migrations cannot show the privileges they leave in effect: a policy
 * from an earlier migration, or a default privilege Supabase grants that no
 * migration mentions. Here every migration is applied to a fresh database, on a stub of the
 * Supabase roles and default privileges (`fixtures/supabase-stub.sql`), and the
 * tables and functions are asked what `anon` and `authenticated` can actually do.
 *
 * Needs `psql` and a Postgres to create a throwaway database in:
 *
 *   ARTIST_MCP_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres \
 *     node --test scripts/db-privileges.test.mjs
 *
 * Skipped without that variable, so `pnpm test` still runs anywhere; the
 * `Database privileges` CI job sets it, so it never skips on a pull request.
 */

const BASE = process.env.ARTIST_MCP_TEST_DATABASE_URL;
const skip = BASE ? false : 'ARTIST_MCP_TEST_DATABASE_URL is not set';

const root = new URL('../', import.meta.url);
const migrations = readdirSync(new URL('supabase/migrations/', root))
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => fileURLToPath(new URL(`supabase/migrations/${f}`, root)));
const stub = fileURLToPath(new URL('scripts/fixtures/supabase-stub.sql', root));

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';

const database = `artist_privileges_${process.pid}`;
let url;

const psql = (target, args, input) => {
  const res = spawnSync('psql', [target, '-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', ...args], {
    input,
    encoding: 'utf8',
  });
  if (res.error) throw res.error;
  return { ok: res.status === 0, out: res.stdout.trim(), err: res.stderr.trim() };
};

/** Run as the service role would: a superuser, bypassing RLS. */
const admin = (sql) => {
  const res = psql(url, ['-f', '-'], sql);
  assert.ok(res.ok, res.err);
  return res.out;
};

/**
 * Run one statement as PostgREST would for a request: a transaction, the
 * request's role, and the JWT's claims. Rolled back unless `commit` is set, so
 * one probe never changes what the next one sees.
 */
const as = (role, uid, sql, { commit = false } = {}) =>
  psql(
    url,
    ['-f', '-'],
    [
      'begin;',
      `set local role ${role};`,
      uid ? `set local "request.jwt.claims" = '{"sub":"${uid}","role":"${role}"}';` : '',
      sql.trim().replace(/;?$/, ';'),
      commit ? 'commit;' : 'rollback;',
    ].join('\n'),
  );

const refused = (res) => {
  assert.equal(res.ok, false, `expected a refusal, got: ${res.out}`);
  assert.match(res.err, /permission denied|row-level security/);
};

const seedLegacyGrants = () =>
  admin(`
    insert into auth.users values ('${A}', 'a@example.test'), ('${B}', 'b@example.test');
    insert into public.oauth_clients (client_id, client_name, redirect_uris) values
      ('client-chatgpt', 'ChatGPT', array['https://chatgpt.com/connector_platform_oauth_redirect']),
      ('client-claude', 'Claude', array['https://claude.ai/api/mcp/auth_callback']);
    insert into public.oauth_tokens
      (token_hash, refresh_hash, client_id, user_id, scope, expires_at, created_at) values
      ('at-a-legacy', 'rt-a-legacy', 'client-chatgpt', '${A}', 'mcp', now() + interval '1 hour', now() - interval '80 days'),
      ('at-b-legacy', 'rt-b-legacy', 'client-claude', '${B}', 'mcp', now() + interval '1 hour', now() - interval '80 days');
  `);

/** One refresh through the function the token endpoint calls. */
const rotate = (refresh, client, access, next) =>
  psql(url, ['-f', '-'], `
    select outcome || '|' || coalesce(grant_user_id::text, '')
    from public.rotate_oauth_refresh('${refresh}', '${client}', '${access}', '${next}', now() + interval '1 hour');
  `);

before(() => {
  if (skip) return;
  const target = new URL(BASE);
  const created = psql(BASE, ['-c', `create database ${database}`]);
  assert.ok(created.ok, created.err);
  target.pathname = `/${database}`;
  url = target.toString();

  for (const file of [stub, ...migrations]) {
    const res = psql(url, ['-f', file]);
    assert.ok(res.ok, `${file}: ${res.err}`);
    // Grants that exist before the lifecycle migration, as they do in
    // production: 80 days old, never given a lifetime.
    if (file.endsWith('20260824150000_oauth_server.sql')) seedLegacyGrants();
  }

  admin(`
    select public.set_connection('${A}', 'rt-a-microsoft', 'test-key', 'microsoft');
    select public.set_connection('${A}', 'rt-a-google', 'test-key', 'google');
    select public.set_connection('${B}', 'rt-b-microsoft', 'test-key', 'microsoft');
    insert into public.mcp_keys (user_id, key_hash) values ('${A}', 'hash-a'), ('${B}', 'hash-b');
  `);
});

after(() => {
  if (skip) return;
  psql(BASE, ['-c', `drop database if exists ${database} with (force)`]);
});

/**
 * Everything the browser's roles can do to a table in `public`, through the
 * four commands PostgREST issues: a privilege held, and — where RLS is on — a
 * permissive policy that lets the command through. TRUNCATE, REFERENCES and
 * TRIGGER are left out because no PostgREST request can issue them and the
 * roles cannot log in.
 *
 * The allowed list is the whole of it. A new policy, a new table without RLS, or
 * a grant a migration forgot to revoke shows up here as an addition.
 */
test('the browser roles can do nothing to a table but read their own connections', { skip }, () => {
  const effective = admin(`
    with tables as (
      select c.oid, c.relname, c.relrowsecurity as rls
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
    ),
    probes as (
      select t.*, r.role, p.cmd
      from tables t
      cross join (values ('anon'), ('authenticated')) r(role)
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(cmd)
    )
    select role || ' ' || cmd || ' ' || relname
    from probes
    where (has_table_privilege(role, oid, cmd)
           or (cmd <> 'DELETE' and has_any_column_privilege(role, oid, cmd)))
      and (not rls or exists (
        select 1 from pg_policies pol
        where pol.schemaname = 'public' and pol.tablename = probes.relname
          and pol.permissive = 'PERMISSIVE'
          and pol.cmd in (probes.cmd, 'ALL')
          and (probes.role = any (pol.roles) or 'public' = any (pol.roles))
      ))
    order by 1;
  `);

  assert.deepEqual(effective.split('\n').filter(Boolean), ['authenticated SELECT connections']);
});

test('every table in public has row-level security on', { skip }, () => {
  const off = admin(`
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  `);
  assert.equal(off, '');
});

/**
 * The functions a signed-in user may call, each scoped by auth.uid() to their
 * own rows. Everything else in public takes a user id or the encryption key as
 * an argument and belongs to the service role alone.
 */
const SELF_SERVICE = [
  'disconnect_microsoft',
  'disconnect_provider',
  'forget_my_google_writes',
  'forget_my_onenote_writes',
  'forget_my_task_view',
];

test('anon can execute nothing in public, and authenticated only the self-service functions', { skip }, () => {
  const callable = (role) =>
    admin(`
      select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('${role}', p.oid, 'execute')
      order by 1;
    `)
      .split('\n')
      .filter(Boolean);

  assert.deepEqual(callable('anon'), []);
  assert.deepEqual(callable('authenticated'), SELF_SERVICE);
});

test('a signed-in user cannot mint a key, for themselves or anyone', { skip }, () => {
  refused(as('authenticated', A, `insert into public.mcp_keys (user_id, key_hash) values ('${A}', 'chosen')`));
  refused(as('authenticated', A, `insert into public.mcp_keys (user_id, key_hash) values ('${B}', 'chosen')`));
  refused(as('authenticated', A, `select key_hash from public.mcp_keys`));
});

test('a signed-in user cannot change or read the custody columns of their own connection', { skip }, () => {
  refused(as('authenticated', A, `update public.connections set refresh_lock_until = now() + interval '100 years'`));
  refused(as('authenticated', A, `update public.connections set access_token = '\\x00'`));
  refused(as('authenticated', A, `insert into public.connections (user_id, provider, refresh_token) values ('${A}', 'other', '\\x00')`));
  refused(as('authenticated', A, `delete from public.connections`));
  refused(as('authenticated', A, `select refresh_token from public.connections`));
  refused(as('authenticated', A, `select access_token from public.connections`));
});

test('the dashboard read still works, and sees only the caller\'s providers', { skip }, () => {
  const res = as('authenticated', A, `select provider from public.connections order by provider`);
  assert.ok(res.ok, res.err);
  assert.deepEqual(res.out.split('\n'), ['google', 'microsoft']);

  refused(as('anon', null, `select provider from public.connections`));
});

test('a grant made before the lifecycle migration gets its full lifetime from when it was applied', { skip }, () => {
  const rows = admin(`
    select refresh_hash,
           refresh_expires_at between now() + interval '179 days' and now() + interval '181 days',
           family_id is not null
    from public.oauth_tokens order by refresh_hash;
  `);
  assert.equal(rows, 'rt-a-legacy|t|t\nrt-b-legacy|t|t');
  assert.equal(admin(`select count(distinct family_id) from public.oauth_tokens`), '2');
});

test('a refresh rotates in one step, keeps the grant\'s line and restarts its lifetime', { skip }, () => {
  const family = admin(`select family_id from public.oauth_tokens where refresh_hash = 'rt-a-legacy'`);
  const res = rotate('rt-a-legacy', 'client-chatgpt', 'at-a-1', 'rt-a-1');
  assert.ok(res.ok, res.err);
  assert.equal(res.out, `rotated|${A}`);

  assert.equal(
    admin(`
      select family_id = '${family}',
             refresh_expires_at > now() + interval '179 days'
      from public.oauth_tokens where refresh_hash = 'rt-a-1';
    `),
    't|t',
  );
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-a-legacy'`), '0');
  assert.equal(admin(`select count(*) from public.oauth_refresh_rotated where refresh_hash = 'rt-a-legacy'`), '1');
  assert.equal(admin(`select public.resolve_oauth_token('at-a-1')`), A);
  assert.equal(admin(`select coalesce(public.resolve_oauth_token('at-a-legacy')::text, 'none')`), 'none');
});

/**
 * The bug the review found in the old path: it deleted the old row and then
 * inserted the new one in a second request, so a failed insert lost the grant.
 * A clashing hash stands in for any failure of the insert.
 */
test('a refresh that cannot write its new token leaves the old one working', { skip }, () => {
  const res = rotate('rt-a-1', 'client-chatgpt', 'at-a-2', 'rt-b-legacy');
  assert.equal(res.ok, false);
  assert.match(res.err, /duplicate key/);
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-a-1'`), '1');
  assert.equal(admin(`select count(*) from public.oauth_refresh_rotated where refresh_hash = 'rt-a-1'`), '0');
});

/**
 * A refresh whose response never reached the client: it retries with the token
 * it still has. Refusing that retry, as the first version of this did, lost
 * the grant exactly as before. The child it never received is discarded and a
 * fresh one issued in its place, still in the same family.
 */
test('a retry within two minutes, after a lost response, gets a fresh pair and keeps the grant', { skip }, () => {
  const family = admin(`select family_id from public.oauth_tokens where refresh_hash = 'rt-a-1'`);
  const res = rotate('rt-a-legacy', 'client-chatgpt', 'at-x', 'rt-x');
  assert.ok(res.ok, res.err);
  assert.equal(res.out, `rotated|${A}`);
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-a-1'`), '0');
  assert.equal(
    admin(`select family_id = '${family}', parent_refresh_hash from public.oauth_tokens where refresh_hash = 'rt-x'`),
    't|rt-a-legacy',
  );
  assert.equal(admin(`select public.resolve_oauth_token('at-x')`), A);
});

test('a retry within two minutes, after the client already moved on, is refused and revokes nothing', { skip }, () => {
  assert.equal(rotate('rt-x', 'client-chatgpt', 'at-x2', 'rt-x2').out, `rotated|${A}`);
  const res = rotate('rt-a-legacy', 'client-chatgpt', 'at-x3', 'rt-x3');
  assert.ok(res.ok, res.err);
  assert.equal(res.out, `retried|${A}`);
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-x2'`), '1');
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-x3'`), '0');
});

test('a token presented again after that revokes its whole line, and nobody else\'s', { skip }, () => {
  admin(`update public.oauth_refresh_rotated set rotated_at = now() - interval '10 minutes' where refresh_hash = 'rt-a-legacy'`);
  const res = rotate('rt-a-legacy', 'client-chatgpt', 'at-y', 'rt-y');
  assert.ok(res.ok, res.err);
  assert.equal(res.out, `reused|${A}`);
  assert.equal(admin(`select count(*) from public.oauth_tokens where user_id = '${A}'`), '0');
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-b-legacy'`), '1');
});

test('an unknown token, or another client\'s, is invalid and changes nothing', { skip }, () => {
  assert.equal(rotate('rt-nope', 'client-chatgpt', 'at-z', 'rt-z').out, 'invalid|');
  assert.equal(rotate('rt-b-legacy', 'client-chatgpt', 'at-z', 'rt-z').out, 'invalid|');
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-b-legacy'`), '1');
});

test('a grant unused past its lifetime is refused', { skip }, () => {
  admin(`
    insert into public.oauth_tokens
      (token_hash, refresh_hash, client_id, user_id, scope, expires_at, refresh_expires_at) values
      ('at-a-stale', 'rt-a-stale', 'client-chatgpt', '${A}', 'mcp', now() + interval '1 hour', now() - interval '1 day');
  `);
  assert.equal(rotate('rt-a-stale', 'client-chatgpt', 'at-s', 'rt-s').out, `expired|${A}`);
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash in ('rt-a-stale', 'rt-s')`), '0');
});

/**
 * RFC 6749 §4.1.2: a code presented after it was spent means someone else has
 * a copy, so the grant issued from it is revoked rather than only the second
 * request refused.
 */
test('an authorization code presented again revokes the grant issued from it', { skip }, () => {
  admin(`
    insert into public.oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, expires_at)
    values ('code-a', 'client-claude', '${A}', 'https://claude.ai/api/mcp/auth_callback', 'challenge', 'mcp', now() + interval '5 minutes');
  `);
  const redeem = () => admin(`select count(*) from public.redeem_oauth_code('code-a', 'client-claude')`);

  assert.equal(redeem(), '1');
  admin(`select public.issue_from_code('code-a', 'client-claude', '${A}', 'at-c', 'rt-c', now() + interval '1 hour')`);
  assert.equal(admin(`select public.resolve_oauth_token('at-c')`), A);

  assert.equal(redeem(), '0');
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-c'`), '0');
  assert.equal(admin(`select count(*) from public.oauth_tokens where refresh_hash = 'rt-b-legacy'`), '1');
  assert.equal(admin(`select count(*) from public.redeem_oauth_code('code-unknown', 'client-claude')`), '0');
});

/**
 * The regression the first proposed fix would have shipped. Under RLS a delete
 * the policies do not allow matches no rows and raises nothing, so a disconnect
 * that depends on the caller's own rights can report success and keep every
 * token. This asserts the rows are actually gone, and that nobody else's are.
 */
test('disconnect really deletes: the provider, its task view and write-log rows at once; the key and app grants with the last connection', { skip }, () => {
  const rows = () =>
    admin(`
      select coalesce(string_agg(user_id || ':' || provider, ' ' order by user_id, provider), '')
        from public.connections;
      select coalesce(string_agg(user_id::text, ' ' order by user_id), '') from public.mcp_keys;
    `).split('\n');

  const grants = () =>
    admin(`select coalesce(string_agg(user_id::text, ' ' order by user_id), '') from public.oauth_tokens`);
  admin(`
    insert into public.oauth_tokens (token_hash, refresh_hash, client_id, user_id, scope, expires_at)
    values ('at-a-live', 'rt-a-live', 'client-chatgpt', '${A}', 'mcp', now() + interval '1 hour');
  `);

  // What else each provider's disconnect takes: the task view and the OneNote
  // rows of the write log with Microsoft, the calendar rows with Google.
  admin(`
    insert into public.task_view_users (user_id) values ('${A}'), ('${B}');
    insert into public.write_audit (user_id, operation, summary, target) values
      ('${A}', 'append_row', 'row', 'page-a'), ('${A}', 'create_calendar_event', 'event', 'cal-a'),
      ('${B}', 'append_row', 'row', 'page-b'), ('${B}', 'create_calendar_event', 'event', 'cal-b');
  `);
  const traces = () =>
    admin(`
      select coalesce(string_agg(user_id::text, ' ' order by user_id), '') from public.task_view_users;
      select coalesce(string_agg(user_id || ':' || operation, ' ' order by user_id, operation), '')
        from public.write_audit;
    `).split('\n');

  const first = as('authenticated', A, `select public.disconnect_provider('microsoft')`, { commit: true });
  assert.ok(first.ok, first.err);
  assert.deepEqual(rows(), [`${A}:google ${B}:microsoft`, `${A} ${B}`]);
  assert.deepEqual(traces(), [
    B,
    `${A}:create_calendar_event ${B}:append_row ${B}:create_calendar_event`,
  ]);
  // One disconnect leaves the connector working, as it leaves the key.
  assert.equal(grants(), `${A} ${B}`);

  const last = as('authenticated', A, `select public.disconnect_provider('google')`, { commit: true });
  assert.ok(last.ok, last.err);
  assert.deepEqual(rows(), [`${B}:microsoft`, B]);
  assert.deepEqual(traces(), [B, `${B}:append_row ${B}:create_calendar_event`]);
  // The last takes the connector's access with it, and only this person's.
  assert.equal(grants(), B);
  assert.equal(admin(`select count(*) from public.oauth_refresh_rotated where user_id = '${A}'`), '0');

  refused(as('anon', null, `select public.disconnect_provider('microsoft')`));
});
