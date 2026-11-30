#!/usr/bin/env node
/**
 * Phase 2 of 0024 A and C: seal what read-repair has not reached, so phase 3
 * can drop the functions that take the key. Run once, by a maintainer.
 *
 *   NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… TOKEN_ENCRYPTION_KEY=… \
 *     node scripts/seal-sweep.mjs            # counts only, changes nothing
 *     node scripts/seal-sweep.mjs --apply    # seals, then counts again
 *
 * Only rewrites a value into the form the deployed code already reads:
 * - A refresh token stored the old way is opened through `legacy_open` and
 *   resealed with `reseal_connection`, which replaces it only if it is still
 *   what was read; a refresh in between wins.
 * - An access token stored the old way is dropped. The code ignores it
 *   already, and the next request refreshes.
 * - A task page stored the old way is resealed with `reseal_task_page`, the
 *   same compare-and-swap.
 * - A write-log row recorded before sealing gets its `summary`, `pre_image`
 *   and `wrote` sealed in place. `write_audit` has no function that amends a
 *   row, deliberately; this sweep is the one exception 0024 names, and it
 *   changes only the form of a value, never what it says.
 *
 * It ends by counting what is still in the old form, OAuth credentials
 * included. Phase 3 ships only when every count is zero.
 */

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { isSealed, isSealedText, sealText, seal, where } from '../apps/web/src/lib/sealed.ts';

/** PostgREST returns bytea as `\x` and hex. */
const bytes = (value) =>
  value === null || value === undefined ? null : Buffer.from(String(value).replace(/^\\x/, ''), 'hex');
const must = ({ error, data }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};
const COLUMNS = ['summary', 'pre_image', 'wrote'];
const PAGE = 500;

/** Every row of a table, in pages, ordered so the paging is stable. */
const allRows = async (db, table, columns, order) => {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const data = must(
      await db.from(table).select(columns).order(order[0]).order(order[1] ?? order[0]).range(from, from + PAGE - 1),
      table,
    );
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
};

const legacyOpen = async (db, key, value) =>
  must(await db.rpc('legacy_open', { p_value: value.toString('base64'), p_key: key }), 'legacy_open');

/** What is still in the old form. */
export const count = async (db) => {
  const counts = { refreshTokens: 0, accessTokens: 0, taskPages: 0, writeLogRows: 0, oauthCredentials: 0 };
  for (const c of await allRows(db, 'connections', 'user_id, provider, refresh_token, access_token', ['user_id', 'provider'])) {
    if (!isSealed(bytes(c.refresh_token))) counts.refreshTokens += 1;
    const access = bytes(c.access_token);
    if (access !== null && !isSealed(access)) counts.accessTokens += 1;
  }
  for (const p of await allRows(db, 'task_view_pages', 'user_id, page_id, tasks', ['user_id', 'page_id'])) {
    const tasks = bytes(p.tasks);
    if (tasks !== null && !isSealed(tasks)) counts.taskPages += 1;
  }
  for (const r of await allRows(db, 'write_audit', 'id, summary, pre_image, wrote', ['id'])) {
    if (COLUMNS.some((c) => typeof r[c] === 'string' && !isSealedText(r[c]))) counts.writeLogRows += 1;
  }
  const h1 = (v) => v === null || v === undefined || String(v).startsWith('h1:');
  for (const t of await allRows(db, 'oauth_tokens', 'token_hash, refresh_hash', ['token_hash'])) {
    if (!h1(t.token_hash) || !h1(t.refresh_hash)) counts.oauthCredentials += 1;
  }
  for (const c of await allRows(db, 'oauth_codes', 'code_hash', ['code_hash'])) {
    if (!h1(c.code_hash)) counts.oauthCredentials += 1;
  }
  return counts;
};

/** Seal everything still in the old form. Returns what it changed. */
export const sweep = async (db, key) => {
  const done = { refreshTokens: 0, accessTokensDropped: 0, taskPages: 0, writeLogRows: 0, skippedChanged: 0 };

  for (const c of await allRows(db, 'connections', 'user_id, provider, refresh_token, access_token', ['user_id', 'provider'])) {
    const refresh = bytes(c.refresh_token);
    if (!isSealed(refresh)) {
      const value = await legacyOpen(db, key, refresh);
      const swapped = must(
        await db.rpc('reseal_connection', {
          p_user_id: c.user_id,
          p_provider: c.provider,
          p_expected: refresh.toString('base64'),
          p_refresh_token: seal(value, where.connection('refresh_token', c.user_id, c.provider)).toString('base64'),
        }),
        'reseal_connection',
      );
      if (swapped) done.refreshTokens += 1;
      else done.skippedChanged += 1;
    }
    const access = bytes(c.access_token);
    if (access !== null && !isSealed(access)) {
      must(
        await db
          .from('connections')
          .update({ access_token: null, access_token_expires_at: null })
          .eq('user_id', c.user_id)
          .eq('provider', c.provider),
        'connections',
      );
      done.accessTokensDropped += 1;
    }
  }

  for (const p of await allRows(db, 'task_view_pages', 'user_id, page_id, tasks', ['user_id', 'page_id'])) {
    const tasks = bytes(p.tasks);
    if (tasks === null || isSealed(tasks)) continue;
    const value = await legacyOpen(db, key, tasks);
    const swapped = must(
      await db.rpc('reseal_task_page', {
        p_user_id: p.user_id,
        p_page_id: p.page_id,
        p_expected: tasks.toString('base64'),
        p_tasks: seal(value, where.taskPage(p.user_id, p.page_id)).toString('base64'),
      }),
      'reseal_task_page',
    );
    if (swapped) done.taskPages += 1;
    else done.skippedChanged += 1;
  }

  const audit = await allRows(
    db,
    'write_audit',
    'id, user_id, operation, target, write_id, status, summary, pre_image, wrote',
    ['id'],
  );
  for (const row of audit) {
    const changed = {};
    for (const column of COLUMNS) {
      const value = row[column];
      if (typeof value !== 'string' || isSealedText(value)) continue;
      changed[column] = sealText(value, where.writeAudit(column, row.user_id, row));
    }
    if (Object.keys(changed).length === 0) continue;
    must(await db.from('write_audit').update(changed).eq('id', row.id), 'write_audit');
    done.writeLogRows += 1;
  }

  return done;
};

const main = async () => {
  const need = (name) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set.`);
    return value;
  };
  const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
  const { createClient } = require('@supabase/supabase-js');
  const db = createClient(need('NEXT_PUBLIC_SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const key = need('TOKEN_ENCRYPTION_KEY');

  console.log('Still in the old form:', await count(db));
  if (!process.argv.includes('--apply')) {
    console.log('Nothing was changed. Run with --apply to seal.');
    return;
  }
  console.log('Sealed:', await sweep(db, key));
  console.log('Still in the old form now:', await count(db));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
