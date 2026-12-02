-- Prueft supabase/melden-schema.sql im Supabase SQL Editor (als Besitzer). Alles wird am Ende zurueckgerollt.
-- Voraussetzung: schema.sql und melden-schema.sql eingespielt (online-schema.sql freiwillig, Abschnitt 6 dann ohne Partie).
-- Jeder Fehler bricht mit "FEHLER: ..." ab; ohne Fehler endet der Lauf mit ROLLBACK.
-- Abschnitte: 1 ohne Anmeldung nichts; 2 Melden per Name, Melder ist immer der Angemeldete; 3 derselbe Spieler einmal je
-- Tag; 4 sich selbst, unbekannt, ungueltig; 5 Grenze 5 je Tag; 6 aus einer Partie nur als Teilnehmer; 7 niemand liest
-- oder schreibt die Tabelle direkt (auch nicht die eigene Meldung); 8 Speicherdauer; 9 Loeschen mit dem Konto.
begin;

insert into auth.users (id, email)
values
  ('a8000000-0000-4000-8000-0000000000a8', 'melden-a@example.invalid'),
  ('b8000000-0000-4000-8000-0000000000b8', 'melden-b@example.invalid'),
  ('c8000000-0000-4000-8000-0000000000c8', 'melden-c@example.invalid'),
  ('d8000000-0000-4000-8000-000000000001', 'melden-d1@example.invalid'),
  ('d8000000-0000-4000-8000-000000000002', 'melden-d2@example.invalid'),
  ('d8000000-0000-4000-8000-000000000003', 'melden-d3@example.invalid'),
  ('d8000000-0000-4000-8000-000000000004', 'melden-d4@example.invalid'),
  ('d8000000-0000-4000-8000-000000000005', 'melden-d5@example.invalid');
insert into public.profile (user_id, benutzername)
values
  ('a8000000-0000-4000-8000-0000000000a8', 'melden_test_a'),
  ('b8000000-0000-4000-8000-0000000000b8', 'melden_test_b'),
  ('c8000000-0000-4000-8000-0000000000c8', 'melden_test_c'),
  ('d8000000-0000-4000-8000-000000000001', 'melden_test_d1'),
  ('d8000000-0000-4000-8000-000000000002', 'melden_test_d2'),
  ('d8000000-0000-4000-8000-000000000003', 'melden_test_d3'),
  ('d8000000-0000-4000-8000-000000000004', 'melden_test_d4'),
  ('d8000000-0000-4000-8000-000000000005', 'melden_test_d5');

select set_config('request.jwt.claims', '', true);
-- 1 ohne Anmeldung: Funktion antwortet mit MELDEN_ANMELDEN (anon hat kein Recht, als Besitzer ohne sub geprueft)
do $$
begin
  if public.melde_spieler('melden_test_b', 'name') ->> 'fehler' is distinct from 'MELDEN_ANMELDEN' then
    raise exception 'FEHLER: ohne Anmeldung angenommen';
  end if;
end;
$$;
do $$
begin
  if has_function_privilege('anon', 'public.melde_spieler(text, text, text, uuid)', 'execute') then
    raise exception 'FEHLER: anon darf melde_spieler aufrufen';
  end if;
  if has_function_privilege('authenticated', 'public.meldungen_aufraeumen()', 'execute') then
    raise exception 'FEHLER: Nutzer duerfen meldungen_aufraeumen aufrufen';
  end if;
  if has_table_privilege('authenticated', 'public.meldungen', 'select') or has_table_privilege('authenticated', 'public.meldungen', 'insert')
    or has_table_privilege('anon', 'public.meldungen', 'select') then
    raise exception 'FEHLER: Tabellenrecht auf meldungen vergeben';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-0000000000a8","role":"authenticated"}', true);

do $$
declare
  r jsonb;
begin
  -- 2 Melden per Name (Gross-/Kleinschreibung egal)
  r := public.melde_spieler('MELDEN_TEST_B', 'verhalten', '  Beleidigt im Chat  ');
  if (r ->> 'ok') is distinct from 'true' or (r ->> 'rest')::integer <> 4 then raise exception 'FEHLER: Meldung abgelehnt: %', r; end if;
  -- 3 derselbe Spieler heute noch einmal: freundlich "schon", keine zweite Zeile
  r := public.melde_spieler('melden_test_b', 'name');
  if (r ->> 'schon') is distinct from 'true' then raise exception 'FEHLER: zweite Meldung desselben Spielers: %', r; end if;
  -- 4 sich selbst, unbekannt, ungueltig
  if public.melde_spieler('melden_test_a', 'name') ->> 'fehler' is distinct from 'MELDEN_SELBST' then raise exception 'FEHLER: sich selbst gemeldet'; end if;
  if public.melde_spieler('gibt_es_nicht_x', 'name') ->> 'fehler' is distinct from 'MELDEN_UNBEKANNT' then raise exception 'FEHLER: Unbekannter angenommen'; end if;
  if public.melde_spieler('melden_test_c', 'spam') ->> 'fehler' is distinct from 'MELDEN_UNGUELTIG' then raise exception 'FEHLER: falscher Grund angenommen'; end if;
  if public.melde_spieler('melden_test_c', 'name', repeat('x', 301)) ->> 'fehler' is distinct from 'MELDEN_UNGUELTIG' then raise exception 'FEHLER: zu langer Text angenommen'; end if;
  if public.melde_spieler('a; drop table x', 'name') ->> 'fehler' is distinct from 'MELDEN_UNGUELTIG' then raise exception 'FEHLER: Name ausserhalb des Formats angenommen'; end if;
  -- 5 Grenze: B ist 1, dazu C, D1, D2, D3 = 5; D4 ist die sechste
  perform public.melde_spieler('melden_test_c', 'sonstiges');
  perform public.melde_spieler('melden_test_d1', 'name');
  perform public.melde_spieler('melden_test_d2', 'name');
  r := public.melde_spieler('melden_test_d3', 'name');
  if (r ->> 'rest')::integer <> 0 then raise exception 'FEHLER: Rest nach 5 Meldungen: %', r; end if;
  r := public.melde_spieler('melden_test_d4', 'name');
  if r ->> 'fehler' is distinct from 'MELDEN_GRENZE' then raise exception 'FEHLER: sechste Meldung am Tag angenommen: %', r; end if;
  if (public.melde_stand() ->> 'rest')::integer <> 0 then raise exception 'FEHLER: melde_stand zaehlt falsch'; end if;
  -- 7 die eigene Meldung ist ueber die Tabelle nicht lesbar, direktes Anlegen geht nicht
  begin
    perform 1 from public.meldungen;
    raise exception 'FEHLER: Tabelle meldungen lesbar';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.meldungen (melder, gemeldet, grund, tag)
    values ('c8000000-0000-4000-8000-0000000000c8', 'b8000000-0000-4000-8000-0000000000b8', 'name', current_date);
    raise exception 'FEHLER: direktes Anlegen (im Namen eines anderen) ging durch';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
do $$
declare
  z public.meldungen;
  n integer;
begin
  -- 2 Melder ist der Angemeldete, Text gesaeubert, Name festgehalten
  select * into z from public.meldungen m
  where m.gemeldet = 'b8000000-0000-4000-8000-0000000000b8' and m.melder = 'a8000000-0000-4000-8000-0000000000a8';
  if z.id is null then raise exception 'FEHLER: Meldung nicht gespeichert'; end if;
  if z.notiz <> 'Beleidigt im Chat' or z.gemeldeter_name <> 'melden_test_b' or z.grund <> 'verhalten' or z.stand <> 'offen' then
    raise exception 'FEHLER: Meldung falsch gespeichert: %', row_to_json(z);
  end if;
  select count(*) into n from public.meldungen m where m.melder = 'a8000000-0000-4000-8000-0000000000a8';
  if n <> 5 then raise exception 'FEHLER: % Zeilen statt 5', n; end if;

  -- 8 Speicherdauer: eine 7 Monate alte Meldung verschwindet beim Aufraeumen, eine frische bleibt
  update public.meldungen set am = now() - interval '7 months', tag = current_date - 220
  where gemeldet = 'c8000000-0000-4000-8000-0000000000c8';
  n := public.meldungen_aufraeumen();
  if n <> 1 or exists (select 1 from public.meldungen m where m.gemeldet = 'c8000000-0000-4000-8000-0000000000c8') then
    raise exception 'FEHLER: alte Meldung nicht geloescht (%)', n;
  end if;

  -- 9 mit dem Konto verschwinden die Zeilen (Gemeldeter und Melder)
  delete from auth.users where id = 'b8000000-0000-4000-8000-0000000000b8';
  if exists (select 1 from public.meldungen m where m.gemeldet = 'b8000000-0000-4000-8000-0000000000b8') then
    raise exception 'FEHLER: Meldung ueber ein geloeschtes Konto bleibt';
  end if;
  delete from auth.users where id = 'a8000000-0000-4000-8000-0000000000a8';
  if exists (select 1 from public.meldungen m where m.melder = 'a8000000-0000-4000-8000-0000000000a8') then
    raise exception 'FEHLER: Meldung eines geloeschten Kontos bleibt';
  end if;
end;
$$;

-- 6 aus einer Partie: nur Teilnehmer, der Server bestimmt den Gegner (nur mit online-schema.sql)
do $$
declare
  pid uuid := gen_random_uuid();
  r jsonb;
begin
  if to_regclass('public.partien_online') is null then
    raise notice 'online-schema.sql fehlt, Abschnitt 6 entfaellt';
    return;
  end if;
  execute $sql$insert into public.partien_online (id, code, weiss, schwarz, erstellt_von, fen)
    values ($1, 'MLDTST', 'd8000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000002',
      'd8000000-0000-4000-8000-000000000001', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')$sql$ using pid;
  -- ein Fremder (D3) kann die Partie nicht nutzen
  perform set_config('request.jwt.claims', '{"sub":"d8000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  r := public.melde_spieler(null, 'verhalten', null, pid);
  if r ->> 'fehler' is distinct from 'MELDEN_UNBEKANNT' then raise exception 'FEHLER: Fremder meldet aus fremder Partie: %', r; end if;
  -- Schwarz (D2) meldet Weiss, auch wenn ein anderer Name mitgeschickt wird
  perform set_config('request.jwt.claims', '{"sub":"d8000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  r := public.melde_spieler('melden_test_d5', 'verhalten', null, pid);
  if (r ->> 'ok') is distinct from 'true' then raise exception 'FEHLER: Teilnehmer konnte nicht melden: %', r; end if;
  perform set_config('request.jwt.claims', '', true);
  if not exists (select 1 from public.meldungen m where m.partie = pid and m.melder = 'd8000000-0000-4000-8000-000000000002'
    and m.gemeldet = 'd8000000-0000-4000-8000-000000000001') then
    raise exception 'FEHLER: Partie-Meldung trifft den falschen Spieler';
  end if;
end;
$$;

rollback;
