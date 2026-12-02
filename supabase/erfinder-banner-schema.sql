-- Erfinder-Banner als Karten-Banner (T-054, 28.11.2026), EINGESPIELT am 02.12.2026 (rls-test bestanden).
-- Flo-Regel 22.11.2026: "Was du besitzt und traegst, sieht auch dein Gegner", nur mit Beleg vom Server.
-- Das Sonderstueck erfinder-banner-blatt-0 (Tabelle sonderstuecke, werkstatt-schema.sql) bekommt einen Beleg in
-- banner_besitz: Banner 'erfinder-blatt-0', quelle 'sonder'. Damit wirken karte_waehle, karte_von, karte_mein_stand und
-- liga_mitglieder_liste UNVERAENDERT: sie pruefen Banner schon gegen banner_besitz. Diese Datei fasst KEINE dieser
-- Funktionen an (SQL-Warnung im Laufzettel: karte-besitz-sicht-schema.sql ist deren neueste Fassung).
--
-- Den Beleg schreiben und loeschen nur die Trigger auf sonderstuecke (Stueck vergeben, Besitzer wechseln, entziehen,
-- loeschen). Kein grant: Spieler koennen ihn nicht selbst schreiben (banner_besitz hat kein Schreibrecht), und die
-- Verwaltung kann das Banner nicht vergeben (verwaltung_banner_gueltig kennt es nicht). Ein neues Sonder-Banner ist
-- eine neue Zeile in karte_sonder_banner.
--
-- Achtung bei verwaltung-schema.sql (erneut) und verwaltung-zurueck.sql: Beide setzen den Check banner_besitz_quelle ohne
-- 'sonder' und brechen ab, solange 'sonder'-Zeilen da sind. Wer eine davon trotzdem ausfuehren muss: zuerst
-- erfinder-banner-zurueck.sql. Nach verwaltung-schema.sql danach diese Datei wieder einspielen.
-- Voraussetzung: karte-schema.sql, werkstatt-schema.sql, verwaltung-schema.sql. Einspielen nur Flo, im SQL Editor,
-- die ganze Datei. Wiederholbar. Rueckweg: supabase/erfinder-banner-zurueck.sql.
-- Tests: tests/server-erfinder-banner.test.mjs (PGlite), supabase/erfinder-banner-rls-test.sql (SQL Editor).

begin;

alter table public.banner_besitz drop constraint if exists banner_besitz_quelle;
alter table public.banner_besitz add constraint banner_besitz_quelle
  check (quelle in ('start', 'erfolg', 'liga', 'verwaltung', 'sonder'));

-- Sonderstueck -> Karten-Banner (wie js/ui/visitenkarte.js MENSCHEN_BANNER und js/sonderstuecke.js ERFINDER.banner)
create or replace function public.karte_sonder_banner()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('erfinder-banner-blatt-0', 'erfinder-blatt-0');
$$;
revoke all on function public.karte_sonder_banner() from public, anon, authenticated;

create or replace function public.erfinder_banner_beleg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  k jsonb := public.karte_sonder_banner();
begin
  if tg_op in ('UPDATE', 'DELETE') and old.user_id is not null and k ? old.stueck_id then
    delete from public.banner_besitz b
    where b.user_id = old.user_id and b.banner = k ->> old.stueck_id and b.quelle = 'sonder';
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.user_id is not null and k ? new.stueck_id then
    insert into public.banner_besitz (user_id, banner, quelle) values (new.user_id, k ->> new.stueck_id, 'sonder')
    on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public.erfinder_banner_beleg() from public, anon, authenticated;

drop trigger if exists erfinder_banner_beleg on public.sonderstuecke;
create trigger erfinder_banner_beleg
after insert or update or delete on public.sonderstuecke
for each row execute function public.erfinder_banner_beleg();

-- Bestand: Stuecke, die schon vergeben sind, einmal nachtragen (wiederholbar)
insert into public.banner_besitz (user_id, banner, quelle)
select s.user_id, public.karte_sonder_banner() ->> s.stueck_id, 'sonder'
from public.sonderstuecke s
where s.user_id is not null and public.karte_sonder_banner() ? s.stueck_id
on conflict do nothing;

commit;
