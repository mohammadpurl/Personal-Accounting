alter table public.accounts
  add column ownership text not null default 'own' check(ownership in ('own','owner','person')),
  add column card_number text check(card_number ~ '^[0-9]{16}$'),
  add column iban text check(iban ~ '^IR[0-9]{24}$'),
  add column account_number text check (account_number ~ '^[0-9]{1,30}$'),
  add column holder_name text,
  add column holder_person_id uuid references public.people(id),
  add column notes text check (length(notes)<=2000),
  add constraint bank_fields check (
    (ownership='own' and num_nonnulls(account_number,card_number,iban)=0) or
    (kind='bank' and coalesce(trim(bank_name),'')<>'' and coalesce(trim(holder_name),'')<>''
      and num_nonnulls(account_number,card_number,iban)>0 and
      (ownership<>'person' or holder_person_id is not null and card_number is not null)));
grant update(account_number,card_number,iban,holder_name,holder_person_id,notes) on public.accounts to authenticated;
create unique index bank_card on public.accounts(ledger_id,card_number) where archived_at is null;
create unique index bank_iban on public.accounts(ledger_id,iban) where archived_at is null;

create or replace function public.can_use_account(p_account uuid,p_ledger uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select from public.accounts a where a.id=p_account and a.ownership='own'
    and (a.ledger_id=p_ledger or public.has_role(a.ledger_id,'{owner}')));
$$;
create or replace view public.account_balances as
select a.id as account_id,a.ledger_id,a.name,a.kind,
  a.opening_balance_rial + coalesce(sum(t.amount_rial) filter(where t.voided_at is null),0) as balance_rial
from public.accounts a left join public.transactions t on t.account_id=a.id
where public.can_see_money(a.ledger_id) and a.ownership='own' group by a.id;

do $$
declare source text:=pg_get_functiondef('public.job_context(bigint)'::regprocedure);
begin
  if position('where a.archived_at is null and (a.ledger_id' in source)=0 then raise exception 'unexpected job_context'; end if;
  execute replace(source,'where a.archived_at is null and (a.ledger_id',
    'where a.ownership=''own'' and a.archived_at is null and (a.ledger_id');
end $$;

create function public.require_own_account() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.account_id is not null and not exists(select from public.accounts a where a.id=new.account_id and a.ownership='own')
    then raise exception 'not a funding account'; end if;
  return new;
end $$;
create trigger funding_account before insert or update of account_id on public.transactions
  for each row execute function public.require_own_account();
create trigger funding_account before insert or update of account_id on public.cheques
  for each row execute function public.require_own_account();

create function public.check_bank_holder() returns trigger language plpgsql set search_path=public as $$
begin
  if new.holder_person_id is not null and not exists(
    select from public.people p join public.ledgers l on l.workspace_id=p.workspace_id
      where l.id=new.ledger_id and p.id=new.holder_person_id and p.archived_at is null and p.full_name=new.holder_name
  ) then raise exception 'invalid account holder'; end if;
  return new;
end $$;
create trigger account_holder before insert or update of holder_person_id,holder_name,ledger_id on public.accounts
  for each row execute function public.check_bank_holder();
create unique index bank_number on public.accounts(ledger_id,lower(trim(bank_name)),account_number)
  where archived_at is null and account_number is not null;

create table public.cheque_books (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id),
  account_id uuid not null references public.accounts(id),
  holder text not null check(length(trim(holder)) between 1 and 150),
  first_no text not null check(first_no ~ '^[0-9]{1,30}$'),
  last_no text not null check(last_no ~ '^[0-9]{1,30}$'),
  leaf_count integer generated always as ((last_no::numeric-first_no::numeric+1)::integer) stored,
  hue integer not null default 165 check(hue between 0 and 359),
  check(last_no::numeric-first_no::numeric between 0 and 999)
);
alter table public.cheque_books enable row level security;
revoke all on public.cheque_books from public,anon,authenticated;
grant select,insert on public.cheque_books to authenticated;
create policy books_read on public.cheque_books for select to authenticated using(public.can_see_money(ledger_id));
create policy books_add on public.cheque_books for insert to authenticated with check(
  public.has_role(ledger_id,'{owner,accountant}') and exists(
    select 1 from public.accounts a where a.id=account_id and a.ledger_id=cheque_books.ledger_id
    and a.kind='bank' and a.ownership='own' and a.archived_at is null));

create function public.guard_book() returns trigger language plpgsql set search_path=public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.account_id::text,0));
  if exists(select from public.cheque_books b where b.account_id=new.account_id
      and b.first_no::numeric<=new.last_no::numeric and b.last_no::numeric>=new.first_no::numeric)
  then raise exception 'overlapping book' using errcode='23505'; end if;
  return new;
end $$;
create trigger check_book before insert on public.cheque_books for each row execute function public.guard_book();
alter table public.cheques add column issued_on date check(issued_on is null or issued_on<=due_date);
grant insert(cheque_number,issued_on) on public.cheques to authenticated;
create unique index issued_leaf on public.cheques(account_id,(cheque_number::numeric))
  where direction='issued' and voided_at is null and cheque_number is not null;

-- Resolve at read time so approval, undo, hiding a file or adding an account changes the list immediately.
create function public.bank_receipts(p_account uuid)
returns table(file_id uuid,received timestamptz,confirmed boolean)
language sql stable security invoker set search_path=public as $$
 with acct as (
   select * from public.accounts where id=p_account and archived_at is null
 ), files as (
   select a.id aid,a.account_number,m.id,m.received_at,m.ledger_id,
     translate(concat_ws(' ',m.ocr_text,m.caption),'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩','01234567890123456789') body
   from acct a join public.media m on m.ledger_id=a.ledger_id
   where m.kind in ('image','document') and m.hidden_at is null
 ), linked as (
   select f.id,t.account_id from files f
   join public.media_links l on l.media_id=f.id and l.target_table='transactions'
   join public.transactions t on t.id=l.target_id and t.ledger_id=f.ledger_id and t.voided_at is null
   union
   select f.id,t.account_id from files f join public.transactions t on t.source_media_id=f.id
     and t.ledger_id=f.ledger_id and t.voided_at is null
 ), candidates as (
   select distinct f.id,a.id aid from files f
   cross join lateral regexp_matches(lower(f.body),
     '(حساب|account|a/c|کارت|card|شبا|iban|ir)[^0-9*#•]{0,24}([0-9]+(?:[-./ ][0-9]+)*)','g') r
   join public.accounts a on a.ledger_id=f.ledger_id and a.archived_at is null
     and ((r[1] in ('حساب','account','a/c') and a.account_number=regexp_replace(r[2],'[^0-9]','','g'))
       or (r[1] in ('کارت','card') and a.card_number=regexp_replace(r[2],'[^0-9]','','g'))
       or (r[1] in ('شبا','iban','ir') and a.iban='IR'||regexp_replace(r[2],'[^0-9]','','g')))
   where lower(f.body) ~ '(رسید|واریز|پرداخت|انتقال|تراکنش|receipt|transfer)'
     and exists (select from public.inbox_item_media im join public.inbox_items i on i.id=im.inbox_item_id
       where im.media_id=f.id and i.ledger_id=f.ledger_id and i.status<>'rejected')
 )
 select f.id,f.received_at,exists(select from linked l where l.id=f.id and l.account_id=f.aid)
 from files f where exists(select from linked l where l.id=f.id and l.account_id=f.aid)
 or ((exists(select from acct where ownership<>'own') or not exists(select from linked l where l.id=f.id))
   and exists(select from candidates c where c.id=f.id and c.aid=f.aid)
   and not exists(select from candidates c where c.id=f.id and c.aid<>f.aid and (select ownership='own' from public.accounts where id=c.aid)=(select ownership='own' from acct)))
 order by f.received_at desc,f.id
$$;
revoke execute on function public.bank_receipts(uuid) from public,anon;
grant execute on function public.bank_receipts(uuid) to authenticated;

-- A message can suggest missing identifiers only. Never rewrite stored details from OCR.
create function public.bank_suggestion(p_account uuid)
returns table(suggested_number text,suggested_card text,suggested_iban text)
language sql stable security invoker set search_path=public as $$
 with acct as (
   select * from public.accounts where id=p_account and kind='bank' and archived_at is null
 ), evidence as (
   select i.id,i.received_at,i.text body from public.inbox_items i join acct a on i.ledger_id=a.ledger_id
   where i.status<>'rejected' and i.text is not null
   union all
   select m.id,m.received_at,concat_ws(' ',m.caption,m.ocr_text) from public.media m join acct a on m.ledger_id=a.ledger_id
   where m.hidden_at is null and exists(select from public.inbox_item_media im join public.inbox_items i
     on i.id=im.inbox_item_id where im.media_id=m.id and i.status<>'rejected' and i.ledger_id=m.ledger_id)
 ), parts as (
   select e.id,e.received_at,r[1] kind,regexp_replace(r[2],'[^0-9]','','g') digits
   from evidence e cross join lateral regexp_matches(
     lower(translate(e.body,'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩','01234567890123456789')),
     '(حساب|account|a/c|کارت|card|شبا|iban|ir)[^0-9*#•]{0,24}([0-9]+(?:[-./ ][0-9]+)*)','g') r
 ), details as (
   select id,received_at,max(digits) filter(where kind in ('حساب','account','a/c')) n,
     max(digits) filter(where kind in ('کارت','card')) c,
     max('IR'||digits) filter(where kind in ('شبا','iban','ir')) i
   from parts group by id,received_at
   having count(*) filter(where kind in ('حساب','account','a/c'))<=1
     and count(*) filter(where kind in ('کارت','card'))<=1
     and count(*) filter(where kind in ('شبا','iban','ir'))<=1
 )
 select case when a.account_number is null then n end,
        case when a.card_number is null then c end,
        case when a.iban is null then i end
 from details d cross join acct a
 where (n=a.account_number or c=a.card_number or i=a.iban)
   and (n is null or length(n)<=30 and (a.account_number is null or n=a.account_number))
   and (c is null or length(c)=16 and (a.card_number is null or c=a.card_number))
   and (i is null or length(i)=26 and (a.iban is null or i=a.iban))
   and ((a.account_number is null and n is not null) or (a.card_number is null and c is not null) or (a.iban is null and i is not null))
   and not exists(select from public.accounts b where b.ledger_id=a.ledger_id and b.id<>a.id and b.archived_at is null
     and (b.account_number=n or b.card_number=c or b.iban=i))
 order by d.received_at desc,d.id limit 1
$$;
revoke execute on function public.bank_suggestion(uuid) from public,anon;
grant execute on function public.bank_suggestion(uuid) to authenticated;

-- Preserve the existing authenticated file and version checks when completing a chat-originated cheque.
create function public.complete_issued_cheque(p_actor uuid,p_ledger uuid,p_id uuid,p_version uuid,
  p_number text,p_registered boolean,p_photo text,p_purpose text,p_payee text,p_issued_on date)
returns void language plpgsql security definer set search_path=public as $$
begin
  perform public.complete_cheque(p_actor,p_ledger,p_id,p_version,p_number,p_registered,p_photo,p_purpose,p_payee);
  update public.cheques set issued_on=p_issued_on where id=p_id and ledger_id=p_ledger
    and direction='issued' and p_issued_on is not null;
  if not found then raise exception 'invalid issue date'; end if;
end $$;
revoke all on function public.complete_issued_cheque(uuid,uuid,uuid,uuid,text,boolean,text,text,text,date) from public,anon,authenticated;
grant execute on function public.complete_issued_cheque(uuid,uuid,uuid,uuid,text,boolean,text,text,text,date) to service_role;
