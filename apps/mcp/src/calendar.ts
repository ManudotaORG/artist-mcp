/**
 * Google Calendar: supporting evidence, like Gmail. An event corroborates a
 * page; it is never the working unit.
 */

import { DuplicateEventError, GraphError, ScopeError } from './client.js';
import {
  CALENDAR_LIST_NEED,
  calendarDeleteEvent,
  calendarGet,
  calendarInsertEvent,
  calendarPatchEvent,
} from './api.js';
import { recordWrite, type RecordWrite } from './audit.js';

const failure = (message: string): GraphError => new GraphError(message, false);

type CalendarTime = { dateTime?: string; date?: string; timeZone?: string };

type CalendarEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: CalendarTime;
  end?: CalendarTime;
  recurringEventId?: string;
  attendees?: { email?: string; displayName?: string; responseStatus?: string; self?: boolean }[];
  organizer?: { email?: string; displayName?: string; self?: boolean };
  colorId?: string;
  etag?: string;
  /** Present on the master of a recurring series, never on one occurrence. */
  recurrence?: string[];
  eventType?: string;
};

/**
 * Google's event palette, by the names its Calendar UI shows; `/colors` returns
 * only hex.
 */
export const EVENT_COLORS = {
  '1': 'Lavender',
  '2': 'Sage',
  '3': 'Grape',
  '4': 'Flamingo',
  '5': 'Banana',
  '6': 'Tangerine',
  '7': 'Peacock',
  '8': 'Graphite',
  '9': 'Blueberry',
  '10': 'Basil',
  '11': 'Tomato',
} as const;

export const COLOR_NAMES = Object.values(EVENT_COLORS) as [string, ...string[]];

/**
 * An event without its own colour shows its calendar's, from a different
 * palette: said as such, not matched to the nearest.
 */
export const colorName = (colorId: string | undefined | null): string =>
  colorId ? (EVENT_COLORS as Record<string, string>)[colorId] ?? `colour ${colorId}` : 'calendar default';

/** A colour name to Google's id, or null for `default`. Refuses anything else. */
export const colorIdFor = (name: unknown): string | null => {
  if (typeof name !== 'string') throw failure('color must be one of the event colours, by name.');
  if (name.trim().toLowerCase() === 'default') return null;
  const found = Object.entries(EVENT_COLORS).find(
    ([, n]) => n.toLowerCase() === name.trim().toLowerCase(),
  );
  if (!found) {
    throw failure(`"${name}" is not a Google Calendar event colour. The colours are ${COLOR_NAMES.join(', ')}.`);
  }
  return found[0];
};

/**
 * `primary` or an email-shaped address; checked because it is a caller-supplied
 * path segment.
 */
const CALENDAR_ID = /^[A-Za-z0-9._%+@#-]{1,320}$/;
/** Event ids are base32hex-ish; recurring instances append `_<timestamp>`. */
const EVENT_ID = /^[A-Za-z0-9_-]{1,1024}$/;

/**
 * Normalise a Calendar time. An event carries `dateTime` (timed) or `date`
 * (all-day), never both; reading only `dateTime` silently drops every all-day
 * event.
 */
export function eventTime(t: CalendarTime | undefined): {
  value: string | null;
  all_day: boolean;
  time_zone: string | null;
} {
  if (!t) return { value: null, all_day: false, time_zone: null };
  if (t.date) return { value: t.date, all_day: true, time_zone: t.timeZone ?? null };
  return { value: t.dateTime ?? null, all_day: false, time_zone: t.timeZone ?? null };
}

/**
 * Times are returned as the API states them, always paired with their zone,
 * never rendered into an ambient local time.
 */
export function shapeEvent(e: CalendarEvent) {
  const start = eventTime(e.start);
  const end = eventTime(e.end);
  return {
    id: e.id,
    summary: e.summary ?? "(no title)",
    status: e.status ?? null,
    location: e.location ?? null,
    start: start.value,
    end: end.value,
    all_day: start.all_day,
    time_zone: start.time_zone ?? end.time_zone,
    // Present only on an instance of a recurring series, which is worth saying:
    // "every Tuesday" and "this Tuesday" are different claims about a page.
    recurring: Boolean(e.recurringEventId),
    color: colorName(e.colorId),
  };
}

/** Events returned per call, and how many occurrences of one series may fill it. */
const PAGE = 25;
const MAX_PER_SERIES = 3;

/**
 * Keep at most `limit` occurrences of any recurring series, so a weekly
 * rehearsal cannot crowd out the rest. Non-recurring events are never thinned,
 * and the dropped count is returned.
 */
export function thinRecurring(
  events: CalendarEvent[],
  limit: number,
): { kept: CalendarEvent[]; omitted: number } {
  const seen = new Map<string, number>();
  const kept: CalendarEvent[] = [];
  let omitted = 0;

  for (const e of events) {
    const series = e.recurringEventId;
    if (!series) {
      kept.push(e);
      continue;
    }
    const n = (seen.get(series) ?? 0) + 1;
    seen.set(series, n);
    if (n <= limit) kept.push(e);
    else omitted += 1;
  }
  return { kept, omitted };
}

/**
 * List events in a window, earliest first. singleEvents=true is required:
 * without it a series comes back as one rule on its first date.
 */
export async function listEvents(
  token: string,
  rawCalendarId: unknown,
  rawQuery: unknown,
  rawTimeMin: unknown,
  rawTimeMax: unknown,
) {
  const calendarId = typeof rawCalendarId === "string" && rawCalendarId.trim()
    ? rawCalendarId.trim()
    : "primary";
  if (!CALENDAR_ID.test(calendarId)) {
    throw failure("calendar_id is malformed.");
  }

  const iso = (v: unknown, fallback: string): string => {
    if (typeof v !== "string" || !v.trim()) return fallback;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw failure(`Not a date: ${v}`);
    return d.toISOString();
  };

  // The default window opens slightly in the past: a page about last week still
  // needs its evidence.
  const now = Date.now();
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    // Fetched wide and thinned below, or one weekly series fills the page.
    maxResults: "100",
    timeMin: iso(rawTimeMin, new Date(now - 7 * 86_400_000).toISOString()),
    timeMax: iso(rawTimeMax, new Date(now + 365 * 86_400_000).toISOString()),
  });
  if (typeof rawQuery === "string" && rawQuery.trim()) {
    params.set("q", rawQuery.slice(0, 500).trim());
  }

  const res = await calendarGet(
    `/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
    token,
  );
  const items = ((await res.json()) as { items?: CalendarEvent[] }).items ?? [];

  // Cancelled instances of a series are dropped; read_event still reports
  // status by id.
  const live = items.filter((e) => e.status !== "cancelled");

  const { kept, omitted } = thinRecurring(live, MAX_PER_SERIES);
  return {
    events: kept.slice(0, PAGE).map(shapeEvent),
    // Stated rather than silent: "nothing else is booked" and "the rest of the
    // page was rehearsals" are different answers about a musician's diary.
    omitted_occurrences: omitted + Math.max(0, kept.length - PAGE),
  };
}

export async function readEvent(token: string, rawEventId: unknown, rawCalendarId: unknown) {
  if (typeof rawEventId !== "string" || !EVENT_ID.test(rawEventId)) {
    throw failure("event_id is missing or malformed.");
  }
  const calendarId = typeof rawCalendarId === "string" && rawCalendarId.trim()
    ? rawCalendarId.trim()
    : "primary";
  if (!CALENDAR_ID.test(calendarId)) {
    throw failure("calendar_id is malformed.");
  }

  const res = await calendarGet(
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(rawEventId)}`,
    token,
  );
  const e = (await res.json()) as CalendarEvent;

  return {
    ...shapeEvent(e),
    description: e.description ?? null,
    organizer: e.organizer?.email ?? e.organizer?.displayName ?? null,
    attendees: (e.attendees ?? []).map((a) => ({
      email: a.email ?? null,
      name: a.displayName ?? null,
      response: a.responseStatus ?? null,
    })),
  };
}

type CalendarListEntry = {
  id?: string;
  summary?: string;
  primary?: boolean;
  accessRole?: string;
  timeZone?: string;
  deleted?: boolean;
};

/**
 * Which calendars this musician has, so a later absence can say which calendars
 * it searched (see `policy:evidence`). A connection made before
 * `calendar.calendarlist.readonly` cannot list them; the result then says it is
 * partial rather than throwing.
 */
export async function listCalendars(token: string) {
  let items: CalendarListEntry[];
  try {
    const res = await calendarGet('/users/me/calendarList', token, CALENDAR_LIST_NEED);
    items = ((await res.json()) as { items?: CalendarListEntry[] }).items ?? [];
  } catch (err) {
    // Only the gap this call can work around; a real fault still throws.
    if (err instanceof ScopeError && err.optional) {
      return {
        calendars: [],
        complete: false,
        // Phrased for the reader of an answer, not for a log. Whatever calls
        // this has to be able to repeat it verbatim beside its own result.
        limitation:
          'Only the primary calendar could be searched: this Google connection ' +
          'was made before artist-mcp could see your calendar list. Anything on ' +
          'another calendar would not have been found. Run `artist-mcp connect ' +
          'google` to widen it.',
      };
    }
    throw err;
  }

  const calendars = items
    // A deleted entry is a calendar the musician removed from their list.
    .filter((c) => c.deleted !== true && typeof c.id === 'string')
    .map((c) => ({
      id: c.id as string,
      summary: c.summary ?? '(no name)',
      primary: c.primary === true,
      // Kept because it decides whether a write could ever land here, and a
      // reader is entitled to know a calendar is one they can only look at.
      access_role: c.accessRole ?? null,
      time_zone: c.timeZone ?? null,
    }));

  return { calendars, complete: true, limitation: null };
}

// ------------------------------------------------------- creating an event

/**
 * The fields that define an event, in a fixed order: the confirmation token and
 * the idempotency id are hashes of this.
 */
export type EventDraft = {
  calendar_id: string;
  summary: string;
  /** `YYYY-MM-DD` for an all-day event, or an RFC3339 datetime. */
  start: string;
  end: string;
  /** IANA name. Required for a timed event, meaningless for an all-day one. */
  time_zone: string | null;
  location: string | null;
  description: string | null;
  /**
   * Google's colour id, or null for the calendar's own. Absent from
   * `canonical`, which would change every existing id.
   */
  color_id?: string | null;
};

const canonical = (d: EventDraft): string =>
  [
    d.calendar_id,
    d.summary,
    d.start,
    d.end,
    d.time_zone ?? '',
    d.location ?? '',
    d.description ?? '',
  ].join(' ');

/**
 * Google accepts a client-set event id, so a retry collides with 409 instead of
 * double-booking. base32hex, 5 to 1024 characters.
 */
const base32hex = (bytes: Uint8Array): string => {
  const alphabet = '0123456789abcdefghijklmnopqrstuv';
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
};

const digest = async (prefix: string, draft: EventDraft): Promise<string> => {
  const data = new TextEncoder().encode(`${prefix} ${canonical(draft)}`);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return base32hex(new Uint8Array(hash));
};

/**
 * The event's id in Google, derived from the payload alone, never from a
 * confirmation, so double-booking protection does not depend on one.
 */
export const ARTIST_ID_PREFIX = 'artist';

export const idempotencyId = async (draft: EventDraft): Promise<string> =>
  // Prefixed and trimmed to 160 bits. The prefix marks an event this tool
  // created, which is what lets it be deleted in one call.
  `${ARTIST_ID_PREFIX}${(await digest('event', draft)).slice(0, 32)}`;

/**
 * Anything a page left unsettled. Case-sensitive for the placeholder words
 * ("Unknown Pleasures tribute night" is a real title); a field that is only the
 * word is caught in any case.
 */
const PLACEHOLDERS = ['UNKNOWN', 'TBC', 'TBD', 'T.B.C', 'T.B.D'];
const unsettled = (value: string): boolean => {
  const trimmed = value.trim();
  if (PLACEHOLDERS.some((word) => trimmed.toUpperCase() === word)) return true;
  if (/\?\?+/.test(trimmed)) return true;
  return PLACEHOLDERS.some((word) =>
    new RegExp(`(^|[^A-Za-z])${word.replace(/\./g, '\\.')}([^A-Za-z]|$)`).test(trimmed),
  );
};

/**
 * Refuse to write a value the notebook has not settled. Here rather than only
 * in a playbook: a playbook governs a session, this governs the write.
 */
export const refuseUnsettled = (draft: EventDraft): void => {
  const fields: [string, string | null][] = [
    ['title', draft.summary],
    ['start', draft.start],
    ['end', draft.end],
    ['location', draft.location],
    ['notes', draft.description],
  ];
  for (const [name, value] of fields) {
    if (value && unsettled(value)) {
      throw failure(
        `The ${name} is not settled - it still reads "${value.trim()}". A calendar ` +
          'event is durable and other people see it, so an unsettled value is not ' +
          'written. Settle it on the page first, then ask again.',
      );
    }
  }
};

/** Shape-check what a caller gave us, before any of it is hashed or written. */
const draftFrom = (params: Record<string, unknown>): EventDraft => {
  const text = (v: unknown, name: string, required: boolean): string | null => {
    if (v === undefined || v === null || v === '') {
      if (required) throw failure(`${name} is required to create an event.`);
      return null;
    }
    if (typeof v !== 'string') throw failure(`${name} must be text.`);
    if (v.length > 1024) throw failure(`${name} is too long.`);
    return v.trim();
  };

  const calendarId = text(params.calendar_id, 'calendar_id', false) ?? 'primary';
  if (!CALENDAR_ID.test(calendarId)) throw failure('calendar_id is malformed.');

  const start = text(params.start, 'start', true) as string;
  const end = text(params.end, 'end', true) as string;
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(start);

  if (allDay !== /^\d{4}-\d{2}-\d{2}$/.test(end)) {
    throw failure(
      'start and end must be the same kind: both dates for an all-day event, or ' +
        'both date-times.',
    );
  }
  if (!allDay) {
    for (const [name, value] of [['start', start], ['end', end]] as const) {
      if (Number.isNaN(new Date(value).getTime())) throw failure(`${name} is not a date-time.`);
    }
  }

  // A timed event must carry its zone: an assumed one writes a gig an hour out.
  const timeZone = text(params.time_zone, 'time_zone', false);
  if (!allDay && !timeZone) {
    throw failure(
      'time_zone is required for a timed event, as an IANA name such as ' +
        'Europe/Madrid. Without it the time is guesswork, and a gig written an ' +
        'hour out looks exactly like a correct one.',
    );
  }

  if (new Date(end).getTime() < new Date(start).getTime()) {
    throw failure('The event ends before it starts.');
  }

  // Google treats an all-day `end.date` as exclusive, so `end` equal to `start`
  // is an empty range; a timed event of zero length is refused too.
  if (end === start) {
    throw failure(
      allDay
        ? `An all-day event ends on the following day: Google reads the end date as ` +
            `exclusive, so a single day on ${start} is start ${start}, end ` +
            `${new Date(new Date(start).getTime() + 86_400_000).toISOString().slice(0, 10)}.`
        : 'The event starts and ends at the same moment. Give it a duration.',
    );
  }

  return {
    calendar_id: calendarId,
    summary: text(params.summary, 'summary', true) as string,
    start,
    end,
    time_zone: allDay ? null : timeZone,
    location: text(params.location, 'location', false),
    description: text(params.description, 'description', false),
    color_id: params.color === undefined || params.color === null || params.color === ''
      ? null
      : colorIdFor(params.color),
  };
};

/** How an event reads to a person checking it against a page. */
const renderDraft = (draft: EventDraft): string => {
  const allDay = draft.time_zone === null;
  const lines = [
    `Title:    ${draft.summary}`,
    allDay
      ? `When:     ${draft.start} to ${draft.end} (all day)`
      : `When:     ${draft.start} to ${draft.end} (${draft.time_zone})`,
  ];
  if (draft.location) lines.push(`Where:    ${draft.location}`);
  if (draft.description) lines.push(`Notes:    ${draft.description}`);
  if (draft.color_id) lines.push(`Colour:   ${colorName(draft.color_id)}`);
  lines.push(`Calendar: ${draft.calendar_id}`);
  return lines.join('\n');
};

/**
 * Everything already on the stretch the event would occupy, not just its first
 * day. `timeMax` and an all-day `end` are both exclusive, so the window is the
 * draft's own range.
 */
const occupying = async (token: string, draft: EventDraft) => {
  const { events } = await listEvents(
    token,
    draft.calendar_id,
    undefined,
    `${draft.start.slice(0, 10)}T00:00:00Z`,
    `${draft.end.slice(0, 10)}T23:59:59Z`,
  );
  return events;
};

/**
 * Say which kind of "already taken": a cancelled event sits in the calendar's
 * bin for 30 days, still holding its id.
 */
const describeDuplicate = async (
  token: string,
  calendarId: string,
  eventId: string,
): Promise<GraphError> => {
  try {
    const res = await calendarGet(
      `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      token,
    );
    const existing = (await res.json()) as CalendarEvent;
    if (existing.status === 'cancelled') {
      return failure(
        'This exact event was created before and then deleted, and it is still ' +
          "in that calendar's bin, which holds its id. Nothing was duplicated " +
          'and nothing new was created. To bring it back, restore it from the ' +
          "calendar's bin in Google Calendar — Google keeps it for 30 days. " +
          'Creating it again here will keep failing until then.',
      );
    }
  } catch {
    // Fall through: not being able to look it up is not worth failing over,
    // and the safe half of the answer is true either way.
  }
  return failure(
    'That event is already in the calendar — this exact event was created ' +
      'before, so nothing was duplicated.',
  );
};

/** The Google payload for a draft, id included. Shared so a create and a
 * reschedule cannot drift into writing different shapes for the same values. */
const eventBody = async (draft: EventDraft) => {
  const allDay = draft.time_zone === null;
  return {
    id: await idempotencyId(draft),
    summary: draft.summary,
    start: allDay ? { date: draft.start } : { dateTime: draft.start, timeZone: draft.time_zone },
    end: allDay ? { date: draft.end } : { dateTime: draft.end, timeZone: draft.time_zone },
    ...(draft.location ? { location: draft.location } : {}),
    ...(draft.description ? { description: draft.description } : {}),
    ...(draft.color_id ? { colorId: draft.color_id } : {}),
  };
};

/**
 * Create the event, in one call (0009): a created event is visible and can be
 * deleted. The result carries the event as written and what else is on those
 * dates, listed before writing.
 */
export async function createEvent(
  token: string,
  params: Record<string, unknown>,
  record: RecordWrite = recordWrite,
) {
  const draft = draftFrom(params);
  refuseUnsettled(draft);

  const existing = await occupying(token, draft);
  const body = await eventBody(draft);

  let res: Response;
  try {
    res = await calendarInsertEvent(draft.calendar_id, body, token);
  } catch (err) {
    // The id is taken: looked up, because "already there" and "in the bin" need
    // different answers.
    if (err instanceof DuplicateEventError) {
      throw await describeDuplicate(token, draft.calendar_id, body.id);
    }
    throw err;
  }
  const created = (await res.json()) as CalendarEvent;

  // Recorded where the event is created, so no path reaches the write without a
  // trace.
  await record({
    operation: 'create_calendar_event',
    summary: renderDraft(draft),
    target: `${draft.calendar_id}/${created.id ?? 'unknown'}`,
    source_page: typeof params.source_page === 'string' ? params.source_page : null,
  });

  return {
    created: shapeEvent(created),
    link: created.htmlLink ?? null,
    calendar_id: draft.calendar_id,
    written: renderDraft(draft),
    existing_in_range: existing,
  };
}

// -------------------------------------------------------- removing an event

/**
 * Fetch the event as it stands, for an operation allowed only on events this
 * tool created.
 */
const fetchForDeletion = async (
  token: string,
  calendarId: string,
  eventId: string,
  verb = 'deleted',
) => {
  if (!EVENT_ID.test(eventId)) throw failure('event_id is malformed.');
  if (!CALENDAR_ID.test(calendarId)) throw failure('calendar_id is malformed.');

  // Only an event this tool created (the `artist` prefix) can be moved this
  // way; checked before the fetch.
  if (!eventId.startsWith(ARTIST_ID_PREFIX)) {
    throw failure(
      `That event was not created by artist-mcp, so it cannot be ${verb} here. ` +
        'Only events this tool created can be touched by it — anything else is ' +
        "the musician's own, and belongs to them to change in Google Calendar.",
    );
  }

  const res = await calendarGet(
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    token,
  );
  // The prefix says only that this tool made the id: since then the event may
  // have gained guests or a recurrence, so the shared refusals apply.
  return refuseUnchangeable((await res.json()) as CalendarEvent, verb);
};

/**
 * The events no change or removal should reach, whoever made them: someone
 * else's invitation, a whole recurring series, an entry that is not an ordinary
 * event. Every path that writes to an existing event goes through it.
 */
const refuseUnchangeable = (event: CalendarEvent, verb: string): CalendarEvent => {
  // Your copy of someone else's invitation. Editing it changes nothing for
  // them, and deleting it is declining, which is a message to the organiser.
  if (event.organizer?.self === false && (event.attendees ?? []).some((a) => a.self)) {
    throw failure(
      `That event is an invitation from ${event.organizer.displayName ?? event.organizer.email ?? 'someone else'}, ` +
        `so it cannot be ${verb} here. Respond to it in Google Calendar.`,
    );
  }
  if (event.recurrence) {
    throw failure(
      `That is a whole recurring series, which cannot be ${verb} here: a mistake ` +
        'would rewrite every occurrence at once. Name one occurrence instead; ' +
        'list_events returns them separately.',
    );
  }
  if (event.eventType && event.eventType !== 'default') {
    throw failure(`That is a ${event.eventType} entry, not an ordinary event, so it cannot be ${verb} here.`);
  }
  return event;
};

/**
 * An instant, written in the zone it belongs to: Google often answers in UTC,
 * and printed beside the event's zone it reads as local time.
 */
const inZone = (value: string | null, zone: string | null): string => {
  if (value === null) return 'unknown';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  if (!zone) return `${at.toISOString().replace('.000Z', 'Z')} (UTC)`;
  try {
    const shown = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(at);
    return `${shown} (${zone})`;
  } catch {
    // An unknown zone name is not a reason to render nothing; say the instant
    // and admit the zone could not be applied.
    return `${at.toISOString().replace('.000Z', 'Z')} (UTC; ${zone} not recognised)`;
  }
};

/** How a deletion reads to someone deciding whether to allow it. */
const renderExisting = (e: CalendarEvent, calendarId: string): string => {
  const start = eventTime(e.start);
  const end = eventTime(e.end);
  const zone = start.time_zone ?? end.time_zone;
  const lines = [
    `Title:    ${e.summary ?? '(no title)'}`,
    start.all_day
      ? `When:     ${start.value} to ${end.value} (all day)`
      : `When:     ${inZone(start.value, zone)} to ${inZone(end.value, zone)}`,
  ];
  if (e.location) lines.push(`Where:    ${e.location}`);
  if (e.description) lines.push(`Notes:    ${e.description}`);
  if (e.colorId) lines.push(`Colour:   ${colorName(e.colorId)}`);
  lines.push(`Calendar: ${calendarId}`);
  return lines.join('\n');
};

// ------------------------------------------- changing any event (0013)

/**
 * Fetch any event for a change, and refuse what no change should reach (see
 * `refuseUnchangeable`).
 */
const fetchForChange = async (
  token: string,
  calendarId: string,
  eventId: string,
  verb: string,
): Promise<CalendarEvent> => {
  if (!EVENT_ID.test(eventId)) throw failure('event_id is malformed.');
  if (!CALENDAR_ID.test(calendarId)) throw failure('calendar_id is malformed.');

  const res = await calendarGet(
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    token,
  );
  return refuseUnchangeable((await res.json()) as CalendarEvent, verb);
};

/**
 * The confirmation for a change: binds the event as it is now (its etag) and
 * exactly what would happen to it.
 */
const confirmationFor = async (
  kind: string,
  calendarId: string,
  eventId: string,
  etag: string | undefined,
  change: unknown,
): Promise<string> => {
  const data = new TextEncoder().encode(
    JSON.stringify([kind, calendarId, eventId, etag ?? '', change]),
  );
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

const attendeeNote = (e: CalendarEvent): string | null => {
  const others = (e.attendees ?? []).filter((a) => !a.self).length;
  return others > 0
    ? `This event has ${others} other attendee${others === 1 ? '' : 's'}. Their copies change ` +
        'too, and none of them is emailed about it.'
    : null;
};

const calendarIdFrom = (params: Record<string, unknown>): string =>
  typeof params.calendar_id === 'string' && params.calendar_id.trim()
    ? params.calendar_id.trim()
    : 'primary';

/**
 * Remove one event. One this tool created goes in one call; any other is
 * returned with a confirmation token first and deleted only on a second call
 * carrying it. The whole event is recorded as the pre-image.
 */
export async function deleteEvent(
  token: string,
  params: Record<string, unknown>,
  record: RecordWrite = recordWrite,
) {
  const calendarId = calendarIdFrom(params);
  const eventId = typeof params.event_id === 'string' ? params.event_id.trim() : '';
  const event = await fetchForChange(token, calendarId, eventId, 'deleted');
  const written = renderExisting(event, calendarId);

  if (!eventId.startsWith(ARTIST_ID_PREFIX)) {
    const expected = await confirmationFor('delete', calendarId, eventId, event.etag, null);
    if (params.confirmation_token !== expected) {
      if (params.confirmation_token !== undefined && params.confirmation_token !== null) {
        throw failure(
          'That confirmation does not match the event as it is now, so nothing was ' +
            'deleted. It may have changed since it was shown. Ask again to see it.',
        );
      }
      return {
        deleted: null,
        preview: written,
        attendees: attendeeNote(event),
        confirmation_token: expected,
        calendar_id: calendarId,
        event_id: eventId,
      };
    }
  }

  await calendarDeleteEvent(calendarId, eventId, token);

  await record({
    operation: 'delete_calendar_event',
    summary: written,
    target: `${calendarId}/${eventId}`,
    source_page: typeof params.source_page === 'string' ? params.source_page : null,
    pre_image: JSON.stringify(event),
  });

  return { deleted: written, calendar_id: calendarId, event_id: eventId };
}

/** The fields an edit may change, as a caller names them. */
const EDITABLE = ['summary', 'start', 'end', 'time_zone', 'location', 'description', 'color'] as const;

/**
 * Change one event in place: title, times, location, notes or colour. Two
 * calls: the first returns the event, the change and a token binding both; the
 * second sends one PATCH guarded by the etag. See 0013.
 */
export async function editEvent(
  token: string,
  params: Record<string, unknown>,
  record: RecordWrite = recordWrite,
) {
  const calendarId = calendarIdFrom(params);
  const eventId = typeof params.event_id === 'string' ? params.event_id.trim() : '';

  const given = EDITABLE.filter((f) => params[f] !== undefined && params[f] !== null);
  if (given.length === 0) {
    throw failure(`Name what to change: ${EDITABLE.join(', ')}.`);
  }
  if (given.includes('start') !== given.includes('end')) {
    throw failure('Give start and end together, so the event cannot end before it starts.');
  }

  const event = await fetchForChange(token, calendarId, eventId, 'changed');
  const current = eventTime(event.start);
  const currentEnd = eventTime(event.end);

  // Validated as a whole event, so every rule a create keeps holds for the
  // result: same kind of start and end, a zone for a timed event, a real span.
  const merged = draftFrom({
    calendar_id: calendarId,
    summary: params.summary ?? event.summary ?? '(no title)',
    start: params.start ?? current.value,
    end: params.end ?? currentEnd.value,
    time_zone: params.time_zone ?? current.time_zone ?? currentEnd.time_zone,
    location: params.location ?? event.location,
    description: params.description ?? event.description,
  });

  // Unsettled values are refused only where they are being written: an edit is
  // not blocked by something the musician already had on the event.
  refuseUnsettled({
    calendar_id: calendarId,
    summary: given.includes('summary') ? merged.summary : '',
    start: given.includes('start') ? merged.start : '',
    end: given.includes('end') ? merged.end : '',
    time_zone: null,
    location: given.includes('location') ? merged.location : null,
    description: given.includes('description') ? merged.description : null,
  });

  const allDay = merged.time_zone === null;
  const body: Record<string, unknown> = {};
  const changes: string[] = [];
  if (given.includes('summary')) {
    body.summary = merged.summary;
    changes.push(`Title:    ${event.summary ?? '(no title)'} → ${merged.summary}`);
  }
  if (given.includes('start') || given.includes('time_zone')) {
    body.start = allDay ? { date: merged.start } : { dateTime: merged.start, timeZone: merged.time_zone };
    body.end = allDay ? { date: merged.end } : { dateTime: merged.end, timeZone: merged.time_zone };
    changes.push(
      `When:     → ${merged.start} to ${merged.end} ${allDay ? '(all day)' : `(${merged.time_zone})`}`,
    );
  }
  if (given.includes('location')) {
    body.location = merged.location ?? '';
    changes.push(`Where:    ${event.location ?? '(none)'} → ${merged.location ?? '(none)'}`);
  }
  if (given.includes('description')) {
    body.description = merged.description ?? '';
    changes.push('Notes:    replaced');
  }
  if (given.includes('color')) {
    const colorId = colorIdFor(params.color);
    body.colorId = colorId;
    changes.push(`Colour:   ${colorName(event.colorId)} → ${colorName(colorId)}`);
  }

  const expected = await confirmationFor('edit', calendarId, eventId, event.etag, body);
  if (params.confirmation_token !== expected) {
    if (params.confirmation_token !== undefined && params.confirmation_token !== null) {
      throw failure(
        'That confirmation does not match this change to the event as it is now, ' +
          'so nothing was written. Ask again to see it.',
      );
    }
    return {
      changed: null,
      before: renderExisting(event, calendarId),
      changes: changes.join('\n'),
      attendees: attendeeNote(event),
      confirmation_token: expected,
      calendar_id: calendarId,
      event_id: eventId,
    };
  }
  if (!event.etag) {
    throw failure('Google returned no version for that event, so it cannot be changed safely.');
  }

  const res = await calendarPatchEvent(calendarId, eventId, body, event.etag, token);
  const after = (await res.json()) as CalendarEvent;
  const written = renderExisting(after, calendarId);

  await record({
    operation: 'edit_calendar_event',
    summary: `${changes.join('; ')}\n${written}`,
    target: `${calendarId}/${eventId}`,
    source_page: typeof params.source_page === 'string' ? params.source_page : null,
    pre_image: JSON.stringify(event),
  });

  return { changed: written, changes: changes.join('\n'), calendar_id: calendarId, event_id: eventId };
}

// ---------------------------------------------------- rescheduling an event

/**
 * Moving an event is a create and a delete, not an update: the id is a hash of
 * the content, so patching the date would leave an id that no longer describes
 * it. The new event is written first, so an interruption leaves a visible
 * duplicate rather than a gap. Reminders set on the old event do not come
 * across.
 */

/**
 * The source event and the destination draft. `to_calendar_id` defaults to the
 * event's own calendar, so a move in time and a move between calendars are one
 * operation.
 */
const rescheduleFrom = (params: Record<string, unknown>) => {
  const fromCalendarId =
    typeof params.calendar_id === 'string' && params.calendar_id.trim()
      ? params.calendar_id.trim()
      : 'primary';
  const eventId = typeof params.event_id === 'string' ? params.event_id.trim() : '';
  const toCalendarId =
    typeof params.to_calendar_id === 'string' && params.to_calendar_id.trim()
      ? params.to_calendar_id.trim()
      : fromCalendarId;

  const draft = draftFrom({ ...params, calendar_id: toCalendarId });
  return { fromCalendarId, eventId, draft };
};

/** Refuse a reschedule that would not change anything. */
const refuseUnchanged = async (eventId: string, draft: EventDraft): Promise<void> => {
  if ((await idempotencyId(draft)) === eventId) {
    throw failure(
      'Those are the values the event already has, so there is nothing to ' +
        'reschedule. Change the date, the title or the calendar, or leave the ' +
        'event alone.',
    );
  }
};

/**
 * Write the new event, then remove the old one; each half is recorded under its
 * own operation name.
 */
export async function rescheduleEvent(
  token: string,
  params: Record<string, unknown>,
  record: RecordWrite = recordWrite,
) {
  const { fromCalendarId, eventId, draft } = rescheduleFrom(params);
  const existing = await fetchForDeletion(token, fromCalendarId, eventId, 'rescheduled');

  refuseUnsettled(draft);
  await refuseUnchanged(eventId, draft);
  // A move is not a recolour: without a colour named, the old one comes along.
  if (params.color === undefined || params.color === null) draft.color_id = existing.colorId ?? null;

  // The destination stretch, as a create lists it: an event already sitting
  // there is what a move most often collides with.
  const occupied = await occupying(token, draft);
  const removed = renderExisting(existing, fromCalendarId);
  const body = await eventBody(draft);

  // New first. Interrupted here, nothing has been lost.
  let res: Response;
  try {
    res = await calendarInsertEvent(draft.calendar_id, body, token);
  } catch (err) {
    if (err instanceof DuplicateEventError) {
      throw await describeDuplicate(token, draft.calendar_id, body.id);
    }
    throw err;
  }
  const created = (await res.json()) as CalendarEvent;

  await record({
    operation: 'create_calendar_event',
    summary: renderDraft(draft),
    target: `${draft.calendar_id}/${created.id ?? 'unknown'}`,
    source_page: typeof params.source_page === 'string' ? params.source_page : null,
  });

  // A failure to remove the old event is reported, so the musician knows which
  // of the two to remove.
  try {
    await calendarDeleteEvent(fromCalendarId, eventId, token);
  } catch (err) {
    throw failure(
      'The new event was created, but the old one could not be removed, so both ' +
        `are now on the calendar. Remove "${existing.summary ?? '(no title)'}" ` +
        `(${eventId}) in ${fromCalendarId} by hand, or call ` +
        'delete_calendar_event for it. The ' +
        `underlying error was: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await record({
    operation: 'delete_calendar_event',
    summary: removed,
    target: `${fromCalendarId}/${eventId}`,
    source_page: typeof params.source_page === 'string' ? params.source_page : null,
  });

  return {
    removed,
    written: renderDraft(draft),
    created: shapeEvent(created),
    link: created.htmlLink ?? null,
    from_calendar_id: fromCalendarId,
    calendar_id: draft.calendar_id,
    old_event_id: eventId,
    existing_in_range: occupied,
  };
}
