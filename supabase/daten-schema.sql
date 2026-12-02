-- Daten-Fundament (DSGVO, Entscheidung des Besitzers vom 22.10.2026): Partien-Archiv und pseudonyme Nutzung
-- (ohne Name und E-Mail, aber am Konto, damit Auskunft, Widerruf und Loeschung gehen),
-- nur fuer angemeldete Spieler und nur mit Freigabe in der App (Einstellung datenfreigabe, Standard aus),
-- dazu Konto loeschen (Art. 17) und Datenauskunft (Art. 15/20). Mehrfach ausfuehrbar (Muster: schema.sql).
-- Voraussetzung: schema.sql ist eingespielt (profile, spielstaende).
-- Die Browser-App schreibt nur per INSERT (Prefer: return=minimal); gelesen wird nur ueber meine_daten().

-- ---------------------------------------------------------------------------
-- Partien-Archiv: eine fertige Partie je Zeile, nur eigene Zeilen, nie aenderbar
-- ---------------------------------------------------------------------------
create table if not exists public.partien_archiv (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  bot_id text,
  farbe text,                 -- 'w' | 'b' (Farbe des Spielers)
  ergebnis text,              -- sieg | remis | niederlage
  grund text,                 -- matt, aufgabe, zeit, patt, ...
  modus text,                 -- normal | uebung | boss | frei | spiel
  zuege text,                 -- UCI durch Leerzeichen, z. B. "e2e4 e7e5 g1f3"
  klassen text,               -- Klassen-IDs je eigenem Zug durch Leerzeichen ("-" = nicht bewertet)
  genauigkeit numeric,        -- 0..100
  hinweise integer,
  zuruecknahmen integer,
  dauer_s integer,
  app_version text,
  gespielt_am timestamptz,
  erstellt_am timestamptz not null default now(),
  constraint partien_archiv_farbe check (farbe is null or farbe in ('w', 'b')),
  constraint partien_archiv_zuege_groesse check (zuege is null or char_length(zuege) <= 20000),
  constraint partien_archiv_zuege_format check (
    zuege is null or zuege ~ '^([a-h][1-8][a-h][1-8][qrbnQRBN]?)?( [a-h][1-8][a-h][1-8][qrbnQRBN]?)*$'),
  constraint partien_archiv_klassen_groesse check (klassen is null or char_length(klassen) <= 4000),
  constraint partien_archiv_klassen_format check (klassen is null or klassen ~ '^([a-z-]+)?( [a-z-]+)*$'),
  constraint partien_archiv_texte_groesse check (
    (bot_id is null or char_length(bot_id) <= 64)
    and (ergebnis is null or char_length(ergebnis) <= 32)
    and (grund is null or char_length(grund) <= 64)
    and (modus is null or char_length(modus) <= 32)
    and (app_version is null or char_length(app_version) <= 40)),
  constraint partien_archiv_zahlen check (
    (genauigkeit is null or (genauigkeit >= 0 and genauigkeit <= 100))
    and (hinweise is null or hinweise >= 0)
    and (zuruecknahmen is null or zuruecknahmen >= 0)
    and (dauer_s is null or dauer_s >= 0))
);

create index if not exists partien_archiv_user_gespielt on public.partien_archiv (user_id, gespielt_am);
create index if not exists partien_archiv_bot on public.partien_archiv (bot_id);

-- ---------------------------------------------------------------------------
-- Nutzung: kleine Ereignisse (Screen, Partie-Start, Partie-Ende, Fehler, Freigabe). Nutzer schreiben nur,
-- lesen koennen sie ihre Zeilen ausschliesslich ueber meine_daten() (Auskunft).
-- ---------------------------------------------------------------------------
create table if not exists public.nutzung (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  ereignis text not null,
  daten jsonb,
  geraet text,                -- nur Browser-Familie/OS, z. B. "iOS Safari", nie der User-Agent-String
  app_version text,
  erstellt_am timestamptz not null default now(),
  constraint nutzung_ereignis_groesse check (char_length(ereignis) between 1 and 64),
  constraint nutzung_daten_groesse check (daten is null or pg_column_size(daten) <= 2048),
  constraint nutzung_geraet_groesse check (geraet is null or char_length(geraet) <= 120),
  constraint nutzung_app_version_groesse check (app_version is null or char_length(app_version) <= 40)
);

create index if not exists nutzung_erstellt_am on public.nutzung (erstellt_am);
create index if not exists nutzung_user on public.nutzung (user_id);

-- ---------------------------------------------------------------------------
-- Zeilen-Sicherheit
-- ---------------------------------------------------------------------------
alter table public.partien_archiv enable row level security;
alter table public.nutzung enable row level security;

drop policy if exists "Eigene Partie archivieren" on public.partien_archiv;
create policy "Eigene Partie archivieren"
on public.partien_archiv for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Eigenes Archiv lesen" on public.partien_archiv;
create policy "Eigenes Archiv lesen"
on public.partien_archiv for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Eigenes Archiv loeschen" on public.partien_archiv;
create policy "Eigenes Archiv loeschen"
on public.partien_archiv for delete
to authenticated
using ((select auth.uid()) = user_id);

-- kein update: weder Policy noch Tabellenrecht

drop policy if exists "Eigene Nutzung melden" on public.nutzung;
create policy "Eigene Nutzung melden"
on public.nutzung for insert
to authenticated
with check ((select auth.uid()) = user_id);

-- kein select, update, delete fuer Nutzer (nur Besitzer/Service und meine_daten())

-- ---------------------------------------------------------------------------
-- Widerruf der Freigabe (Art. 7 Abs. 3, Art. 17 Abs. 1 lit. b): Zeitpunkt festhalten. Eine Zeile je Konto, der
-- letzte Widerruf gilt. Nutzer lesen sie nur ueber meine_daten() und schreiben sie nur ueber freigabe_widerrufen().
-- ---------------------------------------------------------------------------
create table if not exists public.freigabe_widerrufe (
  user_id uuid primary key references auth.users (id) on delete cascade,
  widerrufen_am timestamptz not null default now(),
  geloescht_partien integer not null default 0,
  geloescht_nutzung integer not null default 0
);
alter table public.freigabe_widerrufe enable row level security;

-- Supabase vergibt auf neue Tabellen in public alle Rechte (auch update und truncate, die RLS nicht abdeckt).
-- Deshalb erst alles entziehen und dann genau das Noetige vergeben.
revoke all on table public.partien_archiv, public.nutzung, public.freigabe_widerrufe from anon, authenticated, public;
grant select, insert, delete on table public.partien_archiv to authenticated;
grant insert on table public.nutzung to authenticated;

-- ---------------------------------------------------------------------------
-- Mengenbremse: Ein Konto schreibt hoechstens 300 Partien und 2000 Nutzungsereignisse in 24 Stunden (die App
-- kommt im Alltag nie in die Naehe). Darueber lehnt der Server jede weitere Zeile ab (Kennung DATEN_MENGE), damit
-- ein manipulierter Client die Tabellen nicht fluten kann. Zaehlt auch Zeilen, die dieselbe Anfrage gerade anlegt.
-- Gezaehlt wird in einer eigenen Zaehltabelle (daten_zaehler, je Konto, Tabelle und Stunde), nicht an den
-- vorhandenen Zeilen: Loeschen (direkt oder ueber freigabe_widerrufen) und neu Einfuegen setzt die Bremse also
-- nicht zurueck. Das Fenster sind die laufende und die 24 vollen Stunden davor (also 24 bis 25 Stunden). Damit ein
-- frisch eingespieltes Schema nicht bei 0 anfaengt, zaehlen zusaetzlich die vorhandenen Zeilen der letzten 24
-- Stunden (der groessere Wert gilt). Gleichzeitige Anfragen eines Kontos zaehlen nacheinander (Sperre je Konto und
-- Tabelle bis zum Ende der Transaktion). Die Zaehler enthalten keine Inhalte. Aelter als 48 Stunden zaehlen sie nicht
-- mehr und werden beim naechsten Aufraeumen fuer ALLE Konten geloescht (daten_zaehler_aufraeumen): bei jeder neuen
-- geteilten Zeile irgendeines Kontos, bei jedem Widerruf, bei jeder Datenauskunft und, wenn online-schema.sql
-- eingespielt ist, bei jedem online_erstelle und online_meine. So bleiben sie auch fuer ein Konto, das nach einem
-- Widerruf nichts mehr teilt, nicht stehen. Ohne jede Aktivitaet auf dem Server laeuft kein Aufraeumen; dafuer liesse
-- sich pg_cron einschalten. Mit dem Konto verschwinden sie sofort (on delete cascade). Sie stehen in der
-- Datenauskunft (meine_daten, mengenzaehler); die Auskunft raeumt vorher auf, zeigt also keine abgelaufenen.
-- ---------------------------------------------------------------------------
create table if not exists public.daten_zaehler (
  user_id uuid not null references auth.users (id) on delete cascade,
  tabelle text not null,
  stunde timestamptz not null,
  anzahl integer not null default 0,
  primary key (user_id, tabelle, stunde),
  constraint daten_zaehler_tabelle check (tabelle in ('partien_archiv', 'nutzung'))
);
-- fuer das Aufraeumen ueber alle Konten
create index if not exists daten_zaehler_stunde on public.daten_zaehler (stunde);
alter table public.daten_zaehler enable row level security;
-- kein Recht fuer Nutzer (weder lesen noch schreiben); geschrieben wird nur ueber den Trigger unten
revoke all on table public.daten_zaehler from anon, authenticated, public;

-- Zaehler, die aelter als 48 Stunden sind, fuer alle Konten loeschen (nur intern, kein Recht fuer Nutzer). Zeilen, die
-- gerade ein anderer Aufruf sperrt, bleiben fuer das naechste Mal (skip locked); hoechstens 1000 je Aufruf.
create or replace function public.daten_zaehler_aufraeumen()
returns void
language plpgsql
set search_path = ''
as $$
begin
  delete from public.daten_zaehler t
  where (t.user_id, t.tabelle, t.stunde) in (
    select z.user_id, z.tabelle, z.stunde from public.daten_zaehler z
    where z.stunde < pg_catalog.date_trunc('hour', now()) - interval '48 hours'
    limit 1000
    for update skip locked);
end;
$$;
revoke all on function public.daten_zaehler_aufraeumen() from anon, authenticated, public;

create or replace function public.daten_mengenbremse()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  grenze integer := tg_argv[0]::integer;
  v_stunde timestamptz := date_trunc('hour', now());
  gezaehlt integer;
  vorhanden integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('daten_zaehler:' || tg_table_name || ':' || new.user_id::text, 0));
  select coalesce(sum(z.anzahl), 0) into gezaehlt from public.daten_zaehler z
  where z.user_id = new.user_id and z.tabelle = tg_table_name and z.stunde >= v_stunde - interval '24 hours';
  if tg_table_name = 'partien_archiv' then
    select count(*) into vorhanden from public.partien_archiv a
    where a.user_id = new.user_id and a.erstellt_am > now() - interval '24 hours';
  else
    select count(*) into vorhanden from public.nutzung u
    where u.user_id = new.user_id and u.erstellt_am > now() - interval '24 hours';
  end if;
  if greatest(gezaehlt, vorhanden) >= grenze then
    raise exception 'DATEN_MENGE';
  end if;
  insert into public.daten_zaehler as z (user_id, tabelle, stunde, anzahl)
  values (new.user_id, tg_table_name, v_stunde, 1)
  on conflict (user_id, tabelle, stunde) do update set anzahl = z.anzahl + 1;
  -- alte Zaehler aller Konten weg, nicht nur die eigenen (sonst blieben sie nach einem Widerruf stehen)
  perform public.daten_zaehler_aufraeumen();
  return new;
end;
$$;
revoke all on function public.daten_mengenbremse() from anon, authenticated, public;

drop trigger if exists partien_archiv_mengenbremse on public.partien_archiv;
create trigger partien_archiv_mengenbremse
before insert on public.partien_archiv
for each row execute function public.daten_mengenbremse('300');

drop trigger if exists nutzung_mengenbremse on public.nutzung;
create trigger nutzung_mengenbremse
before insert on public.nutzung
for each row execute function public.daten_mengenbremse('2000');

-- ---------------------------------------------------------------------------
-- Freigabe widerrufen: loescht alles bisher Geteilte des Aufrufers (Archiv und Nutzung) und haelt den Zeitpunkt
-- fest. Mehrfach aufrufbar. Die App ruft das beim Ausschalten (offline: beim naechsten Start, immer vor neuem Senden).
-- Die laufenden Zaehler der Mengenbremse (daten_zaehler, nur Zahlen) bleiben bis zu 48 Stunden stehen, sonst setzte
-- ein Widerruf die Bremse zurueck. Aeltere Zaehler (aller Konten) raeumt der Widerruf dabei weg.
-- ---------------------------------------------------------------------------
create or replace function public.freigabe_widerrufen()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  n_partien integer;
  n_nutzung integer;
  am timestamptz := now();
begin
  if uid is null then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  delete from public.partien_archiv where user_id = uid;
  get diagnostics n_partien = row_count;
  delete from public.nutzung where user_id = uid;
  get diagnostics n_nutzung = row_count;
  perform public.daten_zaehler_aufraeumen();
  insert into public.freigabe_widerrufe (user_id, widerrufen_am, geloescht_partien, geloescht_nutzung)
  values (uid, am, n_partien, n_nutzung)
  on conflict (user_id) do update
    set widerrufen_am = excluded.widerrufen_am,
        geloescht_partien = public.freigabe_widerrufe.geloescht_partien + excluded.geloescht_partien,
        geloescht_nutzung = public.freigabe_widerrufe.geloescht_nutzung + excluded.geloescht_nutzung;
  return jsonb_build_object('widerrufen_am', am, 'geloescht_partien', n_partien, 'geloescht_nutzung', n_nutzung);
end;
$$;

revoke execute on function public.freigabe_widerrufen() from public, anon;
grant execute on function public.freigabe_widerrufen() to authenticated;

-- ---------------------------------------------------------------------------
-- Konto loeschen (Art. 17): alles des Aufrufers, zuletzt der Auth-Nutzer selbst. Laeuft als Besitzer der
-- Funktion (security definer), damit auch auth.users erreichbar ist; der Aufrufer kommt nur an sich selbst.
-- Mit dem Auth-Nutzer verschwinden per on delete cascade auch Identitaeten (Google), Sitzungen, Online-Partien
-- (partien_online, falls eingespielt) und der Widerrufs-Vermerk. Das Anmeldeprotokoll von Supabase
-- (auth.audit_log_entries: E-Mail und IP je Anmeldung, ohne Fremdschluessel) wird hier ebenfalls geloescht, soweit
-- die Rechte reichen; fehlt die Tabelle oder das Recht, laeuft die Loeschung trotzdem durch. Nicht erreichbar sind
-- Server-Logs und Sicherungen des Anbieters: Sie laufen nach dessen Fristen ab (Datenschutzerklaerung).
-- Werkstatt (werkstatt-schema.sql, falls eingespielt): Die Altersangabe geht per Kaskade mit. Besitz, Reservierungen,
-- Zustimmungen und Sonderstuecke bleiben pseudonym (on delete set null: user_id wird leer, eine Editions-Nummer bleibt
-- vergeben, die Zahlungs-ID bleibt fuer die gesetzliche Aufbewahrungsfrist).
-- ---------------------------------------------------------------------------
create or replace function public.konto_loeschen()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  delete from public.nutzung where user_id = uid;
  delete from public.partien_archiv where user_id = uid;
  delete from public.spielstaende where user_id = uid;
  delete from public.profile where user_id = uid;
  begin
    delete from auth.audit_log_entries e where e.payload ->> 'actor_id' = uid::text;
  exception
    when undefined_table or insufficient_privilege then null;
  end;
  delete from auth.users where id = uid;
end;
$$;

revoke execute on function public.konto_loeschen() from public, anon;
grant execute on function public.konto_loeschen() to authenticated;

-- ---------------------------------------------------------------------------
-- Datenauskunft (Art. 15/20): alles, was der Server ueber den Aufrufer hat. Vom Spielstand nur die Metadaten
-- (den Stand selbst hat der Spieler schon lokal und ueber die Sicherung).
-- ---------------------------------------------------------------------------
-- Online-Partien und Fehlversuche beim Beitreten (online-schema.sql), das Abo (abo-schema.sql), die Werkstatt
-- (werkstatt-schema.sql: Altersangabe, Besitz, Reservierungen, Zustimmungen, Sonderstuecke), die Liga mit Kronen
-- (kronen-schema.sql), die Visitenkarte mit Erfolgen und Talern (karte-schema.sql), seit 09.11.2026 auch die
-- Stripe-Ereignisse zum Abo, Editions-Ereignisse, Frag den Coach (coach-schema.sql), der Schulmodus (schule-schema.sql)
-- und das Anmeldeprotokoll
-- kommen nur dazu, wenn es sie gibt: Die Datei laeuft so in jeder Reihenfolge und auch ohne diese Schemata. Fehlt
-- eines, stehen die Schluessel trotzdem da (null bzw. leere Liste). Vorher wird aufgeraeumt (alte Zaehler, und mit dem
-- Online-Schema online_aufraeumen: alte Einladungen, haengende Partien, alte Fehlversuche), damit die Auskunft nichts
-- zeigt, was laut Doku schon geloescht sein muesste.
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
