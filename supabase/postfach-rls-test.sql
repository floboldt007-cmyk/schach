-- Prueft supabase/postfach-schema.sql im Supabase SQL Editor (als Besitzer). Alles wird am Ende zurueckgerollt.
-- Voraussetzung: schema.sql, abo-schema.sql, kronen-schema.sql, zwei-ligen-schema.sql und postfach-schema.sql eingespielt.
-- Jeder Fehler bricht mit "FEHLER: ..." ab; ohne Fehler endet der Lauf mit ROLLBACK. Nach einem Fehler in derselben
-- Sitzung einmal "rollback;" ausfuehren. Immer die ganze Datei ausfuehren.
-- Abschnitte: 1 Begruessung per Trigger; 2 Aufstieg nur aus aufstieg-banner; 3 fremde Briefe unsichtbar;
-- 4 kein insert/update/delete direkt; 5 Abholen genau einmal, fremd nicht gefunden; 6 Premium ohne Abo bleibt zu.
begin;

insert into auth.users (id, email)
values
  ('a9000000-0000-4000-8000-0000000000a9', 'postfach-a@example.invalid'),
  ('b9000000-0000-4000-8000-0000000000b9', 'postfach-b@example.invalid');
insert into public.profile (user_id, benutzername)
values ('a9000000-0000-4000-8000-0000000000a9', 'postfach_test_a'), ('b9000000-0000-4000-8000-0000000000b9', 'postfach_test_b');

do $$
declare
  n integer;
begin
  -- 1 Begruessung per Trigger, genau einer
  select count(*) into n from public.postfach_briefe where user_id = 'a9000000-0000-4000-8000-0000000000a9' and art = 'begruessung';
  if n <> 1 then raise exception 'FEHLER: Begruessungsbrief fehlt oder doppelt (%)', n; end if;

  -- 2 Aufstieg nur aus aufstieg-banner, nicht aus banner
  insert into public.liga_belohnungen (user_id, woche, stufe, platz, art, menge, liga)
  values ('a9000000-0000-4000-8000-0000000000a9', '2020-01-06', 3, 1, 'aufstieg-banner', 1, 'online'),
         ('a9000000-0000-4000-8000-0000000000a9', '2020-01-06', 2, 1, 'banner', 1, 'online');
  select count(*) into n from public.postfach_briefe where user_id = 'a9000000-0000-4000-8000-0000000000a9' and art = 'aufstieg';
  if n <> 1 then raise exception 'FEHLER: Aufstiegsbriefe % statt 1', n; end if;
end;
$$;

-- Premium-Brief fuer B (nur der Besitzer kann ihn anlegen)
insert into public.postfach_briefe (user_id, art, schluessel, stueck_id, stueck_art, premium)
values ('b9000000-0000-4000-8000-0000000000b9', 'aufstieg', 'aufstieg:online:6', 'mitternacht', 'brett', true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-0000000000a9","role":"authenticated"}', true);

do $$
declare
  n integer;
  brief uuid;
  fremd uuid;
  r jsonb;
begin
  -- 3 nur eigene Briefe sichtbar
  select count(*) into n from public.postfach_briefe where user_id <> 'a9000000-0000-4000-8000-0000000000a9';
  if n <> 0 then raise exception 'FEHLER: fremde Briefe sichtbar (%)', n; end if;
  select count(*) into n from public.postfach_briefe;
  if n <> 2 then raise exception 'FEHLER: eigene Briefe % statt 2', n; end if;

  -- 4 kein direktes Schreiben
  begin
    insert into public.postfach_briefe (user_id, art, schluessel, stueck_id, stueck_art)
    values ('a9000000-0000-4000-8000-0000000000a9', 'begruessung', 'x-geschenk', 'mitternacht', 'brett');
    raise exception 'FEHLER: insert ging durch';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.postfach_briefe set stueck_id = 'mitternacht';
    raise exception 'FEHLER: update ging durch';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.postfach_briefe;
    raise exception 'FEHLER: delete ging durch';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.postfach_begruessung_anlegen('a9000000-0000-4000-8000-0000000000a9');
    raise exception 'FEHLER: postfach_begruessung_anlegen ist aufrufbar';
  exception when insufficient_privilege then null;
  end;

  -- 5 Abholen genau einmal
  select id into brief from public.postfach_briefe where art = 'begruessung';
  r := public.postfach_abholen(brief);
  if not (r ->> 'ok')::boolean or r ->> 'stueck_id' is distinct from public.postfach_konstanten() -> 'begruessung' ->> 'stueck_id' then raise exception 'FEHLER: Abholen: %', r; end if;
  r := public.postfach_abholen(brief);
  if r ->> 'grund' is distinct from 'schon_abgeholt' then raise exception 'FEHLER: zweites Abholen: %', r; end if;
end;
$$;

-- fremder Brief: Id als Besitzer holen, als A abholen
reset role;
do $$
declare
  fremd uuid;
  r jsonb;
begin
  select id into fremd from public.postfach_briefe where user_id = 'b9000000-0000-4000-8000-0000000000b9' and art = 'begruessung';
  perform set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-0000000000a9","role":"authenticated"}', true);
  set local role authenticated;
  r := public.postfach_abholen(fremd);
  if r ->> 'grund' is distinct from 'nicht_gefunden' then raise exception 'FEHLER: fremder Brief: %', r; end if;
  reset role;
  if (select abgeholt_am from public.postfach_briefe where id = fremd) is not null then raise exception 'FEHLER: fremder Brief abgeholt'; end if;

  -- 6 Premium ohne Abo bleibt zu
  select id into fremd from public.postfach_briefe where user_id = 'b9000000-0000-4000-8000-0000000000b9' and premium;
  perform set_config('request.jwt.claims', '{"sub":"b9000000-0000-4000-8000-0000000000b9","role":"authenticated"}', true);
  set local role authenticated;
  r := public.postfach_abholen(fremd);
  if r ->> 'grund' is distinct from 'premium' then raise exception 'FEHLER: Premium ohne Abo: %', r; end if;
  reset role;
end;
$$;

select 'postfach-rls-test: alle Abschnitte bestanden (wird zurueckgerollt)' as ergebnis;
rollback;
