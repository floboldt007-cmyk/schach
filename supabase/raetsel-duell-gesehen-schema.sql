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
-- Rueckweg: raetsel-duell-gesehen-zurueck.sql. Rein additiv bis auf duell_anlegen und duell_beitreten (je eine Zeile).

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
  where s.duell = new.id and s.zuege > 0 and new.raetsel[j] is not null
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
