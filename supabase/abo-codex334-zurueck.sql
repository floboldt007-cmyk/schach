-- Rueckweg fuer abo-codex334-schema.sql (T-063). Nur mit Flo ausfuehren, im Supabase SQL Editor.
-- Geldauftraege werden VOR dem Loeschen gesichert (Codex-Pruefung #351): Die Zeilen von abo_erstattungen (offene
-- Erstattungen aus Widerrufen sind Geld, das Kunden zusteht), abo_zahlungen, abo_streite und die Erstattungs-Sperre aus
-- abos.zahlung_zurueck_am landen als JSON in abo_rueckweg_sicherung. Diese Tabelle loescht der Rueckweg NIE; nur Flo
-- leert sie von Hand, wenn alles geklaert ist. Offene Erstattungen danach im Stripe-Dashboard von Hand erstatten:
--   select zeile from public.abo_rueckweg_sicherung where tabelle = 'abo_erstattungen' and zeile ->> 'stand' is distinct from 'erledigt';
-- 'offen' und 'hand': noch auszuzahlen (vorher im Dashboard nachsehen). 'pruefen': bezahlt, aber vielleicht doppelt, nur
-- nachsehen, nichts auszahlen.
-- Kuendigungen aus dem Formular (abo_vorgaenge.weg = 'formular') und die Spalten stand und pruefgrund bleiben als Nachweis stehen,
-- auch die erweiterte Pruefung des Wegs: der Rueckweg-Modus (Schritt 2) speichert weiter Formular-Kuendigungen.
--
-- VORHER: Kauf-Knopf aus und Kasse abschalten (ANLEITUNG "Rueckweg Abo", Schritte 1 und 2).
-- DANACH, in dieser Reihenfolge (Codex d1dc4bcf Befund 5: SQL allein reicht nicht, die Functions der neuen Fassung rufen
-- entfernte Datenbank-Funktionen auf; bis Schritt 2 fertig ist, antworten Kuendigen und Widerrufen mit 503):
--   1. abo-schema.sql und abo-beenden-schema.sql erneut ausfuehren. Sie stellen die alten Fassungen von abo_wende_an,
--      abo_hole_nach, abo_stripe_ereignis und abo_link_anlegen wieder her (beide sind wiederholbar).
--   2. Webhook und Kasse in der Serverfassung VOR dieser Datei bereitstellen, Commit 8aa982dfdf8c4ffb88f53189b79594255e5493f9:
--        git worktree add --detach ../schach-rueckweg 8aa982dfdf8c4ffb88f53189b79594255e5493f9   (dann dort:)
--        npx supabase functions deploy stripe-webhook --no-verify-jwt
--        npx supabase functions deploy abo-kasse        (erst, wenn wieder verkauft werden soll)
--      abo-beenden BLEIBT in der aktuellen Fassung (die alte versteht das Formular der App nicht), nur umgeschaltet:
--        npx supabase secrets set ABO_RUECKWEG=1
--      Dann wird jede Kuendigung und jeder Widerruf nur gespeichert (abo_vorgaenge, stand 'eingegangen') und per Mail an
--      ABO_MAIL_ABSENDER gemeldet. Taeglich von Hand bei Stripe ausfuehren und dem Kunden bestaetigen.
-- Danach 15 Minuten warten, bevor Auftraege von Hand erstattet werden: ein laufender Aufruf der neuen Fassung kann noch
-- zahlen (lauf_bis in der gesicherten Zeile von abo_erstattungen). Erst im Dashboard nachsehen, dann hoechstens den Rest erstatten.
-- Links "Das war ich nicht" aus schon verschickten Mails wirken danach nicht mehr (Ruecknahme von Hand bei Stripe).
-- Alle Vorgaenge mit stand 'eingegangen' in abo_vorgaenge von Hand erledigen.
-- WIEDER VOR: npx supabase secrets unset ABO_RUECKWEG (nach dem Einspielen). Gibt es dann Stripe-Abos oder Stripe-Ereignisse, lehnt abo-codex334-schema.sql ab (ABO_STRIPE_BESTAND),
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

-- EINE Anweisung (Codex d1dc4bcf, Verdacht): sperren, kopieren, loeschen. Die Sperren halten bis zum Ende, auch wenn die
-- Datei ohne umschliessende Transaktion laeuft; parallele Schreiber warten und finden danach nichts mehr vor (503, nichts
-- halb gespeichert). Bekommt sie die Sperren nicht (Deadlock oder 20 s), bricht sie ab und hat nichts geaendert: nochmal.
do $$
declare
  v text;
begin
  perform set_config('lock_timeout', '20s', true);
  -- zuerst den Wiederholer ausplanen, dann verliert jede offene Zeile ihre Automatik (sie bleibt Handarbeit)
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule(jobid) from cron.job where jobname = 'abo-nachholen'$q$;
  end if;
  foreach v in array array['abos', 'stripe_ereignisse', 'abo_vorgaenge', 'abo_zahlungen', 'abo_streite', 'abo_erstattungen', 'abo_kassen', 'abo_versand', 'abo_ruecknahmen', 'abo_laeufe'] loop
    if to_regclass('public.' || v) is not null then
      execute format('lock table public.%I in access exclusive mode', v);
    end if;
  end loop;
  foreach v in array array['abo_erstattungen', 'abo_zahlungen', 'abo_streite'] loop
    if to_regclass('public.' || v) is not null then
      execute format('insert into public.abo_rueckweg_sicherung (tabelle, zeile) select %L, to_jsonb(x) from public.%I x', v, v);
    end if;
  end loop;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stripe_ereignisse' and column_name = 'bezug') then
    execute $q$insert into public.abo_rueckweg_sicherung (tabelle, zeile)
      select 'stripe_ereignisse.bezug', jsonb_build_object('id', e.id, 'ergebnis', e.ergebnis, 'bezug', e.bezug)
      from public.stripe_ereignisse e where e.bezug is not null$q$;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'abos' and column_name = 'zahlung_zurueck_am') then
    execute $q$insert into public.abo_rueckweg_sicherung (tabelle, zeile)
      select 'abos.zahlung_zurueck_am', jsonb_build_object('user_id', a.user_id, 'abo_id', a.abo_id, 'zahlung_zurueck_am', a.zahlung_zurueck_am)
      from public.abos a where a.zahlung_zurueck_am is not null$q$;
  end if;
  drop table if exists public.abo_erstattungen;
  drop table if exists public.abo_kassen;
  drop table if exists public.abo_zahlungen;
  drop table if exists public.abo_streite;
  drop table if exists public.abo_versand;
  if to_regclass('public.abo_ruecknahmen') is not null then
    drop function if exists public.abo_ruecknahme_grund(public.abo_ruecknahmen, integer);
  end if;
  drop table if exists public.abo_ruecknahmen;
  drop table if exists public.abo_laeufe;
  drop table if exists public.abo_meldungen;
  drop table if exists public.abo_nachhol_token;
  drop table if exists public.abo_nachhol_ziel;
  drop function if exists public.abo_nachhol_nehmen(integer);
  drop index if exists public.abo_vorgaenge_nachholen;
  alter table public.abo_vorgaenge drop column if exists nachhol_ab, drop column if exists nachhol_versuche;
  -- letzte_zahlung_am und offene_streite legte nur ein frueherer Entwurf dieser Datei an (nie live)
  alter table public.abos drop column if exists letzte_zahlung_am, drop column if exists offene_streite, drop column if exists zahlung_zurueck_am;
  alter table public.stripe_ereignisse drop column if exists bezug;
end;
$$;

drop function if exists public.abo_nachhol_anstoss();
drop function if exists public.abo_nachhol_token_nehmen(text);
drop function if exists public.abo_nachhol_ueberfaellig();
drop function if exists public.abo_meldung_nehmen(bigint, text, text);
drop function if exists public.abo_meldung_zurueck(bigint, text);
drop function if exists public.abo_meldung_fertig(bigint, text);
drop function if exists public.abo_meldung_offen();
drop function if exists public.abo_nachhol_erstattung();
drop function if exists public.abo_nachhol_faellig(interval);
drop function if exists public.abo_lauf_darf(text, uuid, integer, bigint, boolean);
drop function if exists public.abo_kuendigung_aufgehoben(text, bigint, timestamptz, bigint, boolean);
drop function if exists public.abo_kuendigung_verlaengert_fertig(bigint, uuid, timestamptz, timestamptz, text, text);
drop function if exists public.abo_kuendigung_verlaengert(text, bigint, timestamptz);
drop function if exists public.abo_kuendigung_alte(text, bigint, timestamptz);
drop function if exists public.abo_ruecknahme_anlegen(text, bigint, bigint, bigint, bigint);
drop function if exists public.abo_ruecknahme_greifen(text);
drop function if exists public.abo_ruecknahme_abschliessen(text, uuid);
drop function if exists public.abo_ruecknahme_pruefen(text, uuid);
drop function if exists public.abo_lauf_nehmen(text, text);
drop function if exists public.abo_lauf_gilt(text, uuid, integer);
drop function if exists public.abo_lauf_freigeben(text, uuid);
drop function if exists public.abo_vorgang_pruefen(bigint, text, boolean);
drop function if exists public.abo_ruecknahme_neuer(text, bigint);
drop function if exists public.abo_erklaerung_echt(text, text, text, boolean);
drop function if exists public.abo_stripe_buchen(text, text, timestamptz, text, text, uuid, text, timestamptz, text, jsonb);
drop function if exists public.abo_wende_bezug(uuid, text, timestamptz, text, text, timestamptz, text, jsonb);
drop function if exists public.abo_formular_eingang(text, text, text, text, date, text);
drop function if exists public.abo_widerruf_abschliessen(bigint, timestamptz, integer, boolean);
drop function if exists public.abo_widerruf_eingang(uuid, text, integer);
drop function if exists public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text, uuid);
drop function if exists public.abo_kuendigung_eingang(uuid, text, text, text, text, text, date, text, boolean, text);
drop function if exists public.abo_erstattung_erledigt(text, text);
drop function if exists public.abo_erstattung_beanspruchen(text);
drop function if exists public.abo_erstattung_von_hand(text);
drop function if exists public.abo_erstattung_pruefen(text, text);
drop function if exists public.abo_erstattung_offen(uuid);
drop function if exists public.abo_erstattung_vormerken(uuid, text, text, integer);
drop function if exists public.abo_kasse_merken(uuid, text, text, timestamptz);
drop function if exists public.abo_kasse_offen(uuid);
-- abo_link_anlegen nutzt abo_versand_frei; die alte Fassung kommt mit abo-beenden-schema.sql zurueck
drop function if exists public.abo_link_anlegen(text, text, timestamptz);
drop function if exists public.abo_versand_frei(text, text);
drop function if exists public.abo_grund_technisch(text);
drop index if exists public.abo_vorgaenge_formular;
