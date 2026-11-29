/** Calling the provider APIs directly from this machine. */

import { DuplicateEventError, GraphError, ScopeError } from './client.js';
import { paceOneNote } from './pace.js';

export const GRAPH = 'https://graph.microsoft.com/v1.0';
export const GMAIL = 'https://gmail.googleapis.com/gmail/v1';
export const CALENDAR = 'https://www.googleapis.com/calendar/v3';

/** Two retries, backing off. Beyond that the caller learns more than a longer wait would tell it. */
const DELAYS = [400, 1200];

/**
 * Throttling gets more patience than a 5xx: a 429 is the provider saying
 * "later" about a request that is otherwise fine.
 */
const THROTTLE_DELAYS = [1_000, 4_000, 10_000];

/** The reasons Google gives in a 403 that means "too fast", not "not allowed". */
const GOOGLE_RATE_LIMIT = /"reason"\s*:\s*"(rateLimitExceeded|userRateLimitExceeded)"|RATE_LIMIT_EXCEEDED/;

/** Past this, waiting is worse for the caller than saying so. */
const MAX_RETRY_AFTER_MS = 30_000;

/**
 * Total time spent waiting out throttling before giving up. The hosted route
 * dies at sixty seconds, so failing at eight with "busy, try again" beats
 * succeeding at fifty.
 */
const THROTTLE_BUDGET_MS = 8_000;

/**
 * What a OneNote 429 means. OneNote allows 120 requests a minute and 400 an
 * hour per app per user and sends no Retry-After, so both limits are named;
 * every failed request counts too, so this retries once.
 * https://learn.microsoft.com/en-us/graph/throttling-limits
 */
export const ONENOTE_THROTTLED =
  'OneNote is limiting requests from artist-mcp for this account. It allows 120 ' +
  'requests a minute and 400 an hour, and does not say which was reached: the ' +
  'per-minute limit clears within a minute, the hourly one can take up to an hour. ' +
  'Every retry counts against the same limit, so wait rather than asking again ' +
  'straight away.';
const isOneNote = (url: string): boolean => url.includes('/me/onenote/');

/** Full jitter, so requests throttled together do not retry together. */
const jittered = (ms: number): number => Math.round(ms / 2 + Math.random() * (ms / 2));

/**
 * How many provider requests one tool call may have in flight at once: slow
 * enough that OneNote answers, parallel enough to beat a loop.
 */
export const FANOUT_LIMIT = 4;

/**
 * `Promise.all(items.map(fn))` with a ceiling. Results stay in order, and one
 * rejection rejects the call.
 */
export const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length) as R[];
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index] as T, index);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

/**
 * What the provider asked for, when it says: Retry-After in seconds or as an
 * HTTP date.
 */
const retryAfterMs = (res: Response): number | undefined => {
  const header = res.headers.get('retry-after');
  if (header === null) return undefined;

  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

  const when = Date.parse(header);
  if (Number.isNaN(when)) return undefined;
  return Math.max(when - Date.now(), 0);
};

/**
 * Graph 20166 is per-user (this account was read too fast); 10007 is the
 * service being busy. They get different messages.
 */
const throttleKind = (detail: string): 'service' | 'account' =>
  /"code"\s*:\s*"?10007/.test(detail) || /server is too busy/i.test(detail)
    ? 'service'
    : 'account';

/** Rounded to something a person would say out loud. */
const humanWait = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 90) return `about ${seconds} seconds`;
  return `about ${Math.ceil(seconds / 60)} minutes`;
};

/**
 * What a call needs from the grant. `capability` is phrased for the user;
 * `optional` says whether the caller can answer without it.
 */
export type ScopeNeed = { capability: string; optional: boolean };

export const getWithRetry = async (
  url: string,
  token: string,
  api: string,
  need?: ScopeNeed,
): Promise<Response> => {
  let spentWaiting = 0;
  let requestedWait: number | undefined;

  for (let attempt = 0; ; attempt++) {
    // Every attempt, retries included: Microsoft counts each one.
    if (isOneNote(url)) await paceOneNote(token);
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (res.ok) return res;

    // Google says "slow down" as a 429 or as a 403 naming a rate limit. A daily
    // limit is not retried: waiting seconds does not lift it. A 403 for a
    // missing scope stays a refusal below.
    const googleRateLimited =
      res.status === 403 &&
      !isOneNote(url) &&
      GOOGLE_RATE_LIMIT.test(await res.clone().text().catch(() => ''));
    const throttled = res.status === 429 || googleRateLimited;
    const limit = throttled ? (isOneNote(url) ? 1 : THROTTLE_DELAYS.length) : DELAYS.length;
    const retryable = res.status >= 500 || throttled;

    // Quoted uncapped: the cap is on how long we sleep, not on what we report.
    const requested = throttled ? retryAfterMs(res) : undefined;
    if (requested !== undefined) requestedWait = requested;

    // Before the attempt count: a request for longer than the budget is not
    // worth repeating.
    const wait = throttled
      ? Math.min(
          requested ?? jittered(THROTTLE_DELAYS[Math.min(attempt, THROTTLE_DELAYS.length - 1)]),
          MAX_RETRY_AFTER_MS,
        )
      : DELAYS[Math.min(attempt, DELAYS.length - 1)];
    const affordable = !throttled || spentWaiting + wait <= THROTTLE_BUDGET_MS;

    // One line per throttling event, on stderr: stdout is the protocol channel.
    if (throttled) {
      console.warn(
        `[artist-mcp] ${api} ${res.status} attempt=${attempt + 1} ` +
          `retry_after=${requested === undefined ? 'unset' : `${Math.round(requested / 1000)}s`} ` +
          `waited=${Math.round(spentWaiting / 1000)}s`,
      );
    }

    if (!retryable || attempt >= limit || !affordable) {
      // Both APIs explain their 4xx in the body.
      const detail = (await res.text().catch(() => '')).slice(0, 300);

      // A refresh token keeps the scopes it was granted with, so a connection
      // made before a scope existed is refused per call: "reconnect", worded
      // after what the call actually needed.
      if (res.status === 403 && /insufficient|ACCESS_TOKEN_SCOPE/i.test(detail)) {
        if (need) {
          throw new ScopeError(
            need.optional
              ? `This connection cannot ${need.capability}. Everything else still works; ` +
                'run `artist-mcp connect google` if you want it to.'
              : `This connection cannot ${need.capability}. ` +
                'Run `artist-mcp connect google` to grant it.',
            need.capability,
            need.optional,
          );
        }
        throw new GraphError(
          `This connection predates ${api} access. Run \`artist-mcp connect google\` to grant it.`,
          true,
        );
      }

      // Throttling resolves by waiting, so it says so; everything else is a
      // fault to report.
      if (throttled && isOneNote(url)) {
        throw new GraphError(`${ONENOTE_THROTTLED}${detail ? ` ${detail}` : ''}`, false);
      }

      if (throttled) {
        const kind = throttleKind(detail);
        const subject =
          kind === 'service'
            ? `${api} is busy and is refusing requests`
            : `${api} is rate limiting this account`;
        // The provider's own number when it gave one.
        const advice =
          requestedWait === undefined
            ? 'Wait a moment and try again.'
            : `Try again in ${humanWait(requestedWait)}.`;

        throw new GraphError(`${subject}. ${advice}${detail ? ` ${detail}` : ''}`, false);
      }

      throw new GraphError(`${api} returned ${res.status}.${detail ? ` ${detail}` : ''}`, false);
    }

    spentWaiting += wait;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
};

/**
 * Paths are built from fixed literals, and any outside value is shape-checked
 * and encoded before it reaches one.
 */
export const graphGet = (path: string, token: string): Promise<Response> =>
  getWithRetry(`${GRAPH}${path}`, token, 'Microsoft Graph');

/**
 * Many Graph reads in few round trips: Graph runs a batch's requests together,
 * so the round trip, not the fanout, is the cost. `$batch` is a POST, so this
 * can express only GET, of OneNote paths, checked here
 * (`test/operation-boundary`). A 429 or 5xx inside a batch is retried once in a
 * later batch; what still fails is that item's error.
 */
export const GRAPH_BATCH_SIZE = 20;
// One batch at a time: OneNote allows five concurrent requests per app per user
// and does not say how a batch counts.
const BATCH_CONCURRENCY = 1;
const BATCHABLE = /^\/me\/onenote\/(sections|pages)\/[A-Za-z0-9!._~%-]+(\/[a-z]+)?(\?[^#\s]*)?$/;

export type BatchResult = { ok: true; body: unknown } | { ok: false; error: string };

type BatchResponse = {
  id: string;
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
};

const postBatch = async (
  token: string,
  requests: { id: string; path: string }[],
): Promise<BatchResponse[]> => {
  for (const r of requests) {
    if (!BATCHABLE.test(r.path)) {
      throw new GraphError(`Refusing to batch "${r.path}": only OneNote reads can be batched.`, false);
    }
  }
  const payload = JSON.stringify({
    requests: requests.map((r) => ({ id: r.id, method: 'GET', url: r.path })),
  });

  for (let attempt = 0; ; attempt++) {
    // One slot per request inside, because that is how Microsoft counts them.
    await paceOneNote(token, requests.length);
    const res = await fetch(`${GRAPH}/$batch`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: payload,
    });
    if (res.ok) {
      const { responses } = (await res.json()) as { responses?: BatchResponse[] };
      return responses ?? [];
    }
    // Every request inside is a GET, so repeating the envelope is as safe as
    // repeating a read. Same short ladder as a read for a 5xx.
    if (res.status >= 500 && attempt < DELAYS.length) {
      await new Promise((resolve) => setTimeout(resolve, DELAYS[attempt]));
      continue;
    }
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new GraphError(`Microsoft Graph returned ${res.status}.${detail ? ` ${detail}` : ''}`, false);
  }
};

const detailOf = (body: unknown): string => {
  try {
    return JSON.stringify(body ?? '').slice(0, 300);
  } catch {
    return '';
  }
};

export const graphBatchGet = async (paths: readonly string[], token: string): Promise<BatchResult[]> => {
  const results: BatchResult[] = new Array(paths.length);
  let pending = paths.map((path, index) => ({ index, path }));
  let spentWaiting = 0;

  for (let round = 0; pending.length > 0; round++) {
    const chunks: (typeof pending)[] = [];
    for (let i = 0; i < pending.length; i += GRAPH_BATCH_SIZE) {
      chunks.push(pending.slice(i, i + GRAPH_BATCH_SIZE));
    }

    const retry: typeof pending = [];
    let wait = 0;

    await mapWithConcurrency(chunks, BATCH_CONCURRENCY, async (chunk) => {
      const responses = await postBatch(
        token,
        chunk.map((item, i) => ({ id: String(i), path: item.path })),
      );
      const byId = new Map(responses.map((r) => [r.id, r]));
      chunk.forEach((item, i) => {
        const r = byId.get(String(i));
        if (r === undefined) {
          results[item.index] = { ok: false, error: 'Microsoft Graph returned no answer for this request.' };
          return;
        }
        if (r.status >= 200 && r.status < 300) {
          results[item.index] = { ok: true, body: r.body };
          return;
        }
        const throttled = r.status === 429;
        if ((throttled || r.status >= 500) && round === 0) {
          const header = r.headers?.['Retry-After'] ?? r.headers?.['retry-after'];
          const asked = header !== undefined && Number.isFinite(Number(header)) ? Number(header) * 1000 : undefined;
          wait = Math.max(wait, Math.min(asked ?? jittered(THROTTLE_DELAYS[0]), MAX_RETRY_AFTER_MS));
          if (throttled) {
            console.warn(`[artist-mcp] Microsoft Graph batch 429 retry_after=${asked === undefined ? 'unset' : `${Math.round(asked / 1000)}s`}`);
          }
          retry.push(item);
          return;
        }
        results[item.index] = {
          ok: false,
          error: throttled
            ? `${ONENOTE_THROTTLED} ${detailOf(r.body)}`
            : `Microsoft Graph returned ${r.status}. ${detailOf(r.body)}`,
        };
      });
    });

    if (retry.length === 0) break;
    if (spentWaiting + wait > THROTTLE_BUDGET_MS) {
      for (const item of retry) {
        results[item.index] = {
          ok: false,
          error: ONENOTE_THROTTLED,
        };
      }
      break;
    }
    spentWaiting += wait;
    await new Promise((resolve) => setTimeout(resolve, wait));
    pending = retry;
  }
  return results;
};

export const gmailGet = (path: string, token: string): Promise<Response> =>
  getWithRetry(`${GMAIL}${path}`, token, 'Gmail');

export const calendarGet = (path: string, token: string, need?: ScopeNeed): Promise<Response> =>
  getWithRetry(`${CALENDAR}${path}`, token, 'Google Calendar', need);

/**
 * The one Google read the product can do without: a connection without
 * `calendar.calendarlist.readonly` still reads events, and the answer says only
 * `primary` was searched.
 */
/**
 * Insert one event. Not a general `post`: the path is a literal built here and
 * the method is fixed. `test/operation-boundary` asserts no other write-shaped
 * helper exists; adding one is a boundary change (0001).
 */
export const calendarInsertEvent = async (
  calendarId: string,
  body: unknown,
  token: string,
): Promise<Response> => {
  const url = `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}/events`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  // Never retried: a 5xx does not say whether the event was made, and only the
  // caller knows a client id was set.
  if (res.ok) return res;

  const detail = (await res.text().catch(() => '')).slice(0, 300);

  if (res.status === 403 && /insufficient|ACCESS_TOKEN_SCOPE/i.test(detail)) {
    throw new ScopeError(
      'This Google connection cannot create calendar events. Reconnect with ' +
        '`artist-mcp connect google` — a refresh token carries the scopes it ' +
        'was granted with, so an existing connection cannot write until renewed.',
      'create calendar events',
      false,
    );
  }

  // A duplicate client-set id: whether the event is on the calendar or in its
  // bin is the caller's to find out.
  if (res.status === 409) {
    throw new DuplicateEventError(
      typeof body === 'object' && body !== null && 'id' in body
        ? String((body as { id: unknown }).id)
        : '',
    );
  }

  throw new GraphError(`Google Calendar refused to create the event (${res.status}). ${detail}`, false);
};

/**
 * Remove one event by id. Whether it may be deleted is decided in
 * `calendar.ts`.
 */
export const calendarDeleteEvent = async (
  calendarId: string,
  eventId: string,
  token: string,
): Promise<void> => {
  // sendUpdates=none: nobody is emailed. Sending messages stays out (0013).
  const url =
    `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}` +
    `/events/${encodeURIComponent(eventId)}?sendUpdates=none`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${token}` },
  });

  // 410 means it was already gone, the same outcome as 204 for the musician.
  if (res.ok || res.status === 410) return;

  const detail = (await res.text().catch(() => '')).slice(0, 300);

  if (res.status === 403 && /insufficient|ACCESS_TOKEN_SCOPE/i.test(detail)) {
    throw new ScopeError(
      'This Google connection cannot delete calendar events. Reconnect with ' +
        '`artist-mcp connect google` to grant it.',
      'delete calendar events',
      false,
    );
  }

  if (res.status === 404) {
    throw new GraphError(
      'That event is not on that calendar. Nothing was deleted.',
      false,
    );
  }

  throw new GraphError(`Google Calendar refused to delete the event (${res.status}). ${detail}`, false);
};

/**
 * Change one event in place, the only PATCH to Google. `If-Match` carries the
 * confirmed etag, so a changed event is refused (412) rather than overwritten.
 * Not retried; sendUpdates=none. See 0013.
 */
export const calendarPatchEvent = async (
  calendarId: string,
  eventId: string,
  body: Record<string, unknown>,
  etag: string,
  token: string,
): Promise<Response> => {
  const url =
    `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}` +
    `/events/${encodeURIComponent(eventId)}?sendUpdates=none`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'if-match': etag,
    },
    body: JSON.stringify(body),
  });
  if (res.ok) return res;

  const detail = (await res.text().catch(() => '')).slice(0, 300);
  if (res.status === 403 && /insufficient|ACCESS_TOKEN_SCOPE/i.test(detail)) {
    throw new ScopeError(
      'This Google connection cannot change calendar events. Reconnect with ' +
        '`artist-mcp connect google` to grant it.',
      'change calendar events',
      false,
    );
  }
  if (res.status === 412) {
    throw new GraphError(
      'The event changed after it was shown to you, so nothing was written. Ask ' +
        'for the change again to see it as it is now.',
      false,
    );
  }
  throw new GraphError(`Google Calendar refused to change the event (${res.status}). ${detail}`, false);
};

export const CALENDAR_LIST_NEED: ScopeNeed = {
  capability: 'see which calendars you have',
  optional: true,
};

/**
 * Create one page in one OneNote section. `Notes.Create` would refuse a
 * misaimed write anyway; kept narrow so no general write path exists if the
 * scope is ever widened. See 0003.
 */
export const onenoteCreatePage = async (
  sectionId: string,
  xhtml: string,
  token: string,
  /**
   * Images the page refers to as `name:<name>` go as multipart: the document is
   * the part named `Presentation`, each image a part of its own. See 0012.
   */
  parts: { name: string; media_type: string; bytes: Uint8Array }[] = [],
): Promise<Response> => {
  const url = `${GRAPH}/me/onenote/sections/${encodeURIComponent(sectionId)}/pages`;
  let body: string | FormData = xhtml;
  // Not application/json. OneNote takes the page as an XHTML document, and
  // sending JSON is answered with a 400 that names neither problem.
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/xhtml+xml',
  };
  if (parts.length > 0) {
    const form = new FormData();
    form.append('Presentation', new Blob([xhtml], { type: 'text/html' }));
    for (const part of parts) {
      form.append(part.name, new Blob([new Uint8Array(part.bytes)], { type: part.media_type }));
    }
    body = form;
    // fetch writes the multipart content-type itself, with the boundary in it.
    delete headers['content-type'];
  }
  await paceOneNote(token);
  const res = await fetch(url, { method: 'POST', headers, body });

  // Never retried: OneNote takes no client-set id, so a repeat makes a second
  // page.
  if (res.ok) return res;

  const detail = (await res.text().catch(() => '')).slice(0, 300);

  // 40004: the token lacks the scope, so a connection made before the grant
  // must be renewed.
  if ((res.status === 401 || res.status === 403) && /40004|scope/i.test(detail)) {
    throw new ScopeError(
      'This Microsoft connection cannot create OneNote pages. Reconnect with ' +
        '`artist-mcp connect microsoft` — a refresh token carries the scopes it ' +
        'was granted with, so an existing connection cannot write until renewed.',
      'create OneNote pages',
      false,
    );
  }

  throw new GraphError(`OneNote refused to create the page (${res.status}). ${detail}`, false);
};

/**
 * Read a page back with the ids a patch can aim at. `includeIDs=true` is
 * required: a replace needs the generated `id`, which Microsoft warns may
 * change after an update, so this is called right before the command that uses
 * it. The ETag comes back too; a stale `If-Match` is answered 412.
 */
export const onenotePageContent = async (
  pageId: string,
  token: string,
): Promise<{ html: string; etag: string | null }> => {
  // graphGet rather than a bare path: getWithRetry takes a whole URL, and the
  // throttling and scope handling live in that wrapper.
  const res = await graphGet(
    `/me/onenote/pages/${encodeURIComponent(pageId)}/content?includeIDs=true`,
    token,
  );

  return { html: await res.text(), etag: res.headers.get('etag') };
};

/** Create one section in a notebook: one POST, never retried. */
export const onenoteCreateSection = async (
  notebookId: string,
  displayName: string,
  token: string,
): Promise<Response> => {
  const url = `${GRAPH}/me/onenote/notebooks/${encodeURIComponent(notebookId)}/sections`;
  await paceOneNote(token);
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ displayName }),
  });
  if (res.ok) return res;

  const detail = (await res.text().catch(() => '')).slice(0, 300);
  if ((res.status === 401 || res.status === 403) && /40004|scope/i.test(detail)) {
    throw new ScopeError(
      'This Microsoft connection cannot create OneNote sections. Reconnect with ' +
        '`artist-mcp connect microsoft`.',
      'create OneNote sections',
      false,
    );
  }
  throw new GraphError(`OneNote refused to create the section (${res.status}). ${detail}`, false);
};

/**
 * Apply patch commands to one page, the only function here that can destroy
 * something the musician wants back. Never retried: a repeat could aim a stale
 * id at whatever it points to now. See 0004.
 */
export const onenotePatchPage = async (
  pageId: string,
  commands: readonly {
    target: string;
    action: string;
    content: string;
    // Only Graph's own vocabulary: a misspelled position is silently ignored by
    // the API.
    position?: 'before' | 'after';
  }[],
  token: string,
  etag: string | null,
): Promise<void> => {
  await paceOneNote(token);
  const res = await fetch(`${GRAPH}/me/onenote/pages/${encodeURIComponent(pageId)}/content`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(etag === null ? {} : { 'if-match': etag }),
    },
    body: JSON.stringify(commands),
  });

  if (res.status === 204) return;

  const detail = (await res.text().catch(() => '')).slice(0, 300);

  // The page changed under us, most likely the musician editing: reported,
  // never retried.
  if (res.status === 412) {
    throw new GraphError(
      'That page changed while this change was being prepared, so nothing was ' +
        'written — the edit would have overwritten whatever was just done to it. ' +
        'Ask again to work from the current version of the page.',
      false,
    );
  }

  // 40003 is a page the musician wrote; 40006 a page another application
  // created. Microsoft refusing on ownership is the boundary, not a fault.
  if ((res.status === 401 || res.status === 403) && /40003|40006/.test(detail)) {
    throw new GraphError(
      'That page was not created by artist-mcp, so it cannot be changed. This ' +
        'tool can only edit its own pages — a page you wrote is refused by ' +
        'Microsoft, not by this tool, and that is deliberate.',
      false,
    );
  }

  if ((res.status === 401 || res.status === 403) && /40004|scope/i.test(detail)) {
    throw new ScopeError(
      'This Microsoft connection cannot edit OneNote pages. Reconnect with ' +
        '`artist-mcp connect microsoft` — a refresh token carries the scopes it ' +
        'was granted with, so an existing connection cannot edit until renewed.',
      'edit OneNote pages',
      false,
    );
  }

  // 20134: the target did not resolve (a data-id without '#', or a generated id
  // that moved). 20138: the element does not support that action.
  if (/20134/.test(detail)) {
    throw new GraphError(
      'That part of the page could not be found, which usually means the page ' +
        'changed since it was read. Nothing was written. Ask again to work from ' +
        'the current version.',
      false,
    );
  }

  if (/20138/.test(detail)) {
    throw new GraphError(
      'That part of the page cannot be changed in that way — OneNote does not ' +
        'allow it for that kind of element. Nothing was written.',
      false,
    );
  }

  throw new GraphError(`OneNote refused to change the page (${res.status}). ${detail}`, false);
};
