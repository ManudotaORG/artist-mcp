/** OneNote: the working unit. One page is one unit of work. */

import { createHash } from 'node:crypto';
import { MAX_TEXT_CHARS } from './attachments.js';
import { GraphError } from './client.js';
import { FANOUT_LIMIT, GRAPH_BATCH_SIZE, graphBatchGet, graphGet, mapWithConcurrency } from './api.js';
import { pageResources, type PageResource } from './page-attachments.js';
import { editablePartsFrom, type EditablePart } from './onenote-patch.js';

/**
 * A key derived from this account's notebook names, order and case normalised,
 * so a notebook choice can be checked against the list on any instance without
 * shared state. Not a secret.
 */
export const notebookKeyFor = (names: readonly string[]): string =>
  createHash('sha256')
    .update([...names].map((n) => n.trim().toLowerCase()).sort().join('\n'))
    .digest('hex')
    .slice(0, 8);

/** Graph ids are opaque, but they are concatenated into URLs, so they are checked like any other value. */
const ONENOTE_ID = /^[A-Za-z0-9!._~-]{1,300}$/;

type OneNotePage = {
  id: string;
  title?: string;
  lastModifiedDateTime?: string;
  links?: { oneNoteClientUrl?: { href?: string }; oneNoteWebUrl?: { href?: string } };
};

export type OneNoteSection = {
  id: string;
  displayName?: string;
  lastModifiedDateTime?: string;
  parentNotebook?: { displayName?: string };
};

export type NoteSummary = {
  id: string;
  title: string;
  section: string | null;
  notebook: string | null;
  last_modified: string | null;
  /**
   * Whether `last_modified` is the creation date rather than a modification
   * date (see `pageDatesAreCreationDates`).
   */
  date_is_creation?: boolean;
  /**
   * Where the page opens, on the web and in the app (`onenote:`), as the
   * listing gives it; a link cannot be built from an id.
   */
  web_url?: string;
  client_url?: string;
};

export type SectionSummary = {
  id: string;
  name: string;
  notebook: string | null;
  /** When anything in the section last changed. This field does work. */
  last_modified: string | null;
  pages: number;
};

/**
 * Whether this account reports page modification times at all. On some storage
 * clusters Graph returns the creation date in `lastModifiedDateTime`,
 * undocumented and not universal. Detected by contradiction: a section that
 * changed more recently than every page in it proves page dates are frozen. A
 * page whose dates are equal is ambiguous, so it proves nothing. Recomputed per
 * call.
 */
export const pageDatesAreCreationDates = (
  sections: readonly { last_modified: string | null }[],
  pagesBySection: readonly (readonly { last_modified: string | null }[])[],
): boolean =>
  sections.some((section, i) => {
    const pages = pagesBySection[i] ?? [];
    if (section.last_modified === null || pages.length === 0) return false;
    const newest = pages.reduce((a, p) => ((p.last_modified ?? '') > a ? (p.last_modified ?? '') : a), '');
    if (newest === '') return false;
    return section.last_modified > newest;
  });

/**
 * OneNote nests deeply and emits entities for accented characters. Order
 * matters in two places, both marked.
 */
export const htmlToText = (html: string): string =>
  html
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    // A to-do tag is an attribute, so it is turned into text before the tag
    // strip below, and above the <li> rule, which rewrites the opening tag.
    // `span` because OneNote moves a tag sent on `<p>` inside a cell onto a
    // `<span>`.
    .replace(/<(p|li|span)[^>]*data-tag="[^"]*\bto-do:completed\b[^"]*"[^>]*>/gi, '$&[x] ')
    .replace(/<(p|li|span)[^>]*data-tag="[^"]*\bto-do\b(?!:)[^"]*"[^>]*>/gi, '$&[ ] ')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    // Numeric entities first: OneNote emits these for accented characters, so
    // without this "Müller" arrives as "M&#252;ller".
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    // U+FFFC marks an embedded object's anchor: replaced by a space, not
    // deleted (it falls between two words) and not named (the anchor is not
    // where the object is).
    .replace(/\uFFFC/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    // &amp; last, so "&amp;lt;" does not become "<".
    .replace(/&amp;/g, '&')
    // Flatten the indentation and stray blank lines the nesting leaves behind.
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * Every section on the account. Its lastModifiedDateTime tracks change; a
 * page's may not.
 */
const SECTIONS_PATH = '/me/onenote/sections';
const SECTIONS_PER_PAGE = 100;
/** Far above any real account; a guard against a listing that never ends. */
const MAX_SECTION_PAGES = 50;

/**
 * Every section on the account, or in one notebook. The narrowed form filters
 * the account-wide listing: `/notebooks/{id}/sections` omits sections inside a
 * section group.
 */
const fetchSections = async (token: string, notebookId?: string): Promise<OneNoteSection[]> => {
  const filter =
    notebookId === undefined
      ? ''
      : `&$filter=${encodeURIComponent(`parentNotebook/id eq '${notebookId}'`)}`;
  // Paged with $skip until a response comes back short: this endpoint returns
  // at most 100 sections and sends no @odata.nextLink for the rest.
  const sections: OneNoteSection[] = [];
  for (let page = 0; ; page++) {
    if (page === MAX_SECTION_PAGES) {
      throw new GraphError(`Section listing did not end after ${MAX_SECTION_PAGES} pages.`, false);
    }
    const res = await graphGet(
      `${SECTIONS_PATH}?$select=id,displayName,lastModifiedDateTime` +
        `&$expand=parentNotebook($select=displayName)&$top=${SECTIONS_PER_PAGE}` +
        filter +
        (page === 0 ? '' : `&$skip=${page * SECTIONS_PER_PAGE}`),
      token,
    );
    const value = ((await res.json()) as { value?: OneNoteSection[] }).value ?? [];
    sections.push(...value);
    if (value.length < SECTIONS_PER_PAGE) return sections;
  }
};

/**
 * Which notebooks this account has: one Graph request, since `parentNotebook`
 * expands inline on the sections call. Counted in sections, not pages, because
 * a page count costs a request per section.
 */
/** Notebook names and ids, without their sections. Paged like the sections are. */
const fetchNotebooks = async (token: string): Promise<{ id: string; name: string }[]> => {
  const notebooks: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  for (let page = 0; ; page++) {
    if (page === MAX_SECTION_PAGES) {
      throw new GraphError(`Notebook listing did not end after ${MAX_SECTION_PAGES} pages.`, false);
    }
    const res = await graphGet(
      `/me/onenote/notebooks?$select=id,displayName&$top=${SECTIONS_PER_PAGE}` +
        (page === 0 ? '' : `&$skip=${page * SECTIONS_PER_PAGE}`),
      token,
    );
    const value =
      ((await res.json()) as { value?: { id?: string; displayName?: string }[] }).value ?? [];
    // An endpoint that ignored $skip would hand back the same hundred forever.
    const fresh = value.filter((n) => typeof n.id === 'string' && !seen.has(n.id));
    for (const n of fresh) {
      seen.add(n.id as string);
      notebooks.push({ id: n.id as string, name: n.displayName ?? '(unnamed notebook)' });
    }
    if (value.length < SECTIONS_PER_PAGE || fresh.length === 0) return notebooks;
  }
};

/**
 * Which notebooks this account has and, given one by name, only that notebook's
 * sections: two requests whatever the account's size (0016). `scoped` says
 * which happened; both return the same `notebook_key`. A name matching no
 * notebook, or several, takes the full path.
 */
export const listNotebooks = async (
  token: string,
  { notebook }: { notebook?: string } = {},
): Promise<{
  notebooks: { name: string; sections: number | null }[];
  section_list: OneNoteSection[];
  notebook_key: string;
  scoped?: true;
}> => {
  if (notebook !== undefined) {
    const wanted = notebook.trim().toLowerCase();
    const all = await fetchNotebooks(token);
    const matches = all.filter((n) => n.name.trim().toLowerCase() === wanted);
    if (matches.length === 1 && ONENOTE_ID.test(matches[0].id)) {
      const [chosen] = matches;
      const sections = await fetchSections(token, chosen.id);
      const own = sections.filter((sec) => typeof sec.id === 'string' && ONENOTE_ID.test(sec.id)).length;
      return {
        notebooks: all.map((n) => ({ name: n.name, sections: n.id === chosen.id ? own : null })),
        section_list: sections,
        notebook_key: keyFor(all),
        scoped: true,
      };
    }
  }

  // The same sections request listNotes needs, so a caller can hand it back
  // instead of paying twice.
  const [named, sections] = await Promise.all([fetchNotebooks(token), fetchSections(token)]);

  const counts = new Map<string, number>();
  for (const section of sections) {
    if (typeof section.id !== 'string' || !ONENOTE_ID.test(section.id)) continue;
    const name = section.parentNotebook?.displayName ?? '(unnamed notebook)';
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  // Every notebook either listing knows, so an empty one still shows. The key
  // comes from the notebook listing alone.
  const names = [...new Set([...named.map((n) => n.name), ...counts.keys()])];
  return {
    notebooks: names.map((name) => ({ name, sections: counts.get(name) ?? 0 })),
    section_list: sections,
    notebook_key: keyFor(named),
  };
};

/**
 * The notebook_key, from the notebook listing's names alone, so both paths
 * agree.
 */
const keyFor = (named: readonly { name: string }[]): string =>
  notebookKeyFor([...new Set(named.map((n) => n.name))]);

/**
 * Not `/me/onenote/pages`: on an account with many sections Graph fails the
 * whole request with 20266. Sections are enumerated and their pages fetched per
 * section. Do not "simplify" this back.
 */
/** How a section name is compared: case and whitespace runs ignored, nothing else. */
export const sectionKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Graph caps a page listing here, and the walk does not page past it. See #178. */
export const PAGE_LISTING_CAP = 100;

export const listNotes = async (
  token: string,
  {
    section,
    notebook,
    sections: known,
    since,
  }: { section?: string; notebook?: string; sections?: OneNoteSection[]; since?: string } = {},
): Promise<{
  notes: NoteSummary[];
  sections: SectionSummary[];
  /** Whether `last_modified` on every page is really its creation date. */
  page_dates_are_creation_dates: boolean;
  /**
   * Every section on the account, by name, when `section` narrowed the walk, so
   * a name that matched nothing can be compared against something.
   */
  all_sections?: { name: string; notebook: string | null }[];
  /** Sections `since` left unlisted, because nothing in them changed after it. */
  sections_unchanged?: number;
}> => {
  const startedAt = Date.now();
  let sectionCount = 0;
  let unchanged = 0;
  let failure: string | null = null;

  try {
  // A list the caller already fetched through listNotebooks is used as is.
  // Its ids are re-checked below like any other value before they reach a URL.
  const sections = Array.isArray(known) ? known : await fetchSections(token);

  const valid = sections.filter((s) => typeof s.id === 'string' && ONENOTE_ID.test(s.id));

  // Narrowed before the fan-out. Matched on the whole name, not a substring,
  // with runs of whitespace as one space.
  const wanted = section === undefined ? undefined : sectionKey(section);
  // A chosen notebook narrows the walk before any page is fetched.
  const inNotebook = notebook?.trim().toLowerCase();
  const inScope = valid.filter(
    (s) =>
      (wanted === undefined || sectionKey(s.displayName ?? '') === wanted) &&
      (inNotebook === undefined || (s.parentNotebook?.displayName ?? '').trim().toLowerCase() === inNotebook),
  );

  // `since` narrows the walk by each section's own timestamp, which moves when
  // any page in it changes. A section with no usable date is listed, and a
  // named `section` is never filtered.
  const cutoff = since === undefined || wanted !== undefined ? undefined : parseSince(since);
  const usable =
    cutoff === undefined
      ? inScope
      : inScope.filter((s) => {
          const at = Date.parse(s.lastModifiedDateTime ?? '');
          return Number.isNaN(at) || at >= cutoff;
        });
  unchanged = inScope.length - usable.length;
  sectionCount = usable.length;

  // Batched, twenty sections a round trip. A section that fails fails the
  // listing: a partial page list read as the whole notebook is the wrong
  // answer.
  const listed = await graphBatchGet(
    usable.map(
      (section) =>
        `/me/onenote/sections/${section.id}/pages` +
        // createdDateTime only so the two dates can be compared; `links`
        // because where a page opens cannot be worked out from its id.
        `?$select=id,title,createdDateTime,lastModifiedDateTime,links&$top=${PAGE_LISTING_CAP}`,
    ),
    token,
  );
  const perSection = listed.map((result, i) => {
    if (!result.ok) throw new GraphError(result.error, false);
    const section = usable[i];
    const pages = (result.body as { value?: OneNotePage[] } | undefined)?.value ?? [];
    return pages.map((p) => ({
      id: p.id,
      title: p.title ?? '(untitled)',
      section: section.displayName ?? null,
      notebook: section.parentNotebook?.displayName ?? null,
      last_modified: p.lastModifiedDateTime ?? null,
      ...(typeof p.links?.oneNoteWebUrl?.href === 'string' ? { web_url: p.links.oneNoteWebUrl.href } : {}),
      ...(typeof p.links?.oneNoteClientUrl?.href === 'string'
        ? { client_url: p.links.oneNoteClientUrl.href }
        : {}),
    }));
  });

  const sectionSummaries: SectionSummary[] = usable.map((section, i) => ({
    id: section.id,
    name: section.displayName ?? '(unnamed section)',
    notebook: section.parentNotebook?.displayName ?? null,
    last_modified: section.lastModifiedDateTime ?? null,
    pages: (perSection[i] ?? []).length,
  }));

  const creationDates = pageDatesAreCreationDates(sectionSummaries, perSection);

  // Newest first, matching the order the single-call version happened to
  // return; pages with no timestamp sort last rather than jumping to the top.
  const notes = perSection
    .flat()
    .map((n) => ({ ...n, date_is_creation: creationDates }))
    .sort((a, b) => (b.last_modified ?? '').localeCompare(a.last_modified ?? ''));

  // Sections newest first for the same reason, and because when page dates are
  // useless this is the ordering the caller actually reads.
  const sectionList = sectionSummaries.sort((a, b) =>
    (b.last_modified ?? '').localeCompare(a.last_modified ?? ''),
  );

  const skipped = cutoff === undefined ? {} : { sections_unchanged: unchanged };
  if (wanted === undefined && inNotebook === undefined) {
    return { notes, sections: sectionList, page_dates_are_creation_dates: creationDates, ...skipped };
  }
  return {
    notes,
    sections: sectionList,
    page_dates_are_creation_dates: creationDates,
    ...skipped,
    all_sections: valid.map((s) => ({
      name: s.displayName ?? '(unnamed section)',
      notebook: s.parentNotebook?.displayName ?? null,
    })),
  };
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    // Logged in a `finally`, so a run that threw is measured too.
    console.warn(
      `[artist-mcp] list_notes sections=${sectionCount} ` +
        (unchanged > 0 ? `unchanged_skipped=${unchanged} ` : '') +
        `elapsed=${Date.now() - startedAt}ms` +
        (failure === null ? '' : ` failed=${failure}`),
    );
  }
};

/**
 * The sections that changed within a window, for accounts whose page dates
 * carry no modification time. A section's timestamp moves when any page in it
 * is edited; what is lost is which page.
 */
export const narrowSections = <T extends { last_modified: string | null }>(
  sections: readonly T[],
  since: string | undefined,
): { sections: T[]; undated: number } => {
  if (since === undefined) return { sections: [...sections], undated: 0 };
  const cutoff = parseSince(since);
  let undated = 0;
  const matched = sections.filter((s) => {
    if (s.last_modified === null) {
      undated += 1;
      return false;
    }
    const at = Date.parse(s.last_modified);
    if (Number.isNaN(at)) {
      undated += 1;
      return false;
    }
    return at >= cutoff;
  });
  return { sections: matched, undated };
};

/**
 * Narrowing pages by their own dates, after the walk (which is already narrowed
 * by section dates). Separate from `listNotes` so it is testable without a
 * Graph stub.
 */
export type Narrowing = { since?: string; limit?: number };

export type NarrowedNotes<T> = {
  notes: T[];
  /** How many matched before `limit` cut the list, so a partial is never read as the whole. */
  matched: number;
  /** Pages dropped for having no timestamp at all, reported rather than silently excluded. */
  undated: number;
};

/**
 * A date with no time means the start of that day. An unparseable value is
 * refused: a filter that silently does nothing returns the whole notebook.
 */
const parseSince = (since: string): number => {
  const trimmed = since.trim();
  const value = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00Z` : trimmed);
  if (Number.isNaN(value)) {
    throw new GraphError(
      `Could not read "${since}" as a date. Pass an ISO date such as 2026-08-10.`,
      false,
    );
  }
  return value;
};

/** Generic over the summary shape: only the timestamp is narrowed on. */
export const narrowNotes = <T extends { last_modified: string | null }>(
  notes: T[],
  { since, limit }: Narrowing = {},
): NarrowedNotes<T> => {
  let undated = 0;
  let matched = notes;

  if (since !== undefined) {
    const cutoff = parseSince(since);
    matched = notes.filter((note) => {
      // No timestamp is not evidence of being recent. Excluded from the window
      // rather than guessed into it, the same refusal intake applies elsewhere.
      if (note.last_modified === null) {
        undated += 1;
        return false;
      }
      const at = Date.parse(note.last_modified);
      if (Number.isNaN(at)) {
        undated += 1;
        return false;
      }
      return at >= cutoff;
    });
  }

  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new GraphError(`limit must be a whole number of at least 1, not ${limit}.`, false);
  }

  return {
    notes: limit === undefined ? matched : matched.slice(0, limit),
    matched: matched.length,
    undated,
  };
};

/**
 * Graph's `previewText` is a plain prefix of about 300 characters: the top of a
 * page, not a summary of it.
 */
const PREVIEW_FLOOR = 40;

/**
 * Graph truncates without saying so, so a preview at about full length is the
 * only sign a page continues. Set below the observed cap because the cut lands
 * on a word boundary.
 */
const PREVIEW_LIKELY_CAP = 250;

/** What a fallback read returns, so a derived sketch is worth more than the preview it replaced. */
const DERIVED_SKETCH_CHARS = 600;

export type NoteSketch = NoteSummary & {
  /** The opening of the page, or null when neither route could produce one. */
  sketch: string | null;
  /** Where it came from. Never inferred by the caller — a prefix and a read are not the same evidence. */
  source: 'preview' | 'page' | 'none';
  /** Why the page had to be read, when it did. */
  fell_back: string | null;
  /** True when the page continues past the sketch, which for a preview is usually. */
  more: boolean;
  chars_total: number | null;
  error: string | null;
};

/**
 * How long a survey may spend before it returns what it has. The hosted route
 * dies at sixty seconds, so it returns partial results rather than nothing.
 */
export const MAP_DEADLINE_MS = 45_000;

/**
 * A page the deadline came before: never to be read as a page with nothing on
 * it.
 */
export const NOT_REACHED = Symbol('not reached');

/**
 * Work that has started, raced against the deadline; one that loses is reported
 * as not reached. Abandoned, not cancelled, and the `catch` keeps a late
 * rejection from surfacing.
 */
export const beforeDeadline = <T>(
  work: Promise<T>,
  stopAt: number,
  now: () => number,
): Promise<T | typeof NOT_REACHED> => {
  work.catch(() => {});
  const remaining = stopAt - now();
  if (remaining <= 0) return Promise.resolve(NOT_REACHED);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cut = new Promise<typeof NOT_REACHED>((resolve) => {
    timer = setTimeout(() => resolve(NOT_REACHED), remaining);
  });
  return Promise.race([work, cut]).finally(() => clearTimeout(timer));
};

type MapNotesOptions = {
  deadlineMs?: number;
  /** Injectable so a test can reach the deadline without spending the time. */
  now?: () => number;
};

export type MapNotesResult = {
  sketches: NoteSketch[];
  read_in_full: number;
  /** Pages the deadline cut off. Unsurveyed, and reported as such. */
  not_reached: number;
  elapsed_ms: number;
};

/**
 * Sketch every page in one notebook through `/preview`, for triage without
 * reading it all. A page whose preview is missing or too thin is read in full,
 * and the answer says which went that way.
 */
export const mapNotes = async (
  token: string,
  pages: NoteSummary[],
  { deadlineMs = MAP_DEADLINE_MS, now = Date.now }: MapNotesOptions = {},
): Promise<MapNotesResult> => {
  const mapStartedAt = now();
  const stopAt = mapStartedAt + deadlineMs;
  // Logged at the start too, so a hung map is visible.
  console.warn(`[artist-mcp] map_notes start pages=${pages.length} deadline=${deadlineMs}ms`);

  // Held outside the try so the `finally` can report them whatever happens.
  let sketched = 0;
  let readInFull = 0;
  let notReached = 0;
  let mapFailure: string | null = null;

  try {
  // Previews first, in batches: a group starts only before the deadline and
  // gets only until it (see `beforeDeadline`).
  const previews: (string | Error | typeof NOT_REACHED)[] = new Array(pages.length).fill(NOT_REACHED);
  // One batch per group, so the deadline is checked before every round trip.
  const GROUP = GRAPH_BATCH_SIZE;
  for (let i = 0; i < pages.length; i += GROUP) {
    if (now() >= stopAt) break;
    const group = pages.slice(i, i + GROUP);
    const results = await beforeDeadline(
      graphBatchGet(
        group.map((page) => `/me/onenote/pages/${encodeURIComponent(page.id)}/preview`),
        token,
      ),
      stopAt,
      now,
    );
    // The batch outlived the deadline: its pages stay not reached, and so do
    // the groups after it.
    if (results === NOT_REACHED) break;
    results.forEach((result, j) => {
      previews[i + j] = result.ok
        ? String((result.body as { previewText?: string | null } | undefined)?.previewText ?? '').trim()
        : new Error(result.error);
    });
  }

  const outcomes = await mapWithConcurrency(pages, FANOUT_LIMIT, async (page, index): Promise<NoteSketch | typeof NOT_REACHED> => {
    const got = previews[index];
    if (got === NOT_REACHED) {
      notReached += 1;
      return NOT_REACHED;
    }

    const base = { ...page, chars_total: null as number | null, error: null as string | null };

    let preview = '';
    let reason: string | null = null;
    if (got instanceof Error) {
      reason = `the preview call failed (${got.message})`;
    } else {
      preview = got;
      // A preview this thin cannot separate a working unit from a stray
      // note, which is the one thing the map exists to do.
      if (preview === '') reason = 'the page has no preview text';
      else if (preview.length < PREVIEW_FLOOR) reason = `the preview was only ${preview.length} characters`;
    }

    if (reason === null) {
      return {
        ...base,
        sketch: preview,
        source: 'preview',
        fell_back: null,
        // A preview at full length is the only sign there is more: inferred,
        // and reported as an inference.
        more: preview.length >= PREVIEW_LIKELY_CAP,
      };
    }

    // Case by case, and only for the pages that need it — and only while there
    // is time. A fallback is a whole page read, the slowest thing this does.
    if (now() >= stopAt) {
      notReached += 1;
      return NOT_REACHED;
    }
    try {
      const read = await beforeDeadline(readNote(token, page.id), stopAt, now);
      if (read === NOT_REACHED) {
        notReached += 1;
        return NOT_REACHED;
      }
      const { text, chars_total } = read;
      return {
        ...base,
        sketch: text.slice(0, DERIVED_SKETCH_CHARS),
        source: 'page',
        fell_back: reason,
        more: chars_total > DERIVED_SKETCH_CHARS,
        chars_total,
      };
    } catch (err) {
      // Both routes failed. Reported as a gap, never dropped from the map:
      // a page missing from a survey reads as a page that is not there.
      return {
        ...base,
        sketch: null,
        source: 'none',
        fell_back: reason,
        more: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  const sketches = outcomes.filter((o): o is NoteSketch => o !== NOT_REACHED);
  sketched = sketches.length;
  readInFull = sketches.filter((s) => s.source === 'page').length;

  return {
    sketches,
    read_in_full: readInFull,
    not_reached: notReached,
    elapsed_ms: now() - mapStartedAt,
  };
  } catch (err) {
    mapFailure = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    // Where the time went, logged on every run, failed ones included.
    console.warn(
      `[artist-mcp] map_notes pages=${pages.length} sketched=${sketched} ` +
        `read_in_full=${readInFull} not_reached=${notReached} ` +
        `elapsed=${now() - mapStartedAt}ms` +
        (mapFailure === null ? '' : ` failed=${mapFailure}`),
    );
  }
};

/** A page attachment as `read_note` reports it: named, never read. */
export type PageAttachment = Omit<PageResource, 'position'>;

export type NoteContent = {
  title: string;
  text: string;
  /** What is attached to the page: listed, never read. */
  attachments: PageAttachment[];
  chars_total: number;
  /**
   * The page's editable parts, when this install holds `onenote-edit`; null
   * otherwise.
   */
  editable: EditablePart[] | null;
  /** The raw page, ids included. Only when the dispatcher's caller asked with `include_html`. */
  html?: string;
  parts_total: number;
  part: number;
  /** The part to ask for next, or null when the page is finished. */
  next_from_part: number | null;
};

/**
 * Read one page, in parts only when it is too long for one answer. Parts, not
 * offsets: `htmlToText` collapses whitespace, so an offset would silently move
 * under an edit, while a part count visibly changes.
 */
export const readNote = async (
  token: string,
  noteId: unknown,
  fromPart: unknown = 1,
  { withEditIds = false, withHtml = false }: { withEditIds?: boolean; withHtml?: boolean } = {},
): Promise<NoteContent> => {
  if (typeof noteId !== 'string' || !ONENOTE_ID.test(noteId)) {
    throw new GraphError('note_id is missing or malformed.', false);
  }
  // Encoded, and shape-checked above, so it can only ever be one path segment.
  const id = encodeURIComponent(noteId);

  // `includeIDs=true` makes an element addressable at no cost; the ids are
  // stripped from the text.
  const content = await graphGet(`/me/onenote/pages/${id}/content?includeIDs=true`, token);
  const html = await content.text();
  // The title is in the page's own <title>, so no second request.
  const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? htmlToText(`<p>${titleMatch[1]}</p>`).trim() || undefined : undefined;
  const text = htmlToText(html);
  const attachments = pageResources(html).map(({ position: _position, ...rest }) => rest);

  // Only for an install that can act on them.
  const editable = withEditIds ? editablePartsFrom(html, { full: false }) : null;

  const requested = typeof fromPart === 'number' ? fromPart : Number(fromPart ?? 1);
  const parts = Math.max(1, Math.ceil(text.length / MAX_TEXT_CHARS));
  const part = Math.min(
    Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : 1),
    parts,
  );

  return {
    title: title ?? '(untitled)',
    // On every part, not only the first. A caller reading part 3 of a long page
    // is as entitled to know what is attached as one reading part 1.
    attachments,
    text: text.slice((part - 1) * MAX_TEXT_CHARS, part * MAX_TEXT_CHARS),
    chars_total: text.length,
    parts_total: parts,
    part,
    next_from_part: part < parts ? part + 1 : null,
    editable,
    // The page as Graph returned it, ids included, only for the task view's
    // tick (0023). Never set by a tool handler.
    ...(withHtml ? { html } : {}),
  };
};
