-- Rueckweg zu supabase/postfach-schema.sql (T-029): Trigger, Funktionen und Tabelle postfach_briefe wieder weg.
-- Verloren gehen die Briefe und damit der Besitz der abgeholten Geschenke (z. B. das Begruessungs-Brett); Kaeufe
-- (public.besitz), Liga-Belohnungen und Banner bleiben unberuehrt. Die App zeigt dann kein Postfach und liest nur besitz.
--
-- VORHER SICHERN, wenn schon Briefe da sind (die Sicherung hat keine Rechte fuer Spieler):
--   create table public.postfach_briefe_sicherung as table public.postfach_briefe;
--   alter table public.postfach_briefe_sicherung enable row level security;
--   revoke all on public.postfach_briefe_sicherung from anon, authenticated;
-- Die Sicherung enthaelt Kontodaten ohne Loeschkette: Sie behaelt auch die Briefe inzwischen geloeschter Konten, und
-- meine_daten() zeigt sie nicht. Darum so kurz wie moeglich aufheben, siehe SICHERUNG LOESCHEN unten.
-- Wer danach postfach-schema.sql neu einspielt, ohne die Sicherung zurueckzuspielen:
-- - Der Begruessungsbrief entsteht fuer alle neu und ist erneut abholbar, auch wenn er schon abgeholt war. Hat sich
--   postfach_konstanten() geaendert, gilt das neue Geschenk, das alte ist weg. Zwei Briefe bekommt niemand.
-- - Aufstiegsbriefe kommen NICHT wieder (kein Nachtrag aus liga_belohnungen), auch offene nicht.
-- ZURUECKSPIELEN, nachdem postfach-schema.sql neu eingespielt ist. Die Begruessungsbriefe sind dann schon wieder da: ein
-- einfaches insert der Sicherung scheitert an postfach_einmal. Darum erst vorhandene Zeilen aktualisieren, dann den Rest
-- einfuegen. Die beiden Befehle einzeln und in dieser Reihenfolge ausfuehren, NIE in ein eigenes begin packen; nach einem
-- Fehler erst "rollback;". Beide sind wiederholbar. Konten, die seither geloescht sind, bleiben draussen.
--   update public.postfach_briefe b
--   set inhalt = s.inhalt, stueck_id = s.stueck_id, stueck_art = s.stueck_art, premium = s.premium,
--     erstellt_am = s.erstellt_am, abgeholt_am = coalesce(s.abgeholt_am, b.abgeholt_am)
--   from public.postfach_briefe_sicherung s
--   where s.user_id = b.user_id and s.schluessel = b.schluessel
--     and (s.abgeholt_am is not null or b.abgeholt_am is null);
--   insert into public.postfach_briefe (id, user_id, art, schluessel, inhalt, stueck_id, stueck_art, premium, erstellt_am, abgeholt_am)
--   select s.id, s.user_id, s.art, s.schluessel, s.inhalt, s.stueck_id, s.stueck_art, s.premium, s.erstellt_am, s.abgeholt_am
--   from public.postfach_briefe_sicherung s
--   where exists (select 1 from auth.users u where u.id = s.user_id)
--   on conflict do nothing;
-- Wer zwischendurch das neue Geschenk abgeholt hat: War das alte schon abgeholt, gilt wieder das alte, sonst bleibt das neue.
-- SICHERUNG LOESCHEN, sobald das Zurueckspielen geprueft ist, oder sofort, wenn niemand zurueckspielen will. Endgueltig:
-- Danach sind die alten Briefe nicht mehr herstellbar. Einzeln ausfuehren:
--   drop table public.postfach_briefe_sicherung;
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
