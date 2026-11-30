-- 0024 A, phase 1: functions that store and return bytes, beside the ones that
-- take the key. Values are sealed and opened in Node; these functions never
-- see a key. Bytes cross PostgREST as base64 text.
--
-- Nothing is dropped or changed: the functions that take the key stay for the
-- running deployment during the switch, and are dropped in phase 3. The one
-- new function that takes a key, legacy_open, exists only to read values
-- stored before this, and goes with them.
--
-- Service role only, with both revokes (docs/operations.md, "The grants trap").

-- What a connection holds, as stored. The access token only while it has more
-- than two minutes left, as connection_access_token does.
create function public.connection_stored(p_user_id uuid, p_provider text)
returns table (refresh_token text, access_token text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select encode(c.refresh_token, 'base64'),
         case when c.access_token is not null
               and c.access_token_expires_at > now() + interval '2 minutes'
              then encode(c.access_token, 'base64') end
  from public.connections c
  where c.user_id = p_user_id and c.provider = p_provider;
$$;

-- A new connection, or a reconnect. Unlike set_connection, a reconnect also
-- drops the cached access token, which belonged to the refresh token replaced.
create function public.set_connection_sealed(
  p_user_id uuid, p_provider text, p_refresh_token text
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.connections (user_id, provider, refresh_token)
  values (p_user_id, p_provider, decode(p_refresh_token, 'base64'))
  on conflict (user_id, provider) do update
    set refresh_token           = excluded.refresh_token,
        access_token            = null,
        access_token_expires_at = null,
        updated_at              = now();
$$;

-- What a refresh returned, as store_refreshed_tokens; a null refresh token
-- keeps the stored one.
create function public.store_refreshed_sealed(
  p_user_id       uuid,
  p_provider      text,
  p_access_token  text,
  p_expires_at    timestamptz,
  p_refresh_token text default null
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.connections
     set access_token            = decode(p_access_token, 'base64'),
         access_token_expires_at = p_expires_at,
         refresh_token           = coalesce(decode(p_refresh_token, 'base64'), refresh_token),
         refresh_lock_until      = null,
         updated_at              = now()
   where user_id = p_user_id and provider = p_provider;
$$;

-- Read-repair: replace a legacy refresh token with its sealed form, only if it
-- is still the value read. A refresh that rotated it in between wins.
create function public.reseal_connection(
  p_user_id uuid, p_provider text, p_expected text, p_refresh_token text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  with done as (
    update public.connections
       set refresh_token = decode(p_refresh_token, 'base64')
     where user_id = p_user_id and provider = p_provider
       and refresh_token = decode(p_expected, 'base64')
    returning 1
  )
  select exists (select 1 from done);
$$;

-- task_view_for, with each page's tasks as stored rather than decrypted.
create function public.task_view_stored_for(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'user', (select to_jsonb(u) - 'user_id' - 'seen_keys'
               || jsonb_build_object('seen_keys', u.seen_keys)
             from public.task_view_users u where u.user_id = p_user_id),
    'notebooks', coalesce((select jsonb_agg(to_jsonb(n) - 'user_id' order by n.position)
                           from public.task_view_notebooks n where n.user_id = p_user_id), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object(
                         'page_id', p.page_id, 'notebook', p.notebook, 'section', p.section,
                         'title', p.title, 'web_url', p.web_url, 'client_url', p.client_url,
                         'read_at', p.read_at, 'error', p.error,
                         'tasks', case when p.tasks is null then null
                                       else encode(p.tasks, 'base64') end)
                       order by p.notebook, p.section)
                       from public.task_view_pages p where p.user_id = p_user_id), '[]'::jsonb)
  );
$$;

-- store_task_pages, taking each page's tasks sealed: `sealed` (base64) for a
-- page read, `error` for one that failed. The listing's checks are unchanged.
create function public.store_task_pages_sealed(
  p_user_id    uuid,
  p_started_at timestamptz,
  p_notebook   text,
  p_pages      jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  claim  public.task_view_users := public.task_refresh_claim(p_user_id, p_started_at);
  nb     public.task_view_notebooks;
  stored integer;
begin
  select * into nb from public.task_view_notebooks
  where user_id = p_user_id and notebook = p_notebook
  for update;
  if nb.user_id is null or nb.stored_for is distinct from p_started_at then
    raise exception 'This notebook was not listed for this refresh';
  end if;

  insert into public.task_view_pages
    (user_id, page_id, notebook, section, title, web_url, client_url, read_at, tasks, error)
  select p_user_id, l->>'page_id', p_notebook, l->>'section', l->>'title',
         l->>'web_url', l->>'client_url', now(),
         case when jsonb_typeof(r->'sealed') = 'string'
              then decode(r->>'sealed', 'base64') end,
         case when jsonb_typeof(r->'sealed') = 'string' then null
              else coalesce(r->>'error', 'Nicht gelesen') end
  from jsonb_array_elements(coalesce(p_pages, '[]'::jsonb)) r
  join jsonb_array_elements(nb.pending) l on l->>'page_id' = r->>'page_id'
  on conflict (user_id, page_id) do update
    set notebook = excluded.notebook, section = excluded.section, title = excluded.title,
        web_url = excluded.web_url, client_url = excluded.client_url,
        read_at = excluded.read_at, tasks = excluded.tasks, error = excluded.error;
  get diagnostics stored = row_count;

  update public.task_view_notebooks
     set pending = coalesce((
           select jsonb_agg(l) from jsonb_array_elements(nb.pending) l
           where not exists (select 1 from jsonb_array_elements(coalesce(p_pages, '[]'::jsonb)) r
                             where r->>'page_id' = l->>'page_id')), '[]'::jsonb)
   where user_id = p_user_id and notebook = p_notebook;

  return stored;
end;
$$;

-- store_task_page, sealed. A failed read is never stored over a good copy;
-- the caller sends null for it.
create function public.store_task_page_sealed(
  p_user_id uuid, p_page_id text, p_tasks text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  stored integer;
begin
  if p_tasks is null then
    return 0;
  end if;
  update public.task_view_pages
     set tasks = decode(p_tasks, 'base64'), read_at = now(), error = null
   where user_id = p_user_id and page_id = p_page_id;
  get diagnostics stored = row_count;
  return stored;
end;
$$;

-- Read-repair for a task page, as reseal_connection: only if unchanged.
create function public.reseal_task_page(
  p_user_id uuid, p_page_id text, p_expected text, p_tasks text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  with done as (
    update public.task_view_pages
       set tasks = decode(p_tasks, 'base64')
     where user_id = p_user_id and page_id = p_page_id
       and tasks = decode(p_expected, 'base64')
    returning 1
  )
  select exists (select 1 from done);
$$;

-- Opens a value stored before 0024 A. The only function here that takes the
-- key, and it holds no row: what it opens is what the caller just read.
create function public.legacy_open(p_value text, p_key text)
returns text
language sql
security definer
set search_path = public, extensions, pg_temp
as $$
  select extensions.pgp_sym_decrypt(decode(p_value, 'base64'), p_key);
$$;

revoke execute on function public.connection_stored(uuid, text) from public;
revoke execute on function public.connection_stored(uuid, text) from anon, authenticated;
grant  execute on function public.connection_stored(uuid, text) to service_role;

revoke execute on function public.set_connection_sealed(uuid, text, text) from public;
revoke execute on function public.set_connection_sealed(uuid, text, text) from anon, authenticated;
grant  execute on function public.set_connection_sealed(uuid, text, text) to service_role;

revoke execute on function public.store_refreshed_sealed(uuid, text, text, timestamptz, text) from public;
revoke execute on function public.store_refreshed_sealed(uuid, text, text, timestamptz, text) from anon, authenticated;
grant  execute on function public.store_refreshed_sealed(uuid, text, text, timestamptz, text) to service_role;

revoke execute on function public.reseal_connection(uuid, text, text, text) from public;
revoke execute on function public.reseal_connection(uuid, text, text, text) from anon, authenticated;
grant  execute on function public.reseal_connection(uuid, text, text, text) to service_role;

revoke execute on function public.task_view_stored_for(uuid) from public;
revoke execute on function public.task_view_stored_for(uuid) from anon, authenticated;
grant  execute on function public.task_view_stored_for(uuid) to service_role;

revoke execute on function public.store_task_pages_sealed(uuid, timestamptz, text, jsonb) from public;
revoke execute on function public.store_task_pages_sealed(uuid, timestamptz, text, jsonb) from anon, authenticated;
grant  execute on function public.store_task_pages_sealed(uuid, timestamptz, text, jsonb) to service_role;

revoke execute on function public.store_task_page_sealed(uuid, text, text) from public;
revoke execute on function public.store_task_page_sealed(uuid, text, text) from anon, authenticated;
grant  execute on function public.store_task_page_sealed(uuid, text, text) to service_role;

revoke execute on function public.reseal_task_page(uuid, text, text, text) from public;
revoke execute on function public.reseal_task_page(uuid, text, text, text) from anon, authenticated;
grant  execute on function public.reseal_task_page(uuid, text, text, text) to service_role;

revoke execute on function public.legacy_open(text, text) from public;
revoke execute on function public.legacy_open(text, text) from anon, authenticated;
grant  execute on function public.legacy_open(text, text) to service_role;
