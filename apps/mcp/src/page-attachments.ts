/**
 * What is attached to a OneNote page, read from the page's own HTML, the only
 * source for a resource's type (`$value` returns octet-stream for everything),
 * its name (only `<object>` has one) and its id (stable across edits). Size is
 * absent: the HTML has none, `HEAD` is 405 and `GET` sends no length, so
 * nothing here may invent one.
 */

import { graphGet } from './api.js';
import { GraphError } from './client.js';
import { MAX_ATTACHMENT_BYTES, type AttachmentLoader } from './attachments.js';

/** A resource on a page, before anything has been fetched. */
export type PageResource = {
  /** The Graph resource id, stable enough to hand back to a caller. */
  id: string;
  filename: string;
  mime_type: string;
  /** Unknown until the bytes arrive. Never guessed. */
  size: null;
  /** 1-based position on the page, in document order. */
  position: number;
  kind: 'image' | 'file';
};

/** Same shape as page and section ids; the resource ids probed as this too. */
const RESOURCE_ID = /^[A-Za-z0-9!._~-]{1,300}$/;

/**
 * Only the id travels on: resource URLs embed the account's email address,
 * which must not reach a tool result or a log.
 */
const resourceId = (url: string): string | null => {
  const match = /\/onenote\/resources\/([^/]+)\/\$value/i.exec(url);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    // decodeURIComponent throws on a malformed sequence; this runs on every
    // page read, so an odd URL is skipped rather than failing the page.
    return null;
  }
  return RESOURCE_ID.test(id) ? id : null;
};

/**
 * Anchored to the whitespace before the name: `\bsrc="` also matches inside
 * `data-fullres-src="`.
 */
const attr = (tag: string, name: string): string | null => {
  const match = new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag);
  return match ? match[1] : null;
};

/**
 * Every resource on the page, in document order. `<img>` is matched on `src`
 * alone; OneNote repeats the id in `data-fullres-src`.
 */
export const pageResources = (html: string): PageResource[] => {
  const found: PageResource[] = [];
  let images = 0;

  for (const [tag] of html.matchAll(/<(?:img|object)\b[^>]*>/gi)) {
    const isImage = /^<img/i.test(tag);
    const id = resourceId(attr(tag, isImage ? 'src' : 'data') ?? '');
    if (id === null) continue;

    if (isImage) {
      images += 1;
      const type = attr(tag, 'data-src-type') ?? 'image/png';
      found.push({
        id,
        // Composed: an inline image has no name. Numbered by position among the
        // images.
        filename: `image ${images} on the page`,
        mime_type: type,
        size: null,
        position: found.length + 1,
        kind: 'image',
      });
      continue;
    }

    found.push({
      id,
      filename: attr(tag, 'data-attachment') ?? 'an unnamed attachment',
      mime_type: attr(tag, 'type') ?? 'application/octet-stream',
      size: null,
      position: found.length + 1,
      kind: 'file',
    });
  }

  return found;
};

/**
 * Fetch one resource off a page. OneNote states no size, so the cap is applied
 * while reading the stream, and an oversized file is never held whole. The page
 * is fetched first, since only it holds the type and name.
 */
export const oneNoteLoader = (
  token: string,
  noteId: unknown,
  resourceIdParam: unknown,
): AttachmentLoader => {
  if (typeof noteId !== 'string' || !RESOURCE_ID.test(noteId)) {
    throw new GraphError('note_id is missing or malformed.', false);
  }
  if (typeof resourceIdParam !== 'string' || !RESOURCE_ID.test(resourceIdParam)) {
    throw new GraphError('attachment_id is missing or malformed.', false);
  }
  const wanted = resourceIdParam;

  return async () => {
    const page = await graphGet(
      `/me/onenote/pages/${encodeURIComponent(noteId)}/content`,
      token,
    );
    const resources = pageResources(await page.text());
    const found = resources.find((r) => r.id === wanted);
    if (!found) {
      // Name what is on the page, so the caller can act on the list rather than
      // retry the same id.
      const available = resources.length
        ? resources.map((r) => `${r.id} (${r.filename})`).join(', ')
        : 'none';
      throw new GraphError(
        `That page has no attachment ${wanted}. Available: ${available}.`,
        false,
      );
    }

    const meta = {
      id: found.id,
      filename: found.filename,
      mime_type: found.mime_type,
      size: found.size,
    };

    const res = await graphGet(
      `/me/onenote/resources/${encodeURIComponent(wanted)}/$value`,
      token,
    );
    if (!res.body) throw new GraphError('That attachment came back empty.', false);

    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
      if (total > MAX_ATTACHMENT_BYTES) {
        await reader.cancel();
        // size stays null: the read stopped early.
        return { oversized: true as const, meta };
      }
    }

    const bytes = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    // Now it is known, so it is reported.
    return { oversized: false as const, meta: { ...meta, size: total }, bytes };
  };
};
