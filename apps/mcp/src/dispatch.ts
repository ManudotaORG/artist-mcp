/**
 * Where an operation is carried out. The operation decides the provider: a
 * Gmail call never spends a Microsoft token, and a missing connection is
 * reported as itself.
 */

import { GraphError } from './client.js';
import { readWriteLog, recordWrite, type RecordWrite } from './audit.js';
import { gmailLoader, loadPageImage, mapAttachment, readAttachment } from './attachments.js';
import { oneNoteLoader } from './page-attachments.js';
import {
  createEvent,
  deleteEvent,
  editEvent,
  listCalendars,
  listEvents,
  readEvent,
  rescheduleEvent,
} from './calendar.js';
import { listEmails, readEmail, readThread } from './mail.js';
import { listNotebooks, listNotes, mapNotes, readNote, type OneNoteSection } from './notes.js';
import { mapTasks } from './tasks.js';
import { applyEdit } from './onenote-patch.js';
import { undoWrite, type ReadWriteLog } from './onenote-undo.js';
import { createPage, createSection } from './onenote-write.js';
import { accessTokenFor } from './oauth.js';
import { type ProviderName, loadTokens } from './tokens.js';
import { bindPaceKey } from './pace.js';
import { randomUUID } from 'node:crypto';

/**
 * Every operation, with its provider and effect; `Operation` is derived from
 * it. Google has no insert-only Calendar scope, so this table and the grant
 * check are what separate writes (see 0001). `test/operation-boundary` fails on
 * any edit, deliberately.
 */
export const OPERATIONS = {
  list_notebooks: { provider: 'microsoft', effect: 'read' },
  list_notes: { provider: 'microsoft', effect: 'read' },
  map_notes: { provider: 'microsoft', effect: 'read' },
  read_note: { provider: 'microsoft', effect: 'read' },
  list_emails: { provider: 'google', effect: 'read' },
  read_email: { provider: 'google', effect: 'read' },
  read_thread: { provider: 'google', effect: 'read' },
  read_gmail_attachment: { provider: 'google', effect: 'read' },
  map_gmail_attachment: { provider: 'google', effect: 'read' },
  // Not a tool: create_onenote_page fetches each image through it, so the Gmail
  // fetch spends a Google token.
  load_gmail_image: { provider: 'google', effect: 'read' },
  // Separate rows, not a source parameter: the token is resolved from this
  // table, so one operation cannot span two providers.
  read_page_attachment: { provider: 'microsoft', effect: 'read' },
  map_page_attachment: { provider: 'microsoft', effect: 'read' },
  list_events: { provider: 'google', effect: 'read' },
  read_event: { provider: 'google', effect: 'read' },
  list_calendars: { provider: 'google', effect: 'read' },
  create_calendar_event: { provider: 'google', effect: 'write' },
  delete_calendar_event: { provider: 'google', effect: 'write' },
  // Two writes, a create then a delete; gated on holding both calendar grants.
  reschedule_calendar_event: { provider: 'google', effect: 'write' },
  // Any event, in place, behind a confirmation bound to its etag; gated on both
  // calendar grants. See 0013.
  edit_calendar_event: { provider: 'google', effect: 'write' },
  // `Notes.Create` cannot express an edit or a delete, so this row's narrowness
  // is the provider's.
  create_onenote_page: { provider: 'microsoft', effect: 'write' },
  // Also `Notes.Create`: it can create a section, never rename or delete one.
  create_onenote_section: { provider: 'microsoft', effect: 'write' },
  // Can destroy: a replace proceeds only after what it overwrites is recorded.
  edit_onenote_page: { provider: 'microsoft', effect: 'write' },
  // Reverses one write this tool made, only while it still reads as written.
  // Never deletes a page.
  undo_write: { provider: 'microsoft', effect: 'write' },
} as const satisfies Record<string, { provider: ProviderName; effect: 'read' | 'write' }>;

export type Operation = keyof typeof OPERATIONS;

/** Kept as its own export: callers ask "which token" far more than "which effect". */
const PROVIDER_FOR: Record<Operation, ProviderName> = Object.fromEntries(
  Object.entries(OPERATIONS).map(([op, meta]) => [op, meta.provider]),
) as Record<Operation, ProviderName>;

/**
 * The operations a grant is required for; the guard test keeps it equal to the
 * rows marked `write`.
 */
export const WRITE_OPERATIONS: Operation[] = (
  Object.entries(OPERATIONS) as [Operation, { effect: string }][]
)
  .filter(([, meta]) => meta.effect === 'write')
  .map(([op]) => op);

/** What this machine can do, without a network call. */
export const connectedProviders = async (): Promise<ProviderName[]> => {
  const { providers } = await loadTokens();
  return (Object.keys(providers) as ProviderName[]).filter(
    (name) => providers[name] !== undefined,
  );
};

/**
 * Where a provider's access token comes from: `accessTokenFor` locally, the
 * authenticated user's when hosted.
 */
export type ResolveToken = (provider: ProviderName) => Promise<string>;

/**
 * Whose OneNote budget this dispatcher spends (see pace.ts): hosted passes the
 * user's id; omitted, the dispatcher gets a key of its own.
 */
export type DispatchOptions = {
  paceKey?: string;
  /** This user's own write log, for undo_write. */
  readLog?: ReadWriteLog;
  /**
   * How long this dispatcher's reads may run in all. Hosted dies at sixty
   * seconds, so a read past the budget is abandoned and reported by name. Reads
   * only: a write cut off mid-flight may still land.
   */
  budgetMs?: number;
};

/** What a caller hears when a hosted request's reads have used its budget. */
export const outOfTimeMessage = (op: string, seconds: number): string =>
  `${op} ran out of time: this request had already spent ${seconds} seconds, ` +
  'and the server stops at sixty. Nothing was changed. A narrower call — one ' +
  'section, or `since` — needs less time.';

/**
 * Raced against a deadline and abandoned, not cancelled; the `catch` keeps a
 * late rejection from surfacing.
 */
const withinBudget = <T>(work: Promise<T>, stopAt: number, op: string, startedAt: number): Promise<T> => {
  work.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new GraphError(outOfTimeMessage(op, Math.round((Date.now() - startedAt) / 1000)), false)),
      Math.max(0, stopAt - Date.now()),
    );
  });
  return Promise.race([work, cut]).finally(() => clearTimeout(timer));
};

export const dispatchWith =
  (
    resolve: ResolveToken,
    record: RecordWrite = recordWrite,
    { paceKey, budgetMs, readLog = readWriteLog }: DispatchOptions = {},
  ) => {
    const key = paceKey ?? `dispatcher:${randomUUID()}`;
    const startedAt = Date.now();
    const one = dispatchOne(resolve, record, key, readLog);
    return async <T>(op: Operation, params: Record<string, unknown> = {}): Promise<T> => {
      if (budgetMs === undefined || OPERATIONS[op].effect !== 'read') return one<T>(op, params);
      return withinBudget(one<T>(op, params), startedAt + budgetMs, op, startedAt);
    };
  };

const dispatchOne =
  (resolve: ResolveToken, record: RecordWrite, key: string, readLog: ReadWriteLog) =>
    async <T>(op: Operation, params: Record<string, unknown> = {}): Promise<T> => {
      const token = await resolve(PROVIDER_FOR[op]);
      if (PROVIDER_FOR[op] === 'microsoft') bindPaceKey(token, key);

      switch (op) {
        case 'list_notebooks':
          return (await listNotebooks(token, {
            notebook: typeof params.notebook === 'string' ? params.notebook : undefined,
          })) as T;
        case 'list_notes':
          return (await listNotes(token, {
            section: typeof params.section === 'string' ? params.section : undefined,
            notebook: typeof params.notebook === 'string' ? params.notebook : undefined,
            since: typeof params.since === 'string' ? params.since : undefined,
            // Handed on from list_notebooks by the tool handler, never by a
            // model.
            sections: Array.isArray(params.sections)
              ? (params.sections as OneNoteSection[])
              : undefined,
          })) as T;
        case 'map_notes':
          // The caller chooses the pages; in tasks mode, the CL Aufgaben pages
          // only, each read in full.
          if (params.tasks === true) {
            return (await mapTasks(token, params.pages as Parameters<typeof mapTasks>[1], {
              ...(typeof params.deadline_ms === 'number' ? { deadlineMs: params.deadline_ms } : {}),
            })) as T;
          }
          return (await mapNotes(token, params.pages as Parameters<typeof mapNotes>[1], {
            // Set by the tool handler, never by a model.
            ...(typeof params.deadline_ms === 'number' ? { deadlineMs: params.deadline_ms } : {}),
          })) as T;
        case 'read_note':
          return (await readNote(token, params.note_id, params.from_part, {
            withEditIds: params.with_edit_ids === true,
            // Set by the hosted task view only.
            withHtml: params.include_html === true,
          })) as T;
        case 'list_emails':
          return (await listEmails(token, params.query)) as T;
        case 'read_email':
          return (await readEmail(token, params.email_id)) as T;
        case 'read_thread':
          return (await readThread(token, params.thread_id, params.from_message)) as T;
        case 'map_gmail_attachment':
          return (await mapAttachment(
            gmailLoader(token, params.email_id, params.attachment_id),
            'read_gmail_attachment',
          )) as T;
        case 'read_gmail_attachment':
          return (await readAttachment(
            gmailLoader(token, params.email_id, params.attachment_id),
            params.from_page,
            params.page_count,
          )) as T;
        case 'load_gmail_image':
          return (await loadPageImage(
            gmailLoader(token, params.email_id, params.attachment_id),
            params,
          )) as T;
        case 'map_page_attachment':
          return (await mapAttachment(
            oneNoteLoader(token, params.note_id, params.attachment_id),
            'read_page_attachment',
          )) as T;
        case 'read_page_attachment':
          return (await readAttachment(
            oneNoteLoader(token, params.note_id, params.attachment_id),
            params.from_page,
            params.page_count,
          )) as T;
        case 'list_events':
          return (await listEvents(
            token,
            params.calendar_id,
            params.query,
            params.time_min,
            params.time_max,
          )) as T;
        case 'read_event':
          return (await readEvent(token, params.event_id, params.calendar_id)) as T;
        case 'create_calendar_event':
          return (await createEvent(token, params, record)) as T;
        case 'delete_calendar_event':
          return (await deleteEvent(token, params, record)) as T;
        case 'edit_calendar_event':
          return (await editEvent(token, params, record)) as T;
        case 'reschedule_calendar_event':
          return (await rescheduleEvent(token, params, record)) as T;
        case 'create_onenote_page':
          return (await createPage(token, params, record)) as T;
        case 'create_onenote_section':
          return (await createSection(token, params, record)) as T;
        case 'edit_onenote_page':
          return (await applyEdit(token, params, record)) as T;
        case 'undo_write':
          return (await undoWrite(token, params, record, readLog)) as T;
        case 'list_calendars':
          // No parameters: the point is the full set.
          return (await listCalendars(token)) as T;
        default:
          // Unreachable through the tool definitions, which name every operation.
          throw new GraphError(`Unknown operation ${String(op)}.`, false);
      }
    };

/** The local dispatcher: this machine's own connections, one process, one user. */
export const call = dispatchWith(accessTokenFor);
