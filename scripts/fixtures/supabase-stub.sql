-- The parts of a Supabase project that the migrations' privileges depend on,
-- for scripts/db-privileges.test.mjs. Not a Supabase emulator: only what makes
-- a grant, a revoke or a policy behave the way it does in production.
--
--   - the anon, authenticated and service_role roles, service_role bypassing
--     RLS as it does in Supabase;
--   - auth.users, and auth.uid() reading the JWT claims PostgREST sets per
--     request (`request.jwt.claims`, or the older `request.jwt.claim.sub`);
--   - pgcrypto in the extensions schema;
--   - the default privileges Supabase sets on public, which grant every table,
--     function and sequence to anon and authenticated explicitly. That grant is
--     separate from Postgres's own EXECUTE to PUBLIC, and both are the trap the
--     migrations' revokes exist for, so this fixture must keep both.
--
-- Roles are cluster-wide, so they are created only if missing; everything else
-- lives in the fresh database the test creates. Test files run in parallel,
-- each loading this into its own database, so two can both find a role
-- missing and race to create it: the loser's error is caught, not raised.

do $$
declare
  role_spec text[];
begin
  foreach role_spec slice 1 in array array[
    ['anon', 'nologin noinherit'],
    ['authenticated', 'nologin noinherit'],
    ['service_role', 'nologin noinherit bypassrls']
  ] loop
    if not exists (select 1 from pg_roles where rolname = role_spec[1]) then
      begin
        execute format('create role %I %s', role_spec[1], role_spec[2]);
      exception when duplicate_object or unique_violation then
        null;  -- created a moment ago by a test running alongside
      end;
    end if;
  end loop;
end;
$$;

create schema auth;
create table auth.users (id uuid primary key, email text);

create function auth.uid() returns uuid
language sql stable
as $$
  select nullif(
    coalesce(
      current_setting('request.jwt.claim.sub', true),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create schema extensions;
create extension pgcrypto with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
