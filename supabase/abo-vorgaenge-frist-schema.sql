-- Loeschfrist fuer die Nachweise in abo_vorgaenge (Kuendigungen und Widerrufe), 29.11.2026.
-- Die Datenschutzerklaerung (#kuendigen-daten) verspricht: geloescht drei Jahre nach dem Ende des Jahres, in dem der
-- Vorgang war (regelmaessige Verjaehrung, Paragrafen 195 und 199 Abs. 1 BGB). Diese Datei haelt das Versprechen.
-- Nach abo-beenden-schema.sql (und abo-kuendigung-312k-schema.sql) im Supabase SQL Editor ausfuehren. Wiederholbar.
-- Rueckweg: abo-vorgaenge-frist-zurueck.sql (loescht nichts, nimmt nur Frist, Ausloeser und Zeitplan weg).
--
-- Massgeblich ist der spaetere von Eingang (erstellt_am) und Wirkung (wirksam_zum): Eine Kuendigung, die erst in
-- Zukunft wirkt, laeuft noch und bleibt stehen, auch wenn ihr Eingang lange her ist.
-- Ausgeloest wird das Aufraeumen (1) nach jedem neuen Vorgang (Ausloeser, wie die 90-Tage-Frist der Stripe-Ereignisse
-- in abo_stripe_ereignis) und (2) taeglich um 03:23 (UTC), wenn pg_cron eingeschaltet ist (wie liga-alte-wochen-loeschen).
-- Ohne pg_cron und ohne neuen Vorgang bleibt ein abgelaufener Nachweis bis zum naechsten Vorgang stehen.

create or replace function public.abo_vorgaenge_alte_loeschen()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  -- Vorgang im Jahr J: weg ab dem 01.01. des Jahres J + 4 (= drei Jahre nach dem 31.12. des Jahres J).
  -- Beide Seiten in Berliner Ortszeit: Supabase und pg_cron laufen in UTC, sonst zaehlte ein Vorgang in der
  -- Neujahrsnacht zum Vorjahr und waere ein Jahr zu frueh weg (Kaltreview #343).
  delete from public.abo_vorgaenge v
  where (greatest(v.erstellt_am, coalesce(v.wirksam_zum, v.erstellt_am)) at time zone 'Europe/Berlin')
        < pg_catalog.date_trunc('year', pg_catalog.now() at time zone 'Europe/Berlin') - interval '3 years';
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.abo_vorgaenge_frist_ausloeser()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.abo_vorgaenge_alte_loeschen();
  return null;
end;
$$;

drop trigger if exists abo_vorgaenge_frist on public.abo_vorgaenge;
create trigger abo_vorgaenge_frist
after insert on public.abo_vorgaenge
for each statement execute function public.abo_vorgaenge_frist_ausloeser();

revoke all on function public.abo_vorgaenge_alte_loeschen() from public, anon, authenticated;
revoke all on function public.abo_vorgaenge_frist_ausloeser() from public, anon, authenticated, service_role;
grant execute on function public.abo_vorgaenge_alte_loeschen() to service_role;

-- Gleicher Name = ersetzt, also wiederholbar. Wer pg_cron erst spaeter einschaltet, fuehrt diese Datei danach noch einmal aus.
do $cron$
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    execute $sql$select cron.schedule('abo-vorgaenge-alte-loeschen', '23 3 * * *',
      'select public.abo_vorgaenge_alte_loeschen()')$sql$;
  end if;
end;
$cron$;
