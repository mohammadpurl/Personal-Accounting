-- Preserve existing installations, including sites that use a separate relay.
create table public.project_ai_settings (
  ledger_id uuid primary key references public.ledgers(id) on delete cascade,
  enabled boolean not null
);
alter table public.project_ai_settings enable row level security;
revoke all on public.project_ai_settings from public,anon,authenticated;

create function public.project_ai(p_ledger uuid,p_enabled boolean default null)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  perform public.require(public.has_role(p_ledger,'{owner}') and exists(
    select from public.ledgers where id=p_ledger and archived_at is null),'owner only');
  if p_enabled is null then
    return coalesce((select enabled from public.project_ai_settings where ledger_id=p_ledger),true);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_ledger::text,928));
  insert into public.project_ai_settings values(p_ledger,p_enabled)
    on conflict(ledger_id) do update set enabled=excluded.enabled;
  if not p_enabled then
    -- Wait for an in-flight transcript to finish inserting its follow-up job.
    perform j.id from public.jobs j join public.inbox_items i on j.payload->>'inbox_item_id'=i.id::text
      where i.ledger_id=p_ledger and j.kind='transcribe' and j.status in ('pending','running') for update of j;
    -- Invalidate leases so late results cannot overwrite manual entries.
    update public.jobs j set status='done',lease=null,locked_at=null,last_error='manual mode'
      from public.inbox_items i where i.ledger_id=p_ledger and j.payload->>'inbox_item_id'=i.id::text
      and j.kind in ('transcribe','extract') and j.status in ('pending','running');
    update public.inbox_items set status='ready',processed_at=now(),error=null
      where ledger_id=p_ledger and status in ('queued','processing');
  end if;
  return p_enabled;
end $$;

create function public.route_ai_job() returns trigger
language plpgsql security definer set search_path=public as $$
declare ib uuid:=(new.payload->>'inbox_item_id')::uuid; lid uuid;
begin
  select ledger_id into lid from public.inbox_items where id=ib;
  if lid is null then return new; end if;
  -- Web and all bots converge here after their files are linked.
  if not (new.payload ? 'stt_model') then
    perform pg_advisory_xact_lock_shared(hashtextextended(lid::text,928));
  end if;
  if exists(select from public.project_ai_settings where ledger_id=lid and not enabled) then
    update public.inbox_items set status='ready',processed_at=now() where id=ib and status in ('queued','processing');
    return null;
  end if;
  return new;
end $$;
create trigger route_ai_job before insert on public.jobs for each row
  when (new.kind in ('transcribe','extract')) execute function public.route_ai_job();

create function public.manual_draft(p_ledger uuid,p_id uuid,p_kind public.draft_kind)
returns uuid language plpgsql security definer set search_path=public as $$
declare item public.inbox_items; day date; data jsonb; draft uuid;
begin
  perform public.require(public.has_role(p_ledger,'{owner}') and exists(
    select from public.ledgers where id=p_ledger and archived_at is null),'owner only');
  select * into strict item from public.inbox_items where id=p_id and ledger_id=p_ledger
    and status in ('ready','failed') for update;
  perform public.require(not exists(select from public.drafts where inbox_item_id=p_id),'already reviewed');
  perform public.require(p_kind in ('payment','receipt','transfer','work_log','stage_progress','cheque','document','daily_note'),'invalid kind');
  day:=(item.received_at at time zone 'Asia/Tehran')::date;
  data:=case
    when p_kind='daily_note' then jsonb_build_object('body',item.text,'note_date',day)
    when p_kind='document' then jsonb_build_object('synopsis',item.text)
    when p_kind='work_log' then jsonb_build_object('description',item.text,'work_date',day)
    when p_kind in ('payment','receipt','transfer') then jsonb_build_object('occurred_on',day,'description',item.text)
    else '{}'::jsonb end;
  insert into public.drafts(inbox_item_id,ledger_id,kind,fields)
    values(p_id,p_ledger,p_kind,jsonb_strip_nulls(data)||'{"manual_entry":true}'::jsonb) returning id into draft;
  update public.inbox_items set status='ready',error=null where id=p_id;
  return draft;
end $$;
revoke all on function public.route_ai_job(),public.project_ai(uuid,boolean),public.manual_draft(uuid,uuid,public.draft_kind) from public,anon,authenticated;
grant execute on function public.project_ai(uuid,boolean),public.manual_draft(uuid,uuid,public.draft_kind) to authenticated;

-- A stale browser must never send a manual upload for automatic analysis.
create function public.manual_web_intake(p_actor uuid,p_ledger uuid,p_upload uuid,p_text text,p_files jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
begin
  perform pg_advisory_xact_lock_shared(hashtextextended(p_ledger::text,928));
  perform public.require(exists(select from public.project_ai_settings where ledger_id=p_ledger and not enabled),'mode changed');
  return public.web_intake(p_actor,p_ledger,p_upload,p_text,p_files);
end $$;
revoke all on function public.manual_web_intake(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.manual_web_intake(uuid,uuid,uuid,text,jsonb) to service_role;

-- Operational metrics only. No message text, file names, prompts, responses or raw exceptions.
create table public.ai_attempts(
  id uuid primary key,
  created_at timestamptz not null default now(),
  ledger_id uuid not null,
  actor_id uuid,
  inbox_id uuid,
  job_id bigint,
  attempt integer,
  operation text not null check(operation in ('transcribe','extract','report')),
  model text not null check(length(model) between 1 and 120),
  succeeded boolean not null,
  elapsed_ms integer not null check(elapsed_ms>=0),
  images integer not null default 0,
  documents integer not null default 0,
  input_tokens integer, cached_tokens integer, output_tokens integer,
  audio_seconds numeric, estimated_usd numeric
);
alter table public.ai_attempts enable row level security;
revoke all on public.ai_attempts from public,anon,authenticated;
create index ai_attempts_month on public.ai_attempts(created_at,actor_id);

create function public.record_ai_attempt(p_event jsonb,p_job bigint default null,p_lease uuid default null,
  p_ledger uuid default null,p_actor uuid default null)
returns void language plpgsql security definer set search_path=public as $$
declare ib uuid; n integer; op text:='report';
begin
  if p_job is not null then
    select i.id,i.ledger_id,i.sender_user_id,j.attempts,j.kind into strict ib,p_ledger,p_actor,n,op
    from public.jobs j join public.inbox_items i on i.id::text=j.payload->>'inbox_item_id'
    where j.id=p_job and j.lease=p_lease and j.status='running' and j.kind in ('extract','transcribe');
  end if;
  insert into public.ai_attempts(id,ledger_id,actor_id,inbox_id,job_id,attempt,operation,model,succeeded,elapsed_ms,
    images,documents,input_tokens,cached_tokens,output_tokens,audio_seconds,estimated_usd)
  values((p_event->>'id')::uuid,p_ledger,p_actor,ib,p_job,n,op,p_event->>'model',(p_event->>'ok')::boolean,
    (p_event->>'ms')::int,coalesce((p_event->>'images')::int,0),coalesce((p_event->>'documents')::int,0),
    (p_event->>'input')::int,(p_event->>'cached')::int,(p_event->>'output')::int,
    (p_event->>'seconds')::numeric,(p_event->>'usd')::numeric)
  on conflict(id) do nothing;
end $$;
revoke all on function public.record_ai_attempt(jsonb,bigint,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_ai_attempt(jsonb,bigint,uuid,uuid,uuid) to service_role;

-- Count explicit saves with changed fields separately from final confirmation.
alter table public.drafts add column review_saves integer not null default 0,
  add column revised_value boolean not null default false;
create function public.count_review_saves() returns trigger language plpgsql set search_path=public as $$
begin
  if new.status='pending' then new.review_saves:=old.review_saves+1; end if;
  -- A replacement of a populated value is distinct from filling a blank.
  new.revised_value:=old.revised_value or exists(
    select from jsonb_each_text(old.fields) f
    where f.key in ('amount_rial','occurred_on','account_id','from_account_id','to_account_id','person_id',
      'crew_person_id','stage_id','work_date','note_date','due_date','headcount','wage_rial','direction','tracking_no')
      and nullif(f.value,'') is not null and f.value is distinct from new.fields->>f.key);
  return new;
end $$;
create trigger count_review_saves before update of fields on public.drafts for each row
  when(old.status='pending' and new.status in ('pending','accepted') and old.fields is distinct from new.fields)
  execute function public.count_review_saves();
revoke all on function public.count_review_saves() from public,anon,authenticated;

-- Both initialization steps commit together. Existing projects keep their previous behavior.
create function public.open_manual_project(p_name text,p_stages text[])
returns uuid language plpgsql security invoker set search_path=public as $$
declare lid uuid;
begin
  lid:=case when p_stages is null then public.open_project(p_name)
    else public.open_general_project(p_name,p_stages) end;
  perform public.project_ai(lid,false);
  return lid;
end $$;
revoke all on function public.open_manual_project(text,text[]) from public,anon;
grant execute on function public.open_manual_project(text,text[]) to authenticated;
