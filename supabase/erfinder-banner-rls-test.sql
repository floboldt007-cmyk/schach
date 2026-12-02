-- Prueft supabase/erfinder-banner-schema.sql im Supabase SQL Editor (als Besitzer). Alles wird am Ende zurueckgerollt.
-- Voraussetzung: karte-schema.sql, werkstatt-schema.sql, verwaltung-schema.sql und erfinder-banner-schema.sql eingespielt.
-- Gehoert 'erfinder-banner-blatt-0' schon jemandem, aendert der Test diese echte Zeile (Abschnitte 1 und 5), aber nur in
-- der Transaktion. Darum immer die GANZE Datei ausfuehren, nie markierte Teile: Sonst bliebe die Aenderung stehen.
-- Jeder Fehler bricht mit "FEHLER: ..." ab; ohne Fehler endet der Lauf mit ROLLBACK.
-- Abschnitte: 1 Stueck vergeben -> Beleg; 2 Spieler waehlt es und karte_von zeigt es; 3 Spieler ohne Stueck: KARTE_BANNER;
-- 4 kein Selbst-Schreiben in banner_besitz; 5 Stueck entziehen -> Beleg weg, karte_von zeigt start.
begin;

insert into auth.users (id, email)
values
  ('ab000000-0000-4000-8000-0000000000ab', 'erfinder-banner-a@example.invalid'),
  ('bb000000-0000-4000-8000-0000000000bb', 'erfinder-banner-b@example.invalid');

-- 1 Stueck an A (auch wenn es schon jemandem gehoert: innerhalb der Transaktion, wird zurueckgerollt)
insert into public.sonderstuecke (stueck_id, art, user_id) values ('erfinder-banner-blatt-0', 'banner', 'ab000000-0000-4000-8000-0000000000ab')
on conflict (stueck_id) do update set user_id = excluded.user_id;
do $$
begin
  if not exists (select 1 from public.banner_besitz where user_id = 'ab000000-0000-4000-8000-0000000000ab'
      and banner = 'erfinder-blatt-0' and quelle = 'sonder') then
    raise exception 'FEHLER: kein Beleg nach dem Vergeben';
  end if;
end;
$$;

-- 2 A waehlt das Banner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ab000000-0000-4000-8000-0000000000ab","role":"authenticated"}', true);
select public.karte_waehle('erfinder-blatt-0', null, null, 'P', 'standard', 'ohne');
reset role;
do $$
begin
  if public.karte_von('ab000000-0000-4000-8000-0000000000ab') ->> 'banner' is distinct from 'erfinder-blatt-0' then
    raise exception 'FEHLER: karte_von zeigt das Erfinder-Banner nicht';
  end if;
end;
$$;

-- 3 und 4 als B
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bb000000-0000-4000-8000-0000000000bb","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.karte_waehle('erfinder-blatt-0', null, null, 'P', 'standard', 'ohne');
    raise exception 'FEHLER: B konnte das Erfinder-Banner ohne Stueck waehlen';
  exception when others then
    if sqlerrm not like '%KARTE_BANNER%' then raise; end if;
  end;
  begin
    insert into public.banner_besitz (user_id, banner, quelle) values ('bb000000-0000-4000-8000-0000000000bb', 'erfinder-blatt-0', 'sonder');
    raise exception 'FEHLER: B konnte sich den Beleg selbst schreiben';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

-- 5 entziehen
update public.sonderstuecke set user_id = null where stueck_id = 'erfinder-banner-blatt-0';
do $$
begin
  if exists (select 1 from public.banner_besitz where user_id = 'ab000000-0000-4000-8000-0000000000ab' and banner = 'erfinder-blatt-0') then
    raise exception 'FEHLER: Beleg nach dem Entziehen noch da';
  end if;
  if public.karte_von('ab000000-0000-4000-8000-0000000000ab') ->> 'banner' is distinct from 'start' then
    raise exception 'FEHLER: karte_von zeigt nach dem Entziehen nicht start';
  end if;
end;
$$;

select 'erfinder-banner-rls-test: alle Abschnitte bestanden (wird zurueckgerollt)' as ergebnis;
rollback;
