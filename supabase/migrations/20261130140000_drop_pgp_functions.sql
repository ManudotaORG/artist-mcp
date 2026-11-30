-- 0024 A, phase 3: no function in the database takes the key any more.
--
-- The sweep (scripts/seal-sweep.mjs, run 2026-11-30) left no value in the old
-- pgp_sym_encrypt form, and the code deployed with this migration reads none:
-- a value that is not sealed fails to open, as it would under the wrong key.
-- What goes:
--   - the seven functions that took the key to encrypt or decrypt, which no
--     code has called since phase 1;
--   - legacy_open, which read values stored before;
--   - reseal_connection and reseal_task_page, the read-repair that replaced
--     them, and only ever wrote what legacy_open had opened.
--
-- After this the database stores and returns bytes. The rollback in
-- scripts/unseal-hosted.mjs needed set_connection and store_task_page, so it
-- goes with them; a problem with sealing is fixed forward.
--
-- pgcrypto itself stays: Supabase installs it in `extensions`, and nothing
-- here owns it.

drop function public.set_connection(uuid, text, text, text);
drop function public.connection_refresh_token(uuid, text, text);
drop function public.connection_access_token(uuid, text, text);
drop function public.store_refreshed_tokens(uuid, text, text, timestamptz, text, text);
drop function public.store_task_pages(uuid, text, timestamptz, text, jsonb);
drop function public.store_task_page(uuid, text, text, jsonb);
drop function public.task_view_for(uuid, text);
drop function public.legacy_open(text, text);
drop function public.reseal_connection(uuid, text, text, text);
drop function public.reseal_task_page(uuid, text, text, text);

comment on column public.connections.refresh_token is
  'Sealed in Node (AES-256-GCM, 0024 A), bound to the user and provider. Never '
  'written or read directly: use set_connection_sealed and connection_stored.';
comment on column public.connections.access_token is
  'Sealed in Node, as refresh_token, valid until access_token_expires_at. Cached '
  'so refreshes are hourly; written by store_refreshed_sealed.';
comment on table public.task_view_pages is
  'A display copy of CL Aufgaben pages for the hosted task view (0020). Never '
  'a source for a write: a tick (0023) names its task from here and builds the '
  'write from a fresh read of the page. Task text sealed in Node, bound to the '
  'user and page (0024 A).';
