import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { isSealed, keyRing, open, seal, where } from '../apps/web/src/lib/sealed.ts';

/**
 * Phase 1 of 0024 A against a real Postgres: values stored the old way, by the
 * functions that take the key, still open through the new path and are
 * resealed in place; sealed values round-trip through the byte-storing
 * functions; and a sealed value copied into another user's row does not open.
 * Every hosted connection in production is in the old form when this ships,
 * so the first test is the one that keeps everyone connected.
 *
 * Needs `psql` and `ARTIST_MCP_TEST_DATABASE_URL`, like db-privileges.test.mjs.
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
const KEY = 'legacy-master-key';
const ring = keyRing(undefined, KEY);

const database = `artist_sealed_${process.pid}`;
let url;

const psql = (target, args) => {
  const res = spawnSync('psql', [target, '-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', ...args], {
    encoding: 'utf8',
  });
  if (res.error) throw res.error;
  return { ok: res.status === 0, out: res.stdout.trim(), err: res.stderr.trim() };
};
const sql = (q) => {
  const res = psql(url, ['-c', q]);
  assert.ok(res.ok, res.err);
  return res.out;
};
const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;
const b64 = (buf) => buf.toString('base64');

before(() => {
  if (skip) return;
  const created = psql(BASE, ['-c', `create database ${database}`]);
  assert.ok(created.ok, created.err);
  const target = new URL(BASE);
  target.pathname = `/${database}`;
  url = target.toString();
  for (const file of [stub, ...migrations]) {
    const res = psql(url, ['-f', file]);
    assert.ok(res.ok, `${file}: ${res.err}`);
  }
  sql(`insert into auth.users values ('${A}', 'a@example.test'), ('${B}', 'b@example.test')`);
});

after(() => {
  if (skip) return;
  psql(BASE, ['-c', `drop database if exists ${database} with (force)`]);
});

const stored = (user, provider) => {
  const out = sql(
    `select coalesce(refresh_token, '') || '|' || coalesce(access_token, '') ` +
      `from public.connection_stored('${user}', '${provider}')`,
  );
  if (out === '') return null;
  const [refresh, access] = out.split('|');
  return { refresh, access: access === '' ? null : access };
};

test('a connection stored the old way opens, and is resealed only while unchanged', { skip }, () => {
  sql(`select public.set_connection('${A}', 'rt-legacy', ${lit(KEY)}, 'microsoft')`);
  sql(
    `select public.store_refreshed_tokens('${A}', ${lit(KEY)}, 'at-legacy', ` +
      `now() + interval '1 hour', null, 'microsoft')`,
  );

  const row = stored(A, 'microsoft');
  assert.equal(isSealed(Buffer.from(row.refresh, 'base64')), false, 'stored the old way');
  assert.equal(sql(`select public.legacy_open(${lit(row.refresh)}, ${lit(KEY)})`), 'rt-legacy');
  assert.equal(sql(`select public.legacy_open(${lit(row.access)}, ${lit(KEY)})`), 'at-legacy');

  const aad = where.connection('refresh_token', A, 'microsoft');
  const resealed = b64(seal('rt-legacy', aad, ring));
  assert.equal(
    sql(`select public.reseal_connection('${A}', 'microsoft', ${lit(row.refresh)}, ${lit(resealed)})`),
    't',
  );
  // Read again by a request that still holds the old value: refused, so a
  // rotation in between is never overwritten.
  assert.equal(
    sql(`select public.reseal_connection('${A}', 'microsoft', ${lit(row.refresh)}, ${lit(resealed)})`),
    'f',
  );
  assert.equal(open(Buffer.from(stored(A, 'microsoft').refresh, 'base64'), aad, ring), 'rt-legacy');
});

test('sealed tokens round-trip, a refresh keeps an unrotated token, a reconnect drops the cache', { skip }, () => {
  const rAad = where.connection('refresh_token', B, 'google');
  const aAad = where.connection('access_token', B, 'google');
  sql(`select public.set_connection_sealed('${B}', 'google', ${lit(b64(seal('rt-b', rAad, ring)))})`);
  assert.equal(stored(B, 'google').access, null);

  sql(
    `select public.store_refreshed_sealed('${B}', 'google', ${lit(b64(seal('at-b', aAad, ring)))}, ` +
      `now() + interval '1 hour', null)`,
  );
  const row = stored(B, 'google');
  assert.equal(open(Buffer.from(row.refresh, 'base64'), rAad, ring), 'rt-b', 'null kept the refresh token');
  assert.equal(open(Buffer.from(row.access, 'base64'), aAad, ring), 'at-b');

  sql(
    `select public.store_refreshed_sealed('${B}', 'google', ${lit(b64(seal('at-b', aAad, ring)))}, ` +
      `now() + interval '1 minute', null)`,
  );
  assert.equal(stored(B, 'google').access, null, 'an access token about to expire is not served');

  sql(`select public.set_connection_sealed('${B}', 'google', ${lit(b64(seal('rt-b2', rAad, ring)))})`);
  assert.equal(stored(B, 'google').access, null, 'a reconnect drops the old access token');
});

test("a sealed token copied into another user's row does not open there", { skip }, () => {
  sql(
    `select public.set_connection_sealed('${B}', 'microsoft', ` +
      `${lit(b64(seal('rt-of-b', where.connection('refresh_token', B, 'microsoft'), ring)))})`,
  );
  // The service role can copy bytes between rows; that is all it can do.
  sql(
    `update public.connections set refresh_token = ` +
      `(select refresh_token from public.connections where user_id = '${B}' and provider = 'microsoft') ` +
      `where user_id = '${A}' and provider = 'microsoft'`,
  );
  const copied = Buffer.from(stored(A, 'microsoft').refresh, 'base64');
  assert.throws(() => open(copied, where.connection('refresh_token', A, 'microsoft'), ring));
});

test('a task page stored the old way opens and reseals; sealed pages store and read back', { skip }, () => {
  sql(`
    insert into public.task_view_users (user_id) values ('${A}');
    insert into public.task_view_notebooks (user_id, notebook) values ('${A}', 'Saison');
    insert into public.task_view_pages (user_id, page_id, notebook, section, title, read_at, tasks)
    values ('${A}', 'p1', 'Saison', 'S', 'CL Aufgaben', now(),
            extensions.pgp_sym_encrypt('{"tasks":[],"delegated":[]}', ${lit(KEY)}));
  `);
  const page = JSON.parse(sql(`select public.task_view_stored_for('${A}')`)).pages[0];
  assert.equal(isSealed(Buffer.from(page.tasks, 'base64')), false);
  assert.deepEqual(JSON.parse(sql(`select public.legacy_open(${lit(page.tasks)}, ${lit(KEY)})`)), {
    tasks: [],
    delegated: [],
  });

  const aad = where.taskPage(A, 'p1');
  const resealed = b64(seal('{"tasks":[],"delegated":[]}', aad, ring));
  assert.equal(sql(`select public.reseal_task_page('${A}', 'p1', ${lit(page.tasks)}, ${lit(resealed)})`), 't');

  const ticked = b64(seal('{"tasks":[{"text":"Hotel"}],"delegated":[]}', aad, ring));
  assert.equal(sql(`select public.store_task_page_sealed('${A}', 'p1', ${lit(ticked)})`), '1');
  assert.equal(sql(`select public.store_task_page_sealed('${A}', 'p1', null)`), '0', 'a failed read stores nothing');
  const back = JSON.parse(sql(`select public.task_view_stored_for('${A}')`)).pages[0];
  assert.deepEqual(JSON.parse(open(Buffer.from(back.tasks, 'base64'), aad, ring)), {
    tasks: [{ text: 'Hotel' }],
    delegated: [],
  });
});

test('a refresh stores pages read as sealed, and a failed read as its error', { skip }, () => {
  const started = sql(`
    update public.task_view_users set refresh_started_at = now() where user_id = '${A}'
    returning refresh_started_at`);
  sql(`
    update public.task_view_notebooks
       set stored_for = '${started}',
           pending = '[{"page_id":"p2","section":"S2","title":"CL Aufgaben"},
                       {"page_id":"p3","section":"S3","title":"CL Aufgaben"}]'::jsonb
     where user_id = '${A}' and notebook = 'Saison'`);
  const sealed = b64(seal('{"tasks":[],"delegated":[]}', where.taskPage(A, 'p2'), ring));
  const pages = JSON.stringify([
    { page_id: 'p2', sealed },
    { page_id: 'p3', error: 'Graph timed out' },
    { page_id: 'not-listed', sealed },
  ]);
  assert.equal(
    sql(`select public.store_task_pages_sealed('${A}', '${started}', 'Saison', ${lit(pages)}::jsonb)`),
    '2',
    'only the pages the listing chose',
  );
  const back = JSON.parse(sql(`select public.task_view_stored_for('${A}')`)).pages;
  const p2 = back.find((p) => p.page_id === 'p2');
  const p3 = back.find((p) => p.page_id === 'p3');
  assert.equal(open(Buffer.from(p2.tasks, 'base64'), where.taskPage(A, 'p2'), ring), '{"tasks":[],"delegated":[]}');
  assert.equal(p3.tasks, null);
  assert.equal(p3.error, 'Graph timed out');
  assert.equal(back.some((p) => p.page_id === 'not-listed'), false);
});

test('only the service role may call the new functions', { skip }, () => {
  const names = [
    'connection_stored', 'set_connection_sealed', 'store_refreshed_sealed', 'reseal_connection',
    'task_view_stored_for', 'store_task_pages_sealed', 'store_task_page_sealed', 'reseal_task_page',
    'legacy_open',
  ];
  for (const name of names) {
    const out = sql(`
      select string_agg(r || '=' || has_function_privilege(r, p.oid, 'execute'), ',' order by r)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
           unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'public' and p.proname = '${name}'`);
    assert.equal(out, 'anon=false,authenticated=false,service_role=true', name);
  }
});
