-- Rueckweg fuer abo-codex334-schema.sql (T-063). Nur mit Flo ausfuehren, im Supabase SQL Editor.
-- VORHER SICHERN: abo_erstattungen enthaelt offene Erstattungen aus Widerrufen (Spalte stand = 'offen'). Diese Zeilen
-- sind Geld, das Kunden zusteht. Vor dem Rueckweg exportieren (Table Editor, Export CSV) und offene von Hand im
-- Stripe-Dashboard erstatten.
-- Kuendigungen aus dem Formular (abo_vorgaenge.weg = 'formular') und die Spalte stand bleiben als Nachweis stehen; nur
-- wenn es keine Formular-Zeilen gibt, kommt die alte Pruefung des Wegs zurueck.
--
-- DANACH, in dieser Reihenfolge: abo-schema.sql und abo-beenden-schema.sql erneut ausfuehren. Sie stellen die alten
-- Fassungen von abo_wende_an, abo_stripe_ereignis und abo_link_anlegen wieder her (beide sind wiederholbar).

drop function if exists public.abo_formular_eingang(text, text, text, text, date, text);
drop function if exists public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text);
drop function if exists public.abo_kuendigung_eingang(uuid, text, text, text, text, text, date, text, boolean, text);
drop function if exists public.abo_erstattung_erledigt(text, text);
drop function if exists public.abo_erstattung_offen(uuid);
drop function if exists public.abo_erstattung_vormerken(uuid, text, text, integer);
drop function if exists public.abo_kasse_merken(uuid, text, text, timestamptz);
drop function if exists public.abo_kasse_offen(uuid);
drop table if exists public.abo_erstattungen;
drop table if exists public.abo_kassen;
drop index if exists public.abo_vorgaenge_formular;

do $$
begin
  if to_regclass('public.abo_vorgaenge') is not null
    and not exists (select 1 from public.abo_vorgaenge where weg = 'formular') then
    alter table public.abo_vorgaenge drop constraint if exists abo_vorgaenge_weg;
    alter table public.abo_vorgaenge add constraint abo_vorgaenge_weg check (weg in ('angemeldet', 'link'));
  elsif to_regclass('public.abo_vorgaenge') is not null then
    raise notice 'abo_vorgaenge hat Kuendigungen aus dem Formular: Pruefung des Wegs bleibt erweitert (Nachweis)';
  end if;
end;
$$;

alter table public.abos drop column if exists letzte_zahlung_am;
alter table public.abos drop column if exists zahlung_zurueck_am;
alter table public.abos drop column if exists offene_streite;
