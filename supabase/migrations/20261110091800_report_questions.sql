-- Keep the dossier and both bot identity checks. Share one read-only projection
-- with the dashboard and project_work's post-mutation refresh.
create view public.report_materials with (security_invoker=true) as
select ledger_id,id,kind::text as source,(created_at at time zone 'Asia/Tehran')::date as day,
  trim(regexp_replace(translate(fields->>'material','يك‌','یک '),'[[:space:]]+',' ','g')) material,
  nullif(trim(regexp_replace(translate(fields->>'measure','يك‌','یک '),'[[:space:]]+',' ','g')),'') measure,
  case when fields->>'quantity' ~ '^-?[0-9]{1,12}([.][0-9]{1,3})?$'
    then (fields->>'quantity')::numeric end qty
from public.drafts
where status='accepted' and kind in ('daily_note','document')
  and nullif(trim(fields->>'material'),'') is not null;
revoke all on public.report_materials from public,anon,authenticated;

create function public.project_report(p_ledger uuid,p_topic text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare d date:=public.today_tehran();
begin
  perform public.require(public.has_role(p_ledger,'{owner}') and exists(
    select from public.ledgers where id=p_ledger and archived_at is null),'owner only');
  perform public.require(p_topic is null or p_topic in ('tasks','progress','balances','due','stock','notice'),'invalid topic');
  return jsonb_build_object('today',d,'topic',p_topic,
    'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'due',due_on,'late',due_on<d and not done,
      'done',done,'person',person_id,'stage',stage_id) order by done,due_on,id)
      from public.project_tasks where ledger_id=p_ledger and (p_topic is null or (p_topic='tasks' and not done))),'[]'),
    'progress',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'pct',s.progress_pct,
      'spent',coalesce(v.spent_rial,0)::text,'budget',b.budget_rial::text) order by s.ord,s.id)
      from public.stages s left join (
        select stage_id,sum(amount_rial) spent_rial from public.cost_entries where ledger_id=p_ledger group by stage_id
      ) v on s.id=v.stage_id left join public.stage_budgets b on s.id=b.stage_id and b.ledger_id=s.ledger_id
      where s.ledger_id=p_ledger and (p_topic is null or p_topic='progress')),'[]'),
    'balances',coalesce((select jsonb_agg(jsonb_build_object('person',person_id,'amount',owed_rial::text) order by person_id)
      from public.person_balances where ledger_id=p_ledger and ((p_topic is null and owed_rial<>0) or p_topic='balances')),'[]'),
    'due',coalesce((select jsonb_agg(jsonb_build_object('id',id,'person',person_id,'amount',amount_rial::text,
      'date',due_date,'direction',direction) order by due_date,id) from public.cheques
      where ledger_id=p_ledger and status='pending' and voided_at is null and due_date<=d+7 and (p_topic is null or p_topic='due')),'[]'),
    'stock',coalesce((select jsonb_agg(to_jsonb(x) order by material,measure) from (
      select material,measure,sum(qty)::text qty from public.report_materials where ledger_id=p_ledger
        and qty is not null and (p_topic is null or p_topic='stock') group by 1,2) x),'[]'));
end $$;
revoke all on function public.project_report(uuid,text) from public,anon,authenticated;

create or replace function public.project_work(p_ledger uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare person uuid; stage uuid; op text:=p_request->>'action';
begin
  if op='report' then return public.project_report(p_ledger,p_request->>'topic'); end if;
  perform public.require(public.has_role(p_ledger,'{owner}'),'owner only');
  if op='task' then
    person:=(p_request->>'person')::uuid;
    stage:=nullif(p_request->>'stage','')::uuid;
    perform public.check_refs(p_ledger,stage,person);
    insert into public.project_tasks(ledger_id,person_id,stage_id,title,due_on)
      values(p_ledger,person,stage,p_request->>'title',(p_request->>'due')::date);
  elsif op='toggle' then
    update public.project_tasks set done=(p_request->>'done')::boolean where ledger_id=p_ledger and id=(p_request->>'id')::uuid;
    perform public.require(found,'missing task');
  end if;
  return public.project_report(p_ledger);
end $$;

-- Only the selected aggregate's constituent rows, never message bodies or files.
create function public.report_sources(p_ledger uuid,p_topic text,p_key text,p_offset int default 0)
returns table(id uuid,source text,day date,amount text,unit text)
language plpgsql stable security definer set search_path='' as $$
begin
  perform public.require(public.has_role(p_ledger,'{owner}') and exists(
    select from public.ledgers where ledgers.id=p_ledger and archived_at is null),'owner only');
  perform public.require(p_topic in ('progress','balances','stock') and p_offset>=0,'invalid source');
  return query select r.* from (
    select c.id,c.source,c.occurred_on,c.amount_rial::text,null::text from public.cost_entries c
      where p_topic='progress' and c.ledger_id=p_ledger and c.stage_id=(case when p_topic<>'stock' then p_key::uuid end)
    union all
    select o.id,'obligation',o.occurred_on,o.amount_rial::text,null from public.obligations o
      where p_topic='balances' and o.ledger_id=p_ledger and o.person_id=(case when p_topic<>'stock' then p_key::uuid end) and o.voided_at is null
    union all
    select t.id,'transaction',t.occurred_on,t.amount_rial::text,null from public.transactions t
      where p_topic='balances' and t.ledger_id=p_ledger and t.person_id=(case when p_topic<>'stock' then p_key::uuid end)
        and t.transfer_id is null and not t.is_cost and t.voided_at is null
    union all
    select m.id,m.source,m.day,m.qty::text,m.measure from public.report_materials m
      where p_topic='stock' and m.ledger_id=p_ledger and m.material=p_key and m.qty is not null
  ) r order by 3 desc,1 limit 21 offset p_offset;
end $$;
revoke all on function public.report_sources(uuid,text,text,int) from public,anon;
grant execute on function public.report_sources(uuid,text,text,int) to authenticated;

-- Do not fall back to another ledger on revocation or ambiguous routing.
create or replace function public.bot_dossier(p_channel public.channel,p_external_user text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; led uuid;
begin
  select user_id,default_ledger_id into strict actor,led from public.user_identities
    where channel=p_channel and external_user_id=p_external_user;
  if p_request->>'action'='report' and p_request ? 'topic' then
    if led is null then
      select case when count(*)=1 then (array_agg(l.id))[1] end into led
      from public.memberships m join public.ledgers l on l.id=m.ledger_id
      where m.user_id=actor and l.kind='project' and l.archived_at is null and m.role='owner';
    end if;
    perform public.require(exists(select from public.ledgers where id=led and kind='project' and archived_at is null),'no project');
  else
    led := public.sender_ledger(p_channel,p_external_user);
  end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  return public.dossier(led,p_request);
end $$;
