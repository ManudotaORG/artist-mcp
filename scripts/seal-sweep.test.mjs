import assert from 'node:assert/strict';
import test from 'node:test';

import { count, sweep } from './seal-sweep.mjs';
import { isSealed, isSealedText, open, openText, seal, where } from '../apps/web/src/lib/sealed.ts';

/**
 * The phase-2 sweep (0024) against an in-memory database that stores bytea the
 * way PostgREST returns it (`\x` and hex). A "legacy" value is `pgp:` and the
 * plaintext, which only the fake `legacy_open` opens. What matters: everything
 * ends sealed for the row it is in, nothing it says changes, and a value that
 * changed between the read and the reseal is left to whoever changed it.
 */

process.env.TOKEN_ENCRYPTION_KEY = 'sweep-master';
const KEY = 'sweep-master';
const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';

const hex = (buf) => `\\x${buf.toString('hex')}`;
const unhex = (v) => Buffer.from(v.replace(/^\\x/, ''), 'hex');
const legacy = (s) => hex(Buffer.from(`pgp:${s}`));

const fakeDb = (tables, { onReseal } = {}) => {
  const rpcs = {
    legacy_open: ({ p_value, p_key }) => {
      const text = Buffer.from(p_value, 'base64').toString('utf8');
      if (p_key !== KEY || !text.startsWith('pgp:')) return { data: null, error: { message: 'Wrong key or corrupt data' } };
      return { data: text.slice(4), error: null };
    },
    reseal_connection: (p) => {
      onReseal?.(tables);
      const c = tables.connections.find((r) => r.user_id === p.p_user_id && r.provider === p.p_provider);
      if (!c || !unhex(c.refresh_token).equals(Buffer.from(p.p_expected, 'base64'))) return { data: false, error: null };
      c.refresh_token = hex(Buffer.from(p.p_refresh_token, 'base64'));
      return { data: true, error: null };
    },
    reseal_task_page: (p) => {
      const t = tables.task_view_pages.find((r) => r.user_id === p.p_user_id && r.page_id === p.p_page_id);
      if (!t || !unhex(t.tasks).equals(Buffer.from(p.p_expected, 'base64'))) return { data: false, error: null };
      t.tasks = hex(Buffer.from(p.p_tasks, 'base64'));
      return { data: true, error: null };
    },
  };
  return {
    rpc: async (name, params) => rpcs[name](params),
    from: (name) => ({
      select: () => {
        const q = { order: () => q, range: async (a, b) => ({ data: tables[name].slice(a, b + 1).map((r) => ({ ...r })), error: null }) };
        return q;
      },
      update: (values) => {
        const filters = [];
        const q = {
          eq: (col, val) => {
            filters.push([col, val]);
            return q;
          },
          then: (resolve) => {
            for (const r of tables[name]) if (filters.every(([c, v]) => r[c] === v)) Object.assign(r, values);
            resolve({ data: null, error: null });
          },
        };
        return q;
      },
    }),
  };
};

const seeded = () => ({
  connections: [
    { user_id: A, provider: 'microsoft', refresh_token: hex(seal('rt-a', where.connection('refresh_token', A, 'microsoft'))), access_token: null },
    { user_id: B, provider: 'google', refresh_token: legacy('rt-b'), access_token: legacy('at-b'), access_token_expires_at: '2026-12-01T00:00:00Z' },
  ],
  task_view_pages: [{ user_id: B, page_id: 'p1', tasks: legacy('{"tasks":[]}') }, { user_id: B, page_id: 'p2', tasks: null }],
  write_audit: [
    { id: '1', user_id: A, operation: 'edit_onenote_page', target: 'page:1', write_id: 'w1', status: 'done', summary: 'Replaced', pre_image: '<p>a</p>', wrote: '<p>b</p>' },
    { id: '2', user_id: B, operation: 'create_onenote_page', target: 'page:2', write_id: null, status: null, summary: 'Created', pre_image: null, wrote: null },
  ],
  oauth_tokens: [{ token_hash: 'h1:x', refresh_hash: 'h1:y' }],
  oauth_codes: [],
});

test('everything in the old form ends sealed for its own row, saying the same', async () => {
  const tables = seeded();
  const db = fakeDb(tables);
  assert.deepEqual(await count(db), { refreshTokens: 1, accessTokens: 1, taskPages: 1, writeLogRows: 2, oauthCredentials: 0 });

  const done = await sweep(db, KEY);
  assert.deepEqual(done, { refreshTokens: 1, accessTokensDropped: 1, taskPages: 1, writeLogRows: 2, skippedChanged: 0 });
  assert.deepEqual(await count(db), { refreshTokens: 0, accessTokens: 0, taskPages: 0, writeLogRows: 0, oauthCredentials: 0 });

  const b = tables.connections[1];
  assert.equal(open(unhex(b.refresh_token), where.connection('refresh_token', B, 'google')), 'rt-b');
  assert.equal(b.access_token, null, 'the old access token is dropped, not resealed');
  assert.equal(open(unhex(tables.task_view_pages[0].tasks), where.taskPage(B, 'p1')), '{"tasks":[]}');
  assert.equal(tables.task_view_pages[1].tasks, null);

  const [edit, create] = tables.write_audit;
  for (const column of ['summary', 'pre_image', 'wrote']) assert.ok(isSealedText(edit[column]), column);
  assert.equal(openText(edit.pre_image, where.writeAudit('pre_image', A, edit)), '<p>a</p>');
  assert.equal(openText(create.summary, where.writeAudit('summary', B, { ...create, write_id: undefined })), 'Created');
  assert.equal(create.pre_image, null, 'a null stays null');

  // A value already sealed is left exactly as it was.
  assert.ok(isSealed(unhex(tables.connections[0].refresh_token)));
  assert.deepEqual(await sweep(db, KEY), { refreshTokens: 0, accessTokensDropped: 0, taskPages: 0, writeLogRows: 0, skippedChanged: 0 });
});

test('a refresh token rotated between the read and the reseal is left to the refresh', async () => {
  const tables = seeded();
  const rotated = hex(seal('rt-b-2', where.connection('refresh_token', B, 'google')));
  const db = fakeDb(tables, {
    onReseal: (t) => {
      t.connections[1].refresh_token = rotated;
    },
  });
  const done = await sweep(db, KEY);
  assert.equal(done.skippedChanged, 1);
  assert.equal(tables.connections[1].refresh_token, rotated);
});

test('the wrong key stops the sweep before it changes a connection', async () => {
  const tables = seeded();
  await assert.rejects(sweep(fakeDb(tables), 'not-the-key'), /legacy_open/);
  assert.equal(tables.connections[1].refresh_token, legacy('rt-b'));
});

test('an OAuth credential not stored as an HMAC is counted', async () => {
  const tables = { ...seeded(), oauth_tokens: [{ token_hash: 'abc', refresh_hash: 'h1:y' }], oauth_codes: [{ code_hash: 'def' }] };
  assert.equal((await count(fakeDb(tables))).oauthCredentials, 2);
});
