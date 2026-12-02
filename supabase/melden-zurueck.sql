-- Rueckweg zu supabase/melden-schema.sql (T-012 Teil B, R34, 01.12.2026). Einspielen nur Flo. Wiederholbar.
-- Danach gibt es melde_stand nicht mehr, die App zeigt keinen Melde-Knopf, alles ist wie vor dem Einspielen.
--
-- WICHTIG: Die Tabelle public.meldungen bleibt MIT ALLEN MELDUNGEN stehen (MIGRATION GATE M3: kein Datenverlust ohne
-- Entscheidung). Ohne Funktionen und ohne Tabellenrechte kann niemand ueber die App etwas lesen oder anlegen.
-- melden-schema.sql laesst sich danach wieder einspielen und findet die alten Meldungen vor.
-- Ob die Meldungen ebenfalls geloescht werden, entscheidet Flo, nie ein Skript und nie Claude. Achtung: ohne
-- Aufraeum-Lauf (der Cron-Job ist danach weg) bleiben sie sonst ueber die Speicherdauer von 6 Monaten hinaus liegen.
-- Entscheidet Flo sich fuers Loeschen, danach von Hand im SQL Editor:
--   drop table if exists public.meldungen;

do $cron$
begin
  -- cron.job nur ueber execute ansprechen: ohne pg_cron gibt es die Tabelle nicht, und plpgsql plant den Ausdruck
  -- als Ganzes
  if pg_catalog.to_regnamespace('cron') is not null then
    execute $sql$select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'meldungen-aufraeumen'$sql$;
  end if;
end;
$cron$;

drop function if exists public.melde_spieler(text, text, text, uuid);
drop function if exists public.melde_stand();
drop function if exists public.meldungen_aufraeumen();
drop function if exists public.melden_tag();
drop function if exists public.melden_konstanten();
