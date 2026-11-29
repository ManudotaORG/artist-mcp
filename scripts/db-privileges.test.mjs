import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * What the database enforces, asked of a real Postgres rather than read from the
 * migrations' text.
 *
 * `hosted-custody.test.mjs` asserts that revokes are written down. It cannot see
 * the privileges they leave in effect: a policy from an earlier migration, or a
 * default privilege Supabase grants that no migration mentions. That is how a
 * signed-in user could mint their own `mcp_keys` row for months with that suite
 * green. Here every migration is applied to a fresh database, on a stub of the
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
  }

  admin(`
    insert into auth.users values ('${A}', 'a@example.test'), ('${B}', 'b@example.test');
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

/**
 * The regression the first proposed fix would have shipped. Under RLS a delete
 * the policies do not allow matches no rows and raises nothing, so a disconnect
 * that depends on the caller's own rights can report success and keep every
 * token. This asserts the rows are actually gone, and that nobody else's are.
 */
test('disconnect really deletes: the provider at once, the key with the last connection', { skip }, () => {
  const rows = () =>
    admin(`
      select coalesce(string_agg(user_id || ':' || provider, ' ' order by user_id, provider), '')
        from public.connections;
      select coalesce(string_agg(user_id::text, ' ' order by user_id), '') from public.mcp_keys;
    `).split('\n');

  const first = as('authenticated', A, `select public.disconnect_provider('microsoft')`, { commit: true });
  assert.ok(first.ok, first.err);
  assert.deepEqual(rows(), [`${A}:google ${B}:microsoft`, `${A} ${B}`]);

  const last = as('authenticated', A, `select public.disconnect_provider('google')`, { commit: true });
  assert.ok(last.ok, last.err);
  assert.deepEqual(rows(), [`${B}:microsoft`, B]);

  refused(as('anon', null, `select public.disconnect_provider('microsoft')`));
});
