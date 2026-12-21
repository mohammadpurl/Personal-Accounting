-- A receipt, payment or cheque whose counterparty is not in «اشخاص» carries fields.new_person_name (the name printed on
-- the slip or said in the voice note). On confirm the owner either picked an existing person (person_id wins and the
-- name is ignored) or accepted the name: the person is created here, once per name, then the original confirm runs.
-- The original function is kept untouched as confirm_inbox_core; this wrapper keeps the public signature and grants.
alter function public.confirm_inbox(uuid, uuid[], jsonb) rename to confirm_inbox_core;
revoke all on function public.confirm_inbox_core(uuid, uuid[], jsonb) from public, anon, authenticated;

create function public.confirm_inbox(p_inbox uuid, p_accept uuid[], p_edits jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  ib public.inbox_items;
  d public.drafts;
  ws uuid;
  edits jsonb := coalesce(p_edits, '{}'::jsonb);
  field text;
  nm text;
  pid uuid;
begin
  select * into ib from public.inbox_items where id = p_inbox;
  if found and public.has_role(ib.ledger_id, '{owner}') and ib.status = 'ready' then
    select workspace_id into ws from public.ledgers where id = ib.ledger_id;
    for d in select * from public.drafts where inbox_item_id = p_inbox and status = 'pending' and id = any (coalesce(p_accept, '{}')) loop
      field := case d.kind when 'work_log' then 'crew_person_id' else 'person_id' end;
      continue when d.kind not in ('payment', 'receipt', 'cheque', 'document', 'work_log');
      continue when coalesce(nullif(trim((d.fields || coalesce(edits -> d.id::text, '{}'::jsonb)) ->> field), ''), '') <> '';
      nm := trim(coalesce((d.fields || coalesce(edits -> d.id::text, '{}'::jsonb)) ->> 'new_person_name', ''));
      continue when nm = '';
      select id into pid from public.people where workspace_id = ws and archived_at is null and lower(full_name) = lower(nm) limit 1;
      if pid is null then
        insert into public.people (workspace_id, kind, full_name) values (ws, 'other', nm) returning id into pid;
      end if;
      edits := jsonb_set(edits, array[d.id::text], coalesce(edits -> d.id::text, '{}'::jsonb) || jsonb_build_object(field, pid::text), true);
    end loop;
  end if;
  return public.confirm_inbox_core(p_inbox, p_accept, edits);
end $$;
grant execute on function public.confirm_inbox(uuid, uuid[], jsonb) to authenticated;
