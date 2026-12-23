-- Run as the database owner after creating the accounting_worker_key Vault secret.
-- A timestamped signature keeps credentials out of cron.job and the HTTP queue.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
do $$
begin
  if not exists (select from vault.secrets where name='accounting_worker_key') then
    raise exception 'Missing accounting_worker_key in Vault';
  end if;
end $$;
select cron.schedule('accounting-worker','15 seconds',$job$
  with tick as (select floor(extract(epoch from now()))::bigint::text as ts)
  select net.http_post(
    url:='https://personal-accounting-eight.vercel.app/api/worker',
    headers:=jsonb_build_object('Content-Type','application/json','x-worker-time',ts,
      'x-worker-signature',encode(extensions.hmac(ts,decrypted_secret,'sha256'),'hex')),
    body:='{}'::jsonb,timeout_milliseconds:=150000
  ) from tick,vault.decrypted_secrets where name='accounting_worker_key';
$job$);
