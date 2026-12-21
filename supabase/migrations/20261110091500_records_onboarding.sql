-- A failed project initialization must never leave behind an empty workspace.
create function public.open_project(p_name text)
returns uuid language plpgsql security invoker set search_path = public as $$
begin
  if coalesce(length(trim(p_name)),0) not between 1 and 120 then
    raise exception 'invalid project name' using errcode='23514';
  end if;
  return public.create_project(public.create_workspace(trim(p_name)),trim(p_name));
end $$;
revoke all on function public.open_project(text) from public,anon;
grant execute on function public.open_project(text) to authenticated;
