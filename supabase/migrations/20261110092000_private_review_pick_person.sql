-- Telegram parity with the site's review sheet: when a slip's payee is not in «اشخاص» the private bot offers buttons —
-- an existing person, or «شخص جدید» with the name read from the slip. The original private_review stays untouched as
-- private_review_core; this wrapper adds the action «person» (request: id, revision, and either person_id or create=true).
alter function public.private_review(uuid, text, jsonb) rename to private_review_core;
revoke all on function public.private_review_core(uuid, text, jsonb) from public, anon, authenticated, service_role;

create function public.private_review(p_revision uuid, p_chat text, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b public.personal_bots;
  i public.inbox_items;
  d public.drafts;
  v text;
  ws uuid;
  nm text;
  pid uuid;
begin
  if p_request->>'action' = 'person' then
    select pb.* into strict b from public.personal_bots pb
      join public.memberships m on m.user_id = pb.user_id and m.ledger_id = pb.ledger_id
      join public.ledgers l on l.id = pb.ledger_id
      where pb.revision = p_revision and pb.chat_id = p_chat and m.role = 'owner' and l.archived_at is null for update of pb;
    perform set_config('request.jwt.claim.sub', b.user_id::text, true);
    select ib.* into strict i from public.private_reviews pr join public.inbox_items ib on ib.id = pr.item_id
      where pr.item_id = (p_request->>'id')::uuid and pr.binding = p_revision and ib.ledger_id = b.ledger_id
        and ib.sender_user_id = b.user_id for update of ib;
    select left(md5(coalesce(jsonb_agg(to_jsonb(x) order by x.ord, x.id), '[]')::text), 12) into v
      from public.drafts x where x.inbox_item_id = i.id and x.status = 'pending';
    perform public.require(i.status = 'ready' and v = p_request->>'revision', 'review again');
    select * into strict d from public.drafts where inbox_item_id = i.id and status = 'pending';
    perform public.require(d.kind in ('payment', 'receipt', 'cheque'), 'person not needed');
    select workspace_id into ws from public.ledgers where id = b.ledger_id;
    if coalesce((p_request->>'create')::boolean, false) then
      nm := trim(coalesce(d.fields->>'new_person_name', ''));
      perform public.require(nm <> '', 'no name to add');
      select id into pid from public.people where workspace_id = ws and archived_at is null and lower(full_name) = lower(nm) limit 1;
      if pid is null then
        insert into public.people (workspace_id, kind, full_name) values (ws, 'other', nm) returning id into pid;
      end if;
    else
      select p.id into strict pid from public.people p
        where p.workspace_id = ws and p.archived_at is null and p.id = (p_request->>'person_id')::uuid;
    end if;
    update public.drafts set fields = (fields - 'new_person_name') || jsonb_build_object('person_id', pid::text),
      guess_reason = guess_reason - 'person_id' where id = d.id;
    select left(md5(coalesce(jsonb_agg(to_jsonb(x) order by x.ord, x.id), '[]')::text), 12) into v
      from public.drafts x where x.inbox_item_id = i.id and x.status = 'pending';
    return public.private_review_core(p_revision, p_chat, jsonb_build_object('action', 'view', 'id', i.id, 'revision', v));
  end if;
  return public.private_review_core(p_revision, p_chat, p_request);
end $$;
revoke all on function public.private_review(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.private_review(uuid, text, jsonb) to service_role;
