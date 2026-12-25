insert into public.doc_categories(code,ord,name) values('purchase', 1000, 'فاکتور خرید');
alter table public.documents add column synopsis text, add column invoice_no text,
 add column invoice_total_rial bigint check(invoice_total_rial>=0),
 add column line_items jsonb check(jsonb_typeof(line_items)='array');
alter table public.transactions add column destination_account_id uuid references public.accounts(id);
create index transaction_destination on public.transactions(ledger_id,destination_account_id,occurred_on desc)
 where voided_at is null and destination_account_id is not null;

-- Resolve only complete, unique identifiers in the project. No directory is sent to the model.
create function public.match_slip() returns trigger language plpgsql security definer set search_path=public as $$
declare side text; num text; match_ids uuid[]; holder uuid; dest boolean;
begin
 foreach side in array array['source_number','destination_number'] loop
   num:=upper(regexp_replace(public.search_fa(new.fields->>side),'[[:space:]-]','','g'));
   if num='' then continue; end if;
   dest:=side='destination_number';
   select array_agg(id) into match_ids from public.accounts
    where ledger_id=new.ledger_id and kind='bank' and archived_at is null
      and ownership=case when dest then 'person' else 'own' end
      and (card_number=num or account_number=num or iban=num);
   if cardinality(match_ids)=1 then
     if dest then
       select holder_person_id into holder from public.accounts where id=match_ids[1];
       if coalesce(nullif(new.fields->>'person_id',''),holder::text)=holder::text then
         new.fields:=new.fields||jsonb_build_object('person_id',holder,'destination_account_id',match_ids[1]);
       else
         new.guess_reason:=new.guess_reason||jsonb_build_object(side,'نام گیرنده با صاحب حساب سازگار نیست.');
       end if;
     else
       new.fields:=new.fields||jsonb_build_object('account_id',match_ids[1]);
     end if;
   else
     if not dest then new.fields:=new.fields-'account_id'; end if;
     new.guess_reason:=new.guess_reason||jsonb_build_object(side,'شماره حساب تطبیق قطعی ندارد. حساب را بررسی کنید.');
   end if;
 end loop;
 return new;
end $$;
revoke all on function public.match_slip() from public,anon,authenticated;
create trigger match_slip before insert on public.drafts for each row when (new.kind='payment') execute function public.match_slip();

create function public.file_evidence() returns trigger language plpgsql security definer set search_path=public as $$
declare f jsonb:=new.fields; dest uuid; line jsonb;
begin
 if new.kind='document' then
   if f->>'category_code'='purchase' then
     perform public.require(jsonb_typeof(f->'line_items')='array' and jsonb_array_length(f->'line_items')>0,'invoice needs rows');
     for line in select * from jsonb_array_elements(f->'line_items') loop
       perform public.require(jsonb_typeof(line)='object' and nullif(trim(line->>'name'),'') is not null
         and (line->>'quantity') ~ '^[0-9]{1,12}([.][0-9]{1,6})?$'
         and (line->>'quantity')::numeric>0 and (line->>'unit_price_rial')~'^[0-9]{1,18}$'
         and (line->>'line_total_rial')~'^[0-9]{1,18}$','check invoice row');
     end loop;
   end if;
   update public.documents set synopsis=nullif(f->>'synopsis',''),
     invoice_no=nullif(f->>'invoice_no',''),invoice_total_rial=nullif(f->>'invoice_total_rial','')::bigint,
     issued_by_person_id=coalesce(public.f_uuid(f,'person_id'),issued_by_person_id),
     line_items=f->'line_items',is_financial=is_financial or category_code='purchase'
     where draft_id=new.id and ledger_id=new.ledger_id;
 elsif new.kind='payment' then
   dest:=public.f_uuid(f,'destination_account_id');
   perform public.require(dest is not null or nullif(trim(f->>'destination_number'),'') is null,'select beneficiary bank');
   if dest is not null then
     perform public.require(exists(select from public.accounts where id=dest and ownership='person'
      and ledger_id=new.ledger_id and archived_at is null and kind='bank'
      and holder_person_id=public.f_uuid(f,'person_id') for share),'wrong beneficiary');
     update public.transactions set destination_account_id=dest where draft_id=new.id and ledger_id=new.ledger_id;
   end if;
 end if;
 return new;
end $$;
revoke all on function public.file_evidence() from public,anon,authenticated;
create trigger file_evidence after update of status on public.drafts for each row
 when(old.status='pending' and new.status='accepted') execute function public.file_evidence();

do $$
declare src text;
begin
 src:=pg_get_functiondef('public.edit_proposal(uuid,jsonb)'::regprocedure);
 src:=replace(src,'''synopsis'',','''synopsis'',''invoice_no'',''invoice_total_rial'',''line_items'',');
 src:=replace(src,'''settles'']','''settles'',''destination_account_id'',''tracking_no'']');
 src:=replace(src,'jsonb_each(edit) e','jsonb_each(edit-''line_items'') e');
 if position('destination_account_id' in src)=0 or position('invoice_total_rial' in src)=0 then raise exception 'incompatible draft editor'; end if;
 execute src;
 src:=pg_get_functiondef('public.bank_receipts(uuid)'::regprocedure);
 src:=replace(src,'select f.id,t.account_id from files f','select f.id,unnest(array[t.account_id,t.destination_account_id]) as account_id from files f');
 if position('destination_account_id' in src)=0 then raise exception 'incompatible receipt lookup'; end if;
 execute src;
end $$;

-- Also guard direct transaction edits. A destination is a reference, never a second posting.
create function public.guard_destination() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.destination_account_id is not null then
   perform public.require(new.amount_rial<0 and new.transfer_id is null and exists(
    select from public.accounts a where a.id=new.destination_account_id and a.ledger_id=new.ledger_id
    and a.ownership='person' and a.kind='bank' and a.archived_at is null and a.holder_person_id=new.person_id for share
   ),'invalid destination');
 end if;
 return new;
end $$;
revoke all on function public.guard_destination() from public,anon,authenticated;
create trigger guard_destination before insert or update of destination_account_id,person_id,ledger_id,amount_rial,transfer_id
 on public.transactions for each row execute function public.guard_destination();
