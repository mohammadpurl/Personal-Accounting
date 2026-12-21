-- Preserve the current dossier lock, revision check, attachment validation and grants.
do $migration$
declare
  src text := pg_get_functiondef('public.dossier(uuid,jsonb)'::regprocedure);
  lookup text := $lookup$select id into strict person from public.people where workspace_id=ws and archived_at is null
        and code ~ '^[a-f0-9-]{8,36}$' and id::text like code||'%';$lookup$;
begin
  src := replace(src,chr(13),'');
  if strpos(src,lookup)=0 then raise exception 'unexpected dossier version'; end if;
  execute replace(src,lookup,$branch$if code='project' and account_code='' and card.kind in ('daily_note','document','stage_progress','transfer') then
        person := null;
      else
        $branch$ || lookup || '
      end if;');
end
$migration$;
