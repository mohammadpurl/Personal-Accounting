-- Service-only storage. No ciphertext, chat identifier or pairing hash is visible through a user's session.
create table public.personal_bots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  bot_id text not null unique check (bot_id ~ '^[0-9]+$'),
  username text not null,
  revision uuid not null unique,
  credential text not null,
  pairing_hash text,
  chat_id text check (chat_id ~ '^[1-9][0-9]*$'),
  updated_at timestamptz not null default now(),
  next_update bigint not null default 0,
  check ((chat_id is null) <> (pairing_hash is null))
);
alter table public.personal_bots enable row level security;
revoke all on public.personal_bots from public, anon, authenticated;
grant select, insert, update, delete on public.personal_bots to service_role;

create function public.personal_bot_guard() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  perform public.require(exists(
    select from public.memberships m join public.ledgers l on m.ledger_id=l.id
    where m.user_id=new.user_id and m.ledger_id=new.ledger_id and m.role='owner'
      and l.kind='project' and l.archived_at is null
  ),'project owner only');
  if tg_op='INSERT' or old.revision<>new.revision then
    new.updated_at:=now();
    new.next_update:=0;
    new.chat_id:=null;
  end if;
  return new;
end $$;
create trigger personal_bot_guard before insert or update on public.personal_bots
for each row execute function public.personal_bot_guard();

-- A fresh revision on every token or project change invalidates in-flight updates and old deep links.
create function public.personal_bot_action(p_revision uuid,p_chat text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  b public.personal_bots;
  op text:=p_request->>'action';
  ib uuid;
  mid uuid;
  f jsonb;
  pos int:=0;
  voice boolean:=false;
  source text;
begin
  select pb.* into strict b from public.personal_bots pb
    join public.memberships m on m.ledger_id=pb.ledger_id and m.user_id=pb.user_id
    join public.ledgers l on l.id=pb.ledger_id
    where pb.revision=p_revision and m.role='owner' and l.archived_at is null
    for update of pb;
  if op='pair' then
    perform public.require(b.chat_id is null and b.pairing_hash=p_request->>'hash'
        and b.updated_at>now()-interval '10 minutes' and p_chat ~ '^[1-9][0-9]*$', 'expired or invalid pairing');
    update public.personal_bots set chat_id=p_chat,pairing_hash=null where revision=p_revision;
    return '{"ok":true}';
  end if;
  perform public.require(b.chat_id=p_chat,'not paired');
  if op='intake' then
    perform public.require((p_request->>'message') ~ '^[0-9]{1,20}$' and
      jsonb_array_length(p_request->'files')<=10 and
      (jsonb_array_length(p_request->'files')>0 or nullif(trim(p_request->>'text'),'') is not null),'bad message');
    source:='private-telegram:'||b.bot_id||':'||p_chat||':'||(p_request->>'message');
    -- chat_id stays null: the shared Telegram bot must never receive notifications from personal bots.
    insert into public.inbox_items(ledger_id,channel,sender_user_id,source_key,text,received_at)
      values(b.ledger_id,'telegram',b.user_id,source,nullif(trim(p_request->>'text'),''),
        coalesce((p_request->>'sentAt')::timestamptz,now()))
      on conflict(source_key) do nothing returning id into ib;
    if ib is null then return '{"duplicate":true}'; end if;
    for f in select * from jsonb_array_elements(p_request->'files') loop
      perform public.require(f->>'path' like b.ledger_id::text||'/inbox/'||p_revision::text||'-%','wrong ledger');
      insert into public.media(ledger_id,kind,channel,sender_user_id,external_chat_id,external_message_id,storage_path,mime,size_bytes,sha256,caption,duration_ms)
        values(b.ledger_id,(f->>'kind')::public.media_kind,'telegram',b.user_id,'private:'||b.bot_id||':'||p_chat,
               (p_request->>'message')||':'||pos,f->>'path',f->>'mime',(f->>'size')::bigint,f->>'hash',f->>'caption',(f->>'durationMs')::integer)
        returning id into mid;
      insert into public.inbox_item_media(inbox_item_id,media_id,ord) values(ib,mid,pos);
      voice:=voice or f->>'kind'='voice';
      pos:=pos+1;
    end loop;
    insert into public.jobs(kind,dedupe_key,payload)
      values(case when voice then 'transcribe' else 'extract' end,'inbox:'||ib,jsonb_build_object('inbox_item_id',ib));
    return jsonb_build_object('id',ib);
  end if;
  perform public.require(op in ('file','people','queue','report','history','search','confirm','reject'),'invalid action');
  perform set_config('request.jwt.claim.sub',b.user_id::text,true);
  return public.dossier(b.ledger_id,p_request);
end $$;
revoke all on function public.personal_bot_guard(),public.personal_bot_action(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.personal_bot_action(uuid,text,jsonb) to service_role;
