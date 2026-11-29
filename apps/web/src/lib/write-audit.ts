/** Where a hosted write is recorded, bound to one user like `hostedTokens`. */

import { supabaseAdmin } from '@/lib/supabase/admin';
import { UnrecordedWriteError } from '@manudota/artist-mcp/audit';
import type { RecordWrite, WrittenRecord } from '@manudota/artist-mcp/audit';

export const hostedAudit =
  (userId: string): RecordWrite =>
  async (entry) => {
    // Swallowed, as the local sink does: the write already happened, and
    // reporting it as failed invites a second one.
    try {
      const { error } = await supabaseAdmin().rpc('record_write', {
        p_user_id: userId,
        p_operation: entry.operation,
        p_summary: entry.summary,
        p_target: entry.target,
        p_source_page: entry.source_page ?? null,
        // The only copy of what a replaced element said: the undo. See 0004.
        p_pre_image: entry.pre_image ?? null,
        // Two-phase recording (0018): absent on writes recorded the old way.
        p_write_id: entry.write_id ?? null,
        p_status: entry.status ?? null,
        p_wrote: entry.wrote ?? null,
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
      console.error(
        `[artist-mcp] the write for ${userId} succeeded but was not recorded: ${err}. ` +
          `Entry: ${JSON.stringify(entry)}`,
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
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      at: String(row.at),
      operation: String(row.operation),
      summary: String(row.summary),
      target: String(row.target),
      source_page: (row.source_page as string | null) ?? null,
      pre_image: (row.pre_image as string | null) ?? null,
      ...(row.write_id ? { write_id: String(row.write_id) } : {}),
      ...(row.status === 'pending' || row.status === 'done' ? { status: row.status } : {}),
      wrote: (row.wrote as string | null) ?? null,
    }));
  };
