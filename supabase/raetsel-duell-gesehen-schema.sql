-- Raetsel-Duell: Speicher "schon gesehen" je Konto (T-077, Flo 29.11.2026: "ja"), damit Spieler moeglichst nur neue
-- Raetsel bekommen. Bisher waehlte duell_folge(saat) die 50 Raetsel ohne Gedaechtnis ueber Duelle hinweg.
--
--   * duell_gesehen: je Konto und Raetsel der letzte Zeitpunkt, an dem es im Duell gezeigt wurde. Lesen nur die eigenen
--     Zeilen, schreiben nur der Server (Trigger unten). Geht mit dem Konto (auth.users on delete cascade).
--   * "Gesehen" heisst: im Duell angezeigt, nicht alle 50 der Folge. Gezeigt wurden einem Spieler die Raetsel 0 bis idx
--     (idx = sein aktuelles Raetsel am Ende). Verbucht wird beim Ende des Duells (Status laeuft -> beendet/abgebrochen),
--     und nur fuer Spieler mit mindestens einem Zug: wer nie zog, hat das Duell vermutlich nie geoeffnet. ANNAHME (im PR
--     genannt): ein nur angesehenes Raetsel ohne einen einzigen Zug im ganzen Duell zaehlt nicht.
--   * duell_folge_gesehen(saat, spieler): wie duell_folge(saat), aber je Platz zuerst die Raetsel, die KEINER der Spieler
--     je gesehen hat (darunter per md5 wie bisher); hat jeder Kandidat im Fenster schon einer gesehen, das am laengsten
--     nicht gesehene. Nie ein Abbruch: die Folge hat weiter 50 Raetsel, solange die Datenbank sie hergibt. Ohne Spieler
--     ergibt sie genau duell_folge(saat) (Test).
--   * Beide Spieler bekommen weiter DIESELBE Folge: duell_anlegen bezieht beide ein (Gegnersuche), ein Freundschafts-Duell
--     rechnet seine Folge beim Beitritt neu (vorher kannte es nur den Ersteller; gezeigt wurde bis dahin nichts). KI-Duell:
--     nur der Spieler.
--
-- Einspielen: nach raetsel-duell-schema.sql (und den Dateien, die darauf aufbauen). Wiederholbar. Pruefen:
-- raetsel-duell-gesehen-rls-test.sql (rollt zurueck), tests/server-raetsel-duell-gesehen.test.mjs (PGlite, CI-Job sql).
-- Rueckweg: raetsel-duell-gesehen-zurueck.sql. Rein additiv bis auf duell_anlegen und duell_beitreten (je eine Zeile)
-- und meine_daten() (am Ende, zeichengleich mit daten-schema.sql, neuer Block "gesehen").

create table if not exists public.duell_gesehen (
  user_id uuid not null references auth.users (id) on delete cascade,
  raetsel text not null references public.duell_raetsel (id) on delete cascade,
  zuletzt_am timestamptz not null default now(),
  primary key (user_id, raetsel)
);

alter table public.duell_gesehen enable row level security;
revoke all on table public.duell_gesehen from anon, authenticated, public;
grant select on table public.duell_gesehen to authenticated;
drop policy if exists duell_gesehen_eigene on public.duell_gesehen;
create policy duell_gesehen_eigene on public.duell_gesehen for select to authenticated using (user_id = auth.uid());

-- Folge wie duell_folge(saat), mit Gedaechtnis: je Platz zuerst ungesehen (fuer alle Spieler), sonst am laengsten nicht
-- gesehen; innerhalb derselben Stufe entscheidet md5(Saat:id) wie bisher. Fehlt im Fenster jedes Raetsel, das
-- naechstgelegene (wie bisher), bei gleichem Abstand das weniger frisch gesehene.
create or replace function public.duell_folge_gesehen(saat text, spieler uuid[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  k jsonb := public.duell_konstanten();
  n integer := (k->>'raetsel_anzahl')::integer;
  von numeric := (k->>'rampe_von')::numeric;
  bis numeric := (k->>'rampe_bis')::numeric;
  fenster integer := (k->>'rampe_fenster')::integer;
  wer uuid[] := coalesce(spieler, '{}');
  folge text[] := '{}';
  ziel integer;
  r text;
  i integer;
begin
  for i in 0..n - 1 loop
    ziel := round(von + i * (bis - von) / (n - 1));
    select d.id into r from public.duell_raetsel d
    left join lateral (select max(g.zuletzt_am) as am from public.duell_gesehen g
                       where g.raetsel = d.id and g.user_id = any (wer)) g on true
    where d.rating between ziel - fenster and ziel + fenster and d.id <> all (folge)
    order by g.am asc nulls first, md5(saat || ':' || d.id)
    limit 1;
    if r is null then
      select d.id into r from public.duell_raetsel d
      left join lateral (select max(g.zuletzt_am) as am from public.duell_gesehen g
                         where g.raetsel = d.id and g.user_id = any (wer)) g on true
      where d.id <> all (folge)
      order by abs(d.rating - ziel), g.am asc nulls first, md5(saat || ':' || d.id)
      limit 1;
    end if;
    exit when r is null;
    folge := folge || r;
  end loop;
  return folge;
end;
$$;

-- Am Ende eines gestarteten Duells: jedem Spieler mit mindestens einem Zug die gezeigten Raetsel 0 bis idx verbuchen
create or replace function public.duell_gesehen_merken()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.duell_gesehen as g (user_id, raetsel, zuletzt_am)
  select s.user_id, new.raetsel[j], now()
  from public.duell_spieler s
  cross join lateral generate_series(1, least(s.idx + 1, coalesce(cardinality(new.raetsel), 0))) j
  -- nur was es noch gibt: sonst scheiterte am Fremdschluessel das Ende des ganzen Duells
  join public.duell_raetsel d on d.id = new.raetsel[j]
  where s.duell = new.id and s.zuege > 0
  on conflict (user_id, raetsel) do update set zuletzt_am = excluded.zuletzt_am;
  return null;
end;
$$;

drop trigger if exists duell_gesehen_beim_ende on public.duelle;
create trigger duell_gesehen_beim_ende
after update of status on public.duelle
for each row
when (old.status = 'laeuft' and new.status in ('beendet', 'abgebrochen'))
execute function public.duell_gesehen_merken();

-- aus raetsel-duell-schema.sql, einzige Aenderung: die Folge kennt beide Spieler (T-077)
-- Neues Duell anlegen (nur intern: Gegnersuche, KI-Ersatz, Einladung). Gewertet und KI starten sofort (nach 3 s
-- Vorlauf), eine Freundschaft ist bis zum Beitritt offen und bekommt einen Code. Antwort: die Duell-ID.
create or replace function public.duell_anlegen(art text, a uuid, b uuid, ki_elo integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  zeichen constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  saat text := pg_catalog.gen_random_uuid()::text;
  zufall bytea;
  c text;
  i integer;
  d uuid;
  offen boolean := duell_anlegen.art = 'freundschaft' and duell_anlegen.b is null;
begin
  if offen then
    loop
      c := '';
      zufall := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
      for i in 0..5 loop
        c := c || substr(zeichen, 1 + (get_byte(zufall, i) % 32), 1);
      end loop;
      exit when not exists (select 1 from public.duelle x where x.code = c);
    end loop;
  end if;
  insert into public.duelle (art, code, a, b, ki_elo, seed, raetsel, status, start_am)
  values (duell_anlegen.art, c, duell_anlegen.a, duell_anlegen.b, duell_anlegen.ki_elo, saat,
          public.duell_folge_gesehen(saat, array_remove(array[duell_anlegen.a, duell_anlegen.b], null)),
          case when offen then 'offen' else 'laeuft' end,
          case when offen then null
               else now() + make_interval(secs => (public.duell_konstanten()->>'vorlauf_s')::integer) end)
  returning id into d;
  insert into public.duell_spieler (duell, user_id) values (d, duell_anlegen.a);
  if duell_anlegen.b is not null then
    insert into public.duell_spieler (duell, user_id) values (d, duell_anlegen.b);
  end if;
  return d;
end;
$$;

-- aus raetsel-duell-schema.sql, einzige Aenderung: beim Beitritt die Folge fuer beide Spieler neu rechnen (T-077)
-- Einem Freundschafts-Duell beitreten. Gross/klein, Leerzeichen und Bindestriche egal. Antwort { duell } oder
-- { fehler: 'DUELL_CODE' | 'DUELL_ZU_VIELE_VERSUCHE' }. Falsche Codes zaehlen in online_versuche (kein raise, das
-- rollte den Zaehler zurueck). Wer schon im Duell ist, bekommt es zurueck (kein Fehlversuch).
create or replace function public.duell_beitreten(code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c text := upper(regexp_replace(coalesce(duell_beitreten.code, ''), '[^A-Za-z0-9]', '', 'g'));
  heute date := (now() at time zone 'Europe/Berlin')::date;
  d public.duelle;
begin
  if uid is null then
    raise exception 'DUELL_ANMELDUNG';
  end if;
  perform public.duell_faellige_auswerten(uid);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('online_versuche:' || uid::text, 0));
  if coalesce((select v.anzahl from public.online_versuche v where v.user_id = uid and v.tag = heute), 0) >= 20 then
    return jsonb_build_object('fehler', 'DUELL_ZU_VIELE_VERSUCHE');
  end if;
  if c ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$' then
    select * into d from public.duelle x where x.code = c for update;
  end if;
  if d.id is not null and uid in (d.a, d.b) then
    return jsonb_build_object('duell', d.id);
  end if;
  if d.id is null or d.status <> 'offen' or d.b is not null
     or d.erstellt_am < now() - make_interval(hours => (public.duell_konstanten()->>'einladung_stunden')::integer) then
    delete from public.online_versuche v where v.tag < heute - 2;
    insert into public.online_versuche as v (user_id, tag, anzahl) values (uid, heute, 1)
    on conflict (user_id, tag) do update set anzahl = v.anzahl + 1;
    return jsonb_build_object('fehler', 'DUELL_CODE');
  end if;
  update public.duelle x
  set b = uid, status = 'laeuft', start_am = now() + make_interval(secs => (public.duell_konstanten()->>'vorlauf_s')::integer),
      raetsel = public.duell_folge_gesehen(x.seed, array[x.a, uid])
  where x.id = d.id;
  insert into public.duell_spieler (duell, user_id) values (d.id, uid);
  return jsonb_build_object('duell', d.id);
end;
$$;

revoke all on function public.duell_folge_gesehen(text, uuid[]) from public, anon, authenticated;
revoke all on function public.duell_gesehen_merken() from public, anon, authenticated;
revoke all on function public.duell_anlegen(text, uuid, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.duell_beitreten(text) from public, anon, authenticated;
grant execute on function public.duell_beitreten(text) to authenticated;

-- Datenauskunft: meine_daten() zeichengleich mit daten-schema.sql (Lehre aus dem Kaltreview R19-saison, 14.11.2026, wie
-- saison-schema.sql und weltrang-schema.sql). Flo spielt nur diese Datei ein; ohne die Kopie fehlten die gesehenen Raetsel
-- in der Auskunft. Der Rueckweg laesst sie stehen: der Block fragt to_regclass, die Tabelle bleibt.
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
