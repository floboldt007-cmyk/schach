-- Rueckweg zu gegner-effekte-liste-schema.sql (C12): effekte_liste und effekte_waehle zeichengleich wie in
-- gegner-effekte-schema.sql. Die Tabelle karte_effekte und alle Wahlen bleiben; ein gespeicherter Shop-Satz wird fuer den
-- Gegner null (Standard). Danach  notify pgrst, 'reload schema';  Einspielen nur Flo. Wiederholbar.
begin;
create or replace function public.effekte_liste(art text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case art
    when 'figuren' then array['cburnett', 'blaupause', 'goldelfenbein', 'drachen', 'zombies', 'geister', 'lavagolem', 'piraten',
      'aegypten', 'wikinger', 'dinos', 'feuer', 'stein', 'halloween', 'weihnachten', 'ostern', 'weltraum', 'roboter',
      'naschwerk', 'moosgeister', 'tiefsee', 'elfenbein', 'holz', 'marmor', 'gold', 'glas', 'neon', 'frost', 'kuerbis',
      'pixel', 'geo']
    when 'zug' then array['aus', 'wellenring', 'funkenspur', 'blattwirbel', 'pixelstaub']
    when 'finisher' then array['aus', 'krone', 'welle', 'koenig', 'kronensturz', 'blitzschlag', 'goldregen', 'schockwelle',
      'signatur']
    else array[]::text[]
  end;
$$;

create or replace function public.effekte_waehle(figuren text, zug text, finisher text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'EFFEKTE_ANMELDUNG';
  end if;
  if (figuren is not null and not (figuren = any(public.effekte_liste('figuren'))))
     or (zug is not null and not (zug = any(public.effekte_liste('zug'))))
     or (finisher is not null and not (finisher = any(public.effekte_liste('finisher')))) then
    raise exception 'EFFEKTE_WAHL';
  end if;
  insert into public.karte_effekte as k (user_id, figuren, zug, finisher)
  values (uid, effekte_waehle.figuren, effekte_waehle.zug, effekte_waehle.finisher)
  on conflict (user_id) do update set figuren = excluded.figuren, zug = excluded.zug, finisher = excluded.finisher,
    aktualisiert_am = now();
  return true;
end;
$$;
revoke all on function public.effekte_liste(text) from public, anon, authenticated;
revoke all on function public.effekte_waehle(text, text, text) from public, anon, authenticated;
grant execute on function public.effekte_waehle(text, text, text) to authenticated;
commit;
