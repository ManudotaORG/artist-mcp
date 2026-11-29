import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// Tripwire: the service-role client reads every hosted user's rows, so it is
// built in one server-only file and a second construction fails here.
test('the service-role client is built in one file and nowhere else', () => {
  const root = new URL('../apps/web/src/', import.meta.url);
  const sources = readdirSync(root, { recursive: true })
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .map((file) => [file.replaceAll('\\', '/'), readFileSync(new URL(file, root), 'utf8')]);

  const readers = sources
    .filter(([, source]) => source.includes('SUPABASE_SERVICE_ROLE_KEY'))
    .map(([file]) => file);
  assert.deepEqual(readers, ['lib/supabase/admin.ts']);

  const admin = sources.find(([file]) => file === 'lib/supabase/admin.ts')[1];
  assert.match(admin, /^import 'server-only';/m, 'the helper must be server-only');
});
