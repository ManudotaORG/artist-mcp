-- OAuth grants that can end: a sliding lifetime, rotation that cannot lose a
-- grant, reuse detection, and revocation with the last disconnect.
--
-- Until now a refresh token lived forever, nothing could revoke one, and a
-- disconnect of every provider left it in place, so a connected client got
-- full access back the moment a provider was reconnected. The refresh path also
-- deleted the old row and inserted the new one in two requests, so a failed
-- insert lost the grant outright.
--
-- Written so that no grant in use is cut off by it:
--   - The lifetime slides. Every refresh issues a row with a fresh 180 days,
--     so a client in use never reaches it; only a grant unused for 180 days
--     ends. Existing rows get their 180 days from when this is applied, through
--     the column default, not from when they were issued.
--   - The default is also why the order of deploying this and the web code
--     does not matter: code that does not know the column still gets it.
--   - Rotation is one function, so a failure leaves the old token valid.
--   - A rotated token presented again within two minutes is treated as the
--     client retrying its own refresh, because the response may never have
--     reached it. If the token issued for it has not been used, that token is
--     discarded and a fresh pair issued, so a lost response no longer loses the
--     grant. If it has been used, the retry is refused and nothing is revoked.
--     Only a replay after the two minutes revokes the family: by then the
--     legitimate client holds the newer token, so the replay is someone else's.
--   - An authorization code presented after it was redeemed revokes the tokens
--     issued from it (RFC 6749 §4.1.2): the code was copied.
--
-- Accepted, not fixed: there is no absolute cap. A grant lasts as long as it is
-- used, so whoever holds a stolen refresh token keeps access for as long as
-- they keep refreshing and nobody replays an older one. A cap would end the
-- musician's own connection on a schedule, which the hosted service has
-- promised not to do; revocation from the dashboard is the remedy. See
-- docs/decisions/0025-oauth-grant-lifecycle.md.

-- ------------------------------------------------------------------- tokens

alter table public.oauth_tokens
  add column family_id           uuid        not null default gen_random_uuid(),
  add column refresh_expires_at  timestamptz not null default (now() + interval '180 days'),
  add column parent_refresh_hash text;

comment on column public.oauth_tokens.parent_refresh_hash is
  'The refresh token this row was issued in exchange for, so a retry of that '
  'exchange can find and replace a child that was never delivered.';

alter table public.oauth_codes
  add column family_id uuid;

comment on column public.oauth_codes.family_id is
  'The grant issued from this code, so presenting the code again can revoke it.';

comment on column public.oauth_tokens.family_id is
  'Every token descended from one authorization shares it, so a replayed '
  'refresh token can revoke the whole line.';
comment on column public.oauth_tokens.refresh_expires_at is
  'The refresh token is refused after this. Reset on every refresh, so it '
  'measures time since last use.';

create index oauth_tokens_family_id_idx on public.oauth_tokens (family_id);

-- --------------------------------------------------- rotated refresh tokens

create table public.oauth_refresh_rotated (
  refresh_hash text        primary key,
  family_id    uuid        not null,
  client_id    text        not null references public.oauth_clients (client_id) on delete cascade,
  user_id      uuid        not null references auth.users (id) on delete cascade,
  rotated_at   timestamptz not null default now()
);

comment on table public.oauth_refresh_rotated is
  'Refresh tokens already exchanged, kept only so a second use can be '
  'recognised. Hashes, like everything else here.';

create index oauth_refresh_rotated_rotated_at_idx on public.oauth_refresh_rotated (rotated_at);

alter table public.oauth_refresh_rotated enable row level security;
revoke all on table public.oauth_refresh_rotated from anon, authenticated;
-- Explicit, because newer Supabase projects no longer grant table privileges
-- to service_role by default, and the web app clears these rows on revoke.
grant select, insert, update, delete on table public.oauth_refresh_rotated to service_role;

-- ----------------------------------------------------------------- rotation

create or replace function public.rotate_oauth_refresh(
  p_refresh_hash      text,
  p_client_id         text,
  p_token_hash        text,
  p_new_refresh_hash  text,
  p_access_expires_at timestamptz
) returns table (outcome text, grant_user_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  prior record;
  seen  record;
begin
  -- Housekeeping, on the path that runs about once an hour per client in use.
  delete from public.oauth_refresh_rotated r where r.rotated_at < now() - interval '180 days';
  delete from public.oauth_tokens t where t.refresh_expires_at < now() and t.expires_at < now();
  delete from public.oauth_codes c where c.expires_at < now() - interval '1 day';

  delete from public.oauth_tokens t
   where t.refresh_hash = p_refresh_hash
     and t.client_id = p_client_id
  returning t.user_id, t.family_id, t.scope, t.refresh_expires_at into prior;

  if found then
    if prior.refresh_expires_at <= now() then
      return query select 'expired'::text, prior.user_id;
      return;
    end if;

    insert into public.oauth_refresh_rotated (refresh_hash, family_id, client_id, user_id)
    values (p_refresh_hash, prior.family_id, p_client_id, prior.user_id);

    -- refresh_expires_at is left to its default: 180 days from now.
    insert into public.oauth_tokens
      (token_hash, refresh_hash, client_id, user_id, scope, expires_at, family_id,
       parent_refresh_hash)
    values
      (p_token_hash, p_new_refresh_hash, p_client_id, prior.user_id, prior.scope,
       p_access_expires_at, prior.family_id, p_refresh_hash);

    return query select 'rotated'::text, prior.user_id;
    return;
  end if;

  select r.family_id, r.user_id, r.rotated_at into seen
    from public.oauth_refresh_rotated r
   where r.refresh_hash = p_refresh_hash
     and r.client_id = p_client_id;

  if not found then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;

  if seen.rotated_at > now() - interval '2 minutes' then
    -- The client is retrying an exchange whose answer it may never have had.
    -- If what that exchange issued is still unused, nobody can be holding it
    -- but the client that asked: discard it and answer the retry with a fresh
    -- pair, in the same family and still a child of the token presented.
    delete from public.oauth_tokens t
     where t.parent_refresh_hash = p_refresh_hash
       and t.client_id = p_client_id
       and t.family_id = seen.family_id;

    if found then
      insert into public.oauth_tokens
        (token_hash, refresh_hash, client_id, user_id, scope, expires_at, family_id,
         parent_refresh_hash)
      values
        (p_token_hash, p_new_refresh_hash, p_client_id, seen.user_id, 'mcp',
         p_access_expires_at, seen.family_id, p_refresh_hash);
      return query select 'rotated'::text, seen.user_id;
      return;
    end if;

    -- What it issued has been used already, so the client that asked has moved
    -- on. Refused, and nothing revoked: two minutes is too soon to call it theft.
    return query select 'retried'::text, seen.user_id;
    return;
  end if;

  delete from public.oauth_tokens t where t.family_id = seen.family_id;
  return query select 'reused'::text, seen.user_id;
end;
$$;

revoke execute on function public.rotate_oauth_refresh(text, text, text, text, timestamptz) from public;
revoke execute on function public.rotate_oauth_refresh(text, text, text, text, timestamptz) from anon, authenticated;
grant  execute on function public.rotate_oauth_refresh(text, text, text, text, timestamptz) to service_role;

-- ------------------------------------------------- authorization codes

-- Issue the grant for a redeemed code and record which grant it was, in one
-- step, so a later replay of the code can find it.
create or replace function public.issue_from_code(
  p_code_hash         text,
  p_client_id         text,
  p_user_id           uuid,
  p_token_hash        text,
  p_refresh_hash      text,
  p_access_expires_at timestamptz
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  family uuid := gen_random_uuid();
begin
  insert into public.oauth_tokens
    (token_hash, refresh_hash, client_id, user_id, scope, expires_at, family_id)
  values
    (p_token_hash, p_refresh_hash, p_client_id, p_user_id, 'mcp', p_access_expires_at, family);

  update public.oauth_codes c
     set family_id = family
   where c.code_hash = p_code_hash
     and c.client_id = p_client_id;
end;
$$;

revoke execute on function public.issue_from_code(text, text, uuid, text, text, timestamptz) from public;
revoke execute on function public.issue_from_code(text, text, uuid, text, text, timestamptz) from anon, authenticated;
grant  execute on function public.issue_from_code(text, text, uuid, text, text, timestamptz) to service_role;

-- As before, a code is spent by the statement that reads it. New: a code
-- presented after it was spent revokes the grant issued from it, because a
-- second presentation means someone else has a copy (RFC 6749 §4.1.2).
create or replace function public.redeem_oauth_code(
  p_code_hash text,
  p_client_id text
) returns table (user_id uuid, redirect_uri text, code_challenge text, scope text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  spent record;
begin
  return query
    update public.oauth_codes c
       set redeemed_at = now()
     where c.code_hash = p_code_hash
       and c.client_id = p_client_id
       and c.redeemed_at is null
       and c.expires_at > now()
    returning c.user_id, c.redirect_uri, c.code_challenge, c.scope;
  if found then
    return;
  end if;

  select c.family_id into spent
    from public.oauth_codes c
   where c.code_hash = p_code_hash
     and c.client_id = p_client_id
     and c.redeemed_at is not null;

  if found and spent.family_id is not null then
    delete from public.oauth_tokens t where t.family_id = spent.family_id;
  end if;
end;
$$;

revoke execute on function public.redeem_oauth_code(text, text) from public, anon, authenticated;
grant  execute on function public.redeem_oauth_code(text, text) to service_role;

-- --------------------------------------------------------------- disconnect

-- As in 20261129120000, plus the OAuth grants with the last connection: a
-- person who disconnects everything has cut the connector off, and must not
-- find it working again the day they reconnect a provider. A single
-- disconnect leaves them, as it leaves the key.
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
    delete from public.mcp_keys              where user_id = current_user_id;
    delete from public.oauth_tokens          where user_id = current_user_id;
    delete from public.oauth_refresh_rotated where user_id = current_user_id;
    delete from public.oauth_codes           where user_id = current_user_id;
  end if;
end;
$$;

revoke execute on function public.disconnect_provider(text) from public, anon;
grant  execute on function public.disconnect_provider(text) to authenticated;
