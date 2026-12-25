-- Creating an invoice starts an editable purchase document, never a payment.
create function public.manual_purchase(p_ledger uuid,p_id uuid) returns uuid
language plpgsql security definer set search_path=public as $$
declare draft uuid;
begin
  draft:=public.manual_draft(p_ledger,p_id,'document');
  update public.drafts set fields=fields||'{"category_code":"purchase","line_items":[]}'::jsonb where id=draft;
  update public.drafts set review_saves=0 where id=draft;
  return draft;
end $$;
revoke all on function public.manual_purchase(uuid,uuid) from public,anon;
grant execute on function public.manual_purchase(uuid,uuid) to authenticated;

-- Keep the existing owner, revision, attachment, person and account checks on partial saves.
do $$
declare src text:=pg_get_functiondef('public.edit_proposal(uuid,jsonb)'::regprocedure);
  marker text:='perform public.require(jsonb_typeof(edit)=''object'' and edit-allowed';
begin
  if strpos(src,marker)=0 then raise exception 'unexpected draft editor'; end if;
  execute replace(src,marker,
    'if d.kind in (''payment'',''receipt'',''transfer'') then
        allowed:=allowed||array[''bank'',''bank_number'',''tracking_no'',''description''];
     end if;
     '||marker);
end $$;

-- A bank reference is evidence and must never create a new account or affect balances.
-- For a cheque only the first selected, visible image from this message can become its photo.
create function public.link_assistant_details() returns trigger
language plpgsql security definer set search_path=public as $$
declare photo text;
begin
  if new.kind='cheque' then
    select m.storage_path into photo from public.inbox_item_media im join public.media m on m.id=im.media_id
      where im.inbox_item_id=new.inbox_item_id and m.ledger_id=new.ledger_id and m.hidden_at is null
        and m.kind='image' and m.mime in ('image/jpeg','image/png','image/webp')
        and (not new.fields ? 'attachments' or (new.fields->'attachments') ? m.id::text)
      order by im.ord limit 1;
    if photo is not null then
      update public.cheques set cheque_photo=photo where draft_id=new.id and ledger_id=new.ledger_id and cheque_photo is null;
    end if;
  elsif new.kind='transfer' and nullif(trim(new.fields->>'tracking_no'),'') is not null then
    update public.transactions set tracking_no=new.fields->>'tracking_no'
      where draft_id=new.id and ledger_id=new.ledger_id and transfer_id is not null;
  end if;
  return new;
end $$;
revoke all on function public.link_assistant_details() from public,anon,authenticated;
create trigger link_assistant_details after update of status on public.drafts for each row
  when (old.status='pending' and new.status='accepted' and new.kind in ('transfer','cheque'))
  execute function public.link_assistant_details();
