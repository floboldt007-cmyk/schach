-- Verkaufsriegel (B6/B8, 02.12.2026): EIN Schalter fuer jeden Weg in eine Bezahlseite (abo-kasse, werkstatt-kasse).
--   zu     kein Verkauf (Standard; gilt auch, wenn Zeile, Tabelle oder Funktion fehlt: _gemeinsam/verkauf.js)
--   test   nur Bezahlseiten mit Stripe-Testschluessel (kein echtes Geld)
--   offen  Verkauf frei
-- Kuendigung, Widerruf, Erstattung und Webhooks fragen ihn NICHT.
-- Lesen darf jeder (nur das Wort, ueber die Funktion). Schalten kann nur der Eigentuemer im SQL Editor, auch der
-- Service-Schluessel der Functions nicht:
--   update public.verkauf_schalter set stand = 'zu', geaendert_am = now();      -- schliessen
--   update public.verkauf_schalter set stand = 'test', geaendert_am = now();    -- Probekauf
--   update public.verkauf_schalter set stand = 'offen', geaendert_am = now();   -- oeffnen
-- Wiederholbar, aendert einen gesetzten Stand nicht. Rueckweg: verkauf-zurueck.sql (danach ist der Verkauf zu).
-- Noch nicht eingespielt. Einspielen nur Flo.

begin;

create table if not exists public.verkauf_schalter (
  id boolean primary key default true check (id),
  stand text not null default 'zu' check (stand in ('zu', 'test', 'offen')),
  geaendert_am timestamptz not null default now()
);
insert into public.verkauf_schalter (id) values (true) on conflict (id) do nothing;
alter table public.verkauf_schalter enable row level security;
revoke all on table public.verkauf_schalter from public, anon, authenticated, service_role;

create or replace function public.verkauf_stand()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.stand from public.verkauf_schalter s where s.id), 'zu');
$$;
revoke all on function public.verkauf_stand() from public;
grant execute on function public.verkauf_stand() to anon, authenticated, service_role;

commit;
