import 'server-only';

import { dispatchWith } from '@manudota/artist-mcp/dispatch';
import { hostedTokens } from '@/lib/hosted-tokens';
import { tickByKey, undoById, type TickDeps, type TickState } from '@/lib/task-tick-view';
import { hostedAudit, hostedWriteLog } from '@/lib/write-audit';
import { writeGrantsFor } from '@/lib/write-grants';
import { where } from '@/lib/sealed';
import { openStored, sealForStorage } from '@/lib/stored-value';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { SINCE_OVERLAP_MS, listNotebookTasks, readTaskPages } from '@/lib/task-refresh';
import { buildTaskView, type Snapshot, type SnapshotPage } from '@/lib/task-view-model';

/**
 * The hosted task view's store and refresh (0020). The user id comes from the
 * caller's session, never from a form; the snapshot goes through service-role
 * functions, its task text sealed in Node and bound to the user and page
 * (0024 A). A page stored before that opens through `legacy_open` and is
 * resealed on the read that finds it.
 */

/** Under sixty, by enough to store what was read. As the MCP route's budget. */
const READ_BUDGET_MS = 50_000;
/** What one request's page reads may take; the rest are read by the next. */
const NOTEBOOK_DEADLINE_MS = 40_000;

const sealTasks = (userId: string, pageId: string, tasks: unknown): string =>
  sealForStorage(JSON.stringify(tasks), where.taskPage(userId, pageId));

type StoredPage = Omit<SnapshotPage, 'tasks'> & { tasks: string | null };

const openPage = async (userId: string, page: StoredPage): Promise<SnapshotPage> => {
  if (page.tasks === null) return { ...page, tasks: null };
  const aad = where.taskPage(userId, page.page_id);
  const opened = await openStored(page.tasks, aad);
  if (opened.legacy) {
    // Only if unchanged since the read: a refresh in between has stored it sealed.
    const { error } = await supabaseAdmin().rpc('reseal_task_page', {
      p_user_id: userId,
      p_page_id: page.page_id,
      p_expected: page.tasks,
      p_tasks: sealForStorage(opened.value, aad),
    });
    if (error) console.warn(`[artist-mcp] task view page not resealed: ${error.message}`);
  }
  return { ...page, tasks: JSON.parse(opened.value) as SnapshotPage['tasks'] };
};

export const readTaskView = async (userId: string): Promise<Snapshot> => {
  const { data, error } = await supabaseAdmin().rpc('task_view_stored_for', {
    p_user_id: userId,
  });
  if (error) throw new Error(`Die Aufgabenansicht konnte nicht gelesen werden: ${error.message}`);
  const stored = data as Omit<Snapshot, 'pages'> & { pages: StoredPage[] };
  // A page that will not open is shown as unread, not as the whole view
  // failing: the next refresh stores it again.
  const pages = await Promise.all(
    stored.pages.map((page) =>
      openPage(userId, page).catch((err: unknown) => {
        console.warn(
          `[artist-mcp] task view page ${page.page_id} did not open: ${err instanceof Error ? err.message : err}`,
        );
        return { ...page, tasks: null, error: 'Nicht lesbar, bitte aktualisieren' };
      }),
    ),
  );
  return { ...stored, pages };
};

export const chooseNotebooks = async (userId: string, notebooks: string[]): Promise<void> => {
  const { error } = await supabaseAdmin().rpc('set_task_view_notebooks', {
    p_user_id: userId,
    p_notebooks: notebooks,
  });
  if (error) throw new Error(error.message);
};

/** The notebook names on the account, for choosing. One listing, on a button press. */
export const listNotebookNames = async (userId: string): Promise<string[]> => {
  const call = dispatchWith(hostedTokens(userId), hostedAudit(userId), {
    paceKey: userId,
    budgetMs: READ_BUDGET_MS,
  });
  const { notebooks } = await call<{ notebooks: { name: string }[] }>('list_notebooks');
  return notebooks.map((n) => n.name);
};

export type Claim =
  | { ok: true; started_at: string; full: boolean }
  | { ok: false; reason: 'cooldown' | 'full_cooldown' | 'no_view'; next_at?: string };

export const claimRefresh = async (userId: string, full: boolean): Promise<Claim> => {
  const { data, error } = await supabaseAdmin().rpc('claim_task_refresh', {
    p_user_id: userId,
    p_full: full,
  });
  if (error) throw new Error(error.message);
  return data as Claim;
};

type Step = { ok: true; pages: number; left: number } | { ok: false; error: string };

/**
 * The claimed refresh and the notebook's row, or why there is none. The
 * database checks the claim again when storing; it is checked here first so a
 * stale or forged refresh spends no OneNote requests.
 */
const claimedNotebook = async (userId: string, notebook: string, startedAt: string) => {
  const snapshot = await readTaskView(userId);
  const claimed = snapshot.user;
  if (
    claimed === null ||
    claimed.refresh_started_at === null ||
    Date.parse(claimed.refresh_started_at) !== Date.parse(startedAt)
  ) {
    return {
      found: false,
      error: 'Diese Aktualisierung läuft nicht mehr. Bitte neu starten.',
    } as const;
  }
  const row = snapshot.notebooks.find((n) => n.notebook === notebook);
  if (row === undefined)
    return { found: false, error: `„${notebook}“ ist nicht in der Ansicht.` } as const;
  return {
    found: true,
    claimed: { ...claimed, refresh_started_at: claimed.refresh_started_at },
    row,
  } as const;
};

const dispatcherFor = (userId: string) =>
  dispatchWith(hostedTokens(userId), hostedAudit(userId), {
    paceKey: userId,
    budgetMs: READ_BUDGET_MS,
  });

const failed = async (
  userId: string,
  startedAt: string,
  notebook: string,
  err: unknown,
  t0: number,
) => {
  const message = err instanceof Error ? err.message : String(err);
  await supabaseAdmin().rpc('fail_task_notebook', {
    p_user_id: userId,
    p_started_at: startedAt,
    p_notebook: notebook,
    p_error: message,
  });
  console.warn(
    `[artist-mcp] task view notebook failed elapsed=${Date.now() - t0}ms failed=${message}`,
  );
  return { ok: false, error: message } as const;
};

/**
 * Step one of a notebook, once per refresh: list it and store which CL Aufgaben
 * pages are to be read. Narrowed with `since` unless the claim is a full one: a
 * section dated before the notebook's last listing holds no page that changed
 * since, so its stored pages stay as they are, each with its own read time.
 */
export const listNotebook = async (
  userId: string,
  notebook: string,
  startedAt: string,
): Promise<Step> => {
  const found = await claimedNotebook(userId, notebook, startedAt);
  if (!found.found) return { ok: false, error: found.error };
  const { claimed, row } = found;
  const since =
    claimed.refresh_full || row.listed_at === null
      ? undefined
      : new Date(Date.parse(row.listed_at) - SINCE_OVERLAP_MS).toISOString();
  const t0 = Date.now();
  const listedAt = new Date(t0).toISOString();
  try {
    const listing = await listNotebookTasks(dispatcherFor(userId), notebook, { since });
    const { error } = await supabaseAdmin().rpc('store_task_listing', {
      p_user_id: userId,
      p_started_at: claimed.refresh_started_at,
      p_notebook: notebook,
      p_listed_at: listedAt,
      p_sections: listing.sections,
      p_changed: listing.changed,
      p_pending: listing.pending,
      p_without: listing.without,
      p_several: listing.several,
    });
    if (error) throw new Error(error.message);
    console.warn(
      `[artist-mcp] task view listed mode=${since === undefined ? 'full' : 'since'} ` +
        `sections=${listing.sections.length} listed=${listing.changed.length} ` +
        `pending=${listing.pending.length} elapsed=${Date.now() - t0}ms`,
    );
    return { ok: true, pages: 0, left: listing.pending.length };
  } catch (err) {
    return failed(userId, claimed.refresh_started_at, notebook, err, t0);
  }
};

/**
 * Step two, repeated while pages are left: read what the listing left pending
 * and store it. Only the page ids the listing chose are accepted by the store,
 * with the listing's titles and links, so nothing the browser sends can put
 * another page into the snapshot.
 */
export const readPending = async (
  userId: string,
  notebook: string,
  startedAt: string,
): Promise<Step> => {
  const found = await claimedNotebook(userId, notebook, startedAt);
  if (!found.found) return { ok: false, error: found.error };
  const { claimed, row } = found;
  const t0 = Date.now();
  try {
    const { pages, left } = await readTaskPages(dispatcherFor(userId), notebook, row.pending, {
      deadlineMs: NOTEBOOK_DEADLINE_MS,
    });
    // A page read is sent sealed; one that failed keeps its error, as before.
    const { data, error } = await supabaseAdmin().rpc('store_task_pages_sealed', {
      p_user_id: userId,
      p_started_at: claimed.refresh_started_at,
      p_notebook: notebook,
      p_pages: pages.map((page) =>
        page.tasks !== null && typeof page.tasks === 'object'
          ? { page_id: page.page_id, sealed: sealTasks(userId, page.page_id, page.tasks) }
          : { page_id: page.page_id, error: page.error },
      ),
    });
    if (error) throw new Error(error.message);
    console.warn(
      `[artist-mcp] task view read pages=${pages.length} stored=${data} left=${left} elapsed=${Date.now() - t0}ms`,
    );
    return { ok: true, pages: pages.length, left };
  } catch (err) {
    return failed(userId, claimed.refresh_started_at, notebook, err, t0);
  }
};

export const markSeen = async (userId: string, keys: string[]): Promise<void> => {
  const { error } = await supabaseAdmin().rpc('mark_task_view_seen', {
    p_user_id: userId,
    p_keys: keys,
  });
  if (error) throw new Error(error.message);
};

// Ticking from the view (0023), bound to one signed-in user; the logic is in
// task-tick-view.ts.

export type { TickState } from '@/lib/task-tick-view';

/** Whether this user holds onenote-edit. A failure to read the grants is no grant. */
export const mayTick = async (userId: string): Promise<boolean> =>
  (await writeGrantsFor(userId)).includes('onenote-edit');

const tickDeps = (userId: string): TickDeps => ({
  mayTick: () => mayTick(userId),
  findTask: async (taskKeyValue) => {
    const view = buildTaskView(await readTaskView(userId));
    const task = [...view.open, ...view.unsettled].find((t) => t.key === taskKeyValue);
    return task === undefined ? null : { page_id: task.page.page_id, text: task.text };
  },
  hasPage: async (pageId) => (await readTaskView(userId)).pages.some((p) => p.page_id === pageId),
  logEntries: (writeId) => hostedWriteLog(userId)({ writeId }),
  logSince: (since) => hostedWriteLog(userId)({ since, limit: 50 }),
  // This user's tokens, audit and own write log, so undo_write finds only
  // their writes.
  writer: () =>
    dispatchWith(hostedTokens(userId), hostedAudit(userId), {
      paceKey: userId,
      budgetMs: READ_BUDGET_MS,
      readLog: hostedWriteLog(userId),
    }),
  store: async (pageId, tasks) => {
    if (tasks === null) return;
    const { error } = await supabaseAdmin().rpc('store_task_page_sealed', {
      p_user_id: userId,
      p_page_id: pageId,
      p_tasks: typeof tasks === 'object' ? sealTasks(userId, pageId, tasks) : null,
    });
    if (error)
      console.warn(`[artist-mcp] task view page not stored after a tick: ${error.message}`);
  },
});

export const tickInView = async (userId: string, taskKeyValue: string): Promise<TickState> => {
  const t0 = Date.now();
  const state = await tickByKey(tickDeps(userId), taskKeyValue);
  console.warn(`[artist-mcp] task view tick ${state.status} elapsed=${Date.now() - t0}ms`);
  return state;
};

export const undoInView = (userId: string, pageId: string, writeId: string): Promise<TickState> =>
  undoById(tickDeps(userId), pageId, writeId);
