-- EINSPIELEN nur mit Flo. Nachtrag fuer public.online_haengt (02.12.2026).
-- Anlass: Die Fassungs-Probe (werkzeuge/fassungs-probe.mjs) fand live die Fassung von online_haengt aus online-schema.sql
-- (online-schema.sql wurde nach zwei-ligen-schema.sql noch einmal eingespielt). Damit hingen gewertete Partien erst nach
-- 10 Minuten statt nach ranked_haengt_s (30 s), zwei-ligen-rls-test.sql Abschnitt 14 schlaegt fehl.
-- Diese Datei bringt NUR die beiden online_haengt-Funktionen aus supabase/zwei-ligen-schema.sql zurueck, zeichengleich
-- (Wache: tests/online-haengt-nachtrag.test.mjs), samt ihrer revoke-Zeilen. Keine Tabelle, keine Daten, keine anderen
-- Funktionen; zwei-ligen-schema.sql muss dafuer NICHT erneut laufen (das wuerde neuere Fassungen zuruecksetzen).
-- Danach: notify pgrst, 'reload schema'; und die Fassungs-Probe erneut fahren (online_haengt muss GLEICH sein).
-- Rueckweg: supabase/online-haengt-nachtrag-zurueck.sql. Wiederholbar.

create or replace function public.online_haengt(p public.partien_online, bezug timestamptz)
returns boolean
language sql
volatile
set search_path = ''
as $$
  select p.status = 'laeuft' and p.letzter_zug_am is not null and (
    (p.bedenkzeit_s is not null and position(' ' in p.zuege) = 0
      and p.letzter_zug_am < coalesce(bezug, pg_catalog.clock_timestamp())
        - case when p.gewertet then make_interval(secs => coalesce((public.kronen_konstanten() ->> 'ranked_haengt_s')::integer, 600))
               else interval '10 minutes' end)
    or (p.bedenkzeit_s is null and p.letzter_zug_am < coalesce(bezug, pg_catalog.clock_timestamp()) - interval '7 days'));
$$;

-- Die Fassung mit einem Argument leitet nur weiter. Live stand am 11.11.2026 noch eine aeltere Fassung mit eigener
-- 10-Minuten-Regel (vor online-schema.sql eingespielt); ohne diese Zeilen galt ranked_haengt_s dort nicht (RLS-Test 14).
create or replace function public.online_haengt(p public.partien_online)
returns boolean
language sql
volatile
set search_path = ''
as $$
  select public.online_haengt(p, pg_catalog.clock_timestamp());
$$;

revoke all on function public.online_haengt(public.partien_online, timestamptz) from public, anon, authenticated;
revoke all on function public.online_haengt(public.partien_online) from public, anon, authenticated;

notify pgrst, 'reload schema';
