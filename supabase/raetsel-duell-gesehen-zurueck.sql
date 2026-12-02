-- Rueckweg fuer supabase/raetsel-duell-gesehen-schema.sql (T-077): stellt duell_anlegen und duell_beitreten aus
-- raetsel-duell-schema.sql wortgleich wieder her, entfernt den Trigger und die beiden neuen Funktionen. Neue Duelle
-- waehlen danach wieder ohne Gedaechtnis (duell_folge(saat)). Laufende Duelle behalten ihre Folge. Im SQL Editor
-- ausfuehren; wiederholbar.
-- Die Tabelle duell_gesehen bleibt bewusst stehen (kein Datenverlust beim Zurueckgehen; ein erneutes Vorwaerts nutzt
-- sie weiter). Sie geht weiter mit dem Konto (on delete cascade). Wer sie wirklich entfernen will, danach von Hand:
--   drop table if exists public.duell_gesehen;
-- Solange die Tabelle besteht (auch leer), bricht daten-auskunft-zurueck.sql ab: jene Fassung kennt sie nicht. Wer die alte
-- Auskunft braucht, entfernt also erst die Tabelle mit dem Befehl darueber; diesen Rueckweg zu wiederholen hilft nicht.
-- meine_daten() bleibt in der neuen Fassung: ihr Block "gesehen" fragt to_regclass('public.duell_gesehen') und nennt
-- weiter, was gespeichert ist (die Tabelle bleibt ja). Nach einem drop der Tabelle entfaellt er von selbst.

drop trigger if exists duell_gesehen_beim_ende on public.duelle;
drop function if exists public.duell_gesehen_merken();

-- aus raetsel-duell-schema.sql
-- Neues Duell anlegen (nur intern: Gegnersuche, KI-Ersatz, Einladung). Gewertet und KI starten sofort (nach 3 s
-- Vorlauf), eine Freundschaft ist bis zum Beitritt offen und bekommt einen Code. Antwort: die Duell-ID.
create or replace function public.duell_anlegen(art text, a uuid, b uuid, ki_elo integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  zeichen constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  saat text := pg_catalog.gen_random_uuid()::text;
  zufall bytea;
  c text;
  i integer;
  d uuid;
  offen boolean := duell_anlegen.art = 'freundschaft' and duell_anlegen.b is null;
begin
  if offen then
    loop
      c := '';
      zufall := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
      for i in 0..5 loop
        c := c || substr(zeichen, 1 + (get_byte(zufall, i) % 32), 1);
      end loop;
      exit when not exists (select 1 from public.duelle x where x.code = c);
    end loop;
  end if;
  insert into public.duelle (art, code, a, b, ki_elo, seed, raetsel, status, start_am)
  values (duell_anlegen.art, c, duell_anlegen.a, duell_anlegen.b, duell_anlegen.ki_elo, saat, public.duell_folge(saat),
          case when offen then 'offen' else 'laeuft' end,
          case when offen then null
               else now() + make_interval(secs => (public.duell_konstanten()->>'vorlauf_s')::integer) end)
  returning id into d;
  insert into public.duell_spieler (duell, user_id) values (d, duell_anlegen.a);
  if duell_anlegen.b is not null then
    insert into public.duell_spieler (duell, user_id) values (d, duell_anlegen.b);
  end if;
  return d;
end;
$$;

-- aus raetsel-duell-schema.sql
-- Einem Freundschafts-Duell beitreten. Gross/klein, Leerzeichen und Bindestriche egal. Antwort { duell } oder
-- { fehler: 'DUELL_CODE' | 'DUELL_ZU_VIELE_VERSUCHE' }. Falsche Codes zaehlen in online_versuche (kein raise, das
-- rollte den Zaehler zurueck). Wer schon im Duell ist, bekommt es zurueck (kein Fehlversuch).
create or replace function public.duell_beitreten(code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c text := upper(regexp_replace(coalesce(duell_beitreten.code, ''), '[^A-Za-z0-9]', '', 'g'));
  heute date := (now() at time zone 'Europe/Berlin')::date;
  d public.duelle;
begin
  if uid is null then
    raise exception 'DUELL_ANMELDUNG';
  end if;
  perform public.duell_faellige_auswerten(uid);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('online_versuche:' || uid::text, 0));
  if coalesce((select v.anzahl from public.online_versuche v where v.user_id = uid and v.tag = heute), 0) >= 20 then
    return jsonb_build_object('fehler', 'DUELL_ZU_VIELE_VERSUCHE');
  end if;
  if c ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$' then
    select * into d from public.duelle x where x.code = c for update;
  end if;
  if d.id is not null and uid in (d.a, d.b) then
    return jsonb_build_object('duell', d.id);
  end if;
  if d.id is null or d.status <> 'offen' or d.b is not null
     or d.erstellt_am < now() - make_interval(hours => (public.duell_konstanten()->>'einladung_stunden')::integer) then
    delete from public.online_versuche v where v.tag < heute - 2;
    insert into public.online_versuche as v (user_id, tag, anzahl) values (uid, heute, 1)
    on conflict (user_id, tag) do update set anzahl = v.anzahl + 1;
    return jsonb_build_object('fehler', 'DUELL_CODE');
  end if;
  update public.duelle x
  set b = uid, status = 'laeuft', start_am = now() + make_interval(secs => (public.duell_konstanten()->>'vorlauf_s')::integer)
  where x.id = d.id;
  insert into public.duell_spieler (duell, user_id) values (d.id, uid);
  return jsonb_build_object('duell', d.id);
end;
$$;

drop function if exists public.duell_folge_gesehen(text, uuid[]);

revoke all on function public.duell_anlegen(text, uuid, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.duell_beitreten(text) from public, anon, authenticated;
grant execute on function public.duell_beitreten(text) to authenticated;
