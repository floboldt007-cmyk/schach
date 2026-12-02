-- VORSCHLAG (02.12.2026, C12), NOCH NICHT EINGESPIELT: zwei Korrekturen an gegner-effekte-schema.sql.
-- 1. Die sechs Shop-Figurensaetze fehlten in der festen Liste. 2. Eine unbekannte Kennung brach die ganze Meldung ab
--    (EFFEKTE_WAHL): der Gegner sah weiter die alte Wahl, auch Zug-Animation und Finisher kamen nicht an. Jetzt wird nur das
--    unbekannte Feld null (= Standard). Was der Gegner sieht, entscheidet weiter allein effekte_besitzt (unveraendert).
-- Ersetzt nur effekte_liste und effekte_waehle; Tabelle, Zeilen, effekte_von und effekte_der_partie bleiben.
-- Einspielen (Flo, nie Claude): nach gegner-effekte-schema.sql im SQL Editor, danach  notify pgrst, 'reload schema';
-- Achtung: wer gegner-effekte-schema.sql spaeter erneut einspielt, nimmt das zurueck; dann diese Datei noch einmal.
-- Rueckweg: gegner-effekte-liste-zurueck.sql (nicht gegner-effekte-zurueck.sql, das loescht die Tabelle). Wiederholbar.
-- Tests: tests/server-gegner-effekte.test.mjs, supabase/gegner-effekte-rls-test.sql (im SQL Editor, rollt zurueck).
begin;
create or replace function public.effekte_liste(art text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case art
    when 'figuren' then array['cburnett', 'blaupause', 'goldelfenbein', 'drachen', 'zombies', 'geister', 'lavagolem', 'piraten',
      'aegypten', 'wikinger', 'dinos', 'feuer', 'stein', 'halloween', 'weihnachten', 'ostern', 'weltraum', 'roboter',
      'naschwerk', 'moosgeister', 'tiefsee', 'elfenbein', 'holz', 'marmor', 'gold', 'glas', 'neon', 'frost', 'kuerbis',
      'pixel', 'geo', 'lampion', 'sternwarte', 'uhrwerk', 'kristall', 'origami', 'rubinkrone']
    when 'zug' then array['aus', 'wellenring', 'funkenspur', 'blattwirbel', 'pixelstaub']
    when 'finisher' then array['aus', 'krone', 'welle', 'koenig', 'kronensturz', 'blitzschlag', 'goldregen', 'schockwelle',
      'signatur']
    else array[]::text[]
  end;
$$;

-- Eine unbekannte Kennung wird NUR in ihrem Feld null (Standard), die anderen beiden Felder bleiben gemeldet
create or replace function public.effekte_waehle(figuren text, zug text, finisher text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  f text := case when effekte_waehle.figuren = any(public.effekte_liste('figuren')) then effekte_waehle.figuren end;
  z text := case when effekte_waehle.zug = any(public.effekte_liste('zug')) then effekte_waehle.zug end;
  s text := case when effekte_waehle.finisher = any(public.effekte_liste('finisher')) then effekte_waehle.finisher end;
begin
  if uid is null then
    raise exception 'EFFEKTE_ANMELDUNG';
  end if;
  insert into public.karte_effekte as k (user_id, figuren, zug, finisher)
  values (uid, f, z, s)
  on conflict (user_id) do update set figuren = excluded.figuren, zug = excluded.zug, finisher = excluded.finisher,
    aktualisiert_am = now();
  return true;
end;
$$;
revoke all on function public.effekte_liste(text) from public, anon, authenticated;
revoke all on function public.effekte_waehle(text, text, text) from public, anon, authenticated;
grant execute on function public.effekte_waehle(text, text, text) to authenticated;
commit;
