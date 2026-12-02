-- Strittig nur mit Beleg (R33, 29.11.2026, Codex-Pruefung Befund 2). NOCH NICHT EINGESPIELT, einspielen nur Flo.
-- Voraussetzung: online-schema.sql und kronen-schema.sql (Spalte partien_online.gewertet). Wiederholbar.
-- Rueckweg: supabase/strittig-pruefung-zurueck.sql. Test: tests/server-strittig-pruefung.test.mjs.
--
-- Die Luecke: online_strittig beendet jede laufende Partie eines Teilnehmers ohne Ergebnis und ohne Pruefung. Wer in
-- einer GEWERTETEN Partie verliert, ruft es vor dem Matt oder dem Zeitende auf und behaelt Elo und Kronen.
--
-- Die Absicht bleibt (online-schema.sql, Kommentar ueber online_strittig, Etappe 0 vom 29.10.2026): Passt die Stellung
-- auf dem Server nicht zu den Zuegen (ein Schummler mit erfundener Stellung), muss das Opfer die Partie sofort beenden
-- koennen, auch wenn seine eigene Uhr laeuft. Sonst wartete der Schummler einfach, bis die Uhr des Opfers ablaeuft.
--
-- Neu: In einer gewerteten Partie spielt der Server die Zugliste von der Grundstellung aus nach und vergleicht das
-- Ergebnis mit der gespeicherten Stellung (Brett und Seite am Zug). Passt beides, gibt es nichts zu bestreiten: die
-- Meldung wird mit ONLINE_KEIN_WIDERSPRUCH abgelehnt, und die Partie laeuft weiter (Uhr, Matt, Aufgabe wie immer).
-- Passt es nicht, oder laesst sich ein Zug nicht nachspielen, endet die Partie wie bisher ohne Ergebnis.
-- Eine abgelehnte Meldung aendert nichts, deshalb braucht es keinen Zaehler und keine Sperre fuer Vielmelder.
-- Ungewertete Partien (Einladung unter Freunden) bleiben wie heute: ohne Wertung ist nichts zu gewinnen.
--
-- Das Nachspielen ist dieselbe grobe Brett-Rechnung wie online_folge_passt (Rochade, en passant, Umwandlung), ohne die
-- Regelpruefung. Das genuegt: Seit Etappe 1a rechnet die Edge Function online-zug jede Stellung mit chess.js aus, eine
-- echte Abweichung kann nur durch einen Fehler oder einen Eingriff entstehen, und genau die findet der Vergleich.

-- Brett (64 Zeichen wie online_brett) nach dem Zug (UCI) der Seite weiss_zieht. null, wenn der Zug auf diesem Brett
-- nicht ausfuehrbar ist (kein eigener Stein auf dem Startfeld, eigener Stein oder Koenig auf dem Zielfeld, Umwandlung
-- falsch, Rochade ohne Turm oder ueber besetzte Felder, en passant ohne Bauer). Gleiche Rechnung wie online_folge_passt.
create or replace function public.online_zug_anwenden(brett text, weiss_zieht boolean, zug text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  von_linie integer;
  von_reihe integer;
  nach_linie integer;
  nach_reihe integer;
  von integer;
  nach integer;
  stein text;
  geschlagen text;
  umwandlung text;
  feld integer;
  turm text;
  i integer;
begin
  if brett is null or char_length(brett) <> 64 or weiss_zieht is null
     or zug is null or zug !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then
    return null;
  end if;
  von_linie := ascii(substr(zug, 1, 1)) - 96;
  von_reihe := substr(zug, 2, 1)::integer;
  nach_linie := ascii(substr(zug, 3, 1)) - 96;
  nach_reihe := substr(zug, 4, 1)::integer;
  umwandlung := substr(zug, 5, 1);
  von := (8 - von_reihe) * 8 + von_linie;
  nach := (8 - nach_reihe) * 8 + nach_linie;
  stein := substr(brett, von, 1);
  geschlagen := substr(brett, nach, 1);
  if stein = '.' or (stein ~ '^[A-Z]$') <> weiss_zieht then
    return null;
  end if;
  if geschlagen <> '.' and ((geschlagen ~ '^[A-Z]$') = weiss_zieht or lower(geschlagen) = 'k') then
    return null;
  end if;
  brett := overlay(brett placing '.' from von for 1);
  if lower(stein) = 'p' then
    if nach_reihe = (case when weiss_zieht then 8 else 1 end) then
      if umwandlung = '' then
        return null;
      end if;
      stein := case when weiss_zieht then upper(umwandlung) else umwandlung end;
    elsif umwandlung <> '' then
      return null;
    end if;
    if von_linie <> nach_linie and geschlagen = '.' then
      feld := (8 - von_reihe) * 8 + nach_linie;
      if substr(brett, feld, 1) <> (case when weiss_zieht then 'p' else 'P' end) then
        return null;
      end if;
      brett := overlay(brett placing '.' from feld for 1);
    end if;
  elsif umwandlung <> '' then
    return null;
  elsif lower(stein) = 'k' and von_linie = 5 and von_reihe = nach_reihe
        and von_reihe = (case when weiss_zieht then 1 else 8 end) and nach_linie in (3, 7) then
    turm := case when weiss_zieht then 'R' else 'r' end;
    feld := (8 - von_reihe) * 8 + (case when nach_linie = 7 then 8 else 1 end);
    if substr(brett, feld, 1) <> turm then
      return null;
    end if;
    for i in (case when nach_linie = 7 then 6 else 2 end)..(case when nach_linie = 7 then 7 else 4 end) loop
      if substr(brett, (8 - von_reihe) * 8 + i, 1) <> '.' then
        return null;
      end if;
    end loop;
    brett := overlay(brett placing '.' from feld for 1);
    brett := overlay(brett placing turm from (8 - von_reihe) * 8 + (case when nach_linie = 7 then 6 else 4 end) for 1);
  end if;
  return overlay(brett placing stein from nach for 1);
end;
$$;

-- Passt die gespeicherte Stellung zur Zugliste? Spielt zuege (UCI, durch Leerzeichen getrennt) von der Grundstellung
-- nach und vergleicht Brett und Seite am Zug mit fen. Ein Zug, der sich nicht nachspielen laesst, heisst: passt nicht.
create or replace function public.online_zuege_passen(zuege text, fen text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  brett text := public.online_brett('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  weiss boolean := true;
  z text;
begin
  if zuege is null or fen is null then
    return false;
  end if;
  if zuege <> '' then
    foreach z in array string_to_array(zuege, ' ') loop
      brett := public.online_zug_anwenden(brett, weiss, z);
      if brett is null then
        return false;
      end if;
      weiss := not weiss;
    end loop;
  end if;
  return brett = public.online_brett(fen) and split_part(fen, ' ', 2) = (case when weiss then 'w' else 'b' end);
end;
$$;

-- Partie als strittig beenden (Absicht und Uhr-Regel wie in online-schema.sql). Neu: Eine gewertete Partie, deren
-- Stellung zur Zugliste passt, laeuft weiter (ONLINE_KEIN_WIDERSPRUCH).
create or replace function public.online_strittig(partie uuid)
returns public.partien_online
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  p public.partien_online;
begin
  p := public.online_hole_laufende(partie, uid);
  if p.gewertet and public.online_zuege_passen(p.zuege, p.fen) then
    raise exception 'ONLINE_KEIN_WIDERSPRUCH';
  end if;
  update public.partien_online t
  set status = 'beendet', ergebnis = null, grund = 'strittig', remis_angebot = null
  where t.id = p.id
  returning * into p;
  return p;
end;
$$;

revoke all on function public.online_zug_anwenden(text, boolean, text) from anon, authenticated, public;
revoke all on function public.online_zuege_passen(text, text) from anon, authenticated, public;
revoke all on function public.online_strittig(uuid) from anon, public;
grant execute on function public.online_strittig(uuid) to authenticated;
