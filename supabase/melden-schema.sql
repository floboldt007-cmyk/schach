-- Spieler melden (T-012 Teil B, R34, 01.12.2026). NOCH NICHT EINGESPIELT, einspielen nur Flo.
-- Voraussetzung: schema.sql (public.profile). online-schema.sql ist freiwillig: ohne sie gibt es nur das Melden per Name.
-- Wiederholbar. Rueckweg: supabase/melden-zurueck.sql. Tests: tests/server-melden.test.mjs (PGlite),
-- supabase/melden-rls-test.sql (im Supabase SQL Editor, nach dem Einspielen).
--
-- Entschieden ist das Melden seit dem 30.10.2026 (ENTSCHEIDUNGEN "Spieler melden"). Ideenquelle war PR #204 (Zweig
-- claude/namen-melden), neu gebaut auf dem heutigen Stand, ohne den Namensfilter (den deckt benutzername-sperre ab).
--
-- Was die Datei tut:
-- - Tabelle public.meldungen: wer (Melder), wen (Gemeldeter), Grund, freiwilliger Text bis 300 Zeichen, der Name zum
--   Zeitpunkt der Meldung, die gemeinsame Online-Partie (falls aus einer Partie gemeldet), Tag und Zeitpunkt, Stand fuer
--   Flo. RLS an, KEINE Policy und KEIN Tabellenrecht: niemand liest oder schreibt die Tabelle ueber die App, auch der
--   Melder und der Gemeldete nicht. Angelegt wird eine Meldung nur ueber melde_spieler, und dort ist der Melder immer
--   auth.uid() (eine Meldung im Namen eines anderen geht nicht).
-- - melde_stand(): wie viele Meldungen heute noch gehen. Die App fragt das, bevor sie den Knopf zeigt. Fehlt diese Datei
--   auf dem Server, gibt es die Funktion nicht und der Knopf bleibt weg (das ist der Schalter: ohne SQL aus).
-- - melde_spieler(name, grund, notiz, partie): hoechstens 5 Meldungen je Konto und Tag, denselben Spieler einmal je Tag
--   (ein zweiter Versuch antwortet "schon gemeldet" und legt keine Zeile an). Aus einer Online-Partie bestimmt der
--   Server den Gegner selbst, nur fuer Teilnehmer. Es passiert nichts von selbst: keine Sperre, kein Umbenennen.
-- - Speicherdauer 6 Monate (melden_konstanten, ein Wert): aeltere Meldungen loescht jeder Aufruf von melde_spieler und,
--   wenn pg_cron an ist, ein taeglicher Lauf. Mit dem Konto des Melders oder des Gemeldeten verschwinden seine Zeilen
--   (on delete cascade, wie bei allen Tabellen mit Konto-Bezug).

create table if not exists public.meldungen (
  id bigserial primary key,
  melder uuid not null references auth.users (id) on delete cascade,
  gemeldet uuid not null references auth.users (id) on delete cascade,
  grund text not null,
  notiz text,
  -- der Name, wie er beim Melden hiess (danach kann er sich aendern)
  gemeldeter_name text,
  -- die gemeinsame Online-Partie, wenn aus einer Partie gemeldet wurde (ohne Fremdschluessel: Partien werden aufgeraeumt)
  partie uuid,
  tag date not null,
  am timestamptz not null default now(),
  -- fuer Flo: 'offen', 'erledigt' oder 'abgelehnt' (im Dashboard gesetzt, die App liest das nie)
  stand text not null default 'offen',
  constraint meldungen_grund check (grund in ('name', 'verhalten', 'sonstiges')),
  constraint meldungen_notiz check (notiz is null or char_length(notiz) between 1 and 300),
  constraint meldungen_stand check (stand in ('offen', 'erledigt', 'abgelehnt')),
  constraint meldungen_nicht_selbst check (melder <> gemeldet),
  constraint meldungen_einmal_je_tag unique (melder, gemeldet, tag)
);
create index if not exists meldungen_gemeldet on public.meldungen (gemeldet, am);
create index if not exists meldungen_am on public.meldungen (am);

alter table public.meldungen enable row level security;
-- keine Policy und kein Tabellenrecht (Supabase vergibt sonst Standardrechte an anon und authenticated)
revoke all on table public.meldungen from anon, authenticated, public;
revoke all on sequence public.meldungen_id_seq from anon, authenticated, public;

create or replace function public.melden_konstanten()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('max_je_tag', 5, 'notiz_max', 300, 'gruende', jsonb_build_array('name', 'verhalten', 'sonstiges'),
    'monate', 6);
$$;

-- Der Melde-Tag: Europe/Berlin, Tagesgrenze 4:00 Uhr (wie js/tag.js und coach_tag). Die 4 Stunden gehen von der
-- Wanduhr ab, damit auch am Tag der Zeitumstellung 3:59 Ortszeit zum Vortag gehoert.
create or replace function public.melden_tag()
returns date
language sql
stable
set search_path = ''
as $$
  select ((now() at time zone 'Europe/Berlin') - interval '4 hours')::date;
$$;

-- Loescht Meldungen, die aelter als die Speicherdauer sind. Antwort: Zahl der geloeschten Zeilen. Nur fuer den Server
-- (melde_spieler, pg_cron), nie fuer Nutzer.
create or replace function public.meldungen_aufraeumen()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  delete from public.meldungen m
  where m.am < now() - pg_catalog.make_interval(months => (public.melden_konstanten() ->> 'monate')::integer);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Wie viele Meldungen heute noch gehen: { max, rest, notiz_max } oder { fehler: 'MELDEN_ANMELDEN' }.
create or replace function public.melde_stand()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  k jsonb := public.melden_konstanten();
  n integer;
begin
  if uid is null then
    return jsonb_build_object('fehler', 'MELDEN_ANMELDEN');
  end if;
  select count(*) into n from public.meldungen m where m.melder = uid and m.tag = public.melden_tag();
  return jsonb_build_object('max', (k ->> 'max_je_tag')::integer, 'rest', greatest(0, (k ->> 'max_je_tag')::integer - n),
    'notiz_max', (k ->> 'notiz_max')::integer);
end;
$$;

-- Meldet einen Spieler. Antwort { ok: true, rest } oder { ok: true, schon: true } (heute schon gemeldet, keine neue
-- Zeile) oder { fehler: 'MELDEN_...' }: ANMELDEN, UNGUELTIG (Grund, Text oder Name), UNBEKANNT (kein Spieler mit diesem
-- Namen, keine gemeinsame Partie), SELBST, GRENZE (5 je Tag).
create or replace function public.melde_spieler(name text, grund text, notiz text default null, partie uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  k jsonb := public.melden_konstanten();
  ziel uuid;
  ziel_name text;
  heute date := public.melden_tag();
  text_sauber text;
  n integer;
begin
  if uid is null then
    return jsonb_build_object('fehler', 'MELDEN_ANMELDEN');
  end if;
  if grund is null or not (k -> 'gruende' ? grund) then
    return jsonb_build_object('fehler', 'MELDEN_UNGUELTIG');
  end if;
  -- Steuerzeichen raus, Raender weg; leer zaehlt als kein Text
  text_sauber := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(notiz, ''), '[[:cntrl:]]+', ' ', 'g')), '');
  if text_sauber is not null and pg_catalog.char_length(text_sauber) > (k ->> 'notiz_max')::integer then
    return jsonb_build_object('fehler', 'MELDEN_UNGUELTIG');
  end if;
  if partie is not null then
    -- der Gegner der gemeinsamen Online-Partie (nur fuer Teilnehmer; ohne Online-Schema gibt es keine Partie)
    if pg_catalog.to_regclass('public.partien_online') is not null then
      execute 'select case when p.weiss = $1 then p.schwarz when p.schwarz = $1 then p.weiss end
               from public.partien_online p where p.id = $2' into ziel using uid, partie;
    end if;
  elsif name is not null and name ~ '^[A-Za-z0-9_]{3,20}$' then
    select p.user_id into ziel from public.profile p where pg_catalog.lower(p.benutzername) = pg_catalog.lower(name);
  else
    return jsonb_build_object('fehler', 'MELDEN_UNGUELTIG');
  end if;
  if ziel is null then
    return jsonb_build_object('fehler', 'MELDEN_UNBEKANNT');
  end if;
  if ziel = uid then
    return jsonb_build_object('fehler', 'MELDEN_SELBST');
  end if;
  select p.benutzername into ziel_name from public.profile p where p.user_id = ziel;
  -- zwei gleichzeitige Meldungen desselben Kontos nacheinander, damit die Tagesgrenze haelt
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('melden:' || uid::text, 0));
  perform public.meldungen_aufraeumen();
  if exists (select 1 from public.meldungen m where m.melder = uid and m.gemeldet = ziel and m.tag = heute) then
    return jsonb_build_object('ok', true, 'schon', true);
  end if;
  select count(*) into n from public.meldungen m where m.melder = uid and m.tag = heute;
  if n >= (k ->> 'max_je_tag')::integer then
    return jsonb_build_object('fehler', 'MELDEN_GRENZE');
  end if;
  insert into public.meldungen (melder, gemeldet, grund, notiz, gemeldeter_name, partie, tag)
  values (uid, ziel, grund, text_sauber, ziel_name, partie, heute);
  return jsonb_build_object('ok', true, 'rest', (k ->> 'max_je_tag')::integer - n - 1);
end;
$$;

revoke all on function public.melden_konstanten() from public, anon, authenticated;
revoke all on function public.melden_tag() from public, anon, authenticated;
revoke all on function public.meldungen_aufraeumen() from public, anon, authenticated;
revoke all on function public.melde_stand() from public, anon, authenticated;
revoke all on function public.melde_spieler(text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.melde_stand() to authenticated;
grant execute on function public.melde_spieler(text, text, text, uuid) to authenticated;

-- ---------- Speicherdauer auch ohne neue Meldungen (pg_cron, taeglich 4:30 UTC) ----------
-- Gleicher Name = Job wird ersetzt, die Datei bleibt wiederholbar. Ohne pg_cron nur ein Hinweis; dann raeumt nur
-- melde_spieler auf, und alte Zeilen bleiben liegen, solange niemand meldet.
do $cron$
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    execute $sql$select cron.schedule('meldungen-aufraeumen', '30 4 * * *', 'select public.meldungen_aufraeumen()')$sql$;
    raise notice 'Melden: taegliches Aufraeumen eingeplant (meldungen-aufraeumen)';
  else
    raise notice 'Melden: pg_cron ist nicht eingeschaltet, alte Meldungen loescht nur melde_spieler';
  end if;
end;
$cron$;
