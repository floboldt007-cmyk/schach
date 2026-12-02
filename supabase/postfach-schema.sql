-- Postfach (T-029, Flo 24.11. und 28.11.2026): EIN Ort zum Lesen und Abholen. Die Feier im Spiel bleibt, die Belohnung
-- kommt ZUSAETZLICH als Brief und wird per Tipp abgeholt. Briefe verfallen nie, sind kein Werbekanal, eine Premium-
-- Belohnung ist verschlossen sichtbar (ohne Uhr).
--
-- Regeln (Auftrag abo-sql-supabase-einspielen 28.11., Weg A: eigene Tabelle, die Geld-Tabelle public.besitz bleibt
-- unberuehrt):
-- - Briefe ERZEUGT nur der Server: kein insert/update/delete fuer anon und authenticated (Lehre 09.11.: Spieler konnten
--   sich selbst Titel geben). Begruessungsbrief per Trigger beim Anlegen des Profils, fuer bestehende Konten einmal beim
--   Einspielen (idempotent, eindeutig je Konto und Schluessel). Aufstiegsbrief nur, wo der Server den Aufstieg selbst
--   belegt: liga_abrechnen() schreibt dann liga_belohnungen mit art 'aufstieg-banner' (zwei-ligen-schema.sql).
-- - Abholen: postfach_abholen(brief), security definer, genau einmal (update ... where abgeholt_am is null returning).
--   Zweiter Aufruf: 'schon_abgeholt'; fremder oder unbekannter Brief: 'nicht_gefunden'; Premium ohne Abo: 'premium'.
-- - Besitz eines Geschenks = eigener Brief mit stueck_id und abgeholt_am gesetzt. Die App liest das ueber die Leseregel
--   (rest/v1/postfach_briefe, nur eigene Zeilen) zusammen mit public.besitz (js/ausruestung.js ladeBesitz, T-020).
-- - stueck_id ist eine Kennung aus assets/shop/vorrat.json (z. B. Brett 'sandstein'), stueck_art wie js/ausruestung.js.
--
-- - Ein Fehler im Postfach laesst nie die Profil-Anlage (Anmeldung) oder liga_abrechnen scheitern: nur das Anlegen des
--   Briefs ist abgesichert, der Grund steht als WARNING POSTFACH_BEGRUESSUNG / POSTFACH_AUFSTIEG im Protokoll. Ein
--   verlorener Begruessungsbrief kommt beim erneuten Einspielen dieser Datei, ein Aufstiegsbrief nicht.
-- - Ganz oder gar nicht (ein begin ... commit): eine falsche Konstante bricht mit POSTFACH_KONSTANTE ab.
--
-- Voraussetzung: schema.sql (profile). Mit kronen-schema.sql auch der Aufstiegsbrief, mit abo-schema.sql die
-- Premium-Pruefung (sonst ist ein Premium-Brief nie abholbar). Rueckweg: postfach-zurueck.sql. Test im SQL Editor:
-- postfach-rls-test.sql; ohne Netz: tests/server-postfach.test.mjs (PGlite). Einspielen nur Flo bzw. abo-sql nach Review.
-- Wiederholbar.

begin;

create table if not exists public.postfach_briefe (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  art text not null,
  -- eindeutig je Konto: 'begruessung', 'aufstieg:<liga>:<stufe>'
  schluessel text not null,
  inhalt jsonb not null default '{}'::jsonb,
  stueck_id text,
  stueck_art text,
  premium boolean not null default false,
  erstellt_am timestamptz not null default now(),
  abgeholt_am timestamptz,
  constraint postfach_art check (art in ('begruessung', 'aufstieg')),
  constraint postfach_schluessel_form check (schluessel ~ '^[a-z0-9:_-]{2,80}$'),
  constraint postfach_stueck_form check (stueck_id is null or stueck_id ~ '^[a-z0-9-]{2,40}$'),
  constraint postfach_stueck_art check (stueck_art is null or stueck_art in ('brett', 'figuren', 'zugEffekt', 'siegEffekt', 'banner')),
  constraint postfach_einmal unique (user_id, schluessel)
);
create index if not exists postfach_briefe_user on public.postfach_briefe (user_id, erstellt_am desc);

alter table public.postfach_briefe enable row level security;
revoke all on public.postfach_briefe from anon, authenticated;
grant select on public.postfach_briefe to authenticated;
drop policy if exists postfach_eigene_lesen on public.postfach_briefe;
create policy postfach_eigene_lesen on public.postfach_briefe for select to authenticated
  using (user_id = auth.uid());

-- Was der Begruessungsbrief schenkt (ANNAHME bis Flos Wahl: Brett 'sandstein'). Eine Stelle fuer die App und den Server.
create or replace function public.postfach_konstanten()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('begruessung', jsonb_build_object('stueck_id', 'sandstein', 'stueck_art', 'brett'));
$$;

-- Die Konstante gleich beim Einspielen pruefen (dieselben Formen wie die Checks oben), sonst entstuenden keine Briefe
do $$
declare
  g jsonb := public.postfach_konstanten() -> 'begruessung';
begin
  if coalesce(g ->> 'stueck_id', '') !~ '^[a-z0-9-]{2,40}$'
    or coalesce(g ->> 'stueck_art', '') not in ('brett', 'figuren', 'zugEffekt', 'siegEffekt', 'banner') then
    raise exception 'POSTFACH_KONSTANTE: begruessung ungueltig: %', g;
  end if;
end;
$$;

-- Begruessungsbrief fuer ein Konto anlegen (intern, kein grant). Idempotent.
create or replace function public.postfach_begruessung_anlegen(uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g jsonb := public.postfach_konstanten() -> 'begruessung';
begin
  if uid is null then return; end if;
  insert into public.postfach_briefe (user_id, art, schluessel, stueck_id, stueck_art)
  values (uid, 'begruessung', 'begruessung', g ->> 'stueck_id', g ->> 'stueck_art')
  on conflict on constraint postfach_einmal do nothing;
end;
$$;
revoke all on function public.postfach_begruessung_anlegen(uuid) from public, anon, authenticated;

create or replace function public.postfach_profil_neu()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- nur der Brief ist abgesichert: sein Fehler darf keine Anmeldung verhindern, bleibt aber sichtbar
  begin
    perform public.postfach_begruessung_anlegen(new.user_id);
  exception when others then
    raise warning 'POSTFACH_BEGRUESSUNG % % %', new.user_id, sqlstate, sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.postfach_profil_neu() from public, anon, authenticated;
drop trigger if exists postfach_profil_neu on public.profile;
create trigger postfach_profil_neu
after insert on public.profile
for each row execute function public.postfach_profil_neu();

-- Bestehende Konten: einmal nachtragen (wiederholbar, je Konto hoechstens ein Begruessungsbrief)
insert into public.postfach_briefe (user_id, art, schluessel, stueck_id, stueck_art)
select p.user_id, 'begruessung', 'begruessung',
  public.postfach_konstanten() -> 'begruessung' ->> 'stueck_id', public.postfach_konstanten() -> 'begruessung' ->> 'stueck_art'
from public.profile p
on conflict on constraint postfach_einmal do nothing;

-- Aufstiegsbrief: nur aus dem Beleg des Servers (liga_belohnungen art 'aufstieg-banner', geschrieben von liga_abrechnen).
-- Das Banner selbst vergibt die Liga wie bisher; der Brief zeigt den Aufstieg und wird abgeholt (inhalt: liga, stufe).
create or replace function public.postfach_aufstieg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.art = 'aufstieg-banner' then
    -- nur der Brief ist abgesichert: sein Fehler darf die Liga-Abrechnung nicht anhalten, bleibt aber sichtbar
    begin
      insert into public.postfach_briefe (user_id, art, schluessel, inhalt, stueck_art)
      values (new.user_id, 'aufstieg', 'aufstieg:' || coalesce(to_jsonb(new) ->> 'liga', 'kronen') || ':' || new.stufe,
        jsonb_build_object('liga', coalesce(to_jsonb(new) ->> 'liga', 'kronen'), 'stufe', new.stufe, 'woche', new.woche), 'banner')
      on conflict on constraint postfach_einmal do nothing;
    exception when others then
      raise warning 'POSTFACH_AUFSTIEG % % %', new.user_id, sqlstate, sqlerrm;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.postfach_aufstieg() from public, anon, authenticated;
do $$
begin
  if to_regclass('public.liga_belohnungen') is not null then
    execute 'drop trigger if exists postfach_aufstieg on public.liga_belohnungen';
    execute 'create trigger postfach_aufstieg after insert on public.liga_belohnungen
      for each row execute function public.postfach_aufstieg()';
  end if;
end;
$$;

-- Abholen: genau einmal, nur der eigene Brief. Rueckgabe { ok, grund?, brief?, stueck_id?, stueck_art? }.
create or replace function public.postfach_abholen(brief uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  b public.postfach_briefe;
begin
  if uid is null then
    raise exception 'NICHT_ANGEMELDET';
  end if;
  select * into b from public.postfach_briefe x where x.id = brief and x.user_id = uid;
  if not found then
    return jsonb_build_object('ok', false, 'grund', 'nicht_gefunden');
  end if;
  -- zwei getrennte if: PL/pgSQL liest einen Ausdruck ganz, "to_regprocedure and ist_premium_von" scheiterte ohne
  -- abo-schema auch bei normalen Briefen
  if b.premium then
    if pg_catalog.to_regprocedure('public.ist_premium_von(uuid)') is null then
      return jsonb_build_object('ok', false, 'grund', 'premium');
    end if;
    if not public.ist_premium_von(uid) then
      return jsonb_build_object('ok', false, 'grund', 'premium');
    end if;
  end if;
  update public.postfach_briefe x set abgeholt_am = now()
  where x.id = brief and x.user_id = uid and x.abgeholt_am is null
  returning * into b;
  if not found then
    return jsonb_build_object('ok', false, 'grund', 'schon_abgeholt');
  end if;
  return jsonb_build_object('ok', true, 'brief', b.id, 'stueck_id', b.stueck_id, 'stueck_art', b.stueck_art);
end;
$$;
revoke all on function public.postfach_abholen(uuid) from public, anon;
grant execute on function public.postfach_abholen(uuid) to authenticated;

-- Datenauskunft: meine_daten() zeichengleich mit daten-schema.sql, saison-schema.sql und weltrang-schema.sql in diesem
-- Stand. Flo spielt nur diese Datei ein; ohne die Kopie fehlten die Briefe in der Auskunft (Art. 15 DSGVO). Die Fassung
-- traegt auch die gesehenen Raetsel (T-077, #340) und die selbst abgegebenen Meldungen (T-012, #346), beide schweigen ohne
-- ihre Tabelle (to_regclass). Die Reihenfolge ist nur zwischen Dateien mit genau dieser Fassung egal: Eine Datei aus einem
-- aelteren Stand (z. B. saison-schema.sql vor diesem Zweig oder daten-auskunft-zurueck.sql) nimmt die Bloecke wieder weg.
create or replace function public.meine_daten()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  online jsonb := '[]'::jsonb;
  versuche jsonb := '[]'::jsonb;
  protokoll jsonb := '[]'::jsonb;
  abo jsonb := null;
  abo_ereignisse jsonb := '[]'::jsonb;
  meldungen jsonb := '[]'::jsonb;
  werkstatt jsonb := jsonb_build_object('altersangabe', null, 'besitz', '[]'::jsonb, 'reservierungen', '[]'::jsonb,
    'edition_zustimmungen', '[]'::jsonb, 'sonderstuecke', '[]'::jsonb, 'edition_ereignisse', '[]'::jsonb);
  coach jsonb := jsonb_build_object('nutzung', '[]'::jsonb);
  schule jsonb := jsonb_build_object('geleitete_klassen', '[]'::jsonb, 'mitgliedschaften', '[]'::jsonb,
    'beitrittsversuche', '[]'::jsonb);
  freunde jsonb := jsonb_build_object('freundschaften', '[]'::jsonb, 'einladung', null, 'wochenpunkte', '[]'::jsonb);
  kronen jsonb := jsonb_build_object('stand', null, 'buchungen', '[]'::jsonb, 'gruppen', '[]'::jsonb,
    'belohnungen', '[]'::jsonb, 'suche', null, 'ki_belege', '[]'::jsonb);
  karte jsonb := jsonb_build_object('stufen', '[]'::jsonb, 'taler', '[]'::jsonb, 'banner', '[]'::jsonb, 'wahl', null);
  duelle jsonb := jsonb_build_object('duelle', '[]'::jsonb, 'suche', null);
  gesehen jsonb;
  postfach jsonb := '[]'::jsonb;
  saison jsonb := jsonb_build_object('abzeichen', '[]'::jsonb, 'titel', '[]'::jsonb, 'gewaehlt', null, 'sichtbar', false, 'alter_bestaetigt_am', null);
  raetsel jsonb;
  verwaltung jsonb := jsonb_build_object('verwalter', null, 'protokoll', '[]'::jsonb); -- [verwaltung]
begin
  if uid is null then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  -- die eigenen abgelaufenen Eintraege immer (ohne Obergrenze), danach das allgemeine Aufraeumen fuer alle
  delete from public.daten_zaehler z where z.user_id = uid and z.stunde < date_trunc('hour', now()) - interval '48 hours';
  if to_regclass('public.online_versuche') is not null then
    execute 'delete from public.online_versuche v where v.user_id = $1
             and v.tag < (now() at time zone ''Europe/Berlin'')::date - 2' using uid;
  end if;
  perform public.daten_zaehler_aufraeumen();
  if to_regprocedure('public.online_aufraeumen()') is not null then
    execute 'select public.online_aufraeumen()';
  end if;
  if to_regclass('public.partien_online') is not null then
    execute 'select coalesce(jsonb_agg(to_jsonb(o) order by o.erstellt_am), ''[]''::jsonb)
             from public.partien_online o where $1 in (o.weiss, o.schwarz, o.erstellt_von)'
      into online using uid;
  end if;
  if to_regclass('public.online_versuche') is not null then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''tag'', v.tag, ''anzahl'', v.anzahl) order by v.tag), ''[]''::jsonb)
             from public.online_versuche v where v.user_id = $1'
      into versuche using uid;
  end if;
  -- Abo (bisher fehlte die eigene Zeile in der Auskunft)
  if to_regclass('public.abos') is not null then
    execute 'select to_jsonb(a) from public.abos a where a.user_id = $1' into abo using uid;
  end if;
  -- Stripe-Ereignisse zum Abo: mit Konto-Verweis oder ueber die eigene Kundennummer (frueh eingegangene haben noch keinen)
  if to_regclass('public.stripe_ereignisse') is not null then
    execute 'select coalesce(jsonb_agg(to_jsonb(e) order by e.erstellt, e.id), ''[]''::jsonb)
             from public.stripe_ereignisse e where e.user_id = $1
               or e.kunde_id in (select a.kunde_id from public.abos a where a.user_id = $1 and a.kunde_id is not null)'
      into abo_ereignisse using uid;
  end if;
  -- Frag den Coach (coach-schema.sql): Zahl der Fragen je Tag
  if to_regclass('public.coach_nutzung') is not null then
    execute 'select jsonb_build_object(''nutzung'', coalesce((select jsonb_agg(jsonb_build_object(''tag'', c.tag,
               ''anzahl'', c.anzahl) order by c.tag) from public.coach_nutzung c where c.user_id = $1), ''[]''::jsonb))'
      into coach using uid;
  end if;
  -- Schulmodus (schule-schema.sql): selbst geleitete Klassen mit ihren Aufgaben (ohne die Mitglieder, das sind andere
  -- Personen), die eigenen Mitgliedschaften mit dem eigenen Fortschritt und die Fehlversuche beim Beitreten
  if to_regclass('public.klassen') is not null then
    execute 'select jsonb_build_object(
               ''geleitete_klassen'', coalesce((select jsonb_agg((to_jsonb(k) - ''leitung'') || jsonb_build_object(''aufgaben'',
                   coalesce((select jsonb_agg(to_jsonb(a) - ''klasse'' order by a.erstellt_am)
                     from public.klassen_aufgaben a where a.klasse = k.id), ''[]''::jsonb)) order by k.erstellt_am)
                 from public.klassen k where k.leitung = $1), ''[]''::jsonb),
               ''mitgliedschaften'', coalesce((select jsonb_agg(jsonb_build_object(''klasse'', k.name,
                   ''anzeigename'', m.anzeigename, ''beigetreten_am'', m.beigetreten_am,
                   ''fortschritt'', (select to_jsonb(f) - ''mitglied'' - ''klasse'' from public.klassen_fortschritt f
                     where f.mitglied = m.id)) order by m.beigetreten_am)
                 from public.klassen_mitglieder m join public.klassen k on k.id = m.klasse where m.user_id = $1), ''[]''::jsonb),
               ''beitrittsversuche'', coalesce((select jsonb_agg(jsonb_build_object(''tag'', v.tag, ''anzahl'', v.anzahl)
                   order by v.tag) from public.schule_versuche v where v.user_id = $1), ''[]''::jsonb))'
      into schule using uid;
  end if;
  -- Werkstatt: alles zum Konto, auch Zahlungs- und Sitzungskennungen (es sind die eigenen Daten)
  if to_regclass('public.besitz') is not null then
    execute 'select jsonb_build_object(
               ''altersangabe'', (select to_jsonb(a) from public.altersangaben a where a.user_id = $1),
               ''besitz'', coalesce((select jsonb_agg(to_jsonb(b) order by b.erworben_am, b.nummer)
                 from public.besitz b where b.user_id = $1), ''[]''::jsonb),
               ''reservierungen'', coalesce((select jsonb_agg(to_jsonb(r) order by r.erstellt_am)
                 from public.reservierungen r where r.user_id = $1), ''[]''::jsonb),
               ''edition_zustimmungen'', coalesce((select jsonb_agg(to_jsonb(z) order by z.zeitpunkt)
                 from public.edition_zustimmungen z where z.user_id = $1), ''[]''::jsonb),
               ''sonderstuecke'', coalesce((select jsonb_agg(to_jsonb(s) order by s.stueck_id)
                 from public.sonderstuecke s where s.user_id = $1), ''[]''::jsonb),
               ''edition_ereignisse'', coalesce((select jsonb_agg(to_jsonb(e) order by e.erstellt, e.id)
                 from public.edition_ereignisse e join public.reservierungen r on r.id = e.reservierung_id
                 where r.user_id = $1), ''[]''::jsonb))'
      into werkstatt using uid;
  end if;
  -- Freunde (freunde-schema.sql): Freundschaften und Anfragen mit dem Benutzernamen der anderen Seite, der eigene
  -- Einladungscode und die Wochenwertung
  if to_regclass('public.freundschaften') is not null then
    execute 'select jsonb_build_object(
               ''freundschaften'', coalesce((select jsonb_agg(jsonb_build_object(
                   ''mit'', p.benutzername, ''angefragt_von_mir'', f.von = $1, ''status'', f.status,
                   ''erstellt_am'', f.erstellt_am, ''geaendert_am'', f.geaendert_am) order by f.erstellt_am)
                 from public.freundschaften f
                 left join public.profile p on p.user_id = case when f.von = $1 then f.an else f.von end
                 where f.von = $1 or f.an = $1), ''[]''::jsonb),
               ''einladung'', (select to_jsonb(e) - ''von'' from public.freund_einladungen e where e.von = $1),
               ''wochenpunkte'', coalesce((select jsonb_agg(to_jsonb(w) - ''user_id'' order by w.woche)
                 from public.wochenpunkte w where w.user_id = $1), ''[]''::jsonb))'
      into freunde using uid;
  end if;
  -- Liga mit Kronen (kronen-schema.sql): eigener Stand, alle Buchungen, die eigenen Wochen-Gruppen (Woche, Stufe, eigene
  -- Kronen; die anderen Mitglieder nicht), gemerkte Belohnungen, die laufende Gegnersuche und die KI-Belege. Die
  -- Tageszaehler (zaehler_tag) haben keinen Personenbezug und gehoeren nicht hierher.
  if to_regclass('public.kronen_stand') is not null then
    execute 'select jsonb_build_object(
               ''stand'', (select to_jsonb(s) - ''user_id'' from public.kronen_stand s where s.user_id = $1),
               ''buchungen'', coalesce((select jsonb_agg(to_jsonb(b) - ''user_id'' order by b.am, b.id)
                 from public.kronen_buchungen b where b.user_id = $1), ''[]''::jsonb),
               ''gruppen'', coalesce((select jsonb_agg(jsonb_build_object(''woche'', m.woche, ''stufe'', g.stufe,
                   ''kronen'', m.kronen, ''beigetreten'', m.beigetreten,
                   ''liga'', coalesce(to_jsonb(m) ->> ''liga'', ''online'')) order by m.woche)
                 from public.liga_mitglieder m join public.liga_gruppen g on g.id = m.gruppe where m.user_id = $1), ''[]''::jsonb),
               ''belohnungen'', coalesce((select jsonb_agg(to_jsonb(l) - ''user_id'' order by l.woche, l.id)
                 from public.liga_belohnungen l where l.user_id = $1), ''[]''::jsonb),
               ''suche'', (select to_jsonb(q) - ''user_id'' from public.suche_warteschlange q where q.user_id = $1),
               ''ki_belege'', coalesce((select jsonb_agg(to_jsonb(k) - ''user_id'' order by k.erstellt_am)
                 from public.suche_ki_belege k where k.user_id = $1), ''[]''::jsonb))'
      into kronen using uid;
    kronen := kronen || jsonb_build_object('raetsel_stand', null);
  end if;
  -- Zwei Ligen (zwei-ligen-schema.sql): der eigene Stand der Raetsel-Liga (Stufe, Kronen, Raetsel-Elo)
  if to_regclass('public.raetsel_stand') is not null then
    execute 'select to_jsonb(r) - ''user_id'' from public.raetsel_stand r where r.user_id = $1'
      into raetsel using uid;
    kronen := kronen || jsonb_build_object('raetsel_stand', raetsel);
  end if;
  -- Live-Bewertung (zwei-ligen-schema.sql, 11.11.2026): an welchen Tagen welche gewertete Partie live bewertet wurde
  if to_regclass('public.live_bewertung_nutzung') is not null then
    execute 'select coalesce(jsonb_agg(to_jsonb(b) - ''user_id'' order by b.tag, b.erstellt_am), ''[]''::jsonb)
             from public.live_bewertung_nutzung b where b.user_id = $1'
      into raetsel using uid;
    kronen := kronen || jsonb_build_object('live_bewertung', raetsel);
  end if;
  -- Weltrangliste (weltrang-schema.sql, 14.11.2026): ob und seit wann du in der Weltrangliste gezeigt werden willst
  if to_regclass('public.weltrang_teilnahme') is not null then
    execute 'select jsonb_build_object(''teilnahme'', (to_jsonb(t) ->> ''alter_bestaetigt_am'') is not null, ''seit'', t.seit,
               ''alter_bestaetigt_am'', to_jsonb(t) -> ''alter_bestaetigt_am'')
             from (select 1) x left join public.weltrang_teilnahme t on t.user_id = $1'
      into raetsel using uid;
    kronen := kronen || jsonb_build_object('weltrang', raetsel);
  end if;
  -- Visitenkarte und Erfolge (karte-schema.sql, Etappe 4b): erreichte Stufen, alle Taler-Buchungen, eigene Banner und die
  -- gewaehlte Karte (Banner, Titel, Vitrine, Profilbild)
  if to_regclass('public.karte_stufen') is not null then
    execute 'select jsonb_build_object(
               ''stufen'', coalesce((select jsonb_agg(to_jsonb(s) - ''user_id'' order by s.familie, s.stufe)
                 from public.karte_stufen s where s.user_id = $1), ''[]''::jsonb),
               ''taler'', coalesce((select jsonb_agg(to_jsonb(t) - ''user_id'' order by t.am, t.id)
                 from public.taler_buchungen t where t.user_id = $1), ''[]''::jsonb),
               ''banner'', coalesce((select jsonb_agg(to_jsonb(b) - ''user_id'' order by b.banner)
                 from public.banner_besitz b where b.user_id = $1), ''[]''::jsonb),
               ''wahl'', (select to_jsonb(w) - ''user_id'' from public.karte_wahl w where w.user_id = $1))'
      into karte using uid;
  end if;
  -- Saison (saison-schema.sql, R19): Abzeichen je Saison (hoechste Stufe), verdiente Saison-Titel, der gewaehlte Titel
  if to_regclass('public.saison_abzeichen') is not null then
    execute 'select jsonb_build_object(
               ''abzeichen'', coalesce((select jsonb_agg(jsonb_build_object(''saison'', a.saison, ''stufe'', a.stufe) order by a.saison)
                 from public.saison_abzeichen a where a.user_id = $1), ''[]''::jsonb),
               ''titel'', coalesce((select jsonb_agg(jsonb_build_object(''saison'', t.saison, ''art'', t.art) order by t.saison, t.art)
                 from public.saison_titel t where t.user_id = $1), ''[]''::jsonb),
               ''gewaehlt'', (select w.titel from public.saison_wahl w where w.user_id = $1),
               ''sichtbar'', coalesce((select (to_jsonb(w) ->> ''sichtbar'')::boolean and (to_jsonb(w) ->> ''alter_bestaetigt_am'') is not null
                 from public.saison_wahl w where w.user_id = $1), false),
               ''alter_bestaetigt_am'', (select to_jsonb(w) -> ''alter_bestaetigt_am'' from public.saison_wahl w where w.user_id = $1))'
      into saison using uid;
  end if;
  -- Raetsel-Duell (raetsel-duell-schema.sql): die eigenen Duelle mit dem eigenen Stand darin und die laufende Suche.
  -- Ohne Saat und Raetsel-Folge: beide sind keine Daten ueber das Konto, und waehrend eines laufenden Duells verrieten
  -- sie die kommenden Raetsel (Schummelschutz).
  if to_regclass('public.duell_spieler') is not null then
    execute 'select jsonb_build_object(
               ''duelle'', coalesce((select jsonb_agg((to_jsonb(x) - ''seed'' - ''raetsel'') || jsonb_build_object(''mein_stand'',
                   to_jsonb(s) - ''user_id'' - ''duell'') order by x.erstellt_am)
                 from public.duell_spieler s join public.duelle x on x.id = s.duell where s.user_id = $1), ''[]''::jsonb),
               ''suche'', (select to_jsonb(q) - ''user_id'' from public.duell_warteschlange q where q.user_id = $1))'
      into duelle using uid;
  end if;
  -- T-077 (raetsel-duell-gesehen-schema.sql): welche Raetsel das Konto im Duell schon gezeigt bekam und wann zuletzt;
  -- nur Gezeigtes, also kein Blick auf kommende Raetsel
  if to_regclass('public.duell_gesehen') is not null then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''raetsel'', g.raetsel, ''zuletzt_am'', g.zuletzt_am)
               order by g.zuletzt_am, g.raetsel), ''[]''::jsonb) from public.duell_gesehen g where g.user_id = $1'
      into gesehen using uid;
    duelle := duelle || jsonb_build_object('gesehen', gesehen);
  end if;
  -- T-029 (postfach-schema.sql): Briefe im Postfach mit Inhalt, Geschenk und Zeitpunkt der Abholung
  if to_regclass('public.postfach_briefe') is not null then
    execute 'select coalesce(jsonb_agg(to_jsonb(b) - ''user_id'' order by b.erstellt_am, b.id), ''[]''::jsonb)
               from public.postfach_briefe b where b.user_id = $1'
      into postfach using uid;
  end if;
  -- Spieler melden (melden-schema.sql, T-012 Teil B): nur die SELBST abgegebenen Meldungen, mit dem Namen des Gemeldeten
  -- von damals, ohne seine Konto-Kennung. Meldungen UEBER dieses Konto stehen bewusst nicht in der Auskunft: sie verrieten,
  -- wer gemeldet hat (Rechte anderer, Art. 15 Abs. 4 DSGVO).
  if to_regclass('public.meldungen') is not null then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''grund'', m.grund, ''notiz'', m.notiz, ''gemeldeter_name'',
               m.gemeldeter_name, ''partie'', m.partie, ''tag'', m.tag, ''am'', m.am, ''stand'', m.stand) order by m.am, m.id), ''[]''::jsonb)
             from public.meldungen m where m.melder = $1'
      into meldungen using uid;
  end if;
  -- [verwaltung] Verwaltung (verwaltung-schema.sql): Aenderungen der Verwaltung an diesem Konto (was, vorher, nachher,
  -- [verwaltung] wann), ohne die Kennung des Verwalters; dazu, seit wann das Konto selbst verwalten darf
  if to_regclass('public.verwaltung_protokoll') is not null then -- [verwaltung]
    execute 'select jsonb_build_object(''verwalter'', (select jsonb_build_object(''seit'', v.seit) from public.verwalter v where v.user_id = $1), ''protokoll'', coalesce((select jsonb_agg(jsonb_build_object(''was'', x.was, ''vorher'', x.vorher, ''nachher'', x.nachher, ''am'', x.am) order by x.am, x.id) from public.verwaltung_protokoll x where x.ziel_user = $1), ''[]''::jsonb))' into verwaltung using uid; -- [verwaltung]
  end if; -- [verwaltung]
  begin
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''am'', e.created_at, ''aktion'', e.payload ->> ''action'',
               ''ip'', e.ip_address) order by e.created_at), ''[]''::jsonb)
             from auth.audit_log_entries e where e.payload ->> ''actor_id'' = $1::text'
      into protokoll using uid;
  exception
    when undefined_table or insufficient_privilege then protokoll := null; -- nicht lesbar: in der Auskunft vermerkt
  end;
  return jsonb_build_object(
    'erstellt_am', now(),
    'konto', (
      select jsonb_build_object(
        'id', u.id, 'email', u.email, 'erstellt_am', u.created_at, 'letzte_anmeldung', u.last_sign_in_at,
        'anbieter', u.raw_app_meta_data -> 'providers',
        -- Angaben des Anmeldeanbieters (bei Google z. B. Name, Bild-Adresse, Google-Kennung)
        'angaben_anbieter', u.raw_user_meta_data)
      from auth.users u where u.id = uid),
    'profil', (select to_jsonb(p) from public.profile p where p.user_id = uid),
    'spielstand', (
      select jsonb_build_object(
        'format_version', s.format_version, 'geraet', s.geraet, 'aktualisiert_am', s.aktualisiert_am,
        'groesse_bytes', pg_column_size(s.stand))
      from public.spielstaende s where s.user_id = uid),
    'partien_archiv', coalesce(
      (select jsonb_agg(to_jsonb(a) order by a.gespielt_am, a.erstellt_am) from public.partien_archiv a where a.user_id = uid),
      '[]'::jsonb),
    'nutzung', coalesce(
      (select jsonb_agg(to_jsonb(n) order by n.erstellt_am) from public.nutzung n where n.user_id = uid),
      '[]'::jsonb),
    'freigabe_widerruf', (select to_jsonb(w) from public.freigabe_widerrufe w where w.user_id = uid),
    -- Freunde: Freundschaften und Anfragen (mit Benutzername der anderen Seite), Einladungscode, Wochenwertung
    'freunde', freunde,
    -- Liga mit Kronen: Stand, Buchungen, Wochen-Gruppen, Belohnungen, laufende Gegnersuche, KI-Belege (leer ohne kronen-schema.sql)
    'kronen', kronen,
    -- Visitenkarte und Erfolge: Stufen, Taler-Buchungen, Banner, gewaehlte Karte (leer ohne karte-schema.sql)
    'karte', karte,
    -- Saison: Abzeichen, Saison-Titel, gewaehlter Titel (leer ohne saison-schema.sql)
    'saison', saison,
    -- Raetsel-Duell: eigene Duelle mit eigenem Stand, laufende Suche (leer ohne raetsel-duell-schema.sql)
    'raetsel_duell', duelle,
    -- Postfach: Briefe mit Geschenk, erstellt und abgeholt (leer ohne postfach-schema.sql)
    'postfach', postfach,
    'partien_online', online,
    -- Fehlversuche beim Beitreten zu Online-Partien (Zahl je Tag; leer, wenn online-schema.sql fehlt)
    'online_versuche', versuche,
    -- Zaehler der Mengenbremse (Zahl der geteilten Zeilen je Tabelle und Stunde, ohne Inhalte; aeltere als 48 Stunden
    -- hat das Aufraeumen oben schon entfernt)
    'mengenzaehler', coalesce(
      (select jsonb_agg(jsonb_build_object('tabelle', z.tabelle, 'stunde', z.stunde, 'anzahl', z.anzahl)
                        order by z.stunde, z.tabelle)
       from public.daten_zaehler z where z.user_id = uid),
      '[]'::jsonb),
    'abo', abo,
    -- Stripe-Ereignisse zum Abo (leer ohne abo-schema.sql)
    'abo_ereignisse', abo_ereignisse,
    -- Frag den Coach: Fragen je Tag (leer ohne coach-schema.sql)
    'coach', coach,
    -- Schulmodus: geleitete Klassen mit Aufgaben, eigene Mitgliedschaften mit Fortschritt, Beitrittsversuche
    'schule', schule,
    -- Spieler melden: selbst abgegebene Meldungen (leer ohne melden-schema.sql)
    'meldungen', meldungen,
    -- [verwaltung] Aenderungen der Verwaltung an diesem Konto (leer ohne verwaltung-schema.sql)
    'verwaltung', verwaltung, -- [verwaltung]
    -- Anmeldeprotokoll von Supabase (Zeitpunkt, Art, IP); null, wenn die Funktion es nicht lesen darf
    'anmeldeprotokoll', protokoll
  ) || werkstatt;
end;
$$;
revoke execute on function public.meine_daten() from public, anon;
grant execute on function public.meine_daten() to authenticated;

commit;
