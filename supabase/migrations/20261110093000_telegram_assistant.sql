-- A token names exactly one step, not just a chat. Rotate on each answer so a
-- delayed Telegram callback or a reply to a previous question cannot overwrite it.
alter table public.private_reviews
  add column guide_token uuid unique not null default gen_random_uuid(),
  add column guide_answers jsonb not null default '{}';

create function public.telegram_assistant(p_revision uuid,p_chat text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  b public.personal_bots;
  r public.private_reviews;
  i public.inbox_items;
  op text:=p_request->>'action';
  info jsonb;
  n integer;
  draft uuid;
  v text;
  files jsonb;
  review jsonb;
  answers jsonb:=p_request->'answers';
begin
  select pb.* into strict b from public.personal_bots pb
    join public.memberships m on m.user_id=pb.user_id and m.ledger_id=pb.ledger_id
    join public.ledgers l on l.id=pb.ledger_id
    where pb.revision=p_revision and pb.chat_id=p_chat and m.role='owner'
      and l.archived_at is null for update of pb;
  perform set_config('request.jwt.claim.sub',b.user_id::text,true);
  select * into strict r from public.private_reviews
    where binding=p_revision and (case when op='resume'
      then item_id=(p_request->>'id')::uuid else guide_token=(p_request->>'token')::uuid end);
  select * into strict i from public.inbox_items where id=r.item_id and sender_user_id=b.user_id
    and ledger_id=b.ledger_id and status in ('ready','failed') for update;
  perform public.require(not exists(select from public.drafts where inbox_item_id=i.id),'already reviewed');
  if op='answer' then
    perform public.require(jsonb_typeof(answers)='object' and octet_length(answers::text)<=32000,'bad answers');
    update public.private_reviews set guide_token=gen_random_uuid(),guide_answers=answers
      where item_id=i.id returning * into r;
  elsif op in ('save','confirm') then
    -- No partial draft or posting survives a validation error.
    draft:=public.manual_draft(b.ledger_id,i.id,(r.guide_answers->>'kind')::public.draft_kind);
    select left(md5(jsonb_agg(to_jsonb(x) order by x.ord,x.id)::text),12) into v
      from public.drafts x where x.inbox_item_id=i.id and x.status='pending';
    select coalesce(jsonb_agg(m.id order by im.ord),'[]') into files
      from public.inbox_item_media im join public.media m on m.id=im.media_id
      where im.inbox_item_id=i.id and m.ledger_id=b.ledger_id and m.hidden_at is null;
    review:=jsonb_build_object('action','save','id',i.id,'revision',v,
      'people',jsonb_build_array(coalesce(r.guide_answers->>'person','project')),
      'edits',jsonb_build_object(draft,r.guide_answers->'fields'),
      'files',jsonb_build_object(draft,files));
    perform public.edit_proposal(b.ledger_id,review);
    if op='confirm' then
      select left(md5(jsonb_agg(to_jsonb(x) order by x.ord,x.id)::text),12) into v
        from public.drafts x where x.inbox_item_id=i.id and x.status='pending';
      perform public.dossier(b.ledger_id,jsonb_build_object('action','confirm','id',i.id,
        'revision',v,'people',review->'people','files',review->'files'));
    end if;
    update public.private_reviews set guide_token=gen_random_uuid(),guide_answers='{}',delivered=true where item_id=i.id;
    return '{"ok":true}';
  else
    perform public.require(op in ('read','resume'),'unknown operation');
  end if;
  select count(*) into n from public.inbox_items x where x.ledger_id=b.ledger_id
    and x.status in ('ready','failed','queued','processing') and
    (x.received_at>i.received_at or (x.received_at=i.received_at and x.id<i.id));
  info:=public.dossier(b.ledger_id,jsonb_build_object('action','queue','offset',n));
  perform public.require(info->'items'->0->>'id'=i.id::text,'item changed');
  return jsonb_build_object('token',r.guide_token,'answers',r.guide_answers,'message',r.message_id,
    'day',(i.received_at at time zone 'Asia/Tehran')::date,'project',info->'project',
    'people',info->'people','accounts',info->'accounts','item',info->'items'->0,
    'banks',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'bank',a.bank_name,
      'number',coalesce(a.account_number,a.card_number,a.iban),'owner',a.holder_person_id,'ownership',a.ownership)),'[]')
      from public.accounts a where a.ledger_id=b.ledger_id and a.archived_at is null and a.kind='bank'
      and a.ownership in ('own','person')));
end $$;
revoke all on function public.telegram_assistant(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.telegram_assistant(uuid,text,jsonb) to service_role;

-- The owner may finish or discard the message from the web while a Telegram
-- prompt is still open. Drop provisional answers (including bank details).
create function public.clear_telegram_guide() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  update public.private_reviews set guide_answers='{}',guide_token=gen_random_uuid()
    where item_id=new.id and guide_answers<>'{}';
  return new;
end $$;
revoke all on function public.clear_telegram_guide() from public,anon,authenticated;
create trigger clear_telegram_guide after update of status on public.inbox_items
  for each row when(new.status in ('confirmed','rejected') and new.channel='telegram')
  execute function public.clear_telegram_guide();
