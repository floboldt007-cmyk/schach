-- Rueckweg zu supabase/postfach-schema.sql (T-029): Trigger, Funktionen und Tabelle postfach_briefe wieder weg.
-- Verloren gehen die Briefe und damit der Besitz der abgeholten Geschenke (z. B. das Begruessungs-Brett); Kaeufe
-- (public.besitz), Liga-Belohnungen und Banner bleiben unberuehrt. Die App zeigt dann kein Postfach und liest nur besitz.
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
