-- RUECKWEG nur fuer T-034 (wer 0 Zuege hat, verliert). EINSPIELEN (Flo, nie Claude): Supabase SQL Editor, diese ganze
--   Datei ausfuehren (wiederholbar), DANACH supabase/zwei-ligen-rls-test.sql: kein "FEHLER:", Ende mit ROLLBACK.
-- Setzt duell_auswerten auf die Fassung von supabase/raetsel-duell-ki-sofort-schema.sql VOR T-034 zurueck (R26 KI sofort
-- und R27 Sofort-Ende bleiben): ohne Zug des Gegners wieder keine Wertung. Nur sinnvoll, wenn die Datei mit T-034
-- eingespielt war; der volle Rueckweg aller drei Teile bleibt supabase/raetsel-duell-ki-sofort-zurueck.sql.
-- Kopie der Funktion aus raetsel-duell-ki-sofort-schema.sql (Stand vor T-034), Rechte wie dort.

-- Duell auswerten (wie zwei-ligen-schema.sql); Kronen gehen ueber kronen_einfach_buchen in die Raetsel-Liga, ein
-- gewertetes Duell gegen einen Menschen aendert zusaetzlich die Raetsel-Elo beider (Elo vor der Buchung gelesen).
create or replace function public.duell_auswerten(duell uuid)
returns public.duelle
language plpgsql
security definer
set search_path = ''
as $$
declare
  k jsonb := public.duell_konstanten();
  d public.duelle;
  sa public.duell_spieler;
  sb public.duell_spieler;
  ki jsonb;
  ga integer;
  gb integer;
  fa integer;
  fb integer;
  erg text;
  paar integer;
  elo_a integer;
  elo_b integer;
  pa numeric;
  ba integer;
  bb integer;
  gnade interval := make_interval(secs => (k->>'gnade_s')::integer);
  -- Nachfrist im KI-Duell nach dem eigenen Ende (Kaltreview F-20:05): ein Zug, der vor dem Ende bei der Edge Function
  -- ankam, wird mit seiner Ankunftszeit verbucht, auch wenn die Verbuchung laenger als gnade_s dauert (Kaltstart). Die
  -- alte Fassung hielt dafuer bis 180 s + gnade_s offen; 15 s decken die Verbuchung ab und sind nie spaeter als damals.
  ki_gnade interval := interval '15 seconds';
begin
  select * into d from public.duelle x where x.id = duell_auswerten.duell for update;
  if d.id is null or d.status <> 'laeuft' then
    return d;
  end if;
  select * into sa from public.duell_spieler s where s.duell = d.id and s.user_id = d.a for update;
  if d.art = 'ki' then
    -- R26 AC-05: fertig ist das Duell, sobald der Spieler fertig ist (alle Raetsel durch: sofort) oder seine eigene Zeit
    -- samt KI-Nachfrist um ist (hoechstens bis 180 s + gnade_s wie bisher); die KI zaehlt weiter mit den vollen 180 s
    -- (gerechnet, ohne Uhr: steht sofort fest)
    ki := public.duell_ki_verlauf(d.seed, d.ki_elo, public.duell_ratings(d), d.dauer_s);
    gb := (ki->>'geloest')::integer;
    fb := (ki->>'fehler')::integer;
    -- R27: der Helfer rechnet wie bisher (alle durch: letzter Zug; sonst Ende + Nachfrist, hoechstens 180 s + Gnade)
    -- und nimmt zusaetzlich das Fertig-Melden (fertig_am) als Schluss
    if now() < public.duell_spieler_offen_bis(d, sa, ki_gnade) then
      return d;
    end if;
  else
    select * into sb from public.duell_spieler s where s.duell = d.id and s.user_id = d.b for update;
    gb := sb.geloest;
    fb := sb.fehler;
    -- R27 Sofort-Ende: jeder Mensch ist fertig mit fertig_am, mit allen Raetseln oder nach seinem Ende + gnade_s
    -- (bisher immer Ende + gnade_s); erst wenn beide fertig sind, wird ausgewertet
    if now() < public.duell_spieler_offen_bis(d, sa, gnade) or now() < public.duell_spieler_offen_bis(d, sb, gnade) then
      return d;
    end if;
  end if;
  ga := sa.geloest;
  fa := sa.fehler;
  erg := case when ga > gb then 'a' when gb > ga then 'b' when fa < fb then 'a' when fb < fa then 'b' else 'remis' end;
  update public.duelle x set status = 'beendet', ergebnis = erg where x.id = d.id returning * into d;
  if d.art = 'freundschaft' then
    return d;
  end if;
  if sa.zuege = 0 or (d.art = 'gewertet' and sb.zuege = 0) then
    return d;
  end if;
  if d.art = 'ki' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('kronen-melden:' || d.a::text));
    if public.kronen_heute_anzahl(d.a, 'duell_ki') < (k->>'ki_tagesgrenze')::integer then
      perform public.kronen_einfach_buchen(d.a, 'duell_ki', d.id::text,
        case erg when 'a' then 'sieg' when 'b' then 'niederlage' else 'remis' end);
    end if;
    return d;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('kronen-melden:' || least(d.a, d.b)::text));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('kronen-melden:' || greatest(d.a, d.b)::text));
  select count(*)::integer into paar from public.kronen_buchungen kb
  join public.duelle x on x.id::text = kb.ref
  where kb.user_id = d.a and kb.quelle = 'duell' and x.id <> d.id and d.b in (x.a, x.b)
    and kb.am >= (public.kronen_heute()::timestamp at time zone 'Europe/Berlin');
  if paar >= (k->>'paar_tagesgrenze')::integer then
    return d;
  end if;
  -- Staende in fester Reihenfolge (kleinere ID zuerst) anlegen und sperren, Elo vor der Buchung lesen
  if d.a < d.b then
    elo_a := (public.raetsel_stand_sichern(d.a)).elo;
    elo_b := (public.raetsel_stand_sichern(d.b)).elo;
  else
    elo_b := (public.raetsel_stand_sichern(d.b)).elo;
    elo_a := (public.raetsel_stand_sichern(d.a)).elo;
  end if;
  pa := case erg when 'a' then 1 when 'b' then 0 else 0.5 end;
  select count(*)::integer into ba from public.kronen_buchungen kb where kb.user_id = d.a and kb.quelle = 'duell' and kb.ref = d.id::text;
  select count(*)::integer into bb from public.kronen_buchungen kb where kb.user_id = d.b and kb.quelle = 'duell' and kb.ref = d.id::text;
  perform public.kronen_einfach_buchen(d.a, 'duell', d.id::text,
    case erg when 'a' then 'sieg' when 'b' then 'niederlage' else 'remis' end);
  perform public.kronen_einfach_buchen(d.b, 'duell', d.id::text,
    case erg when 'b' then 'sieg' when 'a' then 'niederlage' else 'remis' end);
  -- Elo nur bei einer neuen Buchung (je Duell und Konto einmal)
  if ba = 0 then
    perform public.raetsel_elo_buchen(d.a, pa, elo_b);
  end if;
  if bb = 0 then
    perform public.raetsel_elo_buchen(d.b, 1 - pa, elo_a);
  end if;
  return d;
end;
$$;

revoke all on function public.duell_auswerten(uuid) from public, anon, authenticated;
