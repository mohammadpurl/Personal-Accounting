-- Keep only message IDs after consumption, so polling retries cannot reopen a topic.
create table public.telegram_parts(
  binding uuid references public.personal_bots(revision) on delete cascade on update cascade,
  message bigint not null,
  version uuid not null default gen_random_uuid(),
  part jsonb,
  primary key(binding,message)
);
alter table public.telegram_parts enable row level security;
revoke all on public.telegram_parts from public,anon,authenticated,service_role;
create index telegram_open_parts on public.telegram_parts(binding,message) where part is not null;

create function public.telegram_topic(p_revision uuid,p_chat text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  b public.personal_bots;
  op text:=p_request->>'action';
  token uuid;
  n int;
  parts jsonb;
  files jsonb;
  body text;
  result jsonb;
  project text;
begin
  select pb.* into strict b from public.personal_bots pb
    join public.memberships ms on ms.user_id=pb.user_id and ms.ledger_id=pb.ledger_id
    join public.ledgers l on l.id=ms.ledger_id
    where pb.revision=p_revision and pb.chat_id=p_chat and ms.role='owner' and l.archived_at is null
    for update of pb;
  if op='reject' then
    perform set_config('request.jwt.claim.sub',b.user_id::text,true);
    return public.edit_proposal(b.ledger_id,p_request);
  end if;
  select name into project from public.ledgers where id=b.ledger_id;
  select version into token from public.telegram_parts where binding=p_revision and part is not null
    order by message desc limit 1;
  if op='append' then
    perform public.require(p_request->>'message' ~ '^[1-9][0-9]{0,17}$'
      and jsonb_typeof(p_request->'files')='array'
      and (jsonb_array_length(p_request->'files')>0 or nullif(trim(p_request->>'text'),'') is not null),'bad part');
    insert into public.telegram_parts(binding,message,part)
      values(p_revision,(p_request->>'message')::bigint,p_request)
      on conflict do nothing;
    if not found and not exists(select from public.telegram_parts where binding=p_revision
      and message=(p_request->>'message')::bigint and part is not null) then
      return '{"closed":true}';
    end if;
  elsif op<>'status' then
    if token is null or token::text is distinct from p_request->>'version' then return '{"stale":true}'; end if;
    if op='cancel' then
      update public.telegram_parts set part=null where binding=p_revision and part is not null;
      return '{"cancelled":true}';
    elsif op='undo' then
      update public.telegram_parts set part=null where binding=p_revision and version=token;
      update public.telegram_parts set version=gen_random_uuid() where binding=p_revision and part is not null;
    else
      perform public.require(op in ('finish','more','discard'),'bad action');
    end if;
  end if;
  select count(*),jsonb_agg(part order by message),(array_agg(version order by message desc))[1],
    string_agg(nullif(part->>'text',''),E'\n' order by message)
    into n,parts,token,body from public.telegram_parts where binding=p_revision and part is not null;
  if n=0 then return '{"count":0}'; end if;
  select coalesce(jsonb_agg(f order by i,j),'[]') into files from
    jsonb_array_elements(parts) with ordinality as p(v,i),
    jsonb_array_elements(p.v->'files') with ordinality as a(f,j);
  perform public.require(n<=20 and coalesce(length(body),0)<=8000 and jsonb_array_length(files)<=10
    and (select coalesce(sum((f->>'size')::bigint),0) from jsonb_array_elements(files) f
      where f->>'kind'<>'voice')<=31457280,'topic limit');
  if op='finish' then
    result:=public.personal_bot_action(p_revision,p_chat,jsonb_build_object('action','intake',
      'message',parts->0->>'message','sentAt',parts->0->>'sentAt','files',files,'text',coalesce(body,'')));
    perform public.require(result ? 'id','already submitted');
    update public.telegram_parts set part=null where binding=p_revision and part is not null;
    return jsonb_build_object('submitted',true,'id',result->>'id');
  end if;
  return jsonb_build_object('version',token,'count',n,'project',project,'files',jsonb_array_length(files));
end $$;
revoke all on function public.telegram_topic(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.telegram_topic(uuid,text,jsonb) to service_role;
