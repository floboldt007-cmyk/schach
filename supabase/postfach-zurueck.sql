-- Rueckweg zu supabase/postfach-schema.sql (T-029): Trigger, Funktionen und Tabelle postfach_briefe wieder weg.
-- Verloren gehen die Briefe und damit der Besitz der abgeholten Geschenke (z. B. das Begruessungs-Brett); Kaeufe
-- (public.besitz), Liga-Belohnungen und Banner bleiben unberuehrt. Die App zeigt dann kein Postfach und liest nur besitz.
--
-- VORHER SICHERN, wenn schon Briefe da sind (die Sicherung hat keine Rechte fuer Spieler):
--   create table public.postfach_briefe_sicherung as table public.postfach_briefe;
--   alter table public.postfach_briefe_sicherung enable row level security;
--   revoke all on public.postfach_briefe_sicherung from anon, authenticated;
-- Die Sicherung enthaelt Kontodaten ohne Loeschkette (Kontoloeschung greift dort nicht): nach dem Wiederherstellen weg.
-- Wer danach postfach-schema.sql neu einspielt, ohne die Sicherung zurueckzuspielen:
-- - Der Begruessungsbrief entsteht fuer alle neu und ist erneut abholbar, auch wenn er schon abgeholt war. Hat sich
--   postfach_konstanten() geaendert, gilt das neue Geschenk, das alte ist weg. Zwei Briefe bekommt niemand.
-- - Aufstiegsbriefe kommen NICHT wieder (kein Nachtrag aus liga_belohnungen), auch offene nicht.
-- meine_daten() (Datenauskunft) bleibt bewusst stehen: Ihr Postfach-Block fragt to_regclass('public.postfach_briefe')
-- und schweigt ohne die Tabelle; die Fassung ist zeichengleich mit daten-schema.sql und den anderen Kopien.
-- Einspielen nur Flo. Test: tests/server-postfach.test.mjs. Wiederholbar.

do $$
begin
  if to_regclass('public.liga_belohnungen') is not null then
    execute 'drop trigger if exists postfach_aufstieg on public.liga_belohnungen';
  end if;
end;
$$;
drop trigger if exists postfach_profil_neu on public.profile;
drop function if exists public.postfach_abholen(uuid);
drop function if exists public.postfach_aufstieg();
drop function if exists public.postfach_profil_neu();
drop function if exists public.postfach_begruessung_anlegen(uuid);
drop function if exists public.postfach_konstanten();
drop table if exists public.postfach_briefe;
