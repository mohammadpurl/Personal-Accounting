-- The accepted draft is the link to the original message. Undo removes it automatically.
create index dossier_person on public.drafts
  (ledger_id, (case when kind='work_log' then fields->>'crew_person_id' else fields->>'person_id' end))
  where status='accepted';

create function public.dossier(p_ledger uuid, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  op text := p_request->>'action';
  ws uuid;
  project_name text;
  person uuid;
  item public.inbox_items;
  card public.drafts;
  people jsonb;
  entries jsonb;
  changes jsonb := '{}';
  ids uuid[] := '{}';
  idx int := 0;
  revision text;
  skip_count int := greatest(0, (p_request->>'offset')::int);
  code text;
  account_code text;
  account_ref uuid;
  attachments jsonb;
begin
  perform public.require(public.has_role(p_ledger,'{owner}'), 'owner only');
  select workspace_id,name into strict ws,project_name from public.ledgers where id=p_ledger and archived_at is null;
  if op='default' then
    update public.user_identities set default_ledger_id=p_ledger where user_id=auth.uid();
    perform public.require(found,'link bot first');
    return '{"ok":true}';
  end if;
  if op='add' then
    insert into public.people(workspace_id,full_name,kind,role_title)
    values(ws,trim(p_request->>'name'),(p_request->>'kind')::public.person_kind,coalesce(p_request->>'role',''))
    returning id into person;
    return jsonb_build_object('id',person);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name,'role',role_title,'kind',kind) order by full_name,id),'[]')
    into people from public.people where workspace_id=ws and archived_at is null;
  if op='people' then return jsonb_build_object('project',project_name,'people',people); end if;
  if op='manual' then
    select * into strict item from public.inbox_items where id=(p_request->>'id')::uuid and ledger_id=p_ledger
      and status in ('ready','failed') for update;
    perform public.require(not exists(select from public.drafts where inbox_item_id=item.id),'already reviewed');
    insert into public.drafts(inbox_item_id,ledger_id,kind,fields) values(item.id,p_ledger,'daily_note',
      jsonb_build_object('body',coalesce(item.text,'فایل پیوست'),'note_date',(item.received_at at time zone 'Asia/Tehran')::date));
    update public.inbox_items set status='ready' where id=item.id;
    return '{"ok":true}';
  end if;
  if op='report' then
    return jsonb_build_object('project',project_name,'people',people,'work',public.project_work(p_ledger,p_request));
  end if;
  if op='file' then
    return (select to_jsonb(storage_path) from public.media where ledger_id=p_ledger and hidden_at is null and id=(p_request->>'id')::uuid);
  end if;
  if op='history' then
    select id into strict person from public.people where workspace_id=ws and id::text like (p_request->>'person')||'%'
      and (p_request->>'person') ~ '^[a-f0-9-]{8,36}$';
    select coalesce(jsonb_agg(to_jsonb(r)),'[]') into entries from (
      select occurred_on as day, 'transaction' as kind,description,amount_rial::text as amount,id from public.transactions
        where ledger_id=p_ledger and person_id=person and voided_at is null
      union all select occurred_on,'obligation',description,amount_rial::text,id from public.obligations
        where ledger_id=p_ledger and person_id=person and voided_at is null
      union all select due_date,'cheque',direction::text||' / '||status::text,amount_rial::text,id from public.cheques
        where ledger_id=p_ledger and person_id=person and voided_at is null
      order by day desc,id limit 20 offset skip_count
    ) r;
  elsif op in ('confirm','reject') then
    select * into strict item from public.inbox_items where ledger_id=p_ledger and status='ready'
      and id::text like (p_request->>'id')||'%' and (p_request->>'id') ~ '^[a-f0-9-]{8,36}$' for update;
    select md5(coalesce(jsonb_agg(to_jsonb(d) order by d.ord,d.id),'[]')::text) into revision from public.drafts d
      where d.inbox_item_id=item.id and d.status='pending';
    perform public.require(coalesce(left(revision,12)=p_request->>'revision',false),'review again');
    if op='reject' then perform public.reject_inbox(item.id); return '{"ok":true}'; end if;
    for card in select * from public.drafts where inbox_item_id=item.id and status='pending' order by ord,id loop
      code := p_request->'people'->>idx;
      idx := idx+1;
      if code='skip' then continue; end if;
      account_code := split_part(code,':',2);
      code := split_part(code,':',1);
      select id into strict person from public.people where workspace_id=ws and archived_at is null
        and code ~ '^[a-f0-9-]{8,36}$' and id::text like code||'%';
      ids := array_append(ids,card.id);
      perform public.require(jsonb_typeof(coalesce(p_request->'edits'->card.id::text,'{}'))='object','bad edits');
      if nullif(p_request->'edits'->card.id::text->>'quantity','') is not null then
        perform public.require(p_request->'edits'->card.id::text->>'quantity' ~ '^-?[0-9]{1,12}([.][0-9]{1,3})?$'
          and nullif(trim(p_request->'edits'->card.id::text->>'material'),'') is not null
          and nullif(trim(p_request->'edits'->card.id::text->>'measure'),'') is not null,'incomplete stock entry');
      end if;
      changes := changes || jsonb_build_object(card.id,
        (coalesce(p_request->'edits'->card.id::text,'{}') - 'media_ids' - 'attachments') ||
        jsonb_build_object(case when card.kind='work_log' then 'crew_person_id' else 'person_id' end,person));
      attachments:=p_request->'files'->card.id::text;
      if attachments is not null then
        perform public.require(jsonb_typeof(attachments)='array' and not exists(
          select from jsonb_array_elements_text(attachments) x(mid) where not exists(
            select from public.inbox_item_media im join public.media m on m.id=im.media_id
              where im.inbox_item_id=item.id and m.ledger_id=p_ledger and m.id=x.mid::uuid and m.hidden_at is null)
        ),'invalid attachment');
        changes:=jsonb_set(changes,array[card.id::text,'attachments'],attachments);
        if card.kind='document' then
          changes:=jsonb_set(changes,array[card.id::text,'media_ids'],coalesce((
            select jsonb_agg(m.id order by im.ord) from public.inbox_item_media im join public.media m on m.id=im.media_id
            where im.inbox_item_id=item.id and attachments ? m.id::text and m.kind in ('image','document')
          ),'[]'));
        end if;
      end if;
      if account_code<>'' then
        perform public.require(card.kind in ('payment','receipt','work_log','cheque'),'unexpected account');
        select a.id into strict account_ref from public.accounts a join public.ledgers l on l.id=a.ledger_id
          where l.workspace_id=ws and a.archived_at is null and public.can_use_account(a.id,p_ledger)
            and account_code ~ '^[a-f0-9-]{8,36}$' and a.id::text like account_code||'%';
        changes := jsonb_set(changes,array[card.id::text,'account_id'],to_jsonb(account_ref));
      end if;
    end loop;
    perform public.require(cardinality(ids)>0 and jsonb_array_length(p_request->'people')=idx,'choose people');
    perform public.confirm_inbox(item.id,ids,changes);
    -- The legacy workflow links the full message. Restrict only the rows just created.
    delete from public.media_links ml using public.drafts d, lateral jsonb_array_elements(d.result->'created') c
      where d.id=any(ids) and d.fields ? 'attachments' and ml.target_id=(c->>'id')::uuid
        and ml.target_table=c->>'table' and not (d.fields->'attachments' ? ml.media_id::text);
    return '{"ok":true}';
  elsif op not in ('queue','search') then raise exception 'bad action'; end if;
  return jsonb_build_object('people',people,'project',project_name,'entries',coalesce(entries,'[]'),
    'accounts',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',l.name||' • '||a.name)),'[]')
      from public.accounts a join public.ledgers l on l.id=a.ledger_id
      where l.workspace_id=ws and a.archived_at is null and public.can_use_account(a.id,p_ledger)),
    'stages',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name)),'[]') from public.stages s where ledger_id=p_ledger),
    'items',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'text',i.text,'date',i.received_at,'channel',i.channel,
      'status',i.status,'revision',left(md5(cards.value::text),12),'cards',cards.value,
      'files',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'kind',m.kind,'caption',m.caption,'transcript',m.transcript,'ocr',m.ocr_text,
        'duplicate',exists(select from public.media old where old.ledger_id=p_ledger and old.sha256=m.sha256 and old.received_at<m.received_at)) order by im.ord),'[]')
         from public.inbox_item_media im join public.media m on m.id=im.media_id where im.inbox_item_id=i.id and m.ledger_id=p_ledger and m.hidden_at is null
           and (op<>'history' or exists(select from jsonb_array_elements(cards.value) c where
             not (c->'fields' ? 'attachments') or c->'fields'->'attachments' ? m.id::text)))
      ) order by i.received_at desc,i.id),'[]')
      from (select ib.* from public.inbox_items ib where ib.ledger_id=p_ledger and
        ((op='search' and ib.status='confirmed' and (
          position(lower(p_request->>'q') in lower(ib.text))>0 or
          exists(select from public.drafts sd where sd.inbox_item_id=ib.id and sd.status='accepted'
            and position(lower(p_request->>'q') in lower(sd.fields::text))>0) or
          exists(select from public.inbox_item_media si join public.media sm on sm.id=si.media_id
            where si.inbox_item_id=ib.id and sm.hidden_at is null and position(lower(p_request->>'q') in lower(concat_ws(' ',sm.transcript,sm.caption,sm.ocr_text)))>0)))
         or (op='queue' and ib.status in ('ready','failed','queued','processing')) or
         (op='history' and ib.status='confirmed' and exists(select from public.drafts d where d.inbox_item_id=ib.id
          and d.status='accepted' and (case when d.kind='work_log' then d.fields->>'crew_person_id' else d.fields->>'person_id' end)=person::text)))
        order by ib.received_at desc,ib.id limit 20 offset skip_count) i
      cross join lateral (select coalesce(jsonb_agg(to_jsonb(d) order by d.ord,d.id),'[]') as value from public.drafts d
        where d.inbox_item_id=i.id and (op='queue' or (op='search' and d.status='accepted') or (d.status='accepted' and
          (case when d.kind='work_log' then d.fields->>'crew_person_id' else d.fields->>'person_id' end)=person::text))) cards));
end $$;
revoke all on function public.dossier(uuid,jsonb) from public,anon;
grant execute on function public.dossier(uuid,jsonb) to authenticated;

-- Only the signed bot gateway can supply a messenger identity.
create function public.bot_dossier(p_channel public.channel,p_external_user text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor uuid; led uuid;
begin
  select user_id into strict actor from public.user_identities where channel=p_channel and external_user_id=p_external_user;
  led := public.sender_ledger(p_channel,p_external_user);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  return public.dossier(led,p_request);
end $$;
revoke all on function public.bot_dossier(public.channel,text,jsonb) from public,anon,authenticated;
grant execute on function public.bot_dossier(public.channel,text,jsonb) to service_role;
