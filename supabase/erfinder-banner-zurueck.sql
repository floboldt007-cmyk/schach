-- Rueckweg zu supabase/erfinder-banner-schema.sql (T-054): Trigger, Funktionen und die Belege mit quelle 'sonder'
-- wieder weg, der Check banner_besitz_quelle wie in verwaltung-schema.sql. Eine gespeicherte Wahl 'erfinder-blatt-0'
-- bleibt in karte_wahl stehen, karte_von zeigt dann wieder 'start' (Banner ohne Besitz). Das Sonderstueck selbst und
-- der Rahmen erfinder-blatt-0 (karte-besitz-sicht-schema.sql) bleiben unberuehrt.
-- Einspielen nur Flo. Test: tests/server-erfinder-banner.test.mjs. Wiederholbar.

begin;

drop trigger if exists erfinder_banner_beleg on public.sonderstuecke;
drop function if exists public.erfinder_banner_beleg();
drop function if exists public.karte_sonder_banner();
delete from public.banner_besitz where quelle = 'sonder';
alter table public.banner_besitz drop constraint if exists banner_besitz_quelle;
alter table public.banner_besitz add constraint banner_besitz_quelle
  check (quelle in ('start', 'erfolg', 'liga', 'verwaltung'));

commit;
