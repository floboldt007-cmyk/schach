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
-- Voraussetzung: schema.sql (profile). Mit kronen-schema.sql auch der Aufstiegsbrief, mit abo-schema.sql die
-- Premium-Pruefung (sonst ist ein Premium-Brief nie abholbar). Rueckweg: postfach-zurueck.sql. Test im SQL Editor:
-- postfach-rls-test.sql; ohne Netz: tests/server-postfach.test.mjs (PGlite). Einspielen nur Flo bzw. abo-sql nach Review.
-- Wiederholbar.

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
  perform public.postfach_begruessung_anlegen(new.user_id);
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
    insert into public.postfach_briefe (user_id, art, schluessel, inhalt, stueck_art)
    values (new.user_id, 'aufstieg', 'aufstieg:' || coalesce(to_jsonb(new) ->> 'liga', 'kronen') || ':' || new.stufe,
      jsonb_build_object('liga', coalesce(to_jsonb(new) ->> 'liga', 'kronen'), 'stufe', new.stufe, 'woche', new.woche), 'banner')
    on conflict on constraint postfach_einmal do nothing;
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
  if b.premium and not (pg_catalog.to_regprocedure('public.ist_premium_von(uuid)') is not null
      and public.ist_premium_von(uid)) then
    return jsonb_build_object('ok', false, 'grund', 'premium');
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
