-- Keep dossier authorization and revision construction unchanged. Apply filters before LIMIT.
create index inbox_open_page on public.inbox_items(ledger_id,received_at desc,id)
 where status in ('ready','failed','queued','processing');
create index active_tx_page on public.transactions(ledger_id,occurred_on desc,created_at desc,id)
 where voided_at is null;
create index live_cheque_page on public.cheques(ledger_id,due_date,id) where voided_at is null;
create index duplicate_file_lookup on public.media(ledger_id,sha256,received_at);
create index active_accounts on public.accounts(ledger_id,name,id) where archived_at is null;

create function public.search_fa(raw text) returns text language sql immutable parallel safe
set search_path=pg_catalog as $$
 select lower(translate(coalesce(raw,''),'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩يك‌٬,','01234567890123456789یک '))
$$;
create function public.search_pattern(raw text) returns text language sql immutable parallel safe
set search_path=public as $$
 select '%'||replace(replace(replace(public.search_fa(trim(raw)),'!','!!'),'%','!%'),'_','!_')||'%'
$$;

-- Embedded test Postgres may lack the extension. Ordinary page indexes still apply there.
do $$
declare ns text;
begin
 if exists(select from pg_available_extensions where name='pg_trgm') then
   if not exists(select from pg_extension where extname='pg_trgm') then
     create schema if not exists extensions;
     create extension pg_trgm with schema extensions;
   end if;
   select extnamespace::regnamespace::text into ns from pg_extension where extname='pg_trgm';
   execute format('create index inbox_text_trgm on public.inbox_items using gin(public.search_fa(text) %s.gin_trgm_ops)',ns);
   execute format('create index draft_fields_trgm on public.drafts using gin(public.search_fa(fields::text) %s.gin_trgm_ops)',ns);
   execute format($q$create index visible_media_trgm on public.media using gin(public.search_fa(coalesce(transcript,'')||' '||coalesce(caption,'')||' '||coalesce(ocr_text,'')) %s.gin_trgm_ops) where hidden_at is null$q$,ns);
 end if;
end $$;

do $$
declare
 src text:=pg_get_functiondef('public.dossier(uuid,jsonb)'::regprocedure);
 old_filter text:=$q$(op='queue' and ib.status in ('ready','failed','queued','processing'))$q$;
begin
 if position(old_filter in src)=0 or position('limit 20 offset skip_count) i' in src)=0 then
    raise exception 'Unexpected dossier definition'; end if;
 src:=replace(src,old_filter,$q$(op='queue' and ib.status in ('ready','failed','queued','processing')
   and case p_request->>'filter'
     when 'processing' then ib.status in ('processing','queued')
     when 'ready' then ib.status='ready'
     when 'failed' then ib.status='failed'
     else true end
   and (coalesce(trim(p_request->>'term'),'')=''
     or public.search_fa(ib.text) like public.search_pattern(p_request->>'term') escape '!'
     or exists(select from public.drafts sd left join public.people sp
         on sp.workspace_id=ws and sp.id::text=coalesce(sd.fields->>'person_id',sd.fields->>'crew_person_id')
       where sd.inbox_item_id=ib.id and
        (public.search_fa(sd.fields::text) like public.search_pattern(p_request->>'term') escape '!'
        or public.search_fa(sp.full_name) like public.search_pattern(p_request->>'term') escape '!'
        or public.search_fa(case sd.kind::text when 'payment' then 'پرداخت' when 'receipt' then 'دریافت واریز'
          when 'cheque' then 'چک' when 'document' then 'سند' when 'daily_note' then 'یادداشت' else sd.kind::text end)
          like public.search_pattern(p_request->>'term') escape '!'))
     or exists(select from public.inbox_item_media si join public.media sm on sm.id=si.media_id
       where si.inbox_item_id=ib.id and sm.ledger_id=p_ledger and sm.hidden_at is null and
         public.search_fa(coalesce(sm.transcript,'')||' '||coalesce(sm.caption,'')||' '||coalesce(sm.ocr_text,'')) like public.search_pattern(p_request->>'term') escape '!')))$q$);
 src:=replace(src,'limit 20 offset skip_count) i',
    $q$limit (case when op='queue' and p_request->>'preview'='true' then 5 else 20 end) offset skip_count) i$q$);
 src:=replace(src,$q$position(lower(p_request->>'q') in lower(ib.text))>0$q$,
    $q$public.search_fa(ib.text) like public.search_pattern(p_request->>'q') escape '!'$q$);
 src:=replace(src,$q$position(lower(p_request->>'q') in lower(sd.fields::text))>0$q$,
    $q$public.search_fa(sd.fields::text) like public.search_pattern(p_request->>'q') escape '!'$q$);
 src:=replace(src,$q$position(lower(p_request->>'q') in lower(concat_ws(' ',sm.transcript,sm.caption,sm.ocr_text)))>0$q$,
    $q$public.search_fa(coalesce(sm.transcript,'')||' '||coalesce(sm.caption,'')||' '||coalesce(sm.ocr_text,'')) like public.search_pattern(p_request->>'q') escape '!'$q$);
 execute src;
end $$;

-- Use caller RLS for both the movement and counterparty.
create function public.search_movements(p_ledger uuid,p_view text,p_term text,p_offset int)
returns table(id uuid,person_id uuid,description text,amount_rial text,occurred_on date,due_date date,direction text,status text,cheque_number text)
language sql stable security invoker set search_path=pg_catalog,public as $$
 with movements as (
 select c.id,c.person_id,c.description,c.amount_rial::text,null::date as occurred_on,c.due_date,c.direction::text,c.status::text,c.cheque_number::text
 from public.cheques c where p_view='cheques' and c.ledger_id=p_ledger and c.voided_at is null
 union all
 select t.id,t.person_id,t.description,t.amount_rial::text,t.occurred_on,null,null,null,null
 from public.transactions t where t.ledger_id=p_ledger and t.voided_at is null and t.transfer_id is null
 and ((p_view='deposits' and t.amount_rial>0) or (p_view='payments' and t.amount_rial<0))
 )
 select m.* from movements m left join public.people p on p.id=m.person_id
 where public.search_fa(concat_ws(' ',p.full_name,m.description,m.amount_rial,m.cheque_number,m.occurred_on,m.due_date,
 case m.status when 'pending' then 'در جریان' when 'cleared' then 'وصول‌شده' when 'cancelled' then 'باطل‌شده' when 'bounced' then 'برگشتی' end))
 like public.search_pattern(left(p_term,400)) escape '!'
 order by m.due_date,m.occurred_on desc,m.id limit 21 offset greatest(p_offset,0)
$$;
revoke all on function public.search_movements(uuid,text,text,int) from public,anon;
grant execute on function public.search_movements(uuid,text,text,int) to authenticated;
