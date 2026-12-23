-- Workers lease a bot before reading its cursor. A crashed worker releases it by expiry.
alter table public.personal_bots
  add column poll_lease uuid,
  add column poll_until timestamptz,
  add column last_poll timestamptz,
  add column failed_update bigint,
  add column poll_failures integer not null default 0;

create function public.claim_telegram_poll()
returns setof public.personal_bots language sql set search_path=public as $$
  with candidate as (
    select b.user_id from public.personal_bots b
    where (b.chat_id is not null or b.updated_at > now()-interval '10 minutes')
      and (b.poll_until is null or b.poll_until < now())
      and exists (select from public.memberships m join public.ledgers l on l.id=m.ledger_id
        where m.user_id=b.user_id and m.ledger_id=b.ledger_id and m.role='owner' and l.archived_at is null)
    order by b.last_poll nulls first,b.user_id limit 1 for update of b skip locked
  )
  update public.personal_bots b set poll_lease=gen_random_uuid(),
    poll_until=now()+interval '3 minutes',last_poll=now()
  from candidate c where b.user_id=c.user_id returning b.*;
$$;
revoke execute on function public.claim_telegram_poll() from public,anon,authenticated;
grant execute on function public.claim_telegram_poll() to service_role;
