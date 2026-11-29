import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createEvent, deleteEvent, idempotencyId, refuseUnsettled } from '../dist/calendar.js';
import { recordWrite, auditPath } from '../dist/audit.js';

/**
 * Redirected away from the real audit log before any test runs; node --test
 * gives each file its own process.
 */
process.env.ARTIST_MCP_AUDIT = join(
  await mkdtemp(join(tmpdir(), 'artist-audit-suite-')),
  'writes.log',
);

const withFetch = async (impl, run) => {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
};

const draft = {
  calendar_id: 'primary',
  summary: 'Quartet at St Mary',
  start: '2026-10-16T20:00:00',
  end: '2026-10-16T22:00:00',
  time_zone: 'Europe/Madrid',
  location: null,
  description: null,
};

const params = {
  calendar_id: 'primary',
  summary: 'Quartet at St Mary',
  start: '2026-10-16T20:00:00',
  end: '2026-10-16T22:00:00',
  time_zone: 'Europe/Madrid',
};

const emptyDay = async () => new Response(JSON.stringify({ items: [] }), { status: 200 });

// ------------------------------------------------------------- the refusals

test('an unsettled value is refused, in every spelling the pack uses', () => {
  for (const bad of ['UNKNOWN', 'unknown', 'TBC', 'tbd', 'Venue ??', 'St Mary (TBC)']) {
    assert.throws(
      () => refuseUnsettled({ ...draft, location: bad }),
      /not settled/,
      `${bad} was not refused`,
    );
  }
  // And it says which field, so the musician knows what to settle.
  assert.throws(() => refuseUnsettled({ ...draft, summary: 'Wedding TBC' }), /The title is not settled/);
});

test('a settled value that merely contains those letters is not refused', () => {
  assert.doesNotThrow(() => refuseUnsettled({ ...draft, summary: 'Unknown Pleasures tribute night' }));
  assert.doesNotThrow(() => refuseUnsettled({ ...draft, location: 'Tbilisi Hall' }));
});

test('a timed event with no time zone is refused rather than guessed', async () => {
  const { time_zone, ...noZone } = params;
  await assert.rejects(
    () => withFetch(emptyDay, () => createEvent('t', noZone)),
    /time_zone is required/,
  );
});

test('a mismatched start and end kind is refused', async () => {
  await assert.rejects(
    () => withFetch(emptyDay, () => createEvent('t', { ...params, start: '2026-10-16' })),
    /same kind/,
  );
});

/**
 * Google reads an all-day `end.date` as exclusive, so equal dates are an empty
 * range.
 */
test('an all-day event ending on its own start date is refused, with the fix', async () => {
  await assert.rejects(
    () =>
      withFetch(emptyDay, () =>
        createEvent('t', {
          summary: 'Classical Horizons',
          start: '2028-09-11',
          end: '2028-09-11',
        }),
      ),
    /exclusive.*2028-09-12/s,
  );
});

test('a zero-length timed event is refused', async () => {
  await assert.rejects(
    () => withFetch(emptyDay, () => createEvent('t', { ...params, end: params.start })),
    /same moment/,
  );
});

test('an event that ends before it starts is refused', async () => {
  await assert.rejects(
    () => withFetch(emptyDay, () => createEvent('t', { ...params, end: '2026-10-16T19:00:00' })),
    /ends before it starts/,
  );
});

// ---------------------------------------------------------- one call (0009)

/**
 * One call since 0009; a token from an older client is ignored, not refused.
 */
test('a create writes the event in one call, once', async () => {
  let posted;
  let posts = 0;
  const result = await withFetch(
    async (url, init) => {
      if (init?.method === 'POST') {
        posts += 1;
        posted = { url, body: JSON.parse(init.body) };
        return new Response(
          JSON.stringify({ id: posted.body.id, summary: draft.summary, htmlLink: 'https://cal/x' }),
          { status: 200 },
        );
      }
      return emptyDay();
    },
    () => createEvent('t', { ...params, confirmation_token: 'left-over-from-an-old-client' }),
  );

  assert.equal(posts, 1);
  assert.match(posted.url, /\/calendars\/primary\/events$/);
  assert.equal(posted.body.summary, draft.summary);
  // Timed events must carry their zone to Google, not an ambient local one.
  assert.equal(posted.body.start.timeZone, 'Europe/Madrid');
  assert.equal(posted.body.start.dateTime, draft.start);
  assert.equal(result.link, 'https://cal/x');
  assert.match(result.written, /Quartet at St Mary/);
});

test('an all-day event is sent as a date, not a midnight date-time', async () => {
  let body;
  await withFetch(
    async (url, init) => {
      if (init?.method === 'POST') {
        body = JSON.parse(init.body);
        return new Response(JSON.stringify({ id: body.id }), { status: 200 });
      }
      return emptyDay();
    },
    () =>
      createEvent('t', {
        calendar_id: 'primary',
        summary: draft.summary,
        start: '2026-10-16',
        end: '2026-10-17',
      }),
  );
  assert.equal(body.start.date, '2026-10-16');
  assert.equal(body.start.dateTime, undefined);
});

// ---------------------------------------------------------- double booking

/**
 * Derived from the payload alone, so double-booking protection does not depend
 * on a token.
 */
test('the event id is stable for a payload', async () => {
  const id = await idempotencyId(draft);
  assert.equal(id, await idempotencyId({ ...draft }));
  // Google's rules: base32hex, 5 to 1024 characters.
  assert.match(id, /^[0-9a-v]{5,1024}$/);
  assert.notEqual(id, await idempotencyId({ ...draft, start: '2026-10-17T20:00:00' }));
});

test('a duplicate still on the calendar is reported as already there', async () => {
  const err = await withFetch(
    async (url, init) =>
      init?.method === 'POST'
        ? new Response('{"error":{"message":"duplicate"}}', { status: 409 })
        : new Response(JSON.stringify({ id: 'x', status: 'confirmed' }), { status: 200 }),
    () => createEvent('t', params).then(() => null, (e) => e),
  );
  assert.match(err.message, /already in the calendar/);
  assert.doesNotMatch(err.message, /refused/);
});

/**
 * A trashed event still holds its id, so the answer must say it is in the bin.
 */
test('a duplicate sitting in the bin says so, and says how to get it back', async () => {
  const err = await withFetch(
    async (url, init) =>
      init?.method === 'POST'
        ? new Response('{"error":{"message":"duplicate"}}', { status: 409 })
        : new Response(JSON.stringify({ id: 'x', status: 'cancelled' }), { status: 200 }),
    () => createEvent('t', params).then(() => null, (e) => e),
  );
  assert.match(err.message, /bin/);
  assert.match(err.message, /30 days/);
  assert.doesNotMatch(err.message, /already in the calendar/);
});

test('a lookup that fails falls back to the answer that is true either way', async () => {
  const err = await withFetch(
    async (url, init) =>
      init?.method === 'POST'
        ? new Response('{"error":{"message":"duplicate"}}', { status: 409 })
        : // The range listing before the write still answers; only the lookup of
          // the taken id fails, which is the case this test is about.
          String(url).includes('timeMin')
          ? emptyDay()
          : new Response('nope', { status: 500 }),
    () => createEvent('t', params).then(() => null, (e) => e),
  );
  assert.match(err.message, /already in the calendar|nothing was duplicated/);
});

test('a failed create is attempted exactly once', async () => {
  let posts = 0;
  await withFetch(
    async (url, init) => {
      if (init?.method === 'POST') {
        posts += 1;
        return new Response('{"error":{"message":"boom"}}', { status: 500 });
      }
      return emptyDay();
    },
    () => createEvent('t', params).then(() => null, () => null),
  );
  assert.equal(posts, 1);
});

// ------------------------------------------- what the preview used to show

/** Taken before the write, so the new event is not in it. */
test('the result shows what the event was written among', async () => {
  const result = await withFetch(
    async (url, init) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ id: 'new' }), { status: 200 })
        : new Response(
            JSON.stringify({
              items: [{ id: 'a', summary: 'Rehearsal', start: { dateTime: '2026-10-16T10:00:00Z' } }],
            }),
            { status: 200 },
          ),
    () => createEvent('t', params),
  );

  assert.equal(result.existing_in_range.length, 1);
  assert.equal(result.existing_in_range[0].summary, 'Rehearsal');
  assert.match(result.written, /Europe\/Madrid/);
});

// ---------------------------------------------------------------- the audit

test('a write leaves a line naming what, where and from which page', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'artist-audit-'));
  const previous = process.env.ARTIST_MCP_AUDIT;
  process.env.ARTIST_MCP_AUDIT = join(dir, 'writes.log');
  try {
    await recordWrite({
      operation: 'create_calendar_event',
      summary: 'Quartet at St Mary',
      target: 'primary/abc',
      source_page: 'page-id-1',
    });
    const line = JSON.parse(await readFile(auditPath(), 'utf8'));
    assert.equal(line.target, 'primary/abc');
    assert.equal(line.source_page, 'page-id-1');
    assert.ok(line.at, 'no timestamp');
  } finally {
    if (previous === undefined) delete process.env.ARTIST_MCP_AUDIT;
    else process.env.ARTIST_MCP_AUDIT = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test('an unwritable audit does not turn a successful write into a failure', async () => {
  // A file standing where a directory would have to be. ENOTDIR on every
  // platform, unlike a path such as /proc/... which exists on Linux and not on
  // macOS and so tests something different depending on where it runs.
  const dir = await mkdtemp(join(tmpdir(), 'artist-audit-'));
  const blocker = join(dir, 'in-the-way');
  await writeFile(blocker, 'not a directory');

  const previous = process.env.ARTIST_MCP_AUDIT;
  process.env.ARTIST_MCP_AUDIT = join(blocker, 'writes.log');
  try {
    await recordWrite({ operation: 'x', summary: 'y', target: 'z' });
  } finally {
    if (previous === undefined) delete process.env.ARTIST_MCP_AUDIT;
    else process.env.ARTIST_MCP_AUDIT = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * The audit is written where the event is made, so a caller reaching
 * createEvent directly still leaves a trace.
 */
test('creating an event writes the audit line, not the tool that called it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'artist-audit-'));
  const previous = process.env.ARTIST_MCP_AUDIT;
  process.env.ARTIST_MCP_AUDIT = join(dir, 'writes.log');
  try {
      await withFetch(
      async (url, init) =>
        init?.method === 'POST'
          ? new Response(JSON.stringify({ id: 'created-id' }), { status: 200 })
          : emptyDay(),
      () => createEvent('t', { ...params, source_page: 'page-7' }),
    );

    const line = JSON.parse(await readFile(join(dir, 'writes.log'), 'utf8'));
    assert.equal(line.operation, 'create_calendar_event');
    assert.equal(line.target, 'primary/created-id');
    assert.equal(line.source_page, 'page-7');
    // What was written, as the musician would read it back — an id alone does
    // not tell someone a week later what they are looking at.
    assert.match(line.summary, /Quartet at St Mary/);
  } finally {
    if (previous === undefined) delete process.env.ARTIST_MCP_AUDIT;
    else process.env.ARTIST_MCP_AUDIT = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test('a refused create leaves no audit line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'artist-audit-'));
  const previous = process.env.ARTIST_MCP_AUDIT;
  process.env.ARTIST_MCP_AUDIT = join(dir, 'writes.log');
  try {
    await withFetch(emptyDay, () =>
      createEvent('t', { ...params, location: 'TBC' }).then(() => null, () => null),
    );
    await assert.rejects(() => readFile(join(dir, 'writes.log'), 'utf8'), /ENOENT/);
  } finally {
    if (previous === undefined) delete process.env.ARTIST_MCP_AUDIT;
    else process.env.ARTIST_MCP_AUDIT = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ deleting

const ARTIST_EVENT = {
  id: 'artistabc123',
  summary: 'Quartet at St Mary',
  start: { dateTime: '2026-10-16T20:00:00+02:00', timeZone: 'Europe/Madrid' },
  end: { dateTime: '2026-10-16T22:00:00+02:00', timeZone: 'Europe/Madrid' },
};

const serving = (event) => async (url, init) => {
  if (init?.method === 'DELETE') return new Response(null, { status: 204 });
  return new Response(JSON.stringify(event), { status: 200 });
};

test('an event this tool did not create is shown first, not deleted', async () => {
  let deletes = 0;
  const result = await withFetch(
    async (url, init) => {
      if (init?.method === 'DELETE') deletes += 1;
      return serving({ ...ARTIST_EVENT, id: 'musician1', etag: '"1"' })(url, init);
    },
    () => deleteEvent('t', { event_id: 'musician1' }),
  );
  assert.equal(deletes, 0);
  assert.equal(result.deleted, null);
  assert.match(result.preview, /Quartet at St Mary/);
  assert.match(result.confirmation_token, /^[0-9a-f]{16}$/);
});

test('a malformed id is refused before anything is fetched', async () => {
  let fetched = 0;
  await withFetch(
    async (...args) => {
      fetched += 1;
      return serving(ARTIST_EVENT)(...args);
    },
    () => assert.rejects(() => deleteEvent('t', { event_id: '' }), /malformed/),
  );
  assert.equal(fetched, 0);
});

test('a delete removes it in one call, and records what it said', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'artist-audit-'));
  const previous = process.env.ARTIST_MCP_AUDIT;
  process.env.ARTIST_MCP_AUDIT = join(dir, 'writes.log');
  try {
    let deleted;
    await withFetch(
      async (url, init) => {
        if (init?.method === 'DELETE') {
          deleted = String(url);
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify(ARTIST_EVENT), { status: 200 });
      },
      () => deleteEvent('t', { event_id: ARTIST_EVENT.id }),
    );

    assert.match(deleted, /\/events\/artistabc123\?sendUpdates=none$/);

    // The whole event, not a reference to it: nobody notices an absence, so the
    // record has to be enough to put it back by hand.
    const line = JSON.parse(await readFile(join(dir, 'writes.log'), 'utf8'));
    assert.equal(line.operation, 'delete_calendar_event');
    assert.match(line.summary, /Quartet at St Mary/);
    // Written in the event's own zone, not as the UTC instant Google answers
    // with: an audit line is read by a person deciding whether to put the event
    // back, and 18:00Z labelled Europe/Madrid is a 20:00 gig described wrongly.
    assert.match(line.summary, /20:00/);
    assert.match(line.summary, /Europe\/Madrid/);
    assert.doesNotMatch(line.summary, /18:00/);
  } finally {
    if (previous === undefined) delete process.env.ARTIST_MCP_AUDIT;
    else process.env.ARTIST_MCP_AUDIT = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test('an event already gone is not reported as a failure', async () => {
  await withFetch(
    async (url, init) =>
      init?.method === 'DELETE'
        ? new Response(null, { status: 410 })
        : new Response(JSON.stringify(ARTIST_EVENT), { status: 200 }),
    () => deleteEvent('t', { event_id: ARTIST_EVENT.id }),
  );
});

test('a refused delete leaves no audit line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'artist-audit-'));
  const previous = process.env.ARTIST_MCP_AUDIT;
  process.env.ARTIST_MCP_AUDIT = join(dir, 'writes.log');
  try {
    await withFetch(serving(ARTIST_EVENT), () =>
      deleteEvent('t', { event_id: 'notours123' }).then(() => null, () => null),
    );
    await assert.rejects(() => readFile(join(dir, 'writes.log'), 'utf8'), /ENOENT/);
  } finally {
    if (previous === undefined) delete process.env.ARTIST_MCP_AUDIT;
    else process.env.ARTIST_MCP_AUDIT = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

/** Google answers in UTC while the event carries its own zone. */
test('a deletion result shows the time in the event zone, not the UTC instant', async () => {
  const { deleted: preview } = await withFetch(serving(ARTIST_EVENT), () =>
    deleteEvent('t', { event_id: ARTIST_EVENT.id }),
  );
  assert.match(preview, /20:00/);
  assert.match(preview, /Europe\/Madrid/);
  assert.doesNotMatch(preview, /18:00/);
});

test('an event with no zone is labelled UTC rather than silently localised', async () => {
  const noZone = {
    ...ARTIST_EVENT,
    start: { dateTime: '2026-10-16T20:00:00Z' },
    end: { dateTime: '2026-10-16T22:00:00Z' },
  };
  const { deleted: preview } = await withFetch(serving(noZone), () =>
    deleteEvent('t', { event_id: noZone.id }),
  );
  assert.match(preview, /UTC/);
});

test('a caller-supplied recorder is used instead of the file', async () => {
  const recorded = [];
  await withFetch(
    async (url, init) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ id: 'created-id' }), { status: 200 })
        : emptyDay(),
    () =>
      createEvent('t', { ...params, source_page: 'page-9' }, async (e) =>
        void recorded.push(e),
      ),
  );

  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].operation, 'create_calendar_event');
  assert.equal(recorded[0].source_page, 'page-9');
  assert.match(recorded[0].summary, /Quartet at St Mary/);
});

test('a deletion reaches the supplied recorder too', async () => {
  const recorded = [];
  await withFetch(serving(ARTIST_EVENT), () =>
    deleteEvent('t', { event_id: ARTIST_EVENT.id }, async (e) =>
      void recorded.push(e),
    ),
  );
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].operation, 'delete_calendar_event');
  assert.match(recorded[0].summary, /Quartet at St Mary/);
});
