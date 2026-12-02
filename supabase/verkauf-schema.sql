-- Verkaufsriegel (B6, 02.12.2026): EIN Schalter fuer jeden Weg in eine Bezahlseite (abo-kasse, werkstatt-kasse).
-- Standard AUS. Fehlt die Zeile, die Tabelle oder die Funktion, gilt AUS (supabase/functions/_gemeinsam/verkauf.js).
-- Kuendigung, Widerruf, Erstattung und Webhooks fragen ihn NICHT.
-- Lesen darf jeder (nur true oder false, ueber die Funktion). Schalten kann nur der Eigentuemer im SQL Editor, auch der
-- Service-Schluessel der Functions nicht:
--   update public.verkauf_schalter set freigegeben = true, geaendert_am = now();    -- oeffnen
--   update public.verkauf_schalter set freigegeben = false, geaendert_am = now();   -- schliessen
-- Wiederholbar, aendert einen gesetzten Stand nicht. Rueckweg: verkauf-zurueck.sql (danach ist der Verkauf zu).
-- Noch nicht eingespielt. Einspielen nur Flo.

begin;

create table if not exists public.verkauf_schalter (
  id boolean primary key default true check (id),
  freigegeben boolean not null default false,
  geaendert_am timestamptz not null default now()
);
insert into public.verkauf_schalter (id) values (true) on conflict (id) do nothing;
alter table public.verkauf_schalter enable row level security;
revoke all on table public.verkauf_schalter from public, anon, authenticated, service_role;

create or replace function public.verkauf_freigegeben()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.freigegeben from public.verkauf_schalter s where s.id), false);
$$;
revoke all on function public.verkauf_freigegeben() from public;
grant execute on function public.verkauf_freigegeben() to anon, authenticated, service_role;

commit;
