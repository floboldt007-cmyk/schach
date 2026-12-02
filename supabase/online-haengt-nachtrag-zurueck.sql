-- EINSPIELEN nur mit Flo. Rueckweg fuer supabase/online-haengt-nachtrag-schema.sql (02.12.2026).
-- Stellt die Fassung von public.online_haengt aus supabase/online-schema.sql wieder her, zeichengleich (Wache:
-- tests/online-haengt-nachtrag.test.mjs): jede Partie mit Uhr haengt dann wieder erst nach 10 Minuten, auch gewertete.
-- Nur fuer den Notfall, wenn der Nachtrag etwas bricht. Keine Tabelle, keine Daten. Wiederholbar.


-- Haengt die Partie zum Zeitpunkt bezug? MIT Uhr: noch keine 2 Halbzuege (die Uhr laeuft noch nicht) und seit
-- 10 Minuten kein Zug. OHNE Uhr: seit 7 Tagen kein Zug. (letzter_zug_am setzt auch der Beitritt.) bezug ist sonst
-- jetzt; beim Zug ueber die Edge Function die gemessene Ankunftszeit (Etappe 1a).
create or replace function public.online_haengt(p public.partien_online, bezug timestamptz)
returns boolean
language sql
volatile
set search_path = ''
as $$
  select p.status = 'laeuft' and p.letzter_zug_am is not null and (
    (p.bedenkzeit_s is not null and position(' ' in p.zuege) = 0
      and p.letzter_zug_am < coalesce(bezug, pg_catalog.clock_timestamp()) - interval '10 minutes')
    or (p.bedenkzeit_s is null and p.letzter_zug_am < coalesce(bezug, pg_catalog.clock_timestamp()) - interval '7 days'));
$$;

-- Haengt die Partie jetzt? (Aufraeumen, Zeit-Reklamation, Remis, Aufgabe)
create or replace function public.online_haengt(p public.partien_online)
returns boolean
language sql
volatile
set search_path = ''
as $$
  select public.online_haengt(p, pg_catalog.clock_timestamp());
$$;

revoke all on function public.online_haengt(public.partien_online) from anon, authenticated, public;
revoke all on function public.online_haengt(public.partien_online, timestamptz) from anon, authenticated, public;

notify pgrst, 'reload schema';
