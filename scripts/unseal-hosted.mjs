#!/usr/bin/env node
/**
 * Emergency rollback for 0024 A and C, phase 1: write every sealed value back
 * in the form the code before it reads, so reverting that code does not cut
 * anyone off. Not part of any normal flow.
 *
 *   NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… TOKEN_ENCRYPTION_KEY=… \
 *     node scripts/unseal-hosted.mjs            # counts only, changes nothing
 *     node scripts/unseal-hosted.mjs --apply    # writes
 *
 * Order matters: revert the code first, then run this at once. The sealing
 * code reseals what it reads, so unsealing while it still serves requests is
 * undone by the next request. Until this has run, the reverted code fails to
 * read a sealed value (an error, not a loss); the script is safe to run again.
 *
 * - Refresh tokens go back through `set_connection`, which takes the key, as
 *   the old code's writes did. Sealed access tokens are dropped, and the
 *   reverted code refreshes them.
 * - Task pages go back through `store_task_page`.
 * - Write-log values are rewritten in place, as plain text. `write_audit` has
 *   no function that amends a row, deliberately; this is the one exception,
 *   because the old code would otherwise hand an undo the sealed text.
 *
 * Needs `TOKEN_ENCRYPTION_KEYS` too if it was set: every key that sealed
 * something has to be in the ring.
 */

import { createRequire } from 'node:module';

import { isSealed, isSealedText, open, openText, where } from '../apps/web/src/lib/sealed.ts';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');

const apply = process.argv.includes('--apply');
const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
};
const key = need('TOKEN_ENCRYPTION_KEY');
const db = createClient(need('NEXT_PUBLIC_SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** PostgREST returns bytea as `\x` and hex. */
const bytes = (value) => (value === null ? null : Buffer.from(String(value).replace(/^\\x/, ''), 'hex'));
const must = ({ error, data }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};
const counts = { connections: 0, accessTokens: 0, taskPages: 0, writeLogValues: 0 };

const { data: connections, error: cError } = await db
  .from('connections')
  .select('user_id, provider, refresh_token, access_token, access_token_expires_at');
if (cError) throw new Error(`connections: ${cError.message}`);
for (const c of connections) {
  const refresh = bytes(c.refresh_token);
  const access = bytes(c.access_token);
  if (isSealed(refresh)) {
    counts.connections += 1;
    const value = open(refresh, where.connection('refresh_token', c.user_id, c.provider));
    if (apply) {
      must(
        await db.rpc('set_connection', {
          p_user_id: c.user_id,
          p_refresh_token: value,
          p_key: key,
          p_provider: c.provider,
        }),
        'set_connection',
      );
    }
  }
  if (access !== null && isSealed(access)) {
    // Dropped rather than written back: the reverted code refreshes it, and
    // writing it through store_refreshed_tokens would release a lease another
    // request may be holding.
    counts.accessTokens += 1;
    if (apply) {
      must(
        await db
          .from('connections')
          .update({ access_token: null, access_token_expires_at: null })
          .eq('user_id', c.user_id)
          .eq('provider', c.provider),
        'connections',
      );
    }
  }
}

const { data: pages, error: pError } = await db.from('task_view_pages').select('user_id, page_id, tasks');
if (pError) throw new Error(`task_view_pages: ${pError.message}`);
for (const p of pages) {
  const tasks = bytes(p.tasks);
  if (tasks === null || !isSealed(tasks)) continue;
  counts.taskPages += 1;
  const value = JSON.parse(open(tasks, where.taskPage(p.user_id, p.page_id)));
  if (apply) {
    must(
      await db.rpc('store_task_page', {
        p_user_id: p.user_id,
        p_key: key,
        p_page_id: p.page_id,
        p_tasks: value,
      }),
      'store_task_page',
    );
  }
}

const COLUMNS = ['summary', 'pre_image', 'wrote'];
for (let from = 0; ; from += 500) {
  const { data: rows, error } = await db
    .from('write_audit')
    .select('id, user_id, operation, target, write_id, status, summary, pre_image, wrote')
    .order('id')
    .range(from, from + 499);
  if (error) throw new Error(`write_audit: ${error.message}`);
  for (const row of rows) {
    const changed = {};
    for (const column of COLUMNS) {
      const value = row[column];
      if (typeof value !== 'string' || !isSealedText(value)) continue;
      changed[column] = openText(value, where.writeAudit(column, row.user_id, row));
      counts.writeLogValues += 1;
    }
    if (apply && Object.keys(changed).length > 0) {
      must(await db.from('write_audit').update(changed).eq('id', row.id), 'write_audit');
    }
  }
  if (rows.length < 500) break;
}

console.log(`${apply ? 'Unsealed' : 'Would unseal'}:`, counts);
if (!apply) console.log('Nothing was changed. Run with --apply to write.');
