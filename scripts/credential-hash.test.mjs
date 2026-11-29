import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import {
  CREDENTIAL_PREFIX,
  LEGACY_CREDENTIALS_UNTIL,
  credentialHash,
  legacyAccepted,
  legacyHash,
} from '../apps/web/src/lib/credential-hash.ts';

test('a credential is stored as a prefixed HMAC, stable for one key', () => {
  const stored = credentialHash('at_secret', 'master-key');
  assert.ok(stored.startsWith(CREDENTIAL_PREFIX));
  assert.match(stored, /^h1:[0-9a-f]{64}$/);
  assert.equal(credentialHash('at_secret', 'master-key'), stored);
});

/**
 * The property the whole change is for: without the master key, a value
 * cannot be turned into something the app will match. A bare sha256, which is
 * what anyone with only the service-role key could compute, is not it.
 */
test('the stored form cannot be computed without the master key', () => {
  const stored = credentialHash('at_secret', 'master-key');
  assert.notEqual(credentialHash('at_secret', 'another-key'), stored);
  assert.notEqual(legacyHash('at_secret'), stored);
  assert.notEqual(CREDENTIAL_PREFIX + legacyHash('at_secret'), stored);
});

test('no master key is a refusal, not an unkeyed hash', () => {
  assert.throws(() => credentialHash('at_secret', ''), /TOKEN_ENCRYPTION_KEY/);
  assert.throws(() => credentialHash('at_secret', undefined), /TOKEN_ENCRYPTION_KEY/);
});

test('the legacy form is the sha256 credentials were stored in before', () => {
  assert.equal(legacyHash('at_secret'), createHash('sha256').update('at_secret').digest('hex'));
});

test('legacy credentials are accepted until the cutoff, then refused', () => {
  const cutoff = Date.parse(LEGACY_CREDENTIALS_UNTIL);
  assert.equal(legacyAccepted(cutoff - 1), true);
  assert.equal(legacyAccepted(cutoff), false);
  assert.equal(legacyAccepted(cutoff + 1), false);
  assert.equal(legacyAccepted(Date.parse('2026-12-01T00:00:00Z'), '2026-11-30T00:00:00Z'), false);
  assert.equal(legacyAccepted(Date.now(), 'not a date'), false, 'a broken override refuses');
});
