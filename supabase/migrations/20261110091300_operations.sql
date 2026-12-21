create table public.project_tasks(
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers,
  person_id uuid not null references public.people,
  stage_id uuid references public.stages,
  title text not null check(length(trim(title)) between 1 and 500),
  due_on date not null,
  done boolean not null default false,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index project_tasks_open on public.project_tasks(ledger_id,due_on) where not done;
alter table public.project_tasks enable row level security;
revoke all on public.project_tasks from public,anon,authenticated;

create function public.project_work(p_ledger uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare person uuid; stage uuid; op text:=p_request->>'action';
begin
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
  return jsonb_build_object(
    'tasks',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'due',due_on,'late',due_on<public.today_tehran() and not done,'done',done,
      'person',person_id,'stage',stage_id) order by done,due_on),'[]') from public.project_tasks where ledger_id=p_ledger),
    'progress',(select coalesce(jsonb_agg(jsonb_build_object('name',s.name,'pct',s.progress_pct,'spent',v.spent_rial::text,'budget',b.budget_rial::text)
      order by s.ord),'[]') from public.stages s join public.stage_spend v on s.id=v.stage_id left join public.stage_budgets b on s.id=b.stage_id where s.ledger_id=p_ledger),
    'balances',(select coalesce(jsonb_agg(jsonb_build_object('person',person_id,'amount',owed_rial::text)),'[]') from public.person_balances where ledger_id=p_ledger and owed_rial<>0),
    'due',(select coalesce(jsonb_agg(jsonb_build_object('person',person_id,'amount',amount_rial::text,'date',due_date,'direction',direction) order by due_date),'[]')
      from public.cheques where ledger_id=p_ledger and status='pending' and voided_at is null and due_date<=public.today_tehran()+7),
    'stock',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
      select trim(fields->>'material') material, trim(fields->>'measure') measure,sum((fields->>'quantity')::numeric)::text qty
      from public.drafts where ledger_id=p_ledger and status='accepted' and kind in ('daily_note','document')
        and fields->>'quantity' ~ '^-?[0-9]{1,12}([.][0-9]{1,3})?$' and nullif(trim(fields->>'material'),'') is not null
      group by 1,2) x));
end $$;
grant execute on function public.project_work(uuid,jsonb) to authenticated;

-- A private, non-financial reminder, once a day per linked owner and project.
create function public.queue_due(p_channel public.channel) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform public.require(p_channel in ('telegram','bale'),'unsupported channel');
  insert into public.jobs(kind,dedupe_key,payload)
    select 'notify_'||p_channel::text,'due:'||ui.id||':'||ms.ledger_id||':'||public.today_tehran(),
      jsonb_build_object('chat_id',ui.external_user_id,'text','کار یا چک در آستانهٔ سررسید دارید. برای بررسی پروژهٔ پیش‌فرض /report را بفرستید.')
    from public.user_identities ui join public.memberships ms on ms.user_id=ui.user_id and ms.role='owner'
    join public.ledgers l on l.id=ms.ledger_id and l.archived_at is null
    where ui.channel=p_channel and ui.external_user_id ~ '^[0-9]+$' and l.id=ui.default_ledger_id
      and (exists(select from public.project_tasks t where t.ledger_id=l.id and not t.done and t.due_on<=public.today_tehran()+1)
        or exists(select from public.cheques c where c.ledger_id=l.id and c.status='pending' and c.voided_at is null and c.due_date<=public.today_tehran()+1))
    on conflict(kind,dedupe_key) do nothing;
end $$;
revoke all on function public.queue_due(public.channel) from public,anon,authenticated;
grant execute on function public.queue_due(public.channel) to service_role;
