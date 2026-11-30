/**
 * This install's write log: a line for every write that leaves the machine, so
 * a write can be found and undone. See 0001.
 */

import { appendFile, chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { GraphError } from './client.js';

export const auditPath = (): string =>
  process.env.ARTIST_MCP_AUDIT ?? join(homedir(), '.artist-mcp', 'writes.log');

/** Injected: a file on this machine, a row bound to one user when hosted. */
export type RecordWrite = (entry: WriteRecord) => Promise<void>;

export type WriteRecord = {
  operation: string;
  /** What was written, as the user would read it back. */
  summary: string;
  /** Where in the provider it landed, so it can be found again to undo. */
  target: string;
  /** The OneNote page this came from, when the caller named one. */
  source_page?: string | null;
  /**
   * The app id Microsoft stamped on a created page. It cannot be derived later,
   * so it is kept here.
   */
  created_by_app_id?: string | null;
  /**
   * What a replaced element held beforehand, as HTML. It is the only undo:
   * OneNote keeps no page versions. It restores content, not bytes.
   */
  pre_image?: string | null;
  /**
   * Two-phase: a pending line before the write and a done line after, with the
   * same id. A pending line with no done line may or may not have landed; check
   * the page.
   */
  write_id?: string;
  status?: 'pending' | 'done';
  /** What the write put there, as written, so an undo can find it again. */
  wrote?: string | null;
};

/** A line of the write log as read back. */
export type WrittenRecord = WriteRecord & { at: string };

/**
 * Thrown when a pending record could not be made; the write is then not made
 * either.
 */
export class UnrecordedWriteError extends GraphError {
  constructor(message: string) {
    super(message, false);
  }
}

/**
 * Record a completed write. A failure is logged, not thrown: the write already
 * happened, and reporting it as failed invites a second one.
 */
export const recordWrite = async (entry: WriteRecord): Promise<void> => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  try {
    const path = auditPath();
    // Owner-only, like tokens.json beside it (0024 C). The mode on append
    // applies only to a new file, so one made 0644 before is narrowed too.
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await appendFile(path, line + '\n', { encoding: 'utf8', mode: 0o600 });
    // Best effort: a volume that refuses chmod must not refuse the write.
    await chmod(path, 0o600).catch((err: unknown) =>
      console.warn(`[artist-mcp] could not make the write log owner-only: ${err}`),
    );
  } catch (err) {
    // A pending line must be kept before the write, or the write does not
    // happen.
    if (entry.status === 'pending') {
      throw new UnrecordedWriteError(
        `Nothing was written: the record that would let this change be undone could not ` +
          `be saved first (${err}).`,
      );
    }
    console.warn(
      `[artist-mcp] could not write the audit line for a completed write: ${err}. ` +
        `The write was made. Line: ${line}`,
    );
  }
};

/**
 * Newest first. A line that does not parse is skipped, so one torn line does
 * not hide the rest.
 */
export const readWriteLog = async (
  { since, writeId, limit = 200 }: { since?: string; writeId?: string; limit?: number } = {},
): Promise<WrittenRecord[]> => {
  let text: string;
  try {
    text = await readFile(auditPath(), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const lines: WrittenRecord[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue;
    try {
      const line = JSON.parse(raw) as WrittenRecord;
      if (since !== undefined && line.at < since) continue;
      if (writeId !== undefined && line.write_id !== writeId) continue;
      lines.push(line);
    } catch {
    }
  }
  return lines.reverse().slice(0, limit);
};

/**
 * Every Google write is a calendar write. Matches
 * 20261125120000_forget_google_writes.sql.
 */
export const isGoogleWrite = (operation: string): boolean => operation.includes('calendar');

/**
 * The complement of `isGoogleWrite`, so a disconnect of both leaves nothing.
 * Matches 20261125130000_forget_onenote_writes.sql.
 */
export const isMicrosoftWrite = (operation: string): boolean => !isGoogleWrite(operation);

/**
 * Remove one provider's lines when it is disconnected. Written to a temporary
 * file and renamed over the log; a line that does not parse is kept. Returns
 * how many lines went.
 */
const forgetWrites = async (belongs: (operation: string) => boolean): Promise<number> => {
  const path = auditPath();
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw err;
  }
  let removed = 0;
  const kept = text.split('\n').filter((raw) => {
    if (raw.trim() === '') return false;
    try {
      const { operation } = JSON.parse(raw) as { operation?: unknown };
      if (typeof operation === 'string' && belongs(operation)) {
        removed++;
        return false;
      }
    } catch {
    }
    return true;
  });
  if (removed === 0) return 0;
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, kept.map((line) => line + '\n').join(''), { encoding: 'utf8', mode: 0o600 });
  await rename(temporary, path);
  return removed;
};

/** The calendar lines, when Google is disconnected. */
export const forgetGoogleWrites = (): Promise<number> => forgetWrites(isGoogleWrite);

/** The OneNote lines, when Microsoft is disconnected. */
export const forgetMicrosoftWrites = (): Promise<number> => forgetWrites(isMicrosoftWrite);
