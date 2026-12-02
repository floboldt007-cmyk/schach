-- Prueft gegner-effekte-schema.sql samt gegner-effekte-liste-schema.sql im Supabase SQL Editor (als Besitzer). Immer die GANZE
-- Datei ausfuehren, nie markierte Teile: alles wird am Ende zurueckgerollt. Jeder Fehler bricht mit "FEHLER: ..." ab.
-- Voraussetzung: online-, werkstatt-, gegner-effekte- und gegner-effekte-liste-schema.sql eingespielt.
-- Abschnitte: 1 unbekannte Kennung kippt nur ihr Feld; 2 ohne Besitz sieht der Gegner null; 3 mit Stueck sieht er es;
-- 4 Unbeteiligte und 5 anon sehen nichts, die Tabelle ist gesperrt, innere Funktionen auch.
begin;

insert into auth.users (id, email) values
  ('ef000000-0000-4000-8000-0000000000a1', 'effekte-a@example.invalid'),
  ('ef000000-0000-4000-8000-0000000000b2', 'effekte-b@example.invalid'),
  ('ef000000-0000-4000-8000-0000000000c3', 'effekte-c@example.invalid');
insert into public.partien_online (id, erstellt_von, fen, bedenkzeit_s, inkrement_s, status, letzter_zug_am, weiss, schwarz)
values ('ef000000-0000-4000-8000-00000000000f', 'ef000000-0000-4000-8000-0000000000a1', 'x', 300, 3, 'laeuft', now(),
  'ef000000-0000-4000-8000-0000000000a1', 'ef000000-0000-4000-8000-0000000000b2');

-- 1 A meldet einen Shop-Satz, eine unbekannte Zug-Kennung und einen Finisher
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ef000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select public.effekte_waehle('rubinkrone', 'gibts-nicht', 'krone');
reset role;
do $$
declare e public.karte_effekte;
begin
  select * into e from public.karte_effekte x where x.user_id = 'ef000000-0000-4000-8000-0000000000a1';
  if e.figuren is distinct from 'rubinkrone' or e.zug is not null or e.finisher is distinct from 'krone' then
    raise exception 'FEHLER: unbekannte Kennung kippt mehr als ihr Feld: %', to_jsonb(e);
  end if;
end;
$$;

-- 2 B (Gegner) sieht nichts Unbelegtes; B liest als Angemeldeter
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ef000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
do $$
begin
  if public.effekte_der_partie('ef000000-0000-4000-8000-00000000000f') -> 'w'
     is distinct from '{"figuren":null,"zug":null,"finisher":null}'::jsonb then
    raise exception 'FEHLER: der Gegner sieht Stuecke ohne Besitz';
  end if;
end;
$$;
reset role;

-- 3 mit dem Erfinder-Titel (auch wenn er schon jemandem gehoert: nur in dieser Transaktion) sieht B Satz und Finisher
insert into public.sonderstuecke (stueck_id, art, user_id) values ('erfinder-titel', 'titel', 'ef000000-0000-4000-8000-0000000000a1')
on conflict (stueck_id) do update set user_id = excluded.user_id;
set local role authenticated;
do $$
begin
  if public.effekte_der_partie('ef000000-0000-4000-8000-00000000000f') -> 'w'
     is distinct from '{"figuren":"rubinkrone","zug":null,"finisher":"krone"}'::jsonb then
    raise exception 'FEHLER: der Gegner sieht das belegte Stueck nicht';
  end if;
  begin
    perform 1 from public.karte_effekte;
    raise exception 'FEHLER: B liest die Tabelle direkt';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.karte_effekte (user_id, figuren) values ('ef000000-0000-4000-8000-0000000000b2', 'drachen');
    raise exception 'FEHLER: B schreibt die Tabelle direkt';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.effekte_von('ef000000-0000-4000-8000-0000000000a1');
    raise exception 'FEHLER: effekte_von ist offen';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.effekte_liste('figuren');
    raise exception 'FEHLER: effekte_liste ist offen';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- 4 C ist nicht in der Partie
select set_config('request.jwt.claims', '{"sub":"ef000000-0000-4000-8000-0000000000c3","role":"authenticated"}', true);
do $$
begin
  perform public.effekte_der_partie('ef000000-0000-4000-8000-00000000000f');
  raise exception 'FEHLER: ein Unbeteiligter sieht die Effekte';
exception when others then
  if sqlerrm not like '%EFFEKTE_KEINE_PARTIE%' then raise; end if;
end;
$$;
reset role;

-- 5 ohne Konto
set local role anon;
do $$
begin
  begin
    perform public.effekte_der_partie('ef000000-0000-4000-8000-00000000000f');
    raise exception 'FEHLER: anon liest Effekte';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.effekte_waehle('cburnett', null, null);
    raise exception 'FEHLER: anon meldet Effekte';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

select 'gegner-effekte-rls-test: alle Abschnitte bestanden (wird zurueckgerollt)' as ergebnis;
rollback;
