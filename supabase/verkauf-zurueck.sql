-- Rueckweg zu supabase/verkauf-schema.sql. Wiederholbar. Danach ist der Verkauf ZU: Die aktuellen Functions lesen eine
-- fehlende Funktion als AUS. Achtung: Eine Serverfassung von abo-kasse VOR dem Riegel (bis 1afe4989) kennt ihn nicht und
-- verkauft wieder, sobald produkte.kauf_link gesetzt ist. Einspielen nur Flo.

begin;

drop function if exists public.verkauf_freigegeben();
drop table if exists public.verkauf_schalter;

commit;
