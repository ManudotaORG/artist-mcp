/**
 * Which writes a hosted user has opted into, read per request and handed to
 * `createServer`, never held in module state. See 0002.
 */

import { supabaseAdmin } from '@/lib/supabase/admin';
import { isWriteCapability, type WriteCapability } from '@manudota/artist-mcp/grants';

/**
 * The capabilities this user opted into, or none. A name this build does not
 * recognise is dropped, and a failure to read is no grant: a fault must land on
 * the read-only side.
 */
export const writeGrantsFor = async (userId: string): Promise<WriteCapability[]> => {
  try {
    const { data, error } = await supabaseAdmin().rpc('write_grants_for', { p_user_id: userId });
    if (error) {
      console.error(`[artist-mcp] could not read write grants for ${userId}: ${error.message}`);
      return [];
    }
    return Array.isArray(data) ? data.filter(isWriteCapability) : [];
  } catch (err) {
    console.error(`[artist-mcp] could not read write grants for ${userId}: ${err}`);
    return [];
  }
};
