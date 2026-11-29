-- Prueft supabase/raetsel-duell-gesehen-schema.sql im Supabase SQL Editor (als Besitzer). Alles wird am Ende zurueckgerollt.
-- Voraussetzung: raetsel-duell-schema.sql, raetsel-duell-daten.sql und raetsel-duell-gesehen-schema.sql eingespielt.
-- Jeder Fehler bricht mit "FEHLER: ..." ab; ohne Fehler endet der Lauf mit ROLLBACK.
-- Abschnitte: 1 eigene Zeilen lesbar, fremde nicht; 2 kein insert/update/delete direkt; 3 anon sieht nichts;
-- 4 die Folge-Funktion und der Trigger-Helfer sind fuer Geraete gesperrt; 5 Duell-Ende verbucht nur Gezeigtes.
begin;

insert into auth.users (id, email)
values
  ('a7700000-0000-4000-8000-0000000000a7', 'gesehen-a@example.invalid'),
  ('b7700000-0000-4000-8000-0000000000b7', 'gesehen-b@example.invalid');
insert into public.duell_gesehen (user_id, raetsel)
select 'a7700000-0000-4000-8000-0000000000a7', d.id from public.duell_raetsel d order by d.id limit 2;
insert into public.duell_gesehen (user_id, raetsel)
select 'b7700000-0000-4000-8000-0000000000b7', d.id from public.duell_raetsel d order by d.id limit 3;

select set_config('request.jwt.claims', '{"sub":"a7700000-0000-4000-8000-0000000000a7","role":"authenticated"}', true);
set local role authenticated;
do $$
declare
  n integer;
begin
  -- 1 eigene Zeilen lesbar, fremde nicht
  select count(*) into n from public.duell_gesehen;
  if n <> 2 then raise exception 'FEHLER: Konto A sieht % Zeilen statt seiner 2', n; end if;
  select count(*) into n from public.duell_gesehen where user_id = 'b7700000-0000-4000-8000-0000000000b7';
  if n <> 0 then raise exception 'FEHLER: Konto A sieht % Zeilen von Konto B', n; end if;

  -- 2 kein Schreiben direkt
  begin
    insert into public.duell_gesehen (user_id, raetsel) values ('a7700000-0000-4000-8000-0000000000a7', 'zzz');
    raise exception 'FEHLER: insert ging durch';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.duell_gesehen set zuletzt_am = now() - interval '1 year';
    raise exception 'FEHLER: update ging durch';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.duell_gesehen;
    raise exception 'FEHLER: delete ging durch';
  exception when insufficient_privilege then null;
  end;

  -- 4 Folge-Funktion und Trigger-Helfer gesperrt
  begin
    perform public.duell_folge_gesehen('probe', array['a7700000-0000-4000-8000-0000000000a7'::uuid]);
    raise exception 'FEHLER: duell_folge_gesehen ist fuer Geraete aufrufbar';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  -- 3 anon sieht nichts
  begin
    perform 1 from public.duell_gesehen;
    raise exception 'FEHLER: anon liest duell_gesehen';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  d uuid;
  folge text[];
  n integer;
begin
  -- 5 Duell-Ende verbucht die Raetsel 0 bis idx, nur fuer Spieler mit Zuegen
  delete from public.duell_gesehen;
  d := public.duell_anlegen('gewertet', 'a7700000-0000-4000-8000-0000000000a7', 'b7700000-0000-4000-8000-0000000000b7', null);
  select x.raetsel into folge from public.duelle x where x.id = d;
  update public.duell_spieler set idx = 4, zuege = 6 where duell = d and user_id = 'a7700000-0000-4000-8000-0000000000a7';
  update public.duelle set status = 'beendet', ergebnis = 'a' where id = d;
  select count(*) into n from public.duell_gesehen where user_id = 'a7700000-0000-4000-8000-0000000000a7'
    and raetsel = any (folge[1:5]);
  if n <> 5 then raise exception 'FEHLER: Konto A hat % statt 5 gezeigte Raetsel verbucht', n; end if;
  select count(*) into n from public.duell_gesehen where user_id = 'a7700000-0000-4000-8000-0000000000a7';
  if n <> 5 then raise exception 'FEHLER: Konto A hat % Raetsel verbucht, mehr als gezeigt', n; end if;
  select count(*) into n from public.duell_gesehen where user_id = 'b7700000-0000-4000-8000-0000000000b7';
  if n <> 0 then raise exception 'FEHLER: Konto B ohne Zug hat % Raetsel verbucht', n; end if;
  raise notice 'Raetsel-Duell-Gesehen-RLS-Test erfolgreich';
end;
$$;

rollback;
