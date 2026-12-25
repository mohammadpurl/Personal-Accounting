-- Use the same owner check, media visibility, Persian search, card order and
-- revision token as the existing review queue. Filter requests before paging.
create index inbox_message_page on public.inbox_items(ledger_id,received_at desc,id);

do $migration$
declare
  src text:=pg_get_functiondef('public.dossier(uuid,jsonb)'::regprocedure);
  allowed text:=$s$op not in ('queue','search')$s$;
  queue text:=$s$(op='queue' and ib.status in ('ready','failed','queued','processing')$s$;
  cards text:=$s$(op='queue' or (op='search' and d.status='accepted')$s$;
  page_size text:=$s$then 5 else 20 end) offset skip_count) i$s$;
begin
  if strpos(src,allowed)=0 or strpos(src,queue)=0 or strpos(src,cards)=0 or strpos(src,page_size)=0 then
    raise exception 'Unexpected dossier version for project messages';
  end if;
  -- Never let a stale "restore" click undo a confirmed financial entry.
  if strpos(src,$s$if op='default' then$s$)=0 then raise exception 'Missing default branch'; end if;
  src:=replace(src,$s$if op='default' then$s$,$s$
  if op='restore_rejected' then
    select * into strict item from public.inbox_items
      where ledger_id=p_ledger and id=(p_request->>'id')::uuid and status='rejected' for update;
    perform public.undo_inbox(item.id);
    return '{"ok":true}';
  end if;
  if op='default' then$s$);
  src:=replace(src,allowed,$s$op not in ('queue','search','messages')$s$);
  src:=replace(src,queue,'(('||queue||$s$)
    or (op='messages'
      and (nullif(p_request->>'item_id','') is null or ib.id=(p_request->>'item_id')::uuid)
      and (nullif(p_request->>'channel','') is null or ib.channel::text=p_request->>'channel')
      and (nullif(p_request->>'day','') is null or
        (ib.received_at >= (nullif(p_request->>'day','')::date::timestamp at time zone 'Asia/Tehran')
         and ib.received_at < ((nullif(p_request->>'day','')::date+1)::timestamp at time zone 'Asia/Tehran')))
      and case coalesce(p_request->>'status','')
        when '' then true
        when 'open' then ib.status in ('ready','failed','processing','queued')
        when 'processing' then ib.status in ('processing','queued')
        else ib.status::text=p_request->>'status' end
      and case coalesce(p_request->>'kind','')
        when '' then true
        when 'unknown' then not exists(select from public.drafts d where d.inbox_item_id=ib.id and
          (ib.status<>'confirmed' or d.status='accepted'))
        else exists(select from public.drafts d where d.inbox_item_id=ib.id
          and (ib.status<>'confirmed' or d.status='accepted')
          and case when d.kind='document' and d.fields->>'category_code'='purchase'
            then 'purchase' else d.kind::text end=p_request->>'kind') end))
  $s$);
  src:=replace(src,cards,$s$(op='queue' or (op='messages' and (i.status<>'confirmed' or d.status='accepted'))
    or (op='search' and d.status='accepted')$s$);
  -- Extra row lets the UI distinguish a full last page from a next page.
  src:=replace(src,page_size,$s$then 5 when op='messages' then 21 else 20 end) offset skip_count) i$s$);
  execute src;
end
$migration$;
