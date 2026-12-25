-- One billing choice per project. Never expose a credential through ledger or dossier reads.
create table public.project_model_keys(
  ledger_id uuid primary key references public.ledgers(id) on delete cascade,
  owner_id uuid not null,
  model text not null check(model ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$'),
  credential text not null check(length(credential) between 60 and 2048)
);
alter table public.project_model_keys enable row level security;
revoke all on public.project_model_keys from public,anon,authenticated;

-- Only the authenticated server endpoint can write sealed credentials.
create function public.configure_project_model(p_actor uuid,p_ledger uuid,p_model text,p_credential text)
returns void language plpgsql security definer set search_path=public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_ledger::text,928));
  perform public.require(exists(select from public.memberships m join public.ledgers l on l.id=m.ledger_id
    where m.user_id=p_actor and m.ledger_id=p_ledger and m.role='owner' and l.archived_at is null),'owner only');
  -- A queued task must not change payer between transcription and extraction.
  perform public.require(not exists(select from public.inbox_items i where i.ledger_id=p_ledger
    and i.status in ('queued','processing')),'queue busy');
  if p_model is null and p_credential is null then
    delete from public.project_model_keys where ledger_id=p_ledger;
  else
    insert into public.project_model_keys values(p_ledger,p_actor,p_model,p_credential)
      on conflict(ledger_id) do update set owner_id=excluded.owner_id,model=excluded.model,credential=excluded.credential;
  end if;
end $$;

create function public.project_model_profile(p_ledger uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select case when k.ledger_id is null then jsonb_build_object('billing','platform')
    else jsonb_build_object('billing','personal','model',k.model,'owner',k.owner_id,
      'credential',case when exists(select from public.memberships m where m.ledger_id=p_ledger
        and m.role='owner' and m.user_id=k.owner_id) then k.credential end) end
  from public.ledgers l left join public.project_model_keys k on k.ledger_id=l.id
  where l.id=p_ledger and l.archived_at is null
$$;

-- Select jobs only for billing modes supported by this worker. Lease and profile share one transaction.
create function public.claim_project_ai(p_kinds text[],p_platform boolean,p_personal boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare j public.jobs; lid uuid;
begin
  loop
    select q.* into j from public.jobs q
      join public.inbox_items i on i.id=(q.payload->>'inbox_item_id')::uuid
      join public.ledgers l on l.id=i.ledger_id and l.archived_at is null
      left join public.project_model_keys k on k.ledger_id=i.ledger_id
      left join public.project_ai_settings s on s.ledger_id=i.ledger_id
      where q.kind in ('extract','transcribe') and q.kind=any(p_kinds)
        and i.status in ('queued','processing') and coalesce(s.enabled,true)
        and (case when k.ledger_id is null then p_platform else p_personal end)
        and ((q.status='pending' and q.next_run_at<=now()) or
          (q.status='running' and q.locked_at<now()-interval '10 minutes'))
      order by q.next_run_at,q.id for update of q skip locked limit 1;
    if not found then return null; end if;
    if j.status='running' and j.attempts>=j.max_attempts then
      update public.jobs set status='failed',locked_at=null,lease=null,last_error='worker timeout' where id=j.id;
      perform public.item_gave_up(j.id,'worker timeout');
      continue;
    end if;
    update public.jobs set status='running',locked_at=now(),attempts=attempts+1,lease=gen_random_uuid() where id=j.id;
    select ledger_id into strict lid from public.inbox_items where id=(j.payload->>'inbox_item_id')::uuid;
    return public.job_context(j.id)||jsonb_build_object('profile',public.project_model_profile(lid));
  end loop;
end $$;
revoke all on function public.configure_project_model(uuid,uuid,text,text),public.project_model_profile(uuid),
  public.claim_project_ai(text[],boolean,boolean) from public,anon,authenticated;
grant execute on function public.configure_project_model(uuid,uuid,text,text),public.project_model_profile(uuid),
  public.claim_project_ai(text[],boolean,boolean) to service_role;
