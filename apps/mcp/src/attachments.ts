/**
 * Attachment contents: PDFs, Word documents and images. Every threshold here
 * was measured against real documents.
 */

import { GraphError } from './client.js';
import { gmailGet } from './api.js';
import { GMAIL_ID, extractAttachments, type GmailMessage, type GmailPart } from './mail.js';
import { htmlToText } from './notes.js';

/**
 * None of these are reconnect cases: malformed input, or a provider that
 * misbehaved.
 */
const failure = (message: string): GraphError => new GraphError(message, false);

/**
 * Two ceilings. PDF extraction memory tracks pages and text, not file size (a
 * 195 KB, 176-page file took 185 MB of heap read at once), so the character cap
 * is enforced during the page loop with an early stop. The byte cap limits what
 * is fetched at all.
 */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Shared with `read_note`: one limit on how much text one answer may carry. */
export const MAX_TEXT_CHARS = 40_000;

/**
 * Below this many characters a page carries no content of its own: nearly every
 * rider is letterheaded, so a page that is entirely a diagram still yields its
 * running header (99 characters against 1,600+ on prose pages).
 */
const MIN_PAGE_CHARS = 150;

/**
 * Caps for images. pdf.js decodes to a raw bitmap (a 1702x2845 stage plan is
 * 14.5 MB of RGB), so the count and edge are capped. The pixel floor separates
 * a diagram from letterhead (0.11 MP against 4.84 MP measured).
 */
const MAX_IMAGE_EDGE = 1200;
const MAX_IMAGES_PER_CALL = 3;

/**
 * How much of an image-only document is worth offering to walk: at about 1,500
 * tokens a page image, a long scan exceeds a context window, so past this the
 * answer says what the file is instead of offering the next page.
 */
const WALKABLE_SCAN_PAGES = 20;
const TOKENS_PER_PAGE_IMAGE = 1500;

/** Ceiling on a requested window. The default stays small; this bounds asking. */
const MAX_PAGES_PER_CALL = 10;
const MIN_IMAGE_PIXELS = 200_000;

/**
 * pdf.js gives an image reused across pages a document-wide id prefixed `g_`:
 * letterhead. It refines the pixel floor, and is a pdf.js convention, which is
 * why unpdf is pinned.
 */
const SHARED_IMAGE_ID = /^g_/;

/**
 * A MIME position such as "2" or "2.1", never Gmail's own id. Quoted back into
 * errors, so digits and dots only.
 */
const ATTACHMENT_ID = /^\d+(\.\d+){0,8}$/;

/** Decode base64url to bytes; a PDF must stay bytes. */
export function decodeBytes(data: string): Uint8Array {
  const padded = data.replace(/-/g, "+").replace(/_/g, "/");
  const full = padded + "=".repeat((4 - (padded.length % 4)) % 4);
  return Uint8Array.from(atob(full), (c) => c.charCodeAt(0));
}

// PNG encoding, because pdf.js hands back pixels and MCP wants a file. Doing
// it by hand keeps the rasteriser and the canvas polyfill out of the component
// that holds the OAuth secrets: a CRC, a deflate, and four chunks.

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * Normalise pdf.js's three bitmap layouts to RGB. Kind 1 is one bit per pixel
 * with rows padded to a byte.
 */
function toRgb(
  data: Uint8Array,
  width: number,
  height: number,
  kind: number,
): Uint8Array | null {
  if (kind === 2) return data;
  const rgb = new Uint8Array(width * height * 3);
  if (kind === 3) {
    for (let p = 0; p < width * height; p++) {
      rgb[p * 3] = data[p * 4];
      rgb[p * 3 + 1] = data[p * 4 + 1];
      rgb[p * 3 + 2] = data[p * 4 + 2];
    }
    return rgb;
  }
  if (kind === 1) {
    const rowBytes = (width + 7) >> 3;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
        const value = bit ? 255 : 0;
        const at = (y * width + x) * 3;
        rgb[at] = value;
        rgb[at + 1] = value;
        rgb[at + 2] = value;
      }
    }
    return rgb;
  }
  return null;
}

/** Box filter by an integer factor: cheap, and kind to line art and labels. */
function downscale(rgb: Uint8Array, width: number, height: number, factor: number) {
  if (factor <= 1) return { rgb, width, height };
  const w = Math.floor(width / factor);
  const h = Math.floor(height / factor);
  const out = new Uint8Array(w * h * 3);
  const n = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const s = ((y * factor + dy) * width + (x * factor + dx)) * 3;
          r += rgb[s]; g += rgb[s + 1]; b += rgb[s + 2];
        }
      }
      const d = (y * w + x) * 3;
      out[d] = r / n; out[d + 1] = g / n; out[d + 2] = b / n;
    }
  }
  return { rgb: out, width: w, height: h };
}

async function encodePng(
  rgb: Uint8Array,
  width: number,
  height: number,
): Promise<Uint8Array> {
  // Each scanline is prefixed with its filter byte; 0 (None) leaves the work
  // to deflate, which is plenty for line art.
  const stride = width * 3;
  const raw = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + stride)] = 0;
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  }
  const deflated = new Uint8Array(
    await new Response(
      new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate")),
    ).arrayBuffer(),
  );

  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour RGB

  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflated),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((total, p) => total + p.length, 0));
  let at = 0;
  for (const part of parts) { png.set(part, at); at += part.length; }
  return png;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // Chunked: spreading a megabyte into apply() overflows the argument list.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Wait for pdf.js to finish decoding one image: `objs.get(id)` throws for one
 * still in flight, so the callback form waits, with a timeout.
 */
function resolveImage(
  page: any,
  id: string,
  ms = 5000,
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`image ${id} did not decode within ${ms}ms`)),
      ms,
    );
    try {
      page.objs.get(id, (obj: unknown) => {
        clearTimeout(timer);
        resolve(obj);
      });
    } catch (err) {
      clearTimeout(timer);
      reject(err);
    }
  });
}

/**
 * Pages whose images pdf.js gave up on (JPEG 2000 commonly). pdf.js drops the
 * paint operation and only logs a warning, so the warning is listened to.
 * Patched once at module load; the sink is swapped per read, so concurrent
 * reads can only under-report.
 */
let undecodableSink: Set<number> | null = null;
const originalWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const found = /Unable to decode image "img_p(\d+)_/.exec(String(args[0] ?? ""));
  // The object id counts pages from zero.
  if (found && undecodableSink) undecodableSink.add(Number(found[1]) + 1);
  originalWarn(...args);
};

type PdfImage = {
  page: number;
  /** Which picture on the page, from 1, counted as extractPdfImage counts. */
  index: number;
  width: number;
  height: number;
  media_type: "image/png";
  data: string;
};

/**
 * Read a PDF page by page: text, and the pictures the text cannot describe,
 * reported per page so a stage plan on an otherwise readable rider is not
 * missed. Images are searched whether or not a page gave text. unpdf is
 * imported lazily.
 */
/**
 * Where things are in a document, so pages can be chosen rather than walked: a
 * character count, an apparent heading and whether the page is a picture.
 * Headings are guessed from font size; anything repeating across most pages is
 * dropped as letterhead. A scan cannot be mapped, and the caller is told so.
 */
/**
 * Compare running headers by shape: digits folded, so "(page 1 / 7)" and "(page
 * 2 / 7)" count as one.
 */
/**
 * A heading is noticeably larger than the median, so bold body copy does not
 * win on a page with no real heading.
 */
const HEADING_SIZE_RATIO = 1.15;

const boilerplateKey = (text: string) => text.toLowerCase().replace(/\d+/g, "#");

export async function extractPdfMap(bytes: Uint8Array) {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));

  type Candidate = { text: string; size: number };
  const pages: {
    page: number;
    chars: number;
    heading: string | null;
    image_only: boolean;
  }[] = [];
  const candidates: Candidate[][] = [];
  // How many pages each string appears on, which is what marks it boilerplate.
  const appearances = new Map<string, number>();

  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items = (content.items as { str?: string; transform?: number[] }[])
      .map((item) => ({
        text: (item.str ?? "").trim(),
        // transform[3] is the vertical scale, which is the rendered font size.
        size: Math.abs(item.transform?.[3] ?? 0),
      }))
      .filter((item) => item.text.length > 0);
    page.cleanup();

    const chars = items.map((i) => i.text).join(" ").replace(/[ \t]+/g, " ").trim().length;
    const sizes = items.map((i) => i.size).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] ?? 0;

    // Emphasised body text is also set large, so length does the rest of the
    // work: a heading is short. Without this a bold sentence in the middle of a
    // paragraph is offered as the page's title.
    const large = items.filter(
      (i) =>
        i.size >= median * HEADING_SIZE_RATIO &&
        i.text.length >= 3 && i.text.length <= 80,
    );

    // Count every large item, or a running header that loses to section titles
    // never looks repetitive.
    for (const text of new Set(large.map((c) => boilerplateKey(c.text)))) {
      appearances.set(text, (appearances.get(text) ?? 0) + 1);
    }

    const pageCandidates = [...large].sort((a, b) => b.size - a.size).slice(0, 6);

    candidates.push(pageCandidates);
    pages.push({
      page: n,
      chars,
      heading: null,
      image_only: chars < MIN_PAGE_CHARS,
    });
  }

  // Anything on more than half the pages is furniture, not a heading. The
  // threshold needs at least two sightings so a two-page document does not
  // discard its only real heading.
  const boilerplate = new Set(
    [...appearances.entries()]
      .filter(([, count]) => count >= Math.max(2, Math.ceil(pdf.numPages / 2)))
      .map(([text]) => text),
  );

  pages.forEach((entry, i) => {
    const heading = candidates[i].find(
      (c) => !boilerplate.has(boilerplateKey(c.text)),
    );
    entry.heading = heading ? heading.text.slice(0, 120) : null;
  });

  return {
    pages_total: pdf.numPages,
    pages,
    scanned: pages.every((p) => p.image_only),
  };
}

export async function extractPdfContent(
  bytes: Uint8Array,
  fromPage = 1,
  pageCount?: number,
) {
  const { getDocumentProxy } = await import("unpdf");
  const { OPS } = await import("unpdf/pdfjs");
  // pdf.js transfers the buffer to its worker and detaches it, so reading in
  // page ranges needs a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));

  const first = Math.min(Math.max(1, Math.trunc(fromPage)), pdf.numPages);
  // A window is for asking about pages someone already has reason to care
  // about — "40 to 45" — not for reading faster. Unbounded, it would be a way
  // to request the whole document in one call and exhaust the function.
  const window = pageCount === undefined
    ? undefined
    : Math.min(Math.max(1, Math.trunc(pageCount)), MAX_PAGES_PER_CALL);
  const last = window === undefined
    ? pdf.numPages
    : Math.min(first + window - 1, pdf.numPages);

  const parts: string[] = [];
  const emptyPages: number[] = [];
  const images: PdfImage[] = [];
  const skipped: number[] = [];
  const unreadable: number[] = [];

  // See undecodableSink: a picture pdf.js cannot decode leaves no trace in the
  // operator list, and naming it is the difference between "no picture here"
  // and "a picture nobody could read".
  const undecodable = new Set<number>();
  const outerSink = undecodableSink;
  undecodableSink = undecodable;
  let chars = 0;
  let read = first - 1;
  // One before the start, so "searched as far as read" holds when the very
  // first page already fills the image budget.
  let searched = first - 1;
  // Asking for a window is an explicit request for those pages, so it raises
  // the image budget to match; the default stays deliberately small.
  const imageBudget = window ?? MAX_IMAGES_PER_CALL;

  try {
  for (let n = first; n <= last; n++) {
    const page = await pdf.getPage(n);

    const content = await page.getTextContent();
    const text = (content.items as { str?: string }[])
      .map((item) => item.str ?? "")
      .join(" ")
      .replace(/[ \t]+/g, " ")
      .trim();

    read = n;
    // Boilerplate is not content: a page under the threshold is reported as a
    // gap and its header is left out, rather than being passed off as what the
    // page said.
    if (text.length < MIN_PAGE_CHARS) emptyPages.push(n);
    else {
      parts.push(`[page ${n}]\n${text}`);
      chars += text.length;
    }

    // Building the operator list decodes images, so it is skipped once enough
    // are collected; later pages are then reported as not searched.
    if (images.length < imageBudget) {
      searched = n;
      const ops = await page.getOperatorList();
      let index = 0;
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (ops.fnArray[i] !== OPS.paintImageXObject) continue;
        const id = ops.argsArray[i][0];
        if (typeof id !== "string" || SHARED_IMAGE_ID.test(id)) continue;

        let raw: { width: number; height: number; kind: number; data: Uint8Array };
        try {
          raw = await resolveImage(page, id);
        } catch (err) {
          // A picture that exists and could not be fetched is not the same as
          // no picture, and reporting it as absence is how a stage plan
          // disappears without anyone noticing.
          console.error(`image ${id} on page ${n} did not resolve`, err);
          if (!unreadable.includes(n)) unreadable.push(n);
          continue;
        }
        if (!raw?.data || raw.width * raw.height < MIN_IMAGE_PIXELS) continue;
        // Counted before the budget, so a picture that was skipped still has
        // the number create_onenote_page will look it up by.
        index++;

        if (images.length >= imageBudget) {
          if (!skipped.includes(n)) skipped.push(n);
          continue;
        }

        const rgb = toRgb(raw.data, raw.width, raw.height, raw.kind);
        if (!rgb) continue;
        const factor = Math.ceil(Math.max(raw.width, raw.height) / MAX_IMAGE_EDGE);
        const small = downscale(rgb, raw.width, raw.height, factor);
        images.push({
          page: n,
          index,
          width: small.width,
          height: small.height,
          media_type: "image/png",
          data: toBase64(await encodePng(small.rgb, small.width, small.height)),
        });
      }
    }

    // Release the page's decoded content before the next one is opened; this
    // is the difference between a flat loop and a growing heap.
    page.cleanup();

    // A call ends when either budget is spent, and the caller resumes from the
    // next page; on a scan only the image budget is ever spent.
    if (chars >= MAX_TEXT_CHARS || images.length >= imageBudget) break;
  }
  } finally {
    undecodableSink = outerSink;
  }

  for (const page of undecodable) {
    if (page >= first && page <= read && !unreadable.includes(page)) {
      unreadable.push(page);
    }
  }
  unreadable.sort((a, b) => a - b);

  // Image-only and longer than anyone can read here: see WALKABLE_SCAN_PAGES.
  const unwalkable = chars === 0 && pdf.numPages > WALKABLE_SCAN_PAGES;

  return {
    text: parts.join("\n\n").slice(0, MAX_TEXT_CHARS),
    pages_total: pdf.numPages,
    first_page: first,
    pages_read: read,
    pages_without_text: emptyPages,
    images,
    pages_with_skipped_images: skipped,
    pages_with_unreadable_images: unreadable,
    pages_searched_for_images: searched,
    // Whether the caller named a window. Someone who asked for pages 12-15 has
    // already made the judgement the large-file advice exists to prompt.
    targeted: window !== undefined,
    // Withheld for an image-only document too large to finish, so fields and
    // prose agree; targeted pages stay available.
    next_from_page: read < pdf.numPages && !unwalkable ? read + 1 : null,
    truncated: read < pdf.numPages || chars > MAX_TEXT_CHARS,
  };
}

/**
 * Say what of this file did not make it into the answer: a picture attached,
 * one that could not be recovered, prose that also carries a diagram, and pages
 * never looked at.
 */
export function describeGaps(extracted: {
  text: string;
  pages_total: number;
  pages_read: number;
  pages_without_text: number[];
  images: PdfImage[];
  pages_with_skipped_images: number[];
  pages_with_unreadable_images?: number[];
  pages_searched_for_images: number;
  first_page?: number;
  next_from_page?: number | null;
  targeted?: boolean;
}): string | null {
  const scanned = extracted.text.length === 0 && extracted.pages_total > 0;
  const bigScan = scanned && extracted.pages_total > WALKABLE_SCAN_PAGES &&
    !extracted.targeted;
  const shown = new Set(extracted.images.map((img) => img.page));
  const list = (pages: number[]) =>
    `${pages.length === 1 ? "Page" : "Pages"} ${pages.join(", ")}`;

  // "Could not be recovered" means tried and failed; a page past where the
  // search stopped was never tried.
  const blind = extracted.pages_without_text.filter(
    (p) => !shown.has(p) && p <= extracted.pages_searched_for_images,
  );
  const recovered = extracted.pages_without_text.filter((p) => shown.has(p));
  const alongside = [...shown].filter(
    (p) => !extracted.pages_without_text.includes(p),
  );

  const notes = [
    scanned && extracted.images.length === 0
      ? "No text layer: this file appears to be a scan or a set of page " +
        "images, and none could be recovered as pictures. Its contents have " +
        "not been read."
      : null,
    scanned && extracted.images.length > 0 && !bigScan
      ? `No text layer: this file is page images rather than text — a scan, ` +
        `or something exported as a picture. Its contents are the pictures, ` +
        `and ${extracted.images.length} of its ${extracted.pages_total} ` +
        `${extracted.pages_total === 1 ? "page is" : "pages are"} attached ` +
        `below. Read ${extracted.images.length === 1 ? "it" : "them"} as the ` +
        `contents` +
        // Only when there is a rest. A one-page file returned whole was being
        // told to treat the remainder as unread, of a document with none.
        (extracted.images.length < extracted.pages_total
          ? `, and treat the rest of the document as unread.`
          : `.`)
      : null,
    !scanned && recovered.length > 0
      ? `${list(recovered)} carried little or no text and ${
        recovered.length === 1 ? "is" : "are"
      } attached below as ${recovered.length === 1 ? "a picture" : "pictures"}` +
        ` — in a rider this is typically the stage plan.`
      : null,
    // Suppressed when the whole file is an unrecoverable scan: the sentence
    // above has already said every page is unreadable, and repeating it per
    // page reads as two separate problems.
    blind.length > 0 && !(scanned && extracted.images.length === 0)
      ? `${list(blind)} of ${extracted.pages_total} carried little or no text ` +
        `and could not be recovered as pictures either. Nothing from ` +
        `${blind.length === 1 ? "that page" : "those pages"} is included, so ` +
        `do not describe what ${blind.length === 1 ? "it" : "they"} might show.`
      : null,
    alongside.length > 0
      ? `${list(alongside)} also carr${alongside.length === 1 ? "ies" : "y"} a ` +
        `diagram or picture, attached below; the extracted text does not ` +
        `describe ${alongside.length === 1 ? "it" : "them"}.`
      : null,
    extracted.pages_with_skipped_images.length > 0
      ? `Further pictures on ${list(extracted.pages_with_skipped_images)
        .toLowerCase()} were left out: only ${MAX_IMAGES_PER_CALL} are ` +
        `returned per read.`
      : null,
    (extracted.pages_with_unreadable_images ?? []).length > 0
      ? `A picture on ${list(extracted.pages_with_unreadable_images ?? [])
        .toLowerCase()} could not be decoded and is missing from this answer. ` +
        `It is there in the file — this is a failure to read it, not an ` +
        `absence, so do not conclude the page is blank.`
      : null,
    // A document too large to walk is told what it is; targeted pages stay
    // available.
    bigScan
      ? `This is a ${extracted.pages_total}-page document of page images. ` +
        `Reading all of it would be roughly ${
          Math.round(extracted.pages_total * TOKENS_PER_PAGE_IMAGE / 1000)
        }k tokens of pictures, which is not practical here, so do not page ` +
        `through it. Pages ${extracted.first_page ?? 1} to ` +
        `${extracted.pages_read} are attached so the file can be identified. ` +
        `Ask which pages are needed and request those with from_page and ` +
        `page_count.`
      : null,
    // The way out of every cap above: ask for the rest. Without this the
    // caller is told what is missing and not that it is obtainable.
    extracted.next_from_page && !bigScan
      ? `This read covered pages ${extracted.first_page ?? 1} to ` +
        `${extracted.pages_read} of ${extracted.pages_total}. Read the rest by ` +
        `calling again with from_page ${extracted.next_from_page}.`
      : null,
    extracted.pages_searched_for_images < extracted.pages_read
      ? `Only the first ${MAX_IMAGES_PER_CALL} pictures are returned per read, ` +
        `so pages ${extracted.pages_searched_for_images + 1} to ` +
        `${extracted.pages_read} were not searched for diagrams at all — ` +
        `there may be more that nothing here reports.`
      : null,
  ].filter((line): line is string => line !== null);

  return notes.length > 0 ? notes.join(" ") : null;
}

/**
 * Read one attachment's contents. The message is fetched first: Gmail's
 * attachmentId is per fetch, so the stable MIME position is resolved through
 * the message's own tree, which also keeps an attachment from being read out of
 * another message. That fetch supplies name, type and size, so an oversized
 * file is refused before its bytes move.
 */
/**
 * Resolve an attachment and fetch its bytes, or report it too large. Shared by
 * reading and mapping.
 */
/**
 * Explain an attachment we will not read, in terms the sender could act on: a
 * legacy .doc cannot be parsed here, so the answer says what to ask for
 * instead.
 */
/**
 * What Claude can look at; anything else is declined by name. HEIC is named
 * because iPhones send it by default.
 */
const DOCX_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const XLSX_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Whether an attachment is an Excel workbook, by type or by name. */
const isXlsx = (mimeType: string, filename: string) =>
  mimeType.toLowerCase() === XLSX_TYPE || /\.xlsx$/i.test(filename);

/** Whether an attachment is a Word document, by type or by name. */
const isDocx = (mimeType: string, filename: string) =>
  mimeType.toLowerCase() === DOCX_TYPE || /\.docx$/i.test(filename);

const VIEWABLE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

/**
 * Images pass through untouched, so the ceiling is transport: base64 adds a
 * third, and clients reject oversized payloads.
 */
const MAX_IMAGE_BYTES_FOR_CHAT = 3_500_000;
const MAX_IMAGE_EDGE_FOR_CHAT = 8000;

/**
 * Width and height from the header, without decoding: no decoder runs on
 * hostile input. Null for an unknown format.
 */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG: IHDR is required to be the first chunk, so the size is at a fixed spot.
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }

  // JPEG: walk the marker chain to a start-of-frame, which is the only segment
  // carrying dimensions. C4, C8 and CC share the range but are not frames.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i < bytes.length - 9) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (
        marker >= 0xc0 && marker <= 0xcf &&
        marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      ) {
        return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
      }
      const length = view.getUint16(i + 2);
      if (length < 2) return null; // malformed; refuse to loop on it
      i += 2 + length;
    }
    return null;
  }

  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }

  // WebP: "RIFF" .... "WEBP", then a VP8/VP8L/VP8X chunk holding the size.
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8X") {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width: w, height: h };
    }
    if (chunk === "VP8 " && bytes.length > 30) {
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    }
    if (chunk === "VP8L" && bytes.length > 25) {
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }

  return null;
}

/** Hand an image over to look at, bytes unchanged. */
export function imageResult(
  meta: { filename: string; mime_type: string; size: number | null; sent_as?: string },
  bytes: Uint8Array,
) {
  const base = {
    filename: meta.filename,
    mime_type: meta.mime_type,
    ...(meta.sent_as ? { sent_as: meta.sent_as } : {}),
    size: meta.size ?? bytes.byteLength,
    text: "",
  };
  const mime = meta.mime_type.toLowerCase();

  if (!VIEWABLE_IMAGE_TYPES.has(mime)) {
    return {
      ...base,
      kind: "unsupported" as const,
      images: [],
      note: `${meta.filename} is ${meta.mime_type}, which cannot be displayed ` +
        `in chat. JPEG, PNG, GIF and WebP can. An iPhone sends HEIC by default, ` +
        `so asking the sender to share it as a JPEG usually solves this.`,
    };
  }

  if (bytes.byteLength > MAX_IMAGE_BYTES_FOR_CHAT) {
    return {
      ...base,
      kind: "too_large" as const,
      images: [],
      note: `${meta.filename} is ${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB, ` +
        `above the ${(MAX_IMAGE_BYTES_FOR_CHAT / (1024 * 1024)).toFixed(1)} MB an ` +
        `image can be to travel through chat. It was fetched but not shown, and ` +
        `nothing here can shrink it — ask the sender for a smaller copy.`,
    };
  }

  const size = imageSize(bytes);
  if (size && Math.max(size.width, size.height) > MAX_IMAGE_EDGE_FOR_CHAT) {
    return {
      ...base,
      kind: "too_large" as const,
      images: [],
      note: `${meta.filename} is ${size.width}x${size.height}, beyond the ` +
        `${MAX_IMAGE_EDGE_FOR_CHAT} pixel limit for an image in chat.`,
    };
  }

  return {
    ...base,
    kind: "image" as const,
    images: [{
      width: size?.width ?? null,
      height: size?.height ?? null,
      media_type: mime,
      data: toBase64(bytes),
    }],
    note: size
      ? null
      : `The header of ${meta.filename} could not be read, so its dimensions ` +
        `are unknown. It is attached as it arrived.`,
  };
}

export function unsupportedNote(mimeType: string, filename: string): string {
  const mime = mimeType.toLowerCase();
  if (mime === "application/msword" || /\.doc$/i.test(filename)) {
    return `${filename} is a legacy Word document (.doc), a binary format this ` +
      `cannot read and is not planned to. Ask the sender for a PDF or a .docx, ` +
      `or open it yourself.`;
  }
  if (mime === "application/vnd.ms-excel" || /\.xls$/i.test(filename)) {
    return `${filename} is a legacy Excel workbook (.xls), a binary format this ` +
      `cannot read. Ask the sender for an .xlsx or a PDF, or open it yourself.`;
  }
  if (mime.startsWith("image/")) {
    return `${filename} is an image. Reading images is not built yet, so it ` +
      `has not been looked at.`;
  }
  return `Reading ${mimeType} attachments is not built yet, so the contents of ` +
    `${filename} have not been read.`;
}

/**
 * How bytes arrive; everything below works on the result, so one path serves
 * mail and OneNote alike.
 */
export type AttachmentLoader = () => Promise<
  | { oversized: true; meta: AttachmentMeta }
  | { oversized: false; meta: AttachmentMeta; bytes: Uint8Array }
>;

/**
 * The Gmail loader. Ids are validated when it is built, so a malformed id is
 * reported first.
 */
export function gmailLoader(
  token: string,
  emailId: unknown,
  attachmentId: unknown,
): AttachmentLoader {
  if (typeof emailId !== "string" || !GMAIL_ID.test(emailId)) {
    throw failure("email_id is missing or malformed.");
  }
  if (typeof attachmentId !== "string" || !ATTACHMENT_ID.test(attachmentId)) {
    throw failure("attachment_id is missing or malformed.");
  }
  const id = encodeURIComponent(emailId);

  return async () => {
    const msgRes = await gmailGet(`/users/me/messages/${id}?format=full`, token);
    const msg = (await msgRes.json()) as GmailMessage;
    const attachments = extractAttachments(msg.payload);
    const meta = attachments.find((a) => a.id === attachmentId);
    if (!meta) {
      // Name what is there. A bare "not found" invites the caller to retry with
      // the same id, and this is the one error a caller can actually act on.
      const available = attachments.length
        ? attachments.map((a) => `${a.id} (${a.filename})`).join(", ")
        : "none";
      throw failure(`That message has no attachment ${attachmentId}. Available: ${available}.`,
      );
    }

    if (meta.size !== null && meta.size > MAX_ATTACHMENT_BYTES) {
      return { oversized: true, meta };
    }

    const attRes = await gmailGet(
      `/users/me/messages/${id}/attachments/${encodeURIComponent(meta.gmail_id)}`,
      token,
    );
    const payload = (await attRes.json()) as { data?: string; size?: number };
    if (typeof payload.data !== "string") {
      throw failure("Gmail returned no data for that attachment.");
    }
    return { oversized: false, meta, bytes: decodeBytes(payload.data) };
  };
}

/**
 * What is known about a file before it is read, whatever it came from. `size`
 * may be unknown until the bytes arrive: OneNote states none.
 */
export type AttachmentMeta = {
  id: string;
  filename: string;
  mime_type: string;
  size: number | null;
  /** The type the sender gave, when it was generic and the file said otherwise. */
  sent_as?: string;
};

/**
 * Labels that say nothing about what a file is: Outlook for Android sends every
 * attachment as application/octet-stream.
 */
const GENERIC_TYPES = new Set([
  "",
  "application/octet-stream",
  "binary/octet-stream",
  "application/binary",
  "application/unknown",
  "application/x-download",
  "application/force-download",
]);

const BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  docx: DOCX_TYPE,
  xlsx: XLSX_TYPE,
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
};

/**
 * What a file is, from its own bytes: PDF and image signatures are fixed, and
 * an Office ZIP names its main part. Null when nothing matches.
 */
export function sniffType(bytes: Uint8Array): string | null {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (head.startsWith("\x89PNG")) return "image/png";
  if (head.startsWith("GIF8")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  if (head.startsWith("PK\x03\x04")) {
    // The central directory sits at the end; its names are stored as text.
    const tail = new TextDecoder("latin1").decode(bytes.subarray(Math.max(0, bytes.length - 256 * 1024)));
    if (tail.includes("word/document.xml")) return DOCX_TYPE;
    if (tail.includes("xl/workbook.xml")) return XLSX_TYPE;
  }
  return null;
}

/**
 * Replace a generic label with what the file is, by bytes then extension; a
 * specific label is kept. The sender's label stays in `sent_as`.
 */
export function realType<T extends AttachmentMeta>(meta: T, bytes: Uint8Array | null): T {
  if (!GENERIC_TYPES.has(meta.mime_type.trim().toLowerCase())) return meta;
  const extension = /\.([a-z0-9]+)$/i.exec(meta.filename)?.[1]?.toLowerCase() ?? "";
  const detected = (bytes ? sniffType(bytes) : null) ?? BY_EXTENSION[extension] ?? null;
  return detected ? { ...meta, mime_type: detected, sent_as: meta.mime_type || "(no type)" } : meta;
}

/** The loader's result with its label corrected, for every reader below. */
async function loadTyped(load: AttachmentLoader) {
  const loaded = await load();
  return loaded.oversized
    ? { ...loaded, meta: realType(loaded.meta, null) }
    : { ...loaded, meta: realType(loaded.meta, loaded.bytes) };
}

/** The refusal, worded once so reading and mapping cannot drift apart. */
function tooLargeResult(meta: AttachmentMeta) {
  return {
    filename: meta.filename,
    mime_type: meta.mime_type,
    ...(meta.sent_as ? { sent_as: meta.sent_as } : {}),
    // Null, not 0: a size nobody measured must not arrive as a number.
    size: meta.size,
    kind: "too_large" as const,
    text: "",
    note: meta.size === null
      // No size was ever available -- a OneNote resource reports none, and the
      // fetch was stopped at the limit rather than run to the end. "At least"
      // is all that can be said, so it is all that is said.
      ? `This file is at least the ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB ` +
        `limit for reading in chat, so it was not read to the end.`
      // One decimal: rounding 13.8 to "14" overstates a file sitting near
      // the limit, and near the limit is exactly when the number is read.
      : `This file is ${(meta.size / (1024 * 1024)).toFixed(1)} MB, above the ` +
        `${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB limit for reading in chat. ` +
        `It was not fetched.`,
  };
}

/**
 * Map an attachment: what is on each page, for one text pass and a few hundred
 * bytes, so only the pages worth reading are read.
 */
export async function mapAttachment(
  load: AttachmentLoader,
  /** The read tool to point at: the map is source-neutral. */
  readTool: string,
) {
  const loaded = await loadTyped(load);
  if (loaded.oversized) return tooLargeResult(loaded.meta);
  const { meta, bytes } = loaded;

  const base = {
    filename: meta.filename,
    mime_type: meta.mime_type,
    ...(meta.sent_as ? { sent_as: meta.sent_as } : {}),
    size: meta.size ?? bytes.byteLength,
  };

  if (isXlsx(meta.mime_type, meta.filename)) {
    const book = await extractXlsxContent(bytes).catch(() => null);
    return {
      ...base,
      kind: book ? ("text" as const) : ("unreadable" as const),
      pages: [],
      note: book
        ? `${meta.filename} is an Excel workbook: ` +
          book.sheets
            .map((s) => `"${s.name}"${s.hidden ? " (hidden)" : ""}, ${s.rows} row${s.rows === 1 ? "" : "s"}`)
            .join("; ") +
          `. Read it with ${readTool}.`
        : `${meta.filename} could not be opened as an Excel workbook.`,
    };
  }

  if (isDocx(meta.mime_type, meta.filename)) {
    const doc = await extractDocxContent(bytes).catch(() => null);
    return {
      ...base,
      kind: doc ? ("text" as const) : ("unreadable" as const),
      pages: [],
      note: doc
        ? `${meta.filename} is a Word document of ${doc.chars_total} characters` +
          (doc.parts_total > 1 ? ` in ${doc.parts_total} parts` : "") +
          `. There is no page map to give: a .docx records no pages, and its ` +
          `heading styles are not dependable enough to divide it honestly. ` +
          `Read it with ${readTool}.`
        : `${meta.filename} could not be opened as a Word document.`,
    };
  }

  if (meta.mime_type.toLowerCase() !== "application/pdf") {
    return {
      ...base,
      kind: "unsupported" as const,
      pages: [],
      note: `Only PDF attachments can be mapped. ` +
        unsupportedNote(meta.mime_type, meta.filename),
    };
  }

  let map;
  try {
    map = await extractPdfMap(bytes);
  } catch (err) {
    console.error("pdf map failed", err);
    return {
      ...base,
      kind: "unreadable" as const,
      pages: [],
      note:
        "This PDF could not be parsed. It may be encrypted, password " +
        "protected, or damaged.",
    };
  }

  return {
    ...base,
    kind: map.scanned ? ("scan" as const) : ("text" as const),
    pages_total: map.pages_total,
    pages: map.pages,
    note: map.scanned
      ? (map.pages_total === 1
        ? `This file is a single page image, so there is nothing to map. `
        : `Every page of this ${map.pages_total}-page file is a picture, so ` +
          `there is nothing to map. `) +
        `A scan cannot be searched without reading the pages themselves — ask ` +
        `${readTool} for them.`
      : `${map.pages_total} pages. Use ${readTool} with from_page and ` +
        `page_count to read the ones that matter, rather than reading it all.`,
  };
}

export async function readAttachment(
  load: AttachmentLoader,
  fromPage: unknown,
  pageCount: unknown,
) {
  if (
    fromPage !== undefined && fromPage !== null &&
    (typeof fromPage !== "number" || !Number.isFinite(fromPage) || fromPage < 1)
  ) {
    throw failure("from_page must be a page number, 1 or greater.");
  }
  if (
    pageCount !== undefined && pageCount !== null &&
    (typeof pageCount !== "number" || !Number.isFinite(pageCount) || pageCount < 1)
  ) {
    throw failure("page_count must be a number of pages, 1 or greater.");
  }
  const loaded = await loadTyped(load);
  if (loaded.oversized) return tooLargeResult(loaded.meta);
  const { meta, bytes } = loaded;

  const mime = meta.mime_type.toLowerCase();
  const base = {
    filename: meta.filename,
    mime_type: meta.mime_type,
    ...(meta.sent_as ? { sent_as: meta.sent_as } : {}),
    size: meta.size ?? bytes.byteLength,
  };

  if (mime.startsWith("image/")) return imageResult(meta, bytes);

  if (isXlsx(meta.mime_type, meta.filename)) {
    let book;
    try {
      book = await extractXlsxContent(bytes, (fromPage as number) ?? 1);
    } catch (err) {
      if (err instanceof GraphError) throw err;
      console.error("xlsx read failed", err);
      book = null;
    }
    if (!book) {
      return {
        ...base,
        kind: "unreadable" as const,
        text: "",
        note: `${meta.filename} could not be opened as an Excel workbook. It may ` +
          `be damaged, password protected, or not really an .xlsx.`,
      };
    }
    return {
      ...base,
      kind: "text" as const,
      unit: "part" as const,
      text: book.text,
      chars_total: book.chars_total,
      parts_total: book.parts_total,
      first_page: book.part,
      pages_read: book.part,
      next_from_page: book.next_from_page,
      truncated: book.next_from_page !== null,
      images: [],
      note: [
        "Each sheet is under its name, one row per line, cells separated by \" | \". " +
          "Formulas show their last saved value; charts and pictures are not read.",
        book.parts_total > 1
          ? `This is part ${book.part} of ${book.parts_total}, split by length — a ` +
            `sheet may run across the join. Continue with from_page ${book.next_from_page}.`
          : null,
      ].filter(Boolean).join(" "),
    };
  }

  if (isDocx(meta.mime_type, meta.filename)) {
    let doc;
    try {
      doc = await extractDocxContent(bytes, (fromPage as number) ?? 1);
    } catch (err) {
      console.error("docx read failed", err);
      doc = null;
    }
    if (!doc) {
      return {
        ...base,
        kind: "unreadable" as const,
        text: "",
        note: `${meta.filename} could not be opened as a Word document. It may ` +
          `be damaged, password protected, or not really a .docx.`,
      };
    }
    return {
      ...base,
      kind: "text" as const,
      // Said out loud: a Word file has no pages, so from_page selects parts of
      // the text rather than pages of a rendering.
      unit: "part" as const,
      text: doc.text,
      chars_total: doc.chars_total,
      parts_total: doc.parts_total,
      first_page: doc.part,
      pages_read: doc.part,
      next_from_page: doc.next_from_page,
      truncated: doc.next_from_page !== null,
      images: [],
      note: doc.parts_total > 1
        ? `A Word document has no pages, so this is part ${doc.part} of ` +
          `${doc.parts_total}, split by length alone — a heading may fall ` +
          `across the join. Continue with from_page ${doc.next_from_page}.`
        : null,
    };
  }

  if (mime !== "application/pdf") {
    return {
      ...base,
      kind: "unsupported" as const,
      text: "",
      note: unsupportedNote(meta.mime_type, meta.filename),
    };
  }

  let extracted;
  try {
    extracted = await extractPdfContent(
      bytes,
      (fromPage as number) ?? 1,
      pageCount as number | undefined,
    );
  } catch (err) {
    console.error("pdf extraction failed", err);
    return {
      ...base,
      kind: "unreadable" as const,
      text: "",
      note:
        "This PDF could not be parsed. It may be encrypted, password " +
        "protected, or damaged.",
    };
  }

  const scanned = extracted.text.length === 0 && extracted.pages_total > 0;

  return {
    ...base,
    kind: scanned ? ("scan" as const) : ("text" as const),
    ...extracted,
    note: describeGaps(extracted),
  };
}

// ------------------------------------------------------- images for a page

/**
 * Pictures that can go onto a OneNote page as they arrived. OneNote renders
 * these three; WebP and HEIC are refused rather than sent to fail there.
 */
const PAGE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif"]);

/**
 * The long edge of a PDF picture stored on a page. Larger than the 1200 sent
 * to chat: the notebook is where someone reads the stage plot at full size.
 */
const PAGE_IMAGE_EDGE = 2000;

/** A crop narrower or shorter than this is a slip, not a picture. */
const MIN_CROP_PIXELS = 32;

/** What a page is given: bytes and enough to say where they came from. */
export type PageImage = {
  media_type: string;
  bytes: Uint8Array;
  width: number | null;
  height: number | null;
  /** "rider.pdf, page 3", written under the picture on the page. */
  source: string;
};

export type Crop = { left: number; top: number; right: number; bottom: number };

const cropFrom = (value: unknown): Crop | null => {
  if (value === undefined || value === null) return null;
  const c = value as Record<string, unknown>;
  const edges = ["left", "top", "right", "bottom"] as const;
  if (
    typeof value !== "object" ||
    edges.some((e) => typeof c[e] !== "number" || !Number.isFinite(c[e]) ||
      (c[e] as number) < 0 || (c[e] as number) > 1)
  ) {
    throw failure("crop takes left, top, right and bottom, each a fraction from 0 to 1.");
  }
  const crop = c as Crop;
  if (crop.right <= crop.left || crop.bottom <= crop.top) {
    throw failure("crop must have right greater than left and bottom greater than top.");
  }
  return crop;
};

const positive = (value: unknown, name: string): number | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 10_000) {
    throw failure(`${name} must be a whole number, 1 or greater.`);
  }
  return value;
};

/**
 * One picture from a PDF page, numbered exactly as extractPdfContent numbers
 * it, so "image 2" means the same picture in chat and on the page.
 */
export async function extractPdfImage(
  bytes: Uint8Array,
  pageNumber: number,
  index: number,
  crop: Crop | null,
): Promise<{ png: Uint8Array; width: number; height: number }> {
  const { getDocumentProxy } = await import("unpdf");
  const { OPS } = await import("unpdf/pdfjs");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  if (pageNumber > pdf.numPages) {
    throw failure(`That PDF has ${pdf.numPages} pages, so there is no page ${pageNumber}.`);
  }

  const page = await pdf.getPage(pageNumber);
  try {
    const ops = await page.getOperatorList();
    let seen = 0;
    for (let i = 0; i < ops.fnArray.length; i++) {
      if (ops.fnArray[i] !== OPS.paintImageXObject) continue;
      const id = ops.argsArray[i][0];
      if (typeof id !== "string" || SHARED_IMAGE_ID.test(id)) continue;

      let raw: { width: number; height: number; kind: number; data: Uint8Array };
      try {
        raw = await resolveImage(page, id);
      } catch {
        continue;
      }
      if (!raw?.data || raw.width * raw.height < MIN_IMAGE_PIXELS) continue;
      if (++seen !== index) continue;

      let rgb = toRgb(raw.data, raw.width, raw.height, raw.kind);
      if (!rgb) {
        throw failure(`Image ${index} on page ${pageNumber} is in a pixel format this cannot encode.`);
      }
      let { width, height } = raw;

      if (crop) {
        const x0 = Math.floor(crop.left * width);
        const y0 = Math.floor(crop.top * height);
        const w = Math.ceil(crop.right * width) - x0;
        const h = Math.ceil(crop.bottom * height) - y0;
        if (w < MIN_CROP_PIXELS || h < MIN_CROP_PIXELS) {
          throw failure(
            `That crop is ${w}x${h} pixels of a ${width}x${height} picture, too small ` +
              `to be worth a place on the page.`,
          );
        }
        const out = new Uint8Array(w * h * 3);
        for (let y = 0; y < h; y++) {
          const from = ((y0 + y) * width + x0) * 3;
          out.set(rgb.subarray(from, from + w * 3), y * w * 3);
        }
        rgb = out;
        width = w;
        height = h;
      }

      const small = downscale(rgb, width, height, Math.ceil(Math.max(width, height) / PAGE_IMAGE_EDGE));
      return {
        png: await encodePng(small.rgb, small.width, small.height),
        width: small.width,
        height: small.height,
      };
    }
    throw failure(
      seen === 0
        ? `Page ${pageNumber} has no picture to take. Text and drawings are not pictures; ` +
          `only images embedded in the PDF can be placed.`
        : `Page ${pageNumber} has ${seen} picture${seen === 1 ? "" : "s"}, so there is no image ${index}.`,
    );
  } finally {
    page.cleanup();
  }
}

/**
 * Fetch one picture for a new page: an image file as it arrived, or one picture
 * out of a PDF. Read-only; the page is written by another operation. See 0012.
 */
export async function loadPageImage(
  load: AttachmentLoader,
  params: Record<string, unknown>,
): Promise<PageImage> {
  const pageNumber = positive(params.page, "page");
  const index = positive(params.index, "index");
  const crop = cropFrom(params.crop);

  const loaded = await loadTyped(load);
  if (loaded.oversized) {
    throw failure(tooLargeResult(loaded.meta).note);
  }
  const { meta, bytes } = loaded;
  const mime = meta.mime_type.toLowerCase();

  if (mime.startsWith("image/")) {
    if (pageNumber !== null || index !== null) {
      throw failure(`${meta.filename} is an image file; page and index are for a PDF.`);
    }
    if (crop) {
      throw failure(
        `${meta.filename} goes onto the page as it arrived. Cropping works on pictures ` +
          `inside a PDF, which are already decoded; an image file is never decoded here.`,
      );
    }
    if (!PAGE_IMAGE_TYPES.has(mime)) {
      throw failure(`${meta.filename} is ${meta.mime_type}. JPEG, PNG and GIF can go on a page.`);
    }
    const size = imageSize(bytes);
    return {
      media_type: mime,
      bytes,
      width: size?.width ?? null,
      height: size?.height ?? null,
      source: meta.filename,
    };
  }

  if (isDocx(meta.mime_type, meta.filename)) {
    throw failure(
      `Pictures inside a Word document cannot be placed yet: read_gmail_attachment ` +
        `does not show them, so there is no way to choose one.`,
    );
  }

  if (mime !== "application/pdf") {
    throw failure(`${meta.filename} is ${meta.mime_type}. Only image files and PDFs can supply a picture.`);
  }

  if (pageNumber === null) {
    throw failure(`${meta.filename} is a PDF: name the page the picture is on.`);
  }
  let picture;
  try {
    picture = await extractPdfImage(bytes, pageNumber, index ?? 1, crop);
  } catch (err) {
    if (err instanceof GraphError) throw err;
    console.error("pdf image extraction failed", err);
    throw failure(`${meta.filename} could not be parsed. It may be encrypted or damaged.`);
  }
  return {
    media_type: "image/png",
    bytes: picture.png,
    width: picture.width,
    height: picture.height,
    source: `${meta.filename}, page ${pageNumber}`,
  };
}

// ------------------------------------------------------------ word documents

/**
 * Find one file inside a ZIP and inflate it with
 * DecompressionStream("deflate-raw"): a central-directory walk, so no library
 * parses hostile input here.
 */
async function unzipEntry(
  bytes: Uint8Array,
  wanted: string,
  /** Refuse to inflate past this, by the size the archive declares. */
  maxBytes = Infinity,
): Promise<Uint8Array | null> {
  if (bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // The end-of-central-directory record sits at the back, behind a comment of
  // unknown length, so it is found by scanning backwards for its signature.
  let eocd = -1;
  const floor = Math.max(0, bytes.length - 66_000);
  for (let i = bytes.length - 22; i >= floor; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;

  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);

  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length) return null;
    if (view.getUint32(at, true) !== 0x02014b50) return null;
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const uncompressed = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(
      bytes.subarray(at + 46, at + 46 + nameLength),
    );

    if (name === wanted) {
      if (uncompressed > maxBytes) {
        throw failure(
          `Part of this file unpacks to ${(uncompressed / (1024 * 1024)).toFixed(0)} MB, ` +
            `more than can be read here. Ask for the sheet that matters as its own file.`,
        );
      }
      if (localOffset + 30 > bytes.length) return null;
      const localName = view.getUint16(localOffset + 26, true);
      const localExtra = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localName + localExtra;
      // Copied rather than a view: a subarray is typed over ArrayBufferLike,
      // which a Blob will not take, and the copy also keeps the caller's bytes
      // whole if the stream ever detaches them.
      const data = new Uint8Array(bytes.subarray(start, start + compressed));
      if (method === 0) return data; // stored rather than deflated
      if (method !== 8) return null; // anything else is not worth supporting
      const inflated = await new Response(
        new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")),
      ).arrayBuffer();
      return new Uint8Array(inflated);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/**
 * Turn word/document.xml into text. Paragraphs are the only structure worth
 * trusting: heading styles vary too much to claim where sections are.
 */
export function docxToText(xml: string): string {
  const paragraphs = [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((m) => m[0]);
  const lines = paragraphs.map((paragraph) =>
    // <w:t> exactly: the loose form also matches <w:tbl>, <w:tc> and <w:tr>.
    [...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
      .map((m) => m[1])
      .join("")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      // &amp; last, so "&amp;lt;" does not become "<".
      .replace(/&amp;/g, "&")
      .replace(/[ \t]+/g, " ")
      .trim()
  );

  return lines
    .filter((line, i) => line !== "" || lines[i - 1] !== "")
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Read a Word document, in parts only when it is too long for one answer. A
 * .docx has no pages, so none are invented.
 */
export async function extractDocxContent(bytes: Uint8Array, fromPart = 1) {
  const xml = await unzipEntry(bytes, "word/document.xml");
  if (!xml) return null;

  const text = docxToText(new TextDecoder().decode(xml));
  const parts = Math.max(1, Math.ceil(text.length / MAX_TEXT_CHARS));
  const part = Math.min(Math.max(1, Math.trunc(fromPart)), parts);

  return {
    text: text.slice((part - 1) * MAX_TEXT_CHARS, part * MAX_TEXT_CHARS),
    chars_total: text.length,
    parts_total: parts,
    part,
    next_from_page: part < parts ? part + 1 : null,
  };
}

// ------------------------------------------------------------ excel workbooks

/**
 * One sheet's XML is refused past this. A 10 MB workbook can unpack to well
 * over a hundred, and the whole string is held to be read.
 */
const MAX_SHEET_XML_BYTES = 30 * 1024 * 1024;

/** Cells shown per row, so one runaway column cannot fill the answer. */
const MAX_COLUMNS = 40;

const unescapeXml = (value: string): string =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    // &amp; last, so "&amp;lt;" does not become "<".
    .replace(/&amp;/g, "&");

/** Every <t> inside a fragment, joined: a rich-text string is several runs. */
const textRuns = (xml: string): string =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join("");

const attr = (tag: string, name: string): string | null =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

/** "C" → 2. Column letters are base 26 with no zero. */
const columnIndex = (ref: string): number => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
};

/** Built-in number formats that are dates or times. */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/**
 * Which cell styles show a date, by index. A date in Excel is a number with a
 * date format, and reading it without the style turns 14 November into 46340
 * — a schedule read as a column of meaningless numbers.
 */
function dateStyles(stylesXml: string | null): Set<number> {
  if (!stylesXml) return new Set();
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\s[^>]*>/g)) {
    const id = Number(attr(m[0], "numFmtId"));
    custom.set(id, unescapeXml(attr(m[0], "formatCode") ?? ""));
  }
  const isDate = (id: number) => {
    if (DATE_FORMAT_IDS.has(id)) return true;
    const code = custom.get(id);
    if (!code) return false;
    // Strip quoted text and colour or locale tags before looking for d/m/y/h.
    const bare = code.replace(/"[^"]*"|\[[^\]]*\]/g, "");
    return /[dmyh]/i.test(bare);
  };
  const cellXfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? "";
  const dates = new Set<number>();
  [...cellXfs.matchAll(/<xf\s[^>]*?\/?>/g)].forEach((m, i) => {
    if (isDate(Number(attr(m[0], "numFmtId") ?? 0))) dates.add(i);
  });
  return dates;
}

/** An Excel serial date as ISO, keeping the time only when there is one. */
function serialToIso(serial: number, date1904: boolean): string {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const at = new Date(epoch + Math.round(serial * 86_400_000));
  const iso = at.toISOString();
  if (serial < 1) return iso.slice(11, 16); // a time of day with no date
  return Number.isInteger(serial) ? iso.slice(0, 10) : iso.slice(0, 16).replace("T", " ");
}

type Sheet = { name: string; hidden: boolean; rows: string[][] };

/** Read every sheet into rows of display strings. */
async function readWorkbook(bytes: Uint8Array): Promise<Sheet[] | null> {
  const workbook = await unzipEntry(bytes, "xl/workbook.xml");
  if (!workbook) return null;
  const decode = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);
  const workbookXml = decode(workbook) as string;
  const relsXml = decode(await unzipEntry(bytes, "xl/_rels/workbook.xml.rels")) ?? "";
  const sharedXml = decode(await unzipEntry(bytes, "xl/sharedStrings.xml", MAX_SHEET_XML_BYTES));
  const styles = dateStyles(decode(await unzipEntry(bytes, "xl/styles.xml")));
  const date1904 = /<workbookPr\s[^>]*date1904="(1|true)"/.test(workbookXml);

  const shared = sharedXml
    ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textRuns(m[1]))
    : [];
  const targets = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) {
      targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    }
  }

  const sheets: Sheet[] = [];
  for (const m of workbookXml.matchAll(/<sheet\s[^>]*>/g)) {
    const name = unescapeXml(attr(m[0], "name") ?? "Sheet");
    const path = targets.get(attr(m[0], "r:id") ?? "");
    if (!path) continue;
    const xml = decode(await unzipEntry(bytes, path, MAX_SHEET_XML_BYTES));
    if (!xml) continue;

    const rows: string[][] = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const tag = c[1];
        const body = c[2] ?? "";
        const col = columnIndex(attr(` ${tag}`, "r") ?? "A");
        if (col >= MAX_COLUMNS) continue;
        const type = attr(` ${tag}`, "t");
        const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value = "";
        if (type === "s") value = shared[Number(raw)] ?? "";
        else if (type === "inlineStr") value = textRuns(body);
        else if (type === "b") value = raw === "1" ? "TRUE" : raw === "0" ? "FALSE" : "";
        else if (raw !== undefined) {
          value = unescapeXml(raw);
          const style = Number(attr(` ${tag}`, "s") ?? 0);
          if ((type === null || type === "n") && styles.has(style) && /^-?\d+(\.\d+)?$/.test(value)) {
            value = serialToIso(Number(value), date1904);
          }
        }
        while (cells.length < col) cells.push("");
        cells[col] = value.replace(/\s+/g, " ").trim();
      }
      while (cells.length && cells[cells.length - 1] === "") cells.pop();
      if (cells.length) rows.push(cells);
    }
    sheets.push({ name, hidden: /\sstate="(hidden|veryHidden)"/.test(m[0]), rows });
  }
  return sheets;
}

/**
 * A workbook as text: each sheet under its name, one row per line, cells
 * separated by " | ". Empty rows are dropped and a hidden sheet is marked, so
 * a figure from a sheet nobody sees is not read as one everyone agreed.
 */
export async function extractXlsxContent(bytes: Uint8Array, fromPart = 1) {
  const sheets = await readWorkbook(bytes);
  if (!sheets) return null;

  const text = sheets
    .map((sheet) =>
      `## Sheet: ${sheet.name}${sheet.hidden ? " (hidden)" : ""}\n` +
      (sheet.rows.length ? sheet.rows.map((r) => r.join(" | ")).join("\n") : "(empty)"),
    )
    .join("\n\n");
  const parts = Math.max(1, Math.ceil(text.length / MAX_TEXT_CHARS));
  const part = Math.min(Math.max(1, Math.trunc(fromPart)), parts);

  return {
    text: text.slice((part - 1) * MAX_TEXT_CHARS, part * MAX_TEXT_CHARS),
    chars_total: text.length,
    parts_total: parts,
    part,
    next_from_page: part < parts ? part + 1 : null,
    sheets: sheets.map((s) => ({ name: s.name, hidden: s.hidden, rows: s.rows.length })),
  };
}
