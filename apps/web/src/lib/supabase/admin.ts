import 'server-only';

import { createClient } from '@supabase/supabase-js';

/**
 * The service-role client, which bypasses RLS. Built in this file and nowhere
 * else (a test fails if another file reads `SUPABASE_SERVICE_ROLE_KEY`); a
 * missing key throws here. `server-only` makes importing it from a client
 * component fail the build. Built per call, so the build's page-data collection
 * never needs the key.
 */
export const supabaseAdmin = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !secret) {
    throw new Error('Supabase service-role credentials are not configured on this deployment.');
  }
  return createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
};
