create function public.web_intake(p_actor uuid,p_ledger uuid,p_upload uuid,p_text text,p_files jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare ib uuid; mid uuid; f jsonb; pos int := 0; voice boolean := false;
begin
  perform public.require(exists(select from public.memberships ms join public.ledgers l on l.id=ms.ledger_id
    where ms.user_id=p_actor and ms.ledger_id=p_ledger and ms.role='owner' and l.archived_at is null),'owner only');
  perform public.require(jsonb_array_length(p_files)<=10 and (jsonb_array_length(p_files)>0 or nullif(trim(p_text),'') is not null),'bad input');
  insert into public.inbox_items(ledger_id,channel,sender_user_id,source_key,text)
    values(p_ledger,'web',p_actor,'web:'||p_actor||':'||p_ledger||':'||p_upload,nullif(trim(p_text),''))
    on conflict(source_key) do nothing returning id into ib;
  if ib is null then
    return (select id from public.inbox_items where source_key='web:'||p_actor||':'||p_ledger||':'||p_upload);
  end if;
  for f in select * from jsonb_array_elements(p_files) loop
    perform public.require(split_part(f->>'path','/',1)=p_ledger::text,'wrong ledger');
    insert into public.media(ledger_id,kind,channel,sender_user_id,upload_id,storage_path,mime,size_bytes,sha256)
      values(p_ledger,(f->>'kind')::public.media_kind,'web',p_actor,p_upload::text||':'||pos,f->>'path',f->>'mime',(f->>'size')::bigint,f->>'hash') returning id into mid;
    insert into public.inbox_item_media(inbox_item_id,media_id,ord) values(ib,mid,pos);
    voice := voice or f->>'kind'='voice';
    pos := pos+1;
  end loop;
  insert into public.jobs(kind,dedupe_key,payload) values(case when voice then 'transcribe' else 'extract' end,'inbox:'||ib,jsonb_build_object('inbox_item_id',ib));
  return ib;
end $$;
revoke all on function public.web_intake(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.web_intake(uuid,uuid,uuid,text,jsonb) to service_role;
