-- Receive WhatsApp only after the signed-in owner enables their own verified phone.
create function public.whatsapp_access(p_ledger uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path=public as $$
declare number text;
begin
  perform public.require(public.has_role(p_ledger,'{owner}'),'owner only');
  delete from public.user_identities where channel='whatsapp' and user_id=auth.uid();
  if p_enabled then
    select phone into strict number from public.profiles where id=auth.uid() and phone is not null;
    insert into public.user_identities(user_id,channel,external_user_id,phone,default_ledger_id)
      values(auth.uid(),'whatsapp',substr(number,2),number,p_ledger);
  end if;
end $$;
grant execute on function public.whatsapp_access(uuid,boolean) to authenticated;

create function public.unlink_changed_phone() returns trigger language plpgsql security definer set search_path=public as $$
begin
  delete from public.user_identities where user_id=old.id and phone is distinct from new.phone;
  return new;
end $$;
create trigger clear_old_links after update of phone on public.profiles for each row
when (old.phone is distinct from new.phone) execute function public.unlink_changed_phone();

-- Never post extracted financial information back into a shared Telegram chat.
create function public.private_notifications() returns trigger language plpgsql set search_path=public as $$
begin
  if new.channel='telegram' and new.chat_id like '-%' then new.chat_id:=null; end if;
  return new;
end $$;
create trigger private_notifications before insert on public.inbox_items for each row execute function public.private_notifications();
