-- Keep "day" compatible with single-day clients. Include the entire final
-- Tehran calendar day, including sub-second timestamps, before pagination.
do $migration$
declare
  src text:=pg_get_functiondef('public.dossier(uuid,jsonb)'::regprocedure);
  bound text:=$s$ib.received_at < ((nullif(p_request->>'day','')::date+1)::timestamp at time zone 'Asia/Tehran')$s$;
  marker text:=$s$if op='restore_rejected' then$s$;
begin
  if strpos(src,bound)=0 or strpos(src,marker)=0 then
    raise exception 'Unexpected dossier version for message ranges';
  end if;
  src:=replace(src,marker,$s$if op='messages' and nullif(p_request->>'end_day','') is not null then
    perform public.require(nullif(p_request->>'day','') is not null and
      nullif(p_request->>'day','')::date <= (p_request->>'end_day')::date, 'invalid message date range');
  end if;
  $s$||marker);
  execute replace(src,bound,$s$ib.received_at < ((coalesce(nullif(p_request->>'end_day',''),
    nullif(p_request->>'day',''))::date+1)::timestamp at time zone 'Asia/Tehran')$s$);
end
$migration$;
