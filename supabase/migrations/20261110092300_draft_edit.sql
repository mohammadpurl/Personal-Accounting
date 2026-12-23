-- Saving a draft never calls confirm_inbox or creates a financial entry.
create function public.edit_proposal(p_ledger uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  i public.inbox_items;
  d public.drafts;
  rev text;
  edit jsonb;
  targets jsonb;
  person text;
  allowed text[];
  k text;
  n int:=0;
begin
  perform public.require(public.has_role(p_ledger,'{owner}') and exists(
    select from public.ledgers where id=p_ledger and archived_at is null),'owner only');
  select * into strict i from public.inbox_items where id=(p_request->>'id')::uuid
    and ledger_id=p_ledger and status in ('ready','failed') for update;
  select left(md5(coalesce(jsonb_agg(to_jsonb(x) order by x.ord,x.id),'[]')::text),12)
    into rev from public.drafts x where x.inbox_item_id=i.id and x.status='pending';
  perform public.require(rev=p_request->>'revision','review again');
  if p_request->>'action'='reject' then
    perform public.reject_inbox(i.id);
    return '{"ok":true}';
  end if;
  perform public.require(i.status='ready' and p_request->>'action'='save'
    and jsonb_typeof(p_request->'people')='array','invalid operation');
  for d in select * from public.drafts where inbox_item_id=i.id and status='pending' order by ord,id loop
    edit:=p_request->'edits'->d.id::text;
    targets:=p_request->'files'->d.id::text;
    person:=p_request->'people'->>n;
    n:=n+1;
    allowed:=case d.kind
      when 'payment' then array['amount_rial','account_id','stage_id','occurred_on','description','settles']
      when 'receipt' then array['amount_rial','account_id','occurred_on','description']
      when 'work_log' then array['headcount','wage_rial','paid','account_id','stage_id','work_date','description']
      when 'cheque' then array['direction','amount_rial','account_id','due_date','bank','sayad_no','settles']
      when 'document' then array['title','synopsis','category_code','stage_id','block','floor','unit','material','measure','quantity']
      when 'daily_note' then array['body','note_date','stage_id','material','measure','quantity']
      when 'stage_progress' then array['stage_id','progress_pct']
      when 'transfer' then array['amount_rial','from_account_id','to_account_id','occurred_on']
    end;
    perform public.require(jsonb_typeof(edit)='object' and edit-allowed='{}'::jsonb
      and not exists(select from jsonb_each(edit) e where jsonb_typeof(e.value) not in ('null','boolean','string','number'))
      and jsonb_typeof(targets)='array' and not exists(
        select from jsonb_array_elements_text(targets) f(mid) where not exists(
          select from public.inbox_item_media im join public.media m on im.media_id=m.id
          where im.inbox_item_id=i.id and m.id::text=f.mid and m.ledger_id=p_ledger and m.hidden_at is null))
      and (person='' or (person='project' and d.kind in ('daily_note','document','stage_progress','transfer')) or exists(
        select from public.people p join public.ledgers l on l.workspace_id=p.workspace_id
        where l.id=p_ledger and p.id::text=person and p.archived_at is null)),'invalid draft');
    foreach k in array array['account_id','from_account_id','to_account_id'] loop
      if edit->>k is not null then
        perform public.require(public.can_use_account((edit->>k)::uuid,p_ledger),'invalid account');
      end if;
    end loop;
    if edit->>'stage_id' is not null then
      perform public.require(exists(select from public.stages where id::text=edit->>'stage_id' and ledger_id=p_ledger),'invalid stage');
    end if;
    if d.kind='document' then
      edit:=edit||jsonb_build_object('media_ids',coalesce((select jsonb_agg(m.id order by im.ord)
        from public.inbox_item_media im join public.media m on m.id=im.media_id
        where im.inbox_item_id=i.id and targets ? m.id::text and m.kind in ('image','document')),'[]'));
    end if;
    update public.drafts set fields=jsonb_strip_nulls(fields||edit||jsonb_build_object(
      case when kind='work_log' then 'crew_person_id' else 'person_id' end,nullif(nullif(person,'project'),''),
      'attachments',targets,'temporary',true,'draft_target',person))
      where id=d.id;
  end loop;
  perform public.require(n>0 and n=jsonb_array_length(p_request->'people'),'invalid draft count');
  return '{"ok":true}';
end $$;
revoke all on function public.edit_proposal(uuid,jsonb) from public,anon;
grant execute on function public.edit_proposal(uuid,jsonb) to authenticated;
