-- Rueckweg zu supabase/strittig-pruefung-schema.sql (R33, 29.11.2026): online_strittig wieder wie in online-schema.sql
-- (jede laufende Partie eines Teilnehmers endet ohne Ergebnis, ohne Pruefung), die beiden Hilfen wieder weg. Es geht
-- nichts verloren, die Partien bleiben, wie sie sind. Danach ist die Luecke aus Befund 2 wieder offen.
-- Einspielen nur Flo. Test: tests/server-strittig-pruefung.test.mjs. Wiederholbar.

create or replace function public.online_strittig(partie uuid)
returns public.partien_online
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  p public.partien_online;
begin
  p := public.online_hole_laufende(partie, uid);
  update public.partien_online t
  set status = 'beendet', ergebnis = null, grund = 'strittig', remis_angebot = null
  where t.id = p.id
  returning * into p;
  return p;
end;
$$;

revoke all on function public.online_strittig(uuid) from anon, public;
grant execute on function public.online_strittig(uuid) to authenticated;

drop function if exists public.online_zuege_passen(text, text);
drop function if exists public.online_zug_anwenden(text, boolean, text);
