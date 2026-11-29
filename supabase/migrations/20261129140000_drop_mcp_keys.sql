-- mcp_keys goes (0024): hosted clients sign in with OAuth, and none of its four
-- rows had been used since 2026-08-24. A second credential system is a second
-- thing a service-role key can mint, so it is removed rather than migrated.
-- disconnect_provider is redefined first, without it.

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
    delete from public.oauth_tokens          where user_id = current_user_id;
    delete from public.oauth_refresh_rotated where user_id = current_user_id;
    delete from public.oauth_codes           where user_id = current_user_id;
  end if;
end;
$$;

revoke execute on function public.disconnect_provider(text) from public, anon;
grant  execute on function public.disconnect_provider(text) to authenticated;

drop function public.resolve_mcp_key(text);
drop table public.mcp_keys;
