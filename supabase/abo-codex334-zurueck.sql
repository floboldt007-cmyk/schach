-- Rueckweg fuer abo-codex334-schema.sql (T-063). Nur mit Flo ausfuehren, im Supabase SQL Editor.
-- Geldauftraege werden VOR dem Loeschen gesichert (Codex-Pruefung #351): Die Zeilen von abo_erstattungen (offene
-- Erstattungen aus Widerrufen sind Geld, das Kunden zusteht), abo_zahlungen, abo_streite und die Erstattungs-Sperre aus
-- abos.zahlung_zurueck_am landen als JSON in abo_rueckweg_sicherung. Diese Tabelle loescht der Rueckweg NIE; nur Flo
-- leert sie von Hand, wenn alles geklaert ist. Offene Erstattungen danach im Stripe-Dashboard von Hand erstatten:
--   select zeile from public.abo_rueckweg_sicherung where tabelle = 'abo_erstattungen' and zeile ->> 'stand' = 'offen';
-- Kuendigungen aus dem Formular (abo_vorgaenge.weg = 'formular') und die Spalte stand bleiben als Nachweis stehen; nur
-- wenn es keine Formular-Zeilen gibt, kommt die alte Pruefung des Wegs zurueck.
--
-- DANACH, in dieser Reihenfolge: abo-schema.sql und abo-beenden-schema.sql erneut ausfuehren. Sie stellen die alten
-- Fassungen von abo_wende_an, abo_hole_nach, abo_stripe_ereignis und abo_link_anlegen wieder her (beide sind wiederholbar). Erst danach
-- die alte Fassung des Webhooks (ruft abo_stripe_ereignis) wieder hochladen.
-- WIEDER VOR: Gibt es dann Stripe-Abos oder Stripe-Ereignisse, lehnt abo-codex334-schema.sql ab (ABO_STRIPE_BESTAND),
-- denn die Sicherung wird nicht zurueckgelesen. Den Rueckweg mit zahlenden Kunden also nur im Notfall gehen.

create table if not exists public.abo_rueckweg_sicherung (
  id bigserial primary key,
  tabelle text not null,
  zeile jsonb not null,
  gesichert_am timestamptz not null default now()
);
alter table public.abo_rueckweg_sicherung enable row level security;
revoke all on table public.abo_rueckweg_sicherung from anon, authenticated, public;
revoke all on sequence public.abo_rueckweg_sicherung_id_seq from anon, authenticated, public;
grant select on table public.abo_rueckweg_sicherung to service_role;

do $$
begin
  if to_regclass('public.abo_erstattungen') is not null then
    insert into public.abo_rueckweg_sicherung (tabelle, zeile) select 'abo_erstattungen', to_jsonb(e) from public.abo_erstattungen e;
  end if;
  if to_regclass('public.abo_zahlungen') is not null then
    insert into public.abo_rueckweg_sicherung (tabelle, zeile) select 'abo_zahlungen', to_jsonb(z) from public.abo_zahlungen z;
  end if;
  if to_regclass('public.abo_streite') is not null then
    insert into public.abo_rueckweg_sicherung (tabelle, zeile) select 'abo_streite', to_jsonb(s) from public.abo_streite s;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stripe_ereignisse' and column_name = 'bezug') then
    execute $q$insert into public.abo_rueckweg_sicherung (tabelle, zeile)
      select 'stripe_ereignisse.bezug', jsonb_build_object('id', e.id, 'bezug', e.bezug)
      from public.stripe_ereignisse e where e.ergebnis in ('wartet', 'fremdes_abo') and e.bezug is not null$q$;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'abos' and column_name = 'zahlung_zurueck_am') then
    execute $q$insert into public.abo_rueckweg_sicherung (tabelle, zeile)
      select 'abos.zahlung_zurueck_am', jsonb_build_object('user_id', a.user_id, 'abo_id', a.abo_id, 'zahlung_zurueck_am', a.zahlung_zurueck_am)
      from public.abos a where a.zahlung_zurueck_am is not null$q$;
  end if;
end;
$$;

drop function if exists public.abo_stripe_buchen(text, text, timestamptz, text, text, uuid, text, timestamptz, text, jsonb);
drop function if exists public.abo_wende_bezug(uuid, text, timestamptz, text, text, timestamptz, text, jsonb);
drop function if exists public.abo_formular_eingang(text, text, text, text, date, text);
drop function if exists public.abo_widerruf_abschliessen(bigint, timestamptz, integer, boolean);
drop function if exists public.abo_widerruf_eingang(uuid, text, integer);
drop function if exists public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text);
drop function if exists public.abo_kuendigung_eingang(uuid, text, text, text, text, text, date, text, boolean, text);
drop function if exists public.abo_erstattung_erledigt(text, text);
drop function if exists public.abo_erstattung_offen(uuid);
drop function if exists public.abo_erstattung_vormerken(uuid, text, text, integer);
drop function if exists public.abo_kasse_merken(uuid, text, text, timestamptz);
drop function if exists public.abo_kasse_offen(uuid);
-- abo_link_anlegen nutzt abo_versand_frei; die alte Fassung kommt mit abo-beenden-schema.sql zurueck
drop function if exists public.abo_link_anlegen(text, text, timestamptz);
drop function if exists public.abo_versand_frei(text, text);
drop table if exists public.abo_erstattungen;
drop table if exists public.abo_kassen;
drop table if exists public.abo_zahlungen;
drop table if exists public.abo_streite;
drop table if exists public.abo_versand;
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

-- letzte_zahlung_am und offene_streite legte nur ein frueherer Entwurf dieser Datei an (nie live)
alter table public.abos drop column if exists letzte_zahlung_am;
alter table public.abos drop column if exists zahlung_zurueck_am;
alter table public.stripe_ereignisse drop column if exists bezug;
alter table public.abos drop column if exists offene_streite;
