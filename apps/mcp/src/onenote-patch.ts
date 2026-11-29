/**
 * Editing a page this tool created. Ownership is Microsoft's to enforce:
 * `Notes.ReadWrite.CreatedByApp` refuses a page the musician wrote (401 40003).
 * What is here is what makes a replace permissible: **it may not proceed unless
 * the content it destroys has been captured first.** OneNote keeps no version
 * and no recycle bin. See 0004.
 *
 * Three facts about Graph's patch API: 1. A `data-id` target must carry a `#`;
 * without it Graph answers 20134, "no such target". 2. 20138 means the element
 * resolved and does not support that action (a paragraph always refuses
 * `append`). 3. Replace requires the generated id, except for the title and
 * images in a div. Generated ids come only with `includeIDs=true` and may
 * change after any update, so they are read right before the command that uses
 * them.
 */

import { onenotePageContent, onenotePatchPage } from './api.js';
import { randomUUID } from 'node:crypto';
import { type RecordWrite, type WriteRecord } from './audit.js';
import { GraphError } from './client.js';
import { appendRows, updateRow } from './onenote-rows.js';

export const failure = (message: string): GraphError => new GraphError(message, false);

/**
 * A generated id as Graph emits it: `p:{guid}{40}`, or
 * `div:{guid}{42}:{guid}{45}` for a nested div. Shape-checked: it is
 * concatenated into a command and decides what is destroyed.
 */
const GENERATED_ID =
  /^(?:p|div|ol|ul|li|table|img|object|h[1-6]):\{[0-9a-fA-F-]{36}\}\{\d+\}(?::\{[0-9a-fA-F-]{36}\}\{\d+\})?$/;

export const isGeneratedId = (id: string): boolean => GENERATED_ID.test(id);

export type PageTargets = {
  /** Author-supplied, addressed with a leading `#`. Usable for append only. */
  dataIds: string[];
  /** Graph-generated, addressed bare. Required for replace. */
  generatedIds: string[];
};

/**
 * What the page offers as targets, from `GET .../content?includeIDs=true`.
 * `data-id` is ours and survives a round trip; `id` is Graph's and moves, and a
 * replace needs it.
 */
export const readTargets = (html: string): PageTargets => ({
  dataIds: [...html.matchAll(/\sdata-id="([^"]+)"/g)].map((m) => m[1]),
  generatedIds: [...html.matchAll(/\sid="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((id) => isGeneratedId(id)),
});

/**
 * Cut one element, with its children, out of the page HTML. Depth-counted: a
 * lazy match returns a fragment whenever the target has children. Undefined
 * when the markup does not balance.
 */
export const extractElement = (
  html: string,
  attr: 'id' | 'data-id',
  value: string,
): string | undefined => {
  const quoted = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const open = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\b${attr}="${quoted}"[^>]*>`, 'i').exec(html);
  if (open === null) return undefined;

  const tag = open[1];
  const step = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi');
  step.lastIndex = open.index;

  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = step.exec(html)) !== null) {
    // A self-closing tag enters and leaves in one token.
    if (match[2] === '/') continue;
    depth += match[1] === '/' ? -1 : 1;
    if (depth === 0) return html.slice(open.index, match.index + match[0].length);
  }

  return undefined;
};

/**
 * The content a replace is about to destroy. Throws rather than returning
 * undefined, so no caller can carry on with nothing held back.
 */
export const preImage = (html: string, generatedId: string): string => {
  if (!isGeneratedId(generatedId)) {
    throw failure(
      `"${generatedId}" is not a generated element id. A replace has to name one, ` +
        'read from the page immediately beforehand.',
    );
  }

  const captured = extractElement(html, 'id', generatedId);
  if (captured === undefined) {
    throw failure(
      'The element to be replaced could not be read back from the page, so what ' +
        'the change would overwrite cannot be captured. Nothing was changed. ' +
        'OneNote keeps no version of a page, so a replace without that capture ' +
        'would be unrecoverable.',
    );
  }

  return captured;
};

export type PatchCommand = {
  target: string;
  action: 'append' | 'replace' | 'insert';
  content: string;
  /** Only an insert has one. Graph ignores it elsewhere rather than refusing. */
  position?: 'before' | 'after';
};

/**
 * Append to a container. `body` and `title` are keywords; anything else is
 * addressed by `data-id` with a `#`.
 */
export const appendCommand = (target: string, contentHtml: string): PatchCommand => {
  if (target === 'title') {
    throw failure('A title cannot be appended to; it can only be replaced.');
  }

  return {
    target: target === 'body' || isGeneratedId(target) ? target : `#${target.replace(/^#/, '')}`,
    action: 'append',
    content: contentHtml,
  };
};

/**
 * Replace one element, named by its generated id. A `data-id` is refused: Graph
 * accepts one for a replace on images and objects only.
 */
export const replaceCommand = (generatedId: string, contentHtml: string): PatchCommand => {
  if (!isGeneratedId(generatedId)) {
    throw failure(
      `A replace must name a generated element id, not "${generatedId}". Read the ` +
        'page with includeIDs=true and use the id it reports for the element.',
    );
  }

  return { target: generatedId, action: 'replace', content: contentHtml };
};

/**
 * Put a new element beside an existing one: the only way to reach the middle of
 * a page, since `append` reaches only the end. The anchor is its generated id.
 */
export const insertCommand = (
  generatedId: string,
  position: 'before' | 'after',
  contentHtml: string,
): PatchCommand => {
  if (!isGeneratedId(generatedId)) {
    throw failure(
      `An insert must name the generated id of the element to sit beside, not ` +
        `"${generatedId}". Read the page again and use the id it reports.`,
    );
  }

  return { target: generatedId, action: 'insert', position, content: contentHtml };
};

/**
 * XHTML entities: text composed from mail must not decide what the page's
 * markup says.
 */
export const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * Plain text as one `<p>`, line breaks preserved and nothing else interpreted.
 */
export const paragraph = (text: string): string => {
  const trimmed = text.trim();
  if (trimmed === '') throw failure('There is no text to write.');
  return `<p>${escapeXml(trimmed).replace(/\n/g, '<br/>')}</p>`;
};

/**
 * The markup a caller may send. Every tag, attribute and style is checked
 * against these sets, and anything outside them refuses the write rather than
 * being stripped: a stripped attribute writes a page that is subtly not what
 * was asked for.
 */
const ALLOWED_TAGS = new Set([
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'sub',
  'sup',
  'span',
  'div',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'a',
]);

/** `br` is the only empty element allowed; `img` and `object` are not content a caller composes. */
const VOID_TAGS = new Set(['br']);

const GLOBAL_ATTRS = new Set(['data-id', 'lang', 'style']);

const ATTRS_BY_TAG: Record<string, Set<string>> = {
  table: new Set(['border', 'width', 'cellpadding', 'cellspacing']),
  td: new Set(['colspan', 'rowspan', 'align', 'valign', 'width']),
  th: new Set(['colspan', 'rowspan', 'align', 'valign', 'width']),
  a: new Set(['href']),
  // A checkbox is a `data-tag` on a paragraph. Per tag: a tag on a cell or
  // heading renders a checkbox nobody asked for.
  p: new Set(['data-tag']),
  li: new Set(['data-tag']),
};

/**
 * The only `data-tag` values written: a task and a done task. Any other tag is
 * a judgement about the line.
 */
export const TASK_TAGS = new Set(['to-do', 'to-do:completed']);

/**
 * What a `style` may hold. Brackets and quotes are out, which removes
 * `url(...)` and `expression(...)`.
 */
const SAFE_STYLE = /^[-a-zA-Z0-9 _.,:;%#/]*$/;

/** Only what a musician's own note would contain. No `javascript:`, no `data:`. */
const SAFE_HREF = /^https?:\/\/[^\s"'<>]+$/;

/** Which parents a structural tag may sit under, so a malformed table is caught here. */
const REQUIRED_PARENT: Record<string, string[]> = {
  tr: ['table', 'thead', 'tbody'],
  td: ['tr'],
  th: ['tr'],
  thead: ['table'],
  tbody: ['table'],
  li: ['ul', 'ol'],
};

const ATTR = /([a-zA-Z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

const checkAttributes = (tag: string, raw: string): void => {
  ATTR.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR.exec(raw)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';

    if (name.startsWith('on')) {
      throw failure(`<${tag}> carries "${name}", which is a script handler. Nothing was written.`);
    }

    const allowed = GLOBAL_ATTRS.has(name) || (ATTRS_BY_TAG[tag]?.has(name) ?? false);
    if (!allowed) {
      throw failure(
        `<${tag}> carries the attribute "${name}", which this tool will not send to ` +
          'OneNote. Nothing was written. Keep the markup to tables, rows, cells, ' +
          'paragraphs, lists and simple emphasis.',
      );
    }

    if (name === 'data-tag' && !TASK_TAGS.has(value)) {
      throw failure(
        `<${tag}> carries data-tag="${value}", which this tool will not send to ` +
          'OneNote. Nothing was written. Only "to-do" and "to-do:completed" are ' +
          'written: an open task and a done one. Every other OneNote tag states ' +
          'something about the line — that it is important, or a question — and ' +
          'that is the musician\'s to say, not this tool\'s.',
      );
    }

    if (name === 'style' && !SAFE_STYLE.test(value)) {
      throw failure(
        `The style on <${tag}> contains something this tool will not send: ` +
          `"${value}". Nothing was written. Plain declarations such as ` +
          '"border:1pt solid #a3a3a3" are fine; brackets and quotes are not.',
      );
    }

    if (name === 'href' && !SAFE_HREF.test(value)) {
      throw failure(`The link "${value}" is not an http(s) address. Nothing was written.`);
    }
  }
};

/**
 * Well-formed, allowed and balanced, or nothing is sent. Returns the markup
 * unchanged: not a normaliser.
 */
export const validateFragment = (html: string): string => {
  const trimmed = html.trim();
  if (trimmed === '') throw failure('There is no content to write.');

  const stack: string[] = [];
  const step = /<(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)\s*>/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = step.exec(trimmed)) !== null) {
    const between = trimmed.slice(cursor, match.index);
    if (between.includes('<')) {
      throw failure(
        'That markup has a stray "<" in it, so it is not well-formed and OneNote ' +
          'would either refuse it or write something other than what was previewed. ' +
          'Nothing was written. Write a literal less-than as &lt;.',
      );
    }
    cursor = match.index + match[0].length;

    const closing = match[1] === '/';
    const tag = match[2].toLowerCase();
    const selfClosing = match[4] === '/';

    if (!ALLOWED_TAGS.has(tag)) {
      throw failure(
        `<${tag}> is not a tag this tool will send to OneNote. Nothing was written. ` +
          'Tables, rows, cells, paragraphs, headings, lists and simple emphasis are ' +
          'what a page is made of here.',
      );
    }

    if (closing) {
      const open = stack.pop();
      if (open !== tag) {
        throw failure(
          `That markup closes </${tag}> where <${open ?? 'nothing'}> was open. Malformed ` +
            'HTML in a patch can corrupt the page, and OneNote keeps no version of ' +
            'one, so nothing was written.',
        );
      }
      continue;
    }

    checkAttributes(tag, match[3]);

    const parents = REQUIRED_PARENT[tag];
    if (parents !== undefined && !parents.includes(stack[stack.length - 1] ?? '')) {
      throw failure(
        `<${tag}> has to sit inside ${parents.map((t) => `<${t}>`).join(' or ')}, and here ` +
          `it sits inside <${stack[stack.length - 1] ?? 'nothing'}>. Nothing was written.`,
      );
    }

    if (VOID_TAGS.has(tag)) {
      // `<br>` and `<br/>` both, since a caller writing HTML by hand produces
      // either and neither is a reason to refuse a table.
      continue;
    }
    if (selfClosing) {
      throw failure(`<${tag}/> cannot be empty. Nothing was written.`);
    }

    stack.push(tag);
  }

  if (trimmed.slice(cursor).includes('<')) {
    throw failure(
      'That markup ends in an unfinished tag. Nothing was written.',
    );
  }

  if (stack.length > 0) {
    throw failure(
      `That markup leaves <${stack[stack.length - 1]}> unclosed. Malformed HTML in a ` +
        'patch can corrupt the page, and OneNote keeps no version of one, so nothing ' +
        'was written.',
    );
  }

  return trimmed;
};

/**
 * The tag of the single element a fragment consists of, or undefined: a table
 * replaced by two tables is not one change.
 */
export const rootTag = (html: string): string | undefined => {
  const trimmed = html.trim();
  const open = /^<([a-zA-Z][a-zA-Z0-9]*)/.exec(trimmed);
  if (open === null) return undefined;

  // extractElement finds its opening tag by attribute, which a root has no
  // need of, so the balance is counted here directly rather than borrowed.
  const tag = open[1].toLowerCase();
  const step = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi');
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = step.exec(trimmed)) !== null) {
    if (match[2] === '/') continue;
    depth += match[1] === '/' ? -1 : 1;
    if (depth === 0) {
      return match.index + match[0].length === trimmed.length ? tag : undefined;
    }
  }
  return undefined;
};

export type EditablePart = {
  element_id: string;
  /** A table is replaced whole and with HTML; everything else takes plain text. */
  kind: 'text' | 'table';
  /** As the musician reads it: a table as its rows, anything else as its text. */
  text: string;
  /** The table this sits in, if it does. Null for a top-level element. */
  inside_table: string | null;
};

/** One change. A draft carries a list of these, even when the list has one entry. */
export type EditChange = {
  action: 'append' | 'replace' | 'insert';
  /** The generated id of the element to replace, or to sit beside. Absent for an append. */
  element_id: string | null;
  /** Plain text, escaped on the way out. Null when the change is markup. */
  text: string | null;
  /** Validated markup. Null when the change is plain text. */
  html: string | null;
  /** Which side of the anchor an insert lands on. Null otherwise. */
  position: 'before' | 'after' | null;
  /**
   * What the caller read in the element a replace overwrites or an insert sits
   * beside: its text, or a table's rows. Re-checked against the page just
   * before the write, so a page that moved is refused (0019). Null for an
   * append.
   */
  expect: string | string[][] | null;
};

export type EditDraft = {
  page_id: string;
  changes: EditChange[];
  source_page: string | null;
};

/** The first element of a fragment, taken whole; depth-counted. */
const firstElement = (
  html: string,
): { tag: string; attrs: string; inner: string; whole: string } | undefined => {
  const open = /<([a-zA-Z][a-zA-Z0-9]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/.exec(html);
  if (open === null || open.index !== html.search(/</)) return undefined;

  const tag = open[1].toLowerCase();
  const step = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi');
  step.lastIndex = open.index;

  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = step.exec(html)) !== null) {
    if (match[2] === '/') continue;
    depth += match[1] === '/' ? -1 : 1;
    if (depth === 0) {
      const end = match.index + match[0].length;
      return {
        tag,
        attrs: open[2],
        inner: html.slice(open.index + open[0].length, match.index),
        whole: html.slice(open.index, end),
      };
    }
  }

  return undefined;
};

const attributeOf = (attrs: string, name: string): string | undefined => {
  const found = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(attrs);
  return found === null ? undefined : found[1];
};

/**
 * What a replacement inherits from what it replaces when it specifies nothing
 * itself. Observed on real pages: a bordered table replaced by a bare `<table>`
 * comes back `border:0px`, and a heading (a `<p>` holding one styled span;
 * OneNote keeps no `h1`-`h6`) replaced by a bare `<p>` loses its span. So
 * presentational attributes are carried across, and the result says so. A
 * caller that styles its own content has decided. Never `id` or `data-id`,
 * which would address two elements.
 */
const INHERITED_ATTRS = ['style', 'lang', 'align', 'width', 'border', 'cellpadding', 'cellspacing'];

export const inherit = (
  targetHtml: string,
  contentHtml: string,
): { html: string; notes: string[] } => {
  const target = firstElement(targetHtml);
  const content = firstElement(contentHtml);
  if (target === undefined || content === undefined) return { html: contentHtml, notes: [] };

  const notes: string[] = [];
  let attrs = content.attrs;

  if (target.tag === content.tag) {
    for (const name of INHERITED_ATTRS) {
      const value = attributeOf(target.attrs, name);
      if (value === undefined || attributeOf(attrs, name) !== undefined) continue;
      attrs += ` ${name}="${value}"`;
      notes.push(`${name} of the ${target.tag} it replaces`);
    }
  }

  let inner = content.inner;

  // OneNote honours the `border` attribute on a `<table>`; a CSS border in the
  // style alone comes back `border:0px`.
  if (target.tag === 'table' && content.tag === 'table') {
    const bordered =
      /\bborder\s*=\s*"?[1-9]/.test(target.attrs) ||
      /border\s*:\s*(?!0)(\d*\.?\d+)\s*(px|pt|em)?\s+solid/i.test(target.attrs);

    let carried = false;
    if (bordered && !/\bborder\s*=/.test(attrs)) {
      attrs += ' border="1"';
      carried = true;
    }

    // The cells' own borders, only when the replacement styles no cell. Cell by
    // cell when the shapes agree, so a shaded header row stays the header's;
    // otherwise the style most cells carry.
    if (!/<t[dh]\b[^>]*\bstyle="/i.test(inner)) {
      const targetCells = target.inner.match(/<t[dh]\b[^>]*>/gi) ?? [];
      const styles = targetCells.map((cell) => /\bstyle="([^"]*)"/i.exec(cell)?.[1]);
      const replacementCells = inner.match(/<t[dh]\b[^>]*>/gi) ?? [];

      if (styles.some((style) => style !== undefined)) {
        const byIndex = replacementCells.length === targetCells.length;
        const commonest = [...styles.filter((s): s is string => s !== undefined)]
          .sort(
            (a, b) =>
              styles.filter((s) => s === b).length - styles.filter((s) => s === a).length,
          )[0];

        let seen = -1;
        inner = inner.replace(/<(t[dh])(\b[^>]*?)?>/gi, (whole, tag: string, rest: string) => {
          seen += 1;
          const style = byIndex ? styles[seen] : commonest;
          return style === undefined ? whole : `<${tag}${rest ?? ''} style="${style}">`;
        });
        carried = true;

        // Said in terms of cells, so what was copied onto what can be disagreed
        // with.
        notes.push(
          byIndex
            ? 'each cell keeps the styling of the cell it replaces, in order'
            : 'every cell takes the styling most of the replaced cells carried, ' +
              'because the replacement has a different number of them',
        );
      }
    }

    if (carried) notes.push('the borders of the table it replaces');
  }

  // Character formatting, which on these pages is where a heading lives. Only
  // when the target is exactly one styled span and the replacement carries no
  // styling of its own anywhere inside it.
  const wrapper = /^\s*<span\s+style="([^"]*)"\s*>([\s\S]*)<\/span>\s*$/i.exec(target.inner);
  if (
    wrapper !== null &&
    target.tag === content.tag &&
    !/<span\b/i.test(inner) &&
    !/\bstyle="/i.test(inner)
  ) {
    inner = `<span style="${wrapper[1]}">${inner}</span>`;
    notes.push(`the character styling inside the ${target.tag} it replaces`);
  }

  if (notes.length === 0) return { html: contentHtml, notes };

  const rebuilt = `<${content.tag}${attrs}>${inner}</${content.tag}>`;
  return {
    html: contentHtml.replace(content.whole, rebuilt),
    notes,
  };
};

/** As in onenote-write.ts: opaque, but concatenated into URLs. */
export const ONENOTE_ID = /^[A-Za-z0-9!._~-]{1,300}$/;

export const MAX_TEXT_CHARS = 4_000;

/**
 * Markup's ceiling: large enough for a whole roster table, since a table is
 * replaced whole. Larger is a page, which is created, not patched.
 */
const MAX_HTML_CHARS = 20_000;

/**
 * What a sibling insert may sit beside: `table` and `p`, verified; `h1`-`h6`
 * allowed though OneNote emits none. `li` and `div` were never probed.
 */
const ANCHORABLE = /^(?:p|h[1-6]|table):/;

/**
 * The most changes one call may carry: one change list should be readable to
 * the end.
 */
const MAX_CHANGES = 12;

const changeFrom = (params: Record<string, unknown>, where: string): EditChange => {
  const action = params.action;
  if (action !== 'append' && action !== 'replace' && action !== 'insert') {
    throw failure(
      `${where}: action must be 'append', 'replace' or 'insert'. Nothing else can be done to a page.`,
    );
  }

  const rawText = params.text;
  const rawHtml = params.html;
  const hasText = typeof rawText === 'string' && rawText.trim() !== '';
  const hasHtml = typeof rawHtml === 'string' && rawHtml.trim() !== '';

  // Two ways to say what to write, and exactly one of them per change. Silently
  // preferring one would mean a caller that filled in both gets a page holding
  // the half it was not looking at.
  if (hasText && hasHtml) {
    throw failure(
      `${where}: give either text or html, not both. text is written as one paragraph ` +
        'with nothing interpreted; html is markup and is what a table has to be written as.',
    );
  }
  if (!hasText && !hasHtml) {
    throw failure(`${where}: text or html is required — there is nothing to write.`);
  }

  if (hasText && (rawText as string).length > MAX_TEXT_CHARS) {
    throw failure(
      `${where}: that is ${(rawText as string).length} characters. An edit records a ` +
        `decision, not a page — ${MAX_TEXT_CHARS} is the most. A longer change is a new page.`,
    );
  }
  if (hasHtml && (rawHtml as string).length > MAX_HTML_CHARS) {
    throw failure(
      `${where}: that is ${(rawHtml as string).length} characters of markup. ` +
        `${MAX_HTML_CHARS} is the most a single change may carry.`,
    );
  }

  // Validated before the page is read, so malformed markup is refused first.
  const html = hasHtml ? validateFragment(rawHtml as string) : null;
  const text = hasText ? (rawText as string) : null;

  const elementId = params.element_id;
  const named = typeof elementId === 'string' && elementId !== '';

  if (action === 'append') {
    if (named) {
      throw failure(
        `${where}: an append goes at the end of the page and takes no element_id. To ` +
          'change something already written use replace, and to put something beside an ' +
          'existing element use insert.',
      );
    }
  } else if (!named || !isGeneratedId(elementId as string)) {
    throw failure(
      `${where}: a ${action} needs element_id — the generated id of the part to ` +
        `${action === 'replace' ? 'change' : 'sit beside'}, as read_note lists it. ` +
        'Read the page again if you do not have one.',
    );
  }

  const targetsTable = named && isTableId(elementId as string);

  // Graph's rules, stated where a caller meets them: `tr` and `td` support no
  // update, so a table changes by replacing the whole of it, which plain text
  // cannot express.
  if (action === 'replace' && targetsTable) {
    if (html === null) {
      throw failure(
        `${where}: a table is replaced with markup, not plain text — pass the whole new ` +
          'table as html, starting with <table> and ending with </table>. OneNote supports ' +
          'no update action on a row or a cell, so the whole table is the unit.',
      );
    }
    if (rootTag(html) !== 'table') {
      throw failure(
        `${where}: replacing a table has to yield exactly one table. Send one <table> ` +
          'element and nothing beside it.',
      );
    }
  }

  if (action === 'insert' && !ANCHORABLE.test(elementId as string)) {
    throw failure(
      `${where}: insert puts a new block beside a paragraph, a heading or a table, and ` +
        'element_id names none of those. Append reaches the end of the page, and a ' +
        'replace changes something already there.',
    );
  }

  const position = params.position;
  if (action === 'insert') {
    if (position !== 'before' && position !== 'after') {
      throw failure(`${where}: an insert needs position — 'before' or 'after' the element named.`);
    }
    if (html === null) {
      throw failure(`${where}: an insert writes markup — pass the new block as html.`);
    }
  } else if (position !== undefined && position !== null && position !== '') {
    throw failure(`${where}: position belongs to an insert and to nothing else.`);
  }

  return {
    action,
    element_id: action === 'append' ? null : (elementId as string),
    text,
    html,
    position: action === 'insert' ? (position as 'before' | 'after') : null,
    expect: expectFrom(params.expect, action, targetsTable, where),
  };
};

/** The most rows an `expect` may carry, as generous as a table the house shape allows. */
const MAX_EXPECT_ROWS = 200;

/**
 * `expect` shape-checked against its target: text for a paragraph, heading or
 * list item, rows of cell texts for a table. Refused, not coerced, or a shape
 * mismatch would read as a changed page.
 */
const expectFrom = (
  raw: unknown,
  action: EditChange['action'],
  table: boolean,
  where: string,
): string | string[][] | null => {
  if (raw === undefined || raw === null) return null;
  if (action === 'append') {
    throw failure(
      `${where}: an append takes no expect. It overwrites nothing and sits beside nothing, ` +
        'so there is nothing on the page for it to check.',
    );
  }
  if (table) {
    const rows =
      Array.isArray(raw) &&
      raw.length > 0 &&
      raw.length <= MAX_EXPECT_ROWS &&
      raw.every(
        (row) =>
          Array.isArray(row) &&
          row.every((cell) => typeof cell === 'string' && cell.length <= MAX_TEXT_CHARS),
      );
    if (!rows) {
      throw failure(
        `${where}: for a table, expect is its rows as you read them — a list of rows, each a ` +
          'list of its cells as text, header row first.',
      );
    }
    return raw as string[][];
  }
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > MAX_TEXT_CHARS) {
    throw failure(`${where}: expect is the element's text as you read it, as one string.`);
  }
  return raw;
};

/**
 * A page and the changes to make to it. Several go in one `PATCH` resolved
 * against one read, since generated ids move after every write. A batch with
 * one unresolvable target applies nothing (400, page untouched), so it never
 * half-applies.
 */
export const editFrom = (params: Record<string, unknown>): EditDraft => {
  const pageId = params.page_id;
  if (typeof pageId !== 'string' || !ONENOTE_ID.test(pageId)) {
    throw failure('page_id is required, and must name the page to change.');
  }

  const source = params.source_page;
  if (source !== undefined && source !== null && source !== '') {
    if (typeof source !== 'string' || !ONENOTE_ID.test(source)) {
      throw failure('source_page is malformed.');
    }
  }

  const batch = params.changes;
  if (batch !== undefined && batch !== null) {
    if (!Array.isArray(batch) || batch.length === 0) {
      throw failure('changes must be a list of the changes to make, in the order they apply.');
    }
    if (batch.length > MAX_CHANGES) {
      throw failure(
        `That is ${batch.length} changes in one confirmation. ${MAX_CHANGES} is the most: ` +
          'they are approved as one thing, and a list nobody reads to the end is approved ' +
          'unread. Split it and show each batch.',
      );
    }
    if (params.action !== undefined || params.text !== undefined || params.html !== undefined) {
      throw failure(
        'Give either changes, or a single action with its text or html — not both. A ' +
          'change listed in one place and a change listed in the other would be two ' +
          'different edits with one confirmation between them.',
      );
    }

    const changes = batch.map((change, index) =>
      changeFrom(
        (change ?? {}) as Record<string, unknown>,
        `change ${index + 1} of ${batch.length}`,
      ),
    );

    // Two changes aimed at one element both resolve — every target is resolved
    // against the page as read — and what the page ends up holding is whichever
    // ran last, with the other silently gone. Refused rather than ordered.
    const targets = changes.map((change) => change.element_id).filter((id) => id !== null);
    const twice = targets.find((id, index) => targets.indexOf(id) !== index);
    if (twice !== undefined) {
      throw failure(
        `Two changes name ${twice}. In one batch both resolve, and only the last one ` +
          'survives — so the other would be lost without any refusal. Combine them into ' +
          'the single change you mean.',
      );
    }

    return { page_id: pageId, changes, source_page: source === '' ? null : (source as string) ?? null };
  }

  if (params.action === undefined) {
    throw failure(
      'Say what to change: either `action` with its text or html for one change, or ' +
        '`changes` for several applied together in one write.',
    );
  }

  return {
    page_id: pageId,
    changes: [changeFrom(params, 'this change')],
    source_page: typeof source === 'string' && source !== '' ? source : null,
  };
};

/**
 * Strip tags for display. Numeric entities are decoded too: OneNote stores an
 * apostrophe as `&#39;`. Ampersand last, or earlier passes' output is decoded
 * twice.
 */
export const asText = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    // Block boundaries become line breaks, or several paragraphs read as one
    // run-on line.
    .replace(/<\/(?:p|div|h[1-6]|li|tr|table|ul|ol)\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();

/**
 * The elements of one kind directly inside a fragment, each whole.
 * Depth-counted; stops at unbalanced markup, so a table visibly ends early
 * rather than silently dropping rows.
 */
export const childElements = (html: string, tags: string): string[] => {
  const out: string[] = [];
  const open = new RegExp(`<(?:${tags})\\b[^>]*>`, 'gi');
  let start: RegExpExecArray | null;

  while ((start = open.exec(html)) !== null) {
    const step = new RegExp(`<(/?)(?:${tags})\\b[^>]*?(/?)>`, 'gi');
    step.lastIndex = start.index;
    let depth = 0;
    let closed = false;
    let match: RegExpExecArray | null;

    while ((match = step.exec(html)) !== null) {
      if (match[2] === '/') continue;
      depth += match[1] === '/' ? -1 : 1;
      if (depth === 0) {
        out.push(html.slice(start.index, match.index + match[0].length));
        open.lastIndex = match.index + match[0].length;
        closed = true;
        break;
      }
    }

    if (!closed) break;
  }

  return out;
};

/** A table as its cell text, row by row. */
export const tableRows = (tableHtml: string): string[][] =>
  childElements(tableHtml, 'tr').map((row) =>
    childElements(row, 'td|th').map((cell) => asText(cell).replace(/\s*\n\s*/g, ' / ')),
  );

/** How wide a rendered row may get before its columns start wrapping. */
const MAX_ROW_WIDTH = 96;

/** No column is squeezed below this, however many there are. */
const MIN_COLUMN_WIDTH = 14;

/** Greedy word wrap, hard-breaking a token that cannot fit on a line of its own. */
const wrap = (text: string, width: number): string[] => {
  const out: string[] = [];
  let line = '';

  for (const word of text.split(' ')) {
    let rest = word;
    while (rest.length > width) {
      if (line !== '') {
        out.push(line);
        line = '';
      }
      out.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
    if (rest === '') continue;
    if (line === '') line = rest;
    else if (line.length + 1 + rest.length <= width) line += ` ${rest}`;
    else {
      out.push(line);
      line = rest;
    }
  }

  if (line !== '' || out.length === 0) out.push(line);
  return out;
};

/**
 * How wide each column may be within one row's worth of space: the widest
 * shrink first, so free text gives way before labels.
 */
const columnWidths = (rows: string[][], columns: number): number[] => {
  const widths = Array.from({ length: columns }, (_, i) =>
    Math.max(1, ...rows.map((row) => (row[i] ?? '').length)),
  );

  const frame = 4 + 3 * (columns - 1) + 2;
  let budget = MAX_ROW_WIDTH - frame;
  if (budget < columns * MIN_COLUMN_WIDTH) budget = columns * MIN_COLUMN_WIDTH;

  while (widths.reduce((a, b) => a + b, 0) > budget) {
    const widest = widths.indexOf(Math.max(...widths));
    if (widths[widest] <= MIN_COLUMN_WIDTH) break;
    widths[widest] -= 1;
  }

  return widths;
};

/**
 * A table as rows a musician can read, for showing what a replace changed.
 * Nothing is ever cut: a long cell wraps within its column, since these pages
 * are mostly single-cell tables of free text where the change lives past any
 * cut. `marks` prefixes each row, outside the table so the columns still line
 * up.
 */
export const renderTable = (tableHtml: string, marks: string[] = []): string =>
  renderRows(tableRows(tableHtml), marks) || asText(tableHtml);

export const renderRows = (rows: string[][], marks: string[] = []): string => {
  if (rows.length === 0) return '';

  const columns = Math.max(...rows.map((row) => row.length));
  const widths = columnWidths(rows, columns);

  return rows
    .map((row, index) => {
      const cells = Array.from({ length: columns }, (_, i) => wrap(row[i] ?? '', widths[i]));
      const height = Math.max(...cells.map((lines) => lines.length));
      const mark = marks[index] ?? ' ';

      return Array.from({ length: height }, (_, line) =>
        // The mark goes on the first line of a row only: a wrapped cell is one
        // row, and marking every line of it would read as several.
        `${line === 0 ? mark : ' '} | ${cells
          .map((lines, i) => (lines[line] ?? '').padEnd(widths[i]))
          .join(' | ')} |`,
      ).join('\n');
    })
    .join('\n');
};

/**
 * Which rows a replace changes, matched by longest common subsequence rather
 * than by position, so an inserted row does not mark everything under it.
 */
export const markRows = (
  before: string[][],
  after: string[][],
): { before: string[]; after: string[] } => {
  const a = before.map((row) => row.join(' '));
  const b = after.map((row) => row.join(' '));

  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const marksBefore: string[] = new Array(a.length).fill('-');
  const marksAfter: string[] = new Array(b.length).fill('+');
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      marksBefore[i] = ' ';
      marksAfter[j] = ' ';
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i += 1;
    else j += 1;
  }

  return { before: marksBefore, after: marksAfter };
};

/**
 * A fragment of several elements, each rendered as what it is, so an arriving
 * table is visibly a table.
 */
export const renderFragment = (html: string): string => {
  const blocks: string[] = [];
  let rest = html.trim();

  while (rest !== '') {
    const element = firstElement(rest);
    if (element === undefined) {
      const trailing = asText(rest);
      if (trailing !== '') blocks.push(trailing);
      break;
    }

    blocks.push(element.tag === 'table' ? renderTable(element.whole) : asText(element.whole));
    rest = rest.slice(rest.indexOf(element.whole) + element.whole.length).trim();
  }

  return blocks.filter((block) => block !== '').join('\n');
};

/**
 * The house shape for a OneNote table, sent only with the refusal about a table
 * written wrong: when it is read.
 */
export const HOUSE_TABLE =
  "A table cannot be edited a cell at a time — OneNote supports no update to a " +
  "row or a cell, so changing one value rewrites the whole table, and EVERY cell " +
  "that is not changing has to be carried across exactly as it reads. A cell " +
  "left out of the markup is a value destroyed. A task table is changed with " +
  "append_row and update_row instead, which carry every row for you. Send a " +
  "table through `html`, never `text`. Formatting the table on the page carries " +
  "and the replacement omits is inherited, until your markup specifies styling " +
  "of its own. The house shape for a NEW table:\n" +
  '  table: <table border="1" style="border-collapse:collapse"> (the border ' +
  "attribute is added for you if it is missing)\n" +
  '  cell:  <td style="border:1px solid #A3A3A3;padding:4px"> with its content in a <p>\n' +
  "  header row, where there is one: background-color:#EFEFEF on each cell, " +
  "text in <b>, and kept exactly as it reads\n" +
  "  a free-text section is a single-cell table with NO header row\n" +
  "  never set column widths\n" +
  '  a task is a to-do tag on the paragraph that states it: <p data-tag="to-do">, ' +
  'and <p data-tag="to-do:completed"> once done — never on a header or a heading';

/**
 * The one normalisation applied on the way out rather than refused: OneNote
 * acts on the `border` attribute and returns a CSS border alone as border:0px.
 */
const bordered = (html: string): string => html.replace(/<table\b(?![^>]*\bborder=)/gi, '<table border="1"');

/**
 * A table's header row as its cells' text, or null: a first row, followed by at
 * least one more, whose every cell is bold or shaded.
 */
const headerOf = (table: string): string[] | null => {
  const rows = childElements(table, 'tr');
  if (rows.length < 2) return null;
  const cells = childElements(rows[0], 'td|th');
  const marked = (cell: string) =>
    /^<th\b/i.test(cell) || /<(?:b|strong)\b|font-weight:\s*bold|background(?:-color)?:/i.test(cell);
  if (cells.length === 0 || !cells.every(marked)) return null;
  return cells.map((cell) => asText(cell).replace(/\s+/g, ' ').trim());
};

/**
 * Refuse a whole-table replace that changes the header row: a header names what
 * every row below it means. The refusal carries the house shape.
 */
const checkHeaders = (draft: EditDraft, captured: string[], content: string[]): void => {
  for (const [index, change] of draft.changes.entries()) {
    if (change.action !== 'replace' || !isTableId(change.element_id as string)) continue;
    const was = headerOf(captured[index]);
    if (was === null) continue;
    const now = cellsOf(childElements(content[index], 'tr')[0] ?? '');
    if (JSON.stringify(now) === JSON.stringify(was)) continue;
    throw failure(
      `${draft.changes.length === 1 ? 'That table' : `Change ${index + 1}'s table`} is headed ` +
        `"${was.join(' | ')}" on the page, and the replacement's first row reads ` +
        `"${now.join(' | ')}". A whole-table replace keeps the header row as it is, so ` +
        'nothing was written.\n\n' +
        HOUSE_TABLE,
    );
  }
};

/** Whether a generated id names a table, which decides what may be done to it. */
export const isTableId = (id: string): boolean => id.startsWith('table:');

/** How an element reads, whichever kind it is. */
const readable = (elementHtml: string, id: string): string =>
  isTableId(id) ? renderTable(elementHtml) : asText(elementHtml);

/**
 * What the page says, element by element, from the HTML `read_note` already
 * fetched. Every id is good only for the next call and must never be stored or
 * shown; a stale one fails closed, because the edit carries `expect`.
 */
export const editablePartsFrom = (
  html: string,
  { full = true }: { full?: boolean } = {},
): EditablePart[] => {
  const ids = readTargets(html).generatedIds.filter((id) =>
    /^(?:p|h[1-6]|li|table):/.test(id),
  );

  // Which table, if any, each element sits inside. Read once here rather than
  // per part: the enclosing table has to be extracted anyway, and on a page of
  // twenty tables the alternative is quadratic in the page.
  const tables = ids
    .filter(isTableId)
    .map((id) => ({ id, html: extractElement(html, 'id', id) }))
    .filter((t): t is { id: string; html: string } => t.html !== undefined);

  const parts = ids
    .map((id): EditablePart => {
      const element = extractElement(html, 'id', id);
      const text = element === undefined ? '' : readable(element, id);

      return {
        element_id: id,
        kind: isTableId(id) ? 'table' : 'text',
        // Abbreviated only in this index; what a change overwrites is shown in
        // full elsewhere.
        text: full ? text : label(element === undefined ? '' : element, id),
        // A paragraph in a cell is listed, but Graph supports no update on `tr`
        // or `td`: the caller is told which table to replace instead.
        inside_table: isTableId(id)
          ? null
          : (tables.find((t) => t.html.includes(`id="${id}"`))?.id ?? null),
      };
    })
    .filter((part) => part.text !== '');

  return parts;
};

/** How much of an element the index shows: enough to recognise, never enough to approve. */
const LABEL_CHARS = 60;

const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > LABEL_CHARS ? `${line.slice(0, LABEL_CHARS - 1)}…` : line;
};

/**
 * One line that says which element this is. A table gets its shape and first
 * row: its cells run together read as one row.
 */
const label = (elementHtml: string, id: string): string => {
  if (!isTableId(id)) return oneLine(asText(elementHtml));

  const rows = tableRows(elementHtml);
  if (rows.length === 0) return oneLine(asText(elementHtml));

  const columns = Math.max(...rows.map((row) => row.length));
  return (
    `${rows.length} row${rows.length === 1 ? '' : 's'} × ${columns} column` +
    `${columns === 1 ? '' : 's'}, starting "${oneLine(rows[0].join(' | '))}"`
  );
};

/** One change rendered as its before and after, which is what gets approved. */
const showChange = (
  change: EditChange,
  captured: string,
  carriedHtml: string,
): { preview: string; inherited: string[] } => {
  const rendered = (html: string): string =>
    rootTag(html) === 'table' ? renderTable(html) : renderFragment(html);

  if (change.action === 'append') {
    return {
      preview: `Added to the end of the page:\n\n${
        change.html === null ? (change.text as string).trim() : rendered(change.html)
      }`,
      inherited: [],
    };
  }

  const anchor = readable(captured, change.element_id as string);

  if (change.action === 'insert') {
    return {
      preview:
        `Put ${change.position} the ${
          isTableId(change.element_id as string) ? 'table' : 'paragraph'
        } that reads:\n\n${anchor}\n\nThis new block:\n\n${rendered(change.html as string)}`,
      inherited: [],
    };
  }

  const carried = change.html === null ? { html: '', notes: [] } : inherit(captured, change.html);
  const asTable = isTableId(change.element_id as string) && change.html !== null;

  if (asTable) {
    const marks = markRows(tableRows(captured), tableRows(carriedHtml));
    const touched = marks.after.filter((m) => m !== ' ').length;
    const dropped = marks.before.filter((m) => m !== ' ').length;

    return {
      preview:
        `Replaced this:\n\n${renderTable(captured, marks.before)}\n\n` +
        `With this:\n\n${renderTable(carriedHtml, marks.after)}\n\n` +
        (touched === 0 && dropped === 0
          ? 'Every row reads exactly as it did; only the markup differs.'
          : `Marked rows are the ones that differ: ${dropped} gone, ${touched} arrived. ` +
            'Every unmarked row was rewritten too — a table is replaced whole — and ' +
            'was sent as it read.'),
      inherited: carried.notes,
    };
  }

  return {
    preview: `Replaced this:\n\n${anchor}\n\nWith this:\n\n${
      change.html === null ? (change.text as string).trim() : rendered(carriedHtml)
    }`,
    inherited: carried.notes,
  };
};

/**
 * What each change would destroy, and what would be sent for it. A capture that
 * fails throws: a replace whose pre-image could not be read is refused.
 */
const resolveChanges = (
  html: string,
  draft: EditDraft,
): { captured: string[]; content: string[] } => {
  const captured = draft.changes.map((change) =>
    change.action === 'append' ? '' : preImage(html, change.element_id as string),
  );
  checkExpected(draft, captured);

  const content = draft.changes.map((change, index) =>
    change.html === null
      ? paragraph(change.text as string)
      : bordered(change.action === 'replace' ? inherit(captured[index], change.html).html : change.html),
  );
  checkHeaders(draft, captured, content);

  return { captured, content };
};

/**
 * Text as compared by `expect`: whitespace collapsed, and a line break inside a
 * cell (" / " in `tableRows`) as a space, on both sides.
 */
const comparable = (text: string): string =>
  text.replace(/\s+\/\s+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Refuse every change whose `expect` no longer matches its element as just
 * read. A batch fails as a whole, and the refusal carries what each element
 * says now.
 */
const checkExpected = (draft: EditDraft, captured: string[]): void => {
  const moved = draft.changes
    .map((change, index) => ({ change, index, element: captured[index] }))
    .filter(({ change, element }) => {
      if (change.expect === null) return false;
      if (typeof change.expect === 'string') {
        return comparable(asText(element)) !== comparable(change.expect);
      }
      const now = tableRows(element).map((row) => row.map(comparable));
      const read = change.expect.map((row) => row.map(comparable));
      return JSON.stringify(now) !== JSON.stringify(read);
    });
  if (moved.length === 0) return;
  throw failure(
    'The page has changed since it was read, so nothing was written. ' +
      moved
        .map(
          ({ change, index, element }) =>
            `${draft.changes.length === 1 ? 'The element' : `Change ${index + 1}'s element`} ` +
            `(${change.element_id}) now reads:\n\n${readable(element, change.element_id as string)}`,
        )
        .join('\n\n') +
      '\n\nDecide again against what it says now. If the musician changed it, their change stands.',
  );
};

/** A row's cells as text, whitespace collapsed — shared by the row writes and their undo. */
export const cellsOf = (row: string): string[] =>
  childElements(row, 'td|th').map((cell) => asText(cell).replace(/\s+/g, ' ').trim());

/**
 * Commit a change made only of appends: one PATCH, nothing read first. The
 * result says exactly what was added and how to take it back.
 */
const appendOnly = async (token: string, draft: EditDraft, record: RecordWrite) => {
  const content = draft.changes.map((change) =>
    change.html === null ? paragraph(change.text as string) : bordered(change.html as string),
  );

  // Recorded before the write, and the write refused if that fails (0018): an
  // appended line's undo is finding it by what was written and removing it, so
  // what was written has to be on record before it is on the page.
  const entries: WriteRecord[] = draft.changes.map((change, index) => ({
    operation: 'append_onenote_page',
    summary:
      (draft.changes.length === 1 ? '' : `[${index + 1}/${draft.changes.length}] `) +
      `Added to the end of the page: ${
        change.html === null ? (change.text as string).trim() : change.html
      }`,
    target: draft.page_id,
    source_page: draft.source_page,
    pre_image: null,
    write_id: randomUUID(),
    wrote: content[index],
  }));
  for (const entry of entries) await record({ ...entry, status: 'pending' });

  await onenotePatchPage(
    draft.page_id,
    content.map((one) => appendCommand('body', one)),
    token,
    null,
  );

  const added = draft.changes.map((change) =>
    change.html === null
      ? (change.text as string).trim()
      : rootTag(change.html) === 'table'
        ? renderTable(change.html)
        : renderFragment(change.html),
  );

  for (const entry of entries) await record({ ...entry, status: 'done' });

  return {
    changed: true,
    page_id: draft.page_id,
    write_ids: entries.map((entry) => entry.write_id as string),
    note:
      `Added to the end of the page${draft.changes.length === 1 ? '' : `, in one write`}:\n\n` +
      added.join('\n\n') +
      '\n\nNothing on the page was changed or removed. To take this back, call ' +
      'undo_write with its write id; an append of several elements, or of a table, ' +
      'is removed by hand. ' +
      `Recorded as write ${entries.map((entry) => entry.write_id).join(', ')}.`,
  };
};

/**
 * Apply the change, or the batch, in one call (0019). The musician's request is
 * the yes; a change the model derived itself is asked about first, which
 * `policy:patch` says and no tool can check.
 *
 * Every replace and insert names what it read in its target (`expect`), and the
 * page is re-read here and refused if the target no longer says it: generated
 * ids move after any update. The re-read also yields the ETag sent as
 * `If-Match`. A batch fails closed as a whole and goes out in one `PATCH`.
 *
 * Every change is recorded before the write with what it destroys, and the
 * result gives before, after, and the write id that undo_write reverses it by.
 */
export async function applyEdit(
  token: string,
  params: Record<string, unknown>,
  record: RecordWrite,
) {
  if (params.action === 'append_row') return appendRows(token, params, record);
  if (params.action === 'update_row') return updateRow(token, params, record);

  const draft = editFrom(params);

  // An append destroys nothing and has no anchor, so it needs no read (0015).
  // Accepted: a retry after a timeout in which the write landed appends twice.
  if (draft.changes.every((change) => change.action === 'append')) {
    return appendOnly(token, draft, record);
  }

  const unchecked = draft.changes
    .map((change, index) => ({ change, index }))
    .filter(({ change }) => change.action !== 'append' && change.expect === null);
  if (unchecked.length > 0) {
    throw failure(
      `${unchecked
        .map(({ change, index }) =>
          draft.changes.length === 1 ? `This ${change.action}` : `Change ${index + 1} (${change.action})`,
        )
        .join(', ')} needs expect, and nothing was written: what you read in the element it ` +
        `${unchecked.some(({ change }) => change.action === 'replace') ? 'overwrites' : 'sits beside'} — ` +
        'its text, or for a table its rows as lists of cell texts. read_note with its edit ids ' +
        'gives both. It is how a page that changed since you read it is refused rather than ' +
        'overwritten.',
    );
  }

  const { html, etag } = await onenotePageContent(draft.page_id, token);
  const { captured, content } = resolveChanges(html, draft);
  const shown = draft.changes.map((change, index) => showChange(change, captured[index], content[index]));

  const commands = draft.changes.map((change, index) =>
    change.action === 'append'
      ? appendCommand('body', content[index])
      : change.action === 'insert'
        ? insertCommand(
            change.element_id as string,
            change.position as 'before' | 'after',
            content[index],
          )
        : replaceCommand(change.element_id as string, content[index]),
  );

  // Recorded before the write, one pending line per change, and the write
  // refused if any cannot be made: for a replace this line is the only copy of
  // the previous content. One line per change, because a restore is per
  // element.
  const entries: WriteRecord[] = draft.changes.map((change, index) => {
    const wrote = change.html === null ? (change.text as string).trim() : change.html;
    const destroyed =
      change.action === 'replace' ? readable(captured[index], change.element_id as string) : '';
    return {
      operation:
        change.action === 'append'
          ? 'append_onenote_page'
          : change.action === 'insert'
            ? 'insert_onenote_element'
            : 'replace_onenote_element',
      // The text itself, as the user would read it back.
      summary:
        (draft.changes.length === 1 ? '' : `[${index + 1}/${draft.changes.length}] `) +
        (change.action === 'append'
          ? `Added to the end of the page: ${wrote}`
          : change.action === 'insert'
            ? `Inserted ${change.position} an existing element: ${wrote}`
            : `Replaced "${destroyed}" with "${wrote}"`),
      target: draft.page_id,
      source_page: draft.source_page,
      // Only a replace has one: an insert's anchor was not destroyed and must
      // not be logged as if it were.
      pre_image: change.action === 'replace' ? captured[index] : null,
      write_id: randomUUID(),
      // The element as sent, which is what an undo finds it by: generated ids
      // move after any page update, so the id cannot be what it looks for.
      wrote: content[index],
    };
  });
  for (const entry of entries) await record({ ...entry, status: 'pending' });

  await onenotePatchPage(draft.page_id, commands, token, etag);

  for (const entry of entries) await record({ ...entry, status: 'done' });

  const ids = entries.map((entry) => entry.write_id as string);
  const inherited = [...new Set(shown.flatMap((one) => one.inherited))];

  return {
    changed: true,
    page_id: draft.page_id,
    write_ids: ids,
    note:
      (draft.changes.length === 1
        ? shown[0].preview
        : `${draft.changes.length} changes, applied together in one write:\n\n` +
          shown.map((one, index) => `${index + 1}. ${one.preview}`).join('\n\n')) +
      (inherited.length === 0
        ? ''
        : `\n\nKept from what was there, since the change did not specify it: ${inherited.join(', ')}.`) +
      '\n\nOneNote keeps no version of a page. To take ' +
      (draft.changes.length === 1 ? 'this' : 'one of these') +
      ' back, call undo_write with its write id: it puts back what a replace overwrote ' +
      'and removes an inserted paragraph, while it still reads as written. ' +
      `Recorded as write ${ids.join(', ')}.`,
  };
}

