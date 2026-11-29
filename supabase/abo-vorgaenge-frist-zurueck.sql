-- Rueckweg zu abo-vorgaenge-frist-schema.sql. Loescht keine Nachweise: Es entfernt nur Zeitplan, Ausloeser und die
-- Aufraeum-Funktion. Danach bleiben die Nachweise ohne Frist stehen, dann muss die Datenschutzerklaerung
-- (#kuendigen-daten) angepasst werden.
do $cron$
declare
  da boolean := false;
begin
  if pg_catalog.to_regclass('cron.job') is not null then
    execute $sql$select exists (select 1 from cron.job where jobname = 'abo-vorgaenge-alte-loeschen')$sql$ into da;
    if da then
      execute $sql$select cron.unschedule('abo-vorgaenge-alte-loeschen')$sql$;
    end if;
  end if;
end;
$cron$;
drop trigger if exists abo_vorgaenge_frist on public.abo_vorgaenge;
drop function if exists public.abo_vorgaenge_frist_ausloeser();
drop function if exists public.abo_vorgaenge_alte_loeschen();
