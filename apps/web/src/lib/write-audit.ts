/**
 * Where a hosted write is recorded, bound to one user like `hostedTokens`.
 * What was written and what it replaced (`summary`, `pre_image`, `wrote`) are
 * sealed in Node, bound to the row by what stays plaintext beside them
 * (0024 C). Rows recorded before that are plaintext and read as they are.
 */

import { openText, sealText, where } from '@/lib/sealed';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { UnrecordedWriteError } from '@manudota/artist-mcp/audit';
import type { RecordWrite, WrittenRecord } from '@manudota/artist-mcp/audit';

export const hostedAudit =
  (userId: string): RecordWrite =>
  async (entry) => {
    // Swallowed, as the local sink does: the write already happened, and
    // reporting it as failed invites a second one.
    try {
      const sealed = (
        column: 'summary' | 'pre_image' | 'wrote',
        value: string | null | undefined,
      ) =>
        value === null || value === undefined
          ? null
          : sealText(value, where.writeAudit(column, userId, entry));
      const { error } = await supabaseAdmin().rpc('record_write', {
        p_user_id: userId,
        p_operation: entry.operation,
        p_summary: sealed('summary', entry.summary),
        p_target: entry.target,
        p_source_page: entry.source_page ?? null,
        // The only copy of what a replaced element said: the undo. See 0004.
        p_pre_image: sealed('pre_image', entry.pre_image),
        // Two-phase recording (0018): absent on writes recorded the old way.
        p_write_id: entry.write_id ?? null,
        p_status: entry.status ?? null,
        p_wrote: sealed('wrote', entry.wrote),
      });
      if (error) throw new Error(error.message);
    } catch (err) {
      // A pending row must be kept before the write, or the write does not
      // happen.
      if (entry.status === 'pending') {
        throw new UnrecordedWriteError(
          `Nothing was written: the record that would let this change be undone could not ` +
            `be saved first (${err instanceof Error ? err.message : String(err)}).`,
        );
      }
      // Ids only: the entry is page content, which does not belong in Vercel's logs.
      console.error(
        `[artist-mcp] a write for ${userId} succeeded but was not recorded: ` +
          `${err instanceof Error ? err.message : String(err)} ` +
          `(operation=${entry.operation} write_id=${entry.write_id ?? '-'} status=${entry.status ?? '-'})`,
      );
    }
  };

/**
 * One user's write log, newest first: what an undo reads (0018). Bound to one
 * user.
 */
export const hostedWriteLog =
  (userId: string) =>
  async ({
    since,
    writeId,
    limit,
  }: { since?: string; writeId?: string; limit?: number } = {}): Promise<WrittenRecord[]> => {
    const { data, error } = await supabaseAdmin().rpc('writes_for', {
      p_user_id: userId,
      p_since: since ?? null,
      p_write_id: writeId ?? null,
      p_limit: limit ?? 200,
    });
    if (error) throw new Error(`The write log could not be read: ${error.message}`);
    return ((data ?? []) as Record<string, unknown>[]).map((row) => {
      const entry = {
        operation: String(row.operation),
        target: String(row.target),
        write_id: (row.write_id as string | null) ?? null,
        status: (row.status as string | null) ?? null,
      };
      // A value that will not open reads as null, never as something else: an
      // undo matching against null refuses, and one bad row does not take
      // every other undo down with it. Plain text counts as not opening (0024
      // phase 3): the sweep left none, and the service role can insert a row
      // without the key, so a plaintext pre-image would be one it chose.
      const opened = (column: 'summary' | 'pre_image' | 'wrote'): string | null => {
        const value = row[column] as string | null;
        if (value === null || value === undefined) return null;
        try {
          return openText(value, where.writeAudit(column, userId, entry));
        } catch {
          console.warn(
            `[artist-mcp] a write-log ${column} did not open (write_id=${entry.write_id ?? '-'})`,
          );
          return null;
        }
      };
      return {
        at: String(row.at),
        operation: entry.operation,
        summary: opened('summary') ?? '(could not be opened)',
        target: entry.target,
        source_page: (row.source_page as string | null) ?? null,
        pre_image: opened('pre_image'),
        ...(row.write_id ? { write_id: String(row.write_id) } : {}),
        ...(row.status === 'pending' || row.status === 'done' ? { status: row.status } : {}),
        wrote: opened('wrote'),
      };
    });
  };
