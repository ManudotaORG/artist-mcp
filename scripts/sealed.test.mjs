import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isSealed,
  isSealedText,
  keyRing,
  open,
  openText,
  seal,
  sealText,
  sealedKeyId,
  where,
} from '../apps/web/src/lib/sealed.ts';

/**
 * Sealing in Node (0024 A). What it is for: a value opens only under the key
 * ring and only in the row it was sealed for, so a ciphertext copied from one
 * user's row into another's fails instead of handing over the first user's
 * token (reproduction 2 in 0024).
 */

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const ring = keyRing(undefined, 'master-key');

test('a sealed value opens where it was sealed for', () => {
  const aad = where.connection('refresh_token', A, 'microsoft');
  const sealed = seal('rt_secret', aad, ring);
  assert.ok(isSealed(sealed));
  assert.equal(open(sealed, aad, ring), 'rt_secret');
  assert.notEqual(seal('rt_secret', aad, ring).toString('hex'), sealed.toString('hex'), 'a fresh IV each time');
});

test('a value copied into another row does not open', () => {
  const sealed = seal('rt_of_b', where.connection('refresh_token', B, 'microsoft'), ring);
  for (const elsewhere of [
    where.connection('refresh_token', A, 'microsoft'),
    where.connection('refresh_token', B, 'google'),
    where.connection('access_token', B, 'microsoft'),
    where.taskPage(B, 'page-1'),
  ]) {
    assert.throws(() => open(sealed, elsewhere, ring));
  }
});

test('a write-log value is bound to its column and to what stays plaintext beside it', () => {
  const row = { write_id: 'w1', status: 'done', operation: 'edit_onenote_page', target: 'page:1' };
  const sealed = sealText('<p>before</p>', where.writeAudit('pre_image', A, row), ring);
  assert.ok(isSealedText(sealed));
  assert.equal(openText(sealed, where.writeAudit('pre_image', A, row), ring), '<p>before</p>');
  assert.throws(() => openText(sealed, where.writeAudit('wrote', A, row), ring));
  assert.throws(() => openText(sealed, where.writeAudit('pre_image', B, row), ring));
  assert.throws(() => openText(sealed, where.writeAudit('pre_image', A, { ...row, write_id: 'w2' }), ring));
  assert.throws(() => openText(sealed, where.writeAudit('pre_image', A, { ...row, target: 'page:2' }), ring));
  // A row with no write id binds the same way whether the id reads back as
  // absent or as null.
  const old = { operation: 'create_onenote_page', target: 'page:3' };
  const s2 = sealText('x', where.writeAudit('summary', A, old), ring);
  assert.equal(openText(s2, where.writeAudit('summary', A, { ...old, write_id: null, status: null }), ring), 'x');
});

test('an altered byte, or the wrong key, does not open', () => {
  const aad = where.taskPage(A, 'page-1');
  const sealed = seal('{"tasks":[]}', aad, ring);
  for (const at of [12, sealed.length - 1]) {
    const altered = Buffer.from(sealed);
    altered[at] ^= 1;
    assert.throws(() => open(altered, aad, ring));
  }
  assert.throws(() => open(sealed, aad, keyRing(undefined, 'another-key')));
  assert.throws(() => open(sealed.subarray(0, 20), aad, ring), /truncated/);
});

test('a legacy pgp message is told apart from a sealed value', () => {
  assert.equal(isSealed(Buffer.from([0xc3, 0x0d, 0x04, 0x07])), false);
  assert.equal(isSealed(Buffer.from([0x8c, 0x0d, 0x04, 0x07])), false);
  assert.equal(isSealedText('a summary someone wrote'), false);
  assert.throws(() => open(Buffer.from([0xc3, 1, 2]), 'x', ring), /Not a sealed value/);
});

test('the ring: TOKEN_ENCRYPTION_KEY alone is key k0, and rotation keeps old values open', () => {
  const aad = where.connection('refresh_token', A, 'google');
  const before = seal('rt', aad, keyRing(undefined, 'master-key'));
  assert.equal(sealedKeyId(before), 'k0');

  const rotated = keyRing('k1:new-secret,k0:master-key', 'master-key');
  assert.equal(open(before, aad, rotated), 'rt', 'k0 still opens');
  const after = seal('rt', aad, rotated);
  assert.equal(sealedKeyId(after), 'k1', 'and k1 seals');
  assert.throws(() => open(after, aad, keyRing(undefined, 'master-key')), /key k1/);
});

test('a master key with commas or colons is taken whole, not parsed as a ring', () => {
  const aad = where.taskPage(A, 'p');
  const odd = keyRing(undefined, 'pass,phrase:with,odd:characters');
  assert.equal(sealedKeyId(seal('x', aad, odd)), 'k0');
  assert.equal(open(seal('x', aad, odd), aad, odd), 'x');
  // Only the part before the first comma would survive a parse; it must not
  // be the key in use.
  assert.throws(() => open(seal('x', aad, odd), aad, keyRing(undefined, 'pass')));
});

test('a malformed ring or no key is a refusal', () => {
  assert.throws(() => keyRing('', ''), /TOKEN_ENCRYPTION_KEY/);
  assert.throws(() => keyRing('no-colon', 'x'), /malformed/);
  assert.throws(() => keyRing('k1:a,k1:b', 'x'), /malformed/);
  assert.throws(() => keyRing(':secret', 'x'), /malformed/);
});
