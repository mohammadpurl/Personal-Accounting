alter table public.cheques
  add column payee_name text,
  add column cheque_number text check (cheque_number ~ '^[0-9]{1,30}$'),
  add column sayad_registered boolean,
  add column cheque_photo text,
  add column details_version uuid not null default gen_random_uuid();
grant insert(payee_name) on public.cheques to authenticated;

-- Keep legacy rows usable for status changes. Never invent a purpose for new cheques.
create function public.check_cheque_details() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if tg_op='INSERT' or new.description is distinct from old.description then
    new.description:=btrim(new.description);
    perform public.require(new.description ~ '[^[:space:]]' and length(new.description)<=2000
      and new.description not in ('نامشخص','نامعلوم','چک') and new.description !~ '^[-?؟]+$','cheque purpose required');
  end if;
  if new.direction='issued' and (tg_op='INSERT' or new.person_id is distinct from old.person_id or new.payee_name is null) then
    select full_name into new.payee_name from public.people where id=new.person_id;
  end if;
  if tg_op='INSERT' or new.payee_name is distinct from old.payee_name then
    new.payee_name:=btrim(new.payee_name);
    perform public.require(new.payee_name ~ '[^[:space:]]' and length(new.payee_name)<=200
      and new.payee_name not in ('نامشخص','نامعلوم'),'cheque payee required');
  end if;
  new.details_version:=gen_random_uuid();
  return new;
end $$;
revoke all on function public.check_cheque_details() from public,anon,authenticated;
create trigger cheque_details before insert or update on public.cheques
  for each row execute function public.check_cheque_details();

-- Patch only the cheque branch, preserving all existing validation, audit and grants.
do $migration$
declare
  src text:=replace(pg_get_functiondef('public.confirm_inbox_core(uuid,uuid[],jsonb)'::regprocedure),chr(13),'');
  marker text:='insert into public.cheques (ledger_id, direction,';
  args text:='values (ib.ledger_id, public.f_text(f, ''direction'')::public.cheque_direction,';
  allowed text:='''bank'',''sayad_no'',''settles''';
begin
  if strpos(src,marker)=0 or strpos(src,args)=0 then raise exception 'unexpected cheque confirmation version'; end if;
  src:=replace(src,marker,$new$perform public.require(nullif(trim(f->>'description'),'') is not null,'cheque purpose required');
      insert into public.cheques (payee_name, ledger_id, direction,$new$);
  execute replace(src,args,'values (public.f_text(f,''payee_name''), ib.ledger_id, public.f_text(f, ''direction'')::public.cheque_direction,');
  src:=pg_get_functiondef('public.edit_proposal(uuid,jsonb)'::regprocedure);
  if strpos(src,allowed)=0 then raise exception 'unexpected draft version'; end if;
  execute replace(src,allowed,allowed||',''description'',''payee_name''');
end $migration$;

-- Telegram can update only the reviewed cheque from its current private binding.
alter function public.private_review(uuid,text,jsonb) rename to private_review_before_cheques;
revoke all on function public.private_review_before_cheques(uuid,text,jsonb) from public,anon,authenticated,service_role;
create function public.private_review(p_revision uuid,p_chat text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  b public.personal_bots;
  d public.drafts;
  f jsonb:=p_request->'fields';
  v text;
begin
  if p_request->>'action' is distinct from 'cheque' then
    return public.private_review_before_cheques(p_revision,p_chat,p_request);
  end if;
  perform public.private_review_core(p_revision,p_chat,p_request||'{"action":"view"}'::jsonb);
  select * into strict b from public.personal_bots where revision=p_revision and chat_id=p_chat;
  select * into strict d from public.drafts where ledger_id=b.ledger_id
    and inbox_item_id=(p_request->>'id')::uuid and status='pending';
  perform public.require(d.kind='cheque' and jsonb_typeof(f)='object' and
    f-array['direction','amount_rial','account_id','person_id','payee_name','due_date','description']='{}'::jsonb
    and f->>'direction' in ('received','issued') and f->>'amount_rial' ~ '^[1-9][0-9]{0,17}$'
    and (f->>'due_date')::date is not null and f->>'description' ~ '[^[:space:]]'
    and length(f->>'description')<=2000
    and (f->>'direction'='issued' or (f->>'payee_name' ~ '[^[:space:]]' and length(f->>'payee_name')<=200))
    and (f->>'direction'='received' or f->>'account_id' is not null)
    and (f->>'account_id' is null or public.can_use_account((f->>'account_id')::uuid,b.ledger_id))
    and exists(select from public.people p join public.ledgers l on l.workspace_id=p.workspace_id
      where l.id=b.ledger_id and p.id::text=f->>'person_id' and p.archived_at is null),'invalid cheque');
  update public.drafts set fields=jsonb_strip_nulls((fields-'new_person_name'-'draft_target')||f),
    guess_reason=guess_reason-array['direction','amount_rial','account_id','person_id','payee_name','due_date','description']
    where id=d.id;
  select left(md5(jsonb_agg(to_jsonb(x) order by x.ord,x.id)::text),12) into v
    from public.drafts x where x.inbox_item_id=d.inbox_item_id and x.status='pending';
  return public.private_review_core(p_revision,p_chat,jsonb_build_object('action','view','id',d.inbox_item_id,'revision',v));
end $$;
revoke all on function public.private_review(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.private_review(uuid,text,jsonb) to service_role;

-- Explicit yes and no are both answers. Only the server can attach an uploaded image.
create function public.complete_cheque(p_actor uuid,p_ledger uuid,p_id uuid,p_version uuid,
  p_number text,p_registered boolean,p_photo text,p_purpose text,p_payee text)
returns void language plpgsql security definer set search_path=public as $$
declare c public.cheques;
begin
  select ch.* into strict c from public.cheques ch join public.memberships m on m.ledger_id=ch.ledger_id
    join public.ledgers l on l.id=ch.ledger_id
    where ch.id=p_id and ch.ledger_id=p_ledger and ch.details_version=p_version and ch.voided_at is null
      and m.user_id=p_actor and m.role='owner' and l.archived_at is null for update of ch;
  perform public.require(p_registered is not null and p_number ~ '^[0-9]{1,30}$'
    and p_purpose ~ '[^[:space:]]' and length(p_purpose)<=2000
    and (c.direction='issued' or (p_payee ~ '[^[:space:]]' and length(p_payee)<=200))
    and (p_photo is null or p_photo ~ ('^'||p_ledger||'/cheques/'||p_id||'/[a-f0-9-]{36}[.]jpg$'))
    and exists(select from storage.objects where bucket_id='archive' and name=coalesce(p_photo,c.cheque_photo)),
    'missing cheque details');
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  update public.cheques set cheque_number=p_number,sayad_registered=p_registered,
    cheque_photo=coalesce(p_photo,c.cheque_photo),description=p_purpose,
    payee_name=case when direction='received' then p_payee else payee_name end
    where id=p_id;
end $$;
revoke all on function public.complete_cheque(uuid,uuid,uuid,uuid,text,boolean,text,text,text) from public,anon,authenticated;
grant execute on function public.complete_cheque(uuid,uuid,uuid,uuid,text,boolean,text,text,text) to service_role;
create policy cheque_photo_read on storage.objects for select to authenticated
  using (bucket_id='archive' and exists(select from public.cheques c
    where c.cheque_photo=storage.objects.name and c.voided_at is null and public.has_role(c.ledger_id,'{owner}')));
