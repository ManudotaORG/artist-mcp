-- Close direct writes to the custody tables from the browser's roles.
--
-- `20260810000000_init.sql` gave `connections` and `mcp_keys` one policy each,
-- `for all to authenticated`, and Supabase's default privileges grant every
-- table privilege to `anon` and `authenticated`. Together that let a signed-in
-- user, holding only the publishable key and their own session, do through
-- PostgREST what the code reserves for the service role:
--
--   - insert a row into `mcp_keys` with a hash of a key they chose, which
--     `resolve_mcp_key` then accepted as a bearer key for `/api/mcp` that
--     never expires;
--   - update their own `connections` row: the token ciphertext,
--     `access_token_expires_at`, or `refresh_lock_until` a century ahead.
--
-- Both reached only the caller's own rows. Reproduced on a throwaway Postgres
-- with Supabase's default privileges; `scripts/db-privileges.test.mjs` is the
-- regression test, and it runs against a real database rather than this text.
--
-- The policies could not simply be dropped. `disconnect_provider` ran as
-- security invoker and deleted both tables' rows through them; under RLS a
-- delete the policies do not allow matches nothing and raises nothing, so
-- removing them alone made disconnect report success and keep the tokens. It
-- runs as definer now, scoped by auth.uid() exactly as before.

-- ------------------------------------------------------------- privileges

revoke all on table public.connections from anon, authenticated;
revoke all on table public.mcp_keys    from anon, authenticated;

-- The dashboard and the task view read which providers are connected, and when
-- — never a token. Column-level, so a ciphertext cannot be selected at all.
grant select (provider, updated_at) on table public.connections to authenticated;

-- ---------------------------------------------------------------- policies

drop policy "own connections" on public.connections;
drop policy "own keys"        on public.mcp_keys;

create policy "read own connections" on public.connections
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- mcp_keys keeps RLS enabled and has no policy: only the service role, which
-- bypasses RLS, issues or resolves a key.

-- -------------------------------------------------------------- disconnect

create or replace function public.disconnect_provider(p_provider text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  remaining       integer;
begin
  if current_user_id is null then
    raise insufficient_privilege using message = 'Authentication required';
  end if;

  if p_provider is null or p_provider not in ('microsoft', 'google') then
    raise invalid_parameter_value using message = 'Unknown provider';
  end if;

  delete from public.connections
  where user_id = current_user_id
    and provider = p_provider;

  if p_provider = 'microsoft' then
    perform public.forget_my_task_view();
    perform public.forget_my_onenote_writes();
  end if;

  if p_provider = 'google' then
    perform public.forget_my_google_writes();
  end if;

  select count(*) into remaining
  from public.connections
  where user_id = current_user_id;

  if remaining = 0 then
    delete from public.mcp_keys
    where user_id = current_user_id;
  end if;
end;
$$;

revoke execute on function public.disconnect_provider(text) from public, anon;
grant  execute on function public.disconnect_provider(text) to authenticated;
