-- Rueckweg zu abo-beenden-schema.sql (Kuendigen und Widerrufen, Kaltreview #334 Punkt 7).
-- Reihenfolge: ZUERST abo-vorgaenge-frist-zurueck.sql und abo-kuendigung-312k-zurueck.sql, DANN diese Datei (312k haengt an abo_vorgaenge).
-- Vorher die Function abo-beenden abschalten (supabase/ANLEITUNG.md, "Rueckweg Abo").
-- ACHTUNG: abo_vorgaenge traegt die Nachweise jeder Kuendigung und jedes Widerrufs (Datum, Uhrzeit, Art). Vor dem Lauf
-- sichern, z. B. "select * from public.abo_vorgaenge;" im SQL Editor als CSV exportieren. Solange es echte Abos gibt,
-- diesen Rueckweg NICHT gehen: Der Kuendigungsknopf (Paragraf 312k BGB) muss dann erreichbar bleiben.
-- abo_kuendigungs_links haelt nur Einmal-Links (60 Minuten gueltig), dort geht nichts Bleibendes verloren.
drop function if exists public.abo_link_verbrauchen(text);
drop function if exists public.abo_link_pruefen(text);
drop function if exists public.abo_link_anlegen(text, text, timestamptz);
drop function if exists public.abo_vorgang_eintragen(uuid, text, text, text, timestamptz, integer, boolean);
drop table if exists public.abo_kuendigungs_links;
drop table if exists public.abo_vorgaenge;
