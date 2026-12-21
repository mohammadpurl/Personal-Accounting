-- Deliver only items created during this particular private bot binding.
create table public.private_reviews(
  item_id uuid primary key references public.inbox_items(id) on delete cascade,
  binding uuid not null,
  message_id text not null,
  transcribed boolean not null default false,
  delivered boolean not null default false
);
alter table public.private_reviews enable row level security;
revoke all on public.private_reviews from public,anon,authenticated;
create index waiting_private_reviews on public.private_reviews(binding) where not delivered;

create function public.track_private_review() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.private_reviews(item_id,binding,message_id)
    select new.id,b.revision,split_part(new.source_key,':',4) from public.personal_bots b
    where b.user_id=new.sender_user_id and b.ledger_id=new.ledger_id
      and new.source_key='private-telegram:'||b.bot_id||':'||b.chat_id||':'||split_part(new.source_key,':',4);
  return new;
end $$;
create trigger track_private_review after insert on public.inbox_items
for each row when (new.source_key like 'private-telegram:%') execute function public.track_private_review();

create function public.private_review(p_revision uuid,p_chat text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  op text:=p_request->>'action';
  b public.personal_bots;
  r public.private_reviews;
  i public.inbox_items;
  d public.drafts;
  v text;
  patch jsonb:=p_request->'fields';
  info jsonb;
  n int;
begin
  select pb.* into strict b from public.personal_bots pb
    join public.memberships m on m.user_id=pb.user_id and m.ledger_id=pb.ledger_id
    join public.ledgers l on l.id=pb.ledger_id
    where pb.revision=p_revision and pb.chat_id=p_chat and m.role='owner' and l.archived_at is null for update of pb;
  perform set_config('request.jwt.claim.sub',b.user_id::text,true);
  if op='next' then
    select pr.* into r from public.private_reviews pr join public.inbox_items ib on ib.id=pr.item_id
      where pr.binding=p_revision and not pr.delivered and ib.ledger_id=b.ledger_id
      and ib.status in ('ready','failed','queued','processing') and
      (ib.status in ('ready','failed') or (not pr.transcribed and exists(
        select 1 from public.inbox_item_media im join public.media m on m.id=im.media_id
        where im.inbox_item_id=ib.id and m.transcript is not null and m.hidden_at is null)))
      order by ib.received_at limit 1;
    if not found then return null; end if;
  else
    select * into strict r from public.private_reviews where item_id=(p_request->>'id')::uuid and binding=p_revision;
  end if;
  select * into strict i from public.inbox_items where id=r.item_id and ledger_id=b.ledger_id
    and sender_user_id=b.user_id for update;
  if op in ('sent','spoken') then
    update public.private_reviews set transcribed=true,delivered=op='sent' or delivered where item_id=i.id;
    return '{"ok":true}';
  end if;
  perform public.require(i.status in ('ready','failed','queued','processing'),'already reviewed');
  if op<>'next' then
    select left(md5(coalesce(jsonb_agg(to_jsonb(x) order by x.ord,x.id),'[]')::text),12) into v
      from public.drafts x where x.inbox_item_id=i.id and x.status='pending';
    perform public.require(i.status='ready' and v=p_request->>'revision','review again');
    if op='hold' then
      update public.drafts set fields=fields||'{"temporary":true}'::jsonb where inbox_item_id=i.id and status='pending';
    elsif op='edit' then
      select * into strict d from public.drafts where inbox_item_id=i.id and status='pending';
      perform public.require(d.kind in ('payment','receipt') and jsonb_typeof(patch)='object'
        and patch - array['amount_rial','account_id','person_id','description','occurred_on','settles']='{}'::jsonb
        and (not (patch ? 'settles') or (d.kind='payment' and jsonb_typeof(patch->'settles')='boolean'))
        and patch->>'amount_rial' ~ '^[1-9][0-9]{0,17}$'
        and exists(select from public.people p join public.ledgers l on p.workspace_id=l.workspace_id
          where l.id=b.ledger_id and p.id=(patch->>'person_id')::uuid and p.archived_at is null)
        and public.can_use_account((patch->>'account_id')::uuid,b.ledger_id),'invalid edits');
      update public.drafts set fields=fields||patch where id=d.id;
    elsif op='approve' then
      return public.dossier(b.ledger_id,jsonb_build_object('action','confirm','id',i.id,'revision',v,'people',p_request->'people'));
    else
      perform public.require(op='view','bad action');
    end if;
  end if;
  select count(*) into n from public.inbox_items x where x.ledger_id=b.ledger_id
    and x.status in ('ready','failed','queued','processing') and
    (x.received_at>i.received_at or (x.received_at=i.received_at and x.id<i.id));
  info:=public.dossier(b.ledger_id,jsonb_build_object('action','queue','offset',n));
  perform public.require(info->'items'->0->>'id'=i.id::text,'item changed');
  return jsonb_set(info,'{items}',jsonb_build_array(info->'items'->0)) ||
    jsonb_build_object('message',r.message_id,'spoken',r.transcribed);
end $$;
revoke all on function public.track_private_review(), public.private_review(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.private_review(uuid,text,jsonb) to service_role;

create function public.open_general_project(p_name text,p_stages text[])
returns uuid language plpgsql security definer set search_path=public as $$
declare ws uuid; project uuid;
begin
  perform public.require(auth.uid() is not null and length(trim(p_name)) between 1 and 120
    and cardinality(p_stages) between 0 and 50 and not exists(
      select from unnest(p_stages) s where s is null or length(trim(s)) not between 1 and 100),'invalid project');
  ws:=public.create_workspace(trim(p_name));
  insert into public.ledgers(workspace_id,kind,name) values(ws,'project',trim(p_name)) returning id into project;
  insert into public.projects(ledger_id,city,address) values(project,'','');
  insert into public.stages(ledger_id,ord,name,phase)
    select project,n,trim(s),'build' from unnest(p_stages) with ordinality as steps(s,n);
  return project;
end $$;
revoke all on function public.open_general_project(text,text[]) from public,anon;
grant execute on function public.open_general_project(text,text[]) to authenticated;

-- A billing outage is not an attempt to decode a bad user file.
create function public.defer_ai_job(p_job bigint,p_lease uuid)
returns void language sql security definer set search_path=public as $$
  update public.jobs set status='pending',attempts=greatest(0,attempts-1),
    next_run_at=now()+interval '15 minutes',locked_at=null,lease=null,last_error='provider_quota'
  where id=p_job and kind in ('transcribe','extract') and status='running' and lease=p_lease;
$$;
revoke all on function public.defer_ai_job(bigint,uuid) from public,anon,authenticated;
grant execute on function public.defer_ai_job(bigint,uuid) to service_role;
