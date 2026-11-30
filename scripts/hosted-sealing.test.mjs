import assert from 'node:assert/strict';
import { register } from 'node:module';
import { beforeEach, test } from 'node:test';

/**
 * The hosted code around sealing (0024 A and C), against an in-memory database
 * (`fixtures/fake-supabase-admin.mjs`): what `hostedAudit` seals,
 * `hostedWriteLog` opens, with and without a write id; and what `hostedTokens`
 * serves from a sealed connection. A mismatch between how a value is
 * bound when written and when read would make every undo refuse, and one in
 * how a token is bound would make every connection refresh or fail; these are
 * what catch it.
 */

register('./fixtures/web-modules.mjs', { parentURL: import.meta.url, data: { stubOAuth: true } });
Object.assign(process.env, {
  TOKEN_ENCRYPTION_KEY: 'test-master-key',
  ARTIST_MCP_WEB_MS_CLIENT_ID: 'id',
  ARTIST_MCP_WEB_MS_CLIENT_SECRET: 'secret',
  ARTIST_MCP_WEB_GOOGLE_CLIENT_ID: 'id',
  ARTIST_MCP_WEB_GOOGLE_CLIENT_SECRET: 'secret',
});

const { hostedAudit, hostedWriteLog } = await import('../apps/web/src/lib/write-audit.ts');
const { hostedTokens } = await import('../apps/web/src/lib/hosted-tokens.ts');
const { isSealedText, open, seal, where } = await import('../apps/web/src/lib/sealed.ts');

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const sealedFor = (plaintext, column, provider) =>
  seal(plaintext, where.connection(column, A, provider)).toString('base64');

let db;
beforeEach(() => {
  globalThis.__fakeSupabase = { clients: [], codes: [], tokens: [], asked: [] };
  globalThis.__fakeExchange = { seen: [], reply: { access_token: 'at-new', expires_in: 3600 } };
  db = globalThis.__fakeSupabase;
  db.connections = [];
  db.audit = [];
});

test('what the write log records sealed, it reads back as written', async () => {
  const audit = hostedAudit(A);
  const write_id = '8a6e0a52-1111-4222-8333-944455556666';
  const edit = { operation: 'edit_onenote_page', target: 'page:1', summary: 'Replaced a line', pre_image: '<p>before</p>', wrote: '<p>after</p>', write_id };
  await audit({ ...edit, status: 'pending' });
  await audit({ ...edit, status: 'done' });
  await audit({ operation: 'create_calendar_event', target: 'cal:1', summary: 'Probe at 10:00' });
  // A plaintext row, as the service role could insert without the key.
  db.audit.unshift({ at: '2026-11-01T00:00:00Z', user_id: A, operation: 'edit_onenote_page', summary: 'old', target: 'page:0', source_page: null, pre_image: '<p>old</p>', write_id: null, status: null, wrote: null });

  for (const row of db.audit.slice(1)) {
    assert.ok(isSealedText(row.summary), 'summary is stored sealed');
    if (row.pre_image !== null) assert.ok(isSealedText(row.pre_image));
  }

  const log = await hostedWriteLog(A)();
  assert.deepEqual(
    log.map((r) => [r.summary, r.pre_image, r.wrote, r.status ?? null]),
    [
      ['Probe at 10:00', null, null, null],
      ['Replaced a line', '<p>before</p>', '<p>after</p>', 'done'],
      ['Replaced a line', '<p>before</p>', '<p>after</p>', 'pending'],
      ['(could not be opened)', null, null, null],
    ],
  );
  assert.equal((await hostedWriteLog(A)({ writeId: write_id })).length, 2);
});

test("a write-log value moved to another row reads as null, and the others still read", async () => {
  const audit = hostedAudit(A);
  await audit({ operation: 'edit_onenote_page', target: 'page:1', summary: 'one', pre_image: '<p>1</p>', write_id: 'w-1', status: 'done' });
  await audit({ operation: 'edit_onenote_page', target: 'page:2', summary: 'two', pre_image: '<p>2</p>', write_id: 'w-2', status: 'done' });
  db.audit[1].pre_image = db.audit[0].pre_image;

  const log = await hostedWriteLog(A)();
  assert.equal(log[0].pre_image, null, 'an undo matching against it refuses');
  assert.equal(log[1].pre_image, '<p>1</p>');
});

test('a sealed connection: the cached access token is served, then a refresh seals both', async () => {
  db.connections.push({
    user_id: A,
    provider: 'google',
    refresh_token: sealedFor('rt-google', 'refresh_token', 'google'),
    access_token: sealedFor('at-cached', 'access_token', 'google'),
  });
  assert.equal(await hostedTokens(A)('google'), 'at-cached');
  assert.deepEqual(globalThis.__fakeExchange.seen, [], 'no exchange while the cache holds');

  db.connections[0].access_token = null;
  assert.equal(await hostedTokens(A)('google'), 'at-new');
  assert.deepEqual(globalThis.__fakeExchange.seen, ['rt-google']);
  const row = db.connections[0];
  assert.equal(open(Buffer.from(row.access_token, 'base64'), where.connection('access_token', A, 'google')), 'at-new');
  assert.equal(open(Buffer.from(row.refresh_token, 'base64'), where.connection('refresh_token', A, 'google')), 'rt-google');
});

test('a token in any other form, or sealed for another row, is refused without an exchange', async () => {
  const pgp = Buffer.from([0xc3, 0x0d, 0x04, 0x07, 0x03, 0x02]).toString('base64');
  for (const refresh_token of [pgp, sealedFor('rt-other', 'refresh_token', 'microsoft')]) {
    db.connections = [{ user_id: A, provider: 'google', refresh_token, access_token: null }];
    await assert.rejects(hostedTokens(A)('google'));
    assert.deepEqual(globalThis.__fakeExchange.seen, []);
    assert.equal(db.connections[0].locked, false, 'the lease is released');
  }
});

test('a rotated refresh token is stored sealed, replacing the old one', async () => {
  db.connections.push({ user_id: A, provider: 'microsoft', refresh_token: sealedFor('rt-ms', 'refresh_token', 'microsoft'), access_token: null });
  globalThis.__fakeExchange.reply = { access_token: 'at-ms', refresh_token: 'rt-ms-2', expires_in: 3600 };
  assert.equal(await hostedTokens(A)('microsoft'), 'at-ms');
  const row = db.connections[0];
  assert.equal(open(Buffer.from(row.refresh_token, 'base64'), where.connection('refresh_token', A, 'microsoft')), 'rt-ms-2');
  assert.equal(row.locked, false, 'the lease is released');
});
