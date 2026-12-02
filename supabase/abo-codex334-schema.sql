-- Folge-Datei zur Codex-Pruefung des Sammel-Abos #334 (02.12.2026, T-063). MUSS MIT FLO EINGESPIELT WERDEN.
-- Reihenfolge im Supabase SQL Editor: schema.sql, abo-schema.sql (seit 28.11.2026 live), abo-beenden-schema.sql,
-- abo-kuendigung-312k-schema.sql, DANN diese Datei. Wiederholbar. Rueckweg: abo-codex334-zurueck.sql.
-- abo-schema.sql selbst bleibt unveraendert (live); diese Datei ersetzt zwei seiner Funktionen mit gleicher Signatur und
-- ergaenzt Spalten, Tabellen und Funktionen. Danach im SQL Editor abo-rls-test.sql und abo-beenden-rls-test.sql laufen
-- lassen.
--
-- Was sie behebt (Nummern = Befunde der Codex-Pruefung):
--   1  Zwei offene Kassen ergaben zwei Abos. Neu: abo_kassen merkt je Konto die offene Bezahlseite, abo-kasse.js gibt
--      sie wieder aus (abo_kasse_offen) und beendet bei einem Wettlauf die zweite (abo_kasse_merken). Dazu weist der
--      Webhook ein zweites laufendes Abo DESSELBEN Stripe-Kunden als 'konflikt' ab, statt die Abo-ID zu ueberschreiben.
--   4  Eine Vollerstattung (und ein verlorener Streit) setzt abos.zahlung_zurueck_am. Solange es steht, schaltet ein
--      Abo-Ereignis (created/updated) Premium nicht wieder frei; erst eine NEUE bezahlte Rechnung (invoice.paid nach der
--      Erstattung) oder ein neuer Kauf hebt es auf.
--   5  Erstattung und Streit haengen nicht mehr an der Zeit des letzten Abo-Ereignisses (Stripe stellt sie oft spaeter
--      zu). Sie gelten, sobald das Abo stimmt (die Abo-ID setzt stripe.js seit T-063 immer, Befund 2). Nur eine
--      Erstattung, die aelter ist als die letzte bezahlte Rechnung (abos.letzte_zahlung_am), betrifft eine fruehere
--      Zahlung und bleibt 'veraltet'.
--   6  Streite werden gezaehlt (abos.offene_streite): eroeffnet +1, entschieden -1. Premium kommt erst zurueck, wenn kein
--      Streit mehr offen ist. Ein 'gewonnen', das vor dem 'eroeffnet' ankommt, zaehlt vorab ab (-1 -> 0).
--   7  abo_erstattungen merkt die Erstattung eines Widerrufs (Charge, Betrag) VOR dem Beenden des Abos, damit ein
--      gescheiterter Refund spaeter nachgeholt werden kann.
--   8  abo_link_anlegen verlangt kein laufendes Premium mehr, nur ein Stripe-Abo (Zahlungsrueckstand = lokal
--      'abgelaufen', bei Stripe noch kuendbar). Ob es noch laeuft, entscheidet abo-beenden.js bei Stripe.
--   9  abo_formular_eingang nimmt eine Kuendigung OHNE Anmeldung entgegen (Paragraf 312k Abs. 2): speichert die
--      Erklaerung sofort, sucht das Konto zur bestaetigten Adresse (hoechstens 3 Eingaenge je Adresse und Stunde).
--  10  abo_kuendigung_eingang speichert die Erklaerung VOR dem Stripe-Aufruf (stand 'eingegangen'),
--      abo_kuendigung_abschliessen traegt danach Wirkung, Mail-Status und Endtext nach.
-- Befunde 2, 3 und 11 sind reine Server-Logik (stripe.js, abo-beenden.js).

alter table public.abos add column if not exists offene_streite integer not null default 0;
alter table public.abos add column if not exists zahlung_zurueck_am timestamptz;
-- Zeit (event.created) der letzten bezahlten Rechnung: eine Erstattung, die AELTER ist, betrifft eine fruehere Zahlung
-- und nimmt das danach bezahlte Premium nicht weg
alter table public.abos add column if not exists letzte_zahlung_am timestamptz;

-- ---------------------------------------------------------------------------
-- Befunde 4, 5, 6: abo_wende_an neu (gleiche Signatur wie in abo-schema.sql)
-- ---------------------------------------------------------------------------
create or replace function public.abo_wende_an(
  ziel uuid, art text, zeit timestamptz, abo text, neu_status text, neu_bis timestamptz, neu_plan text)
returns text
language plpgsql
set search_path = public
as $$
declare
  a public.abos;
  n integer;
begin
  select * into a from public.abos t where t.user_id = ziel for update;
  if not found then
    return 'wartet';
  end if;
  if a.abo_id is not null and abo is not null and a.abo_id <> abo then
    return 'fremdes_abo';
  end if;

  -- Zahlung zurueck (Befund 5): Erstattung und Streit gelten unabhaengig vom Zeitstempel der Abo-Ereignisse.
  -- stand_zeit geht nie zurueck (greatest), damit aeltere Abo-Ereignisse weiter als veraltet erkannt werden.
  if art = 'charge.refunded' then
    if a.letzte_zahlung_am is not null and zeit < a.letzte_zahlung_am then
      return 'veraltet';
    end if;
    update public.abos t
    set status = 'abgelaufen', gueltig_bis = least(a.gueltig_bis, neu_bis),
        status_vor_streit = null, gueltig_bis_vor_streit = null,
        zahlung_zurueck_am = greatest(coalesce(a.zahlung_zurueck_am, zeit), zeit),
        abo_id = coalesce(a.abo_id, abo), quelle = 'stripe', stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
    where t.user_id = ziel;
    return 'neu';
  elsif art = 'charge.dispute.created' then
    -- Befund 6: jeder Streit zaehlt; strittig wird die Zeile nur, solange mindestens einer offen ist
    n := a.offene_streite + 1;
    if n > 0 and a.status <> 'strittig' and a.zahlung_zurueck_am is null then
      update public.abos t
      set offene_streite = n, status_vor_streit = a.status, gueltig_bis_vor_streit = a.gueltig_bis, status = 'strittig',
          abo_id = coalesce(a.abo_id, abo), quelle = 'stripe', stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
      where t.user_id = ziel;
    else
      update public.abos t
      set offene_streite = n, stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
      where t.user_id = ziel;
    end if;
    return 'neu';
  elsif art = 'charge.dispute.closed' then
    n := a.offene_streite - 1;
    if neu_status = 'abgelaufen' then
      -- verloren: das Geld ist zurueck beim Kunden, wie eine Vollerstattung (Befund 4)
      update public.abos t
      set offene_streite = n, status = 'abgelaufen', gueltig_bis = least(a.gueltig_bis, neu_bis),
          status_vor_streit = null, gueltig_bis_vor_streit = null,
          zahlung_zurueck_am = greatest(coalesce(a.zahlung_zurueck_am, zeit), zeit),
          quelle = 'stripe', stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
      where t.user_id = ziel;
    elsif a.status = 'strittig' and n <= 0 and a.status_vor_streit is not null and a.gueltig_bis_vor_streit is not null then
      -- der letzte offene Streit ist gewonnen: der Stand von vorher kommt zurueck
      update public.abos t
      set offene_streite = n, status = a.status_vor_streit, gueltig_bis = a.gueltig_bis_vor_streit,
          status_vor_streit = null, gueltig_bis_vor_streit = null,
          quelle = 'stripe', stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
      where t.user_id = ziel;
    else
      update public.abos t
      set offene_streite = n, stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
      where t.user_id = ziel;
    end if;
    return 'neu';
  end if;

  if a.stand_zeit is not null and zeit < a.stand_zeit then
    return 'veraltet';
  end if;
  -- Gleiche Sekunde (wie in abo-schema.sql): nur das Ende des Abos nimmt ein laufendes Premium weg
  if a.stand_zeit is not null and zeit = a.stand_zeit
    and art <> 'customer.subscription.deleted'
    and neu_status = 'abgelaufen' and a.status in ('aktiv', 'gekuendigt') then
    return 'veraltet';
  end if;

  if a.status = 'strittig' then
    -- Laufzeitereignisse waehrend eines offenen Streits aktualisieren nur den Stand, der bei einem Sieg zurueckkommt
    update public.abos t
    set status_vor_streit = case when art = 'invoice.paid' and a.status_vor_streit = 'gekuendigt'
                                  then 'gekuendigt' else neu_status end,
        gueltig_bis_vor_streit = case when art = 'invoice.paid' then greatest(a.gueltig_bis_vor_streit, neu_bis) else neu_bis end,
        letzte_zahlung_am = case when art = 'invoice.paid' then greatest(coalesce(a.letzte_zahlung_am, zeit), zeit) else a.letzte_zahlung_am end,
        plan = coalesce(neu_plan, a.plan), abo_id = coalesce(a.abo_id, abo), quelle = 'stripe', stand_zeit = zeit
    where t.user_id = ziel;
  elsif art = 'invoice.paid' then
    if a.zahlung_zurueck_am is not null and zeit <= a.zahlung_zurueck_am then
      -- die Rechnung, deren Geld schon zurueck ist (verspaetet zugestellt): keine neue Zahlung
      update public.abos t set plan = coalesce(neu_plan, a.plan), stand_zeit = zeit where t.user_id = ziel;
      return 'zurueckgezahlt';
    end if;
    update public.abos t
    set status = case when a.status = 'gekuendigt' then 'gekuendigt' else 'aktiv' end,
        gueltig_bis = case when a.zahlung_zurueck_am is not null then neu_bis else greatest(a.gueltig_bis, neu_bis) end,
        zahlung_zurueck_am = null,
        letzte_zahlung_am = greatest(coalesce(a.letzte_zahlung_am, zeit), zeit),
        plan = coalesce(neu_plan, a.plan),
        abo_id = coalesce(a.abo_id, abo),
        quelle = 'stripe',
        stand_zeit = zeit
    where t.user_id = ziel;
  elsif a.zahlung_zurueck_am is not null and neu_status in ('aktiv', 'gekuendigt') then
    -- Befund 4: Nach einer Vollerstattung (oder einem verlorenen Streit) schaltet ein Abo-Ereignis Premium nicht wieder
    -- frei, etwa die Kuendigung zum Periodenende im Stripe-Portal. Nur Plan und Stand werden nachgefuehrt.
    update public.abos t
    set plan = coalesce(neu_plan, a.plan), abo_id = coalesce(a.abo_id, abo), quelle = 'stripe', stand_zeit = zeit
    where t.user_id = ziel;
    return 'zurueckgezahlt';
  else
    update public.abos t
    set status = neu_status,
        gueltig_bis = neu_bis,
        status_vor_streit = null,
        gueltig_bis_vor_streit = null,
        plan = coalesce(neu_plan, a.plan),
        abo_id = coalesce(a.abo_id, abo),
        quelle = 'stripe',
        stand_zeit = zeit
    where t.user_id = ziel;
  end if;
  return 'neu';
end;
$$;

-- ---------------------------------------------------------------------------
-- Befund 1 (Datenbank-Teil): abo_stripe_ereignis neu (gleiche Signatur). Geaendert gegenueber abo-schema.sql nur der
-- Kauf: ein zweites laufendes Abo desselben Stripe-Kunden ist 'konflikt', und ein neues Abo beginnt ohne Streitzaehler
-- und ohne Erstattungs-Sperre des alten.
-- ---------------------------------------------------------------------------
create or replace function public.abo_stripe_ereignis(
  ereignis_id text,
  typ text,
  erstellt timestamptz,
  kunde_id text,
  abo_id text default null,
  nutzer uuid default null,
  status text default null,
  gueltig_bis timestamptz default null,
  plan text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := ereignis_id;
  v_typ text := typ;
  v_zeit timestamptz := erstellt;
  v_kunde text := kunde_id;
  v_abo text := abo_id;
  v_nutzer uuid := nutzer;
  v_status text := status;
  v_bis timestamptz := gueltig_bis;
  v_plan text := left(plan, 60);
  v_ziel uuid;
  v_ergebnis text;
  v_alt record;
  n integer;
begin
  if v_id is null or v_id !~ '^evt_[A-Za-z0-9]{1,200}$'
    or v_typ is null or v_typ not in ('checkout.session.completed', 'customer.subscription.created',
      'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.paid', 'charge.refunded',
      'charge.dispute.created', 'charge.dispute.closed')
    or v_zeit is null
    or v_kunde is null or v_kunde !~ '^cus_[A-Za-z0-9]{1,200}$'
    or (v_abo is not null and v_abo !~ '^sub_[A-Za-z0-9]{1,200}$')
    or v_status is null or v_status not in ('aktiv', 'gekuendigt', 'abgelaufen', 'strittig', 'wiederherstellen')
    or v_bis is null then
    raise exception 'ABO_EREIGNIS_UNGUELTIG';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('abo:' || v_kunde, 0));

  insert into public.stripe_ereignisse as t (id, typ, erstellt, kunde_id, abo_id, status, gueltig_bis, plan)
  values (v_id, v_typ, v_zeit, v_kunde, v_abo, v_status, v_bis, v_plan)
  on conflict (id) do nothing;
  get diagnostics n = row_count;
  if n = 0 then
    return 'doppelt';
  end if;

  if v_typ = 'checkout.session.completed' then
    if v_nutzer is null or not exists (select 1 from auth.users u where u.id = v_nutzer) then
      v_ergebnis := 'ohne_nutzer';
    else
      update public.stripe_ereignisse t set user_id = v_nutzer where t.id = v_id;
      select * into v_alt from public.abos t where t.user_id = v_nutzer for update;
      -- Kein Umhaengen (Befund M4) und kein stilles zweites Abo (Codex #334 Befund 1): Laeuft das Abo dieses Kontos ueber
      -- einen ANDEREN Stripe-Kunden oder ueber ein ANDERES, noch ungekuendigtes Abo desselben Kunden (Doppelabo: beide
      -- buchen weiter ab), wird nichts zugeordnet; Flo sieht 'konflikt' und klaert von Hand (ANLEITUNG). Die Ereignisse
      -- des zweiten Abos bleiben 'fremdes_abo'. Ist das alte Abo desselben Kunden schon gekuendigt (endet von selbst),
      -- ist der neue Kauf ein ehrlicher Neuabschluss und wird zugeordnet (abo-rls-test.sql 12c).
      if v_alt.kunde_id is not null
        and ((v_alt.kunde_id <> v_kunde
              and (v_alt.status = 'strittig' or (v_alt.status in ('aktiv', 'gekuendigt') and v_alt.gueltig_bis > now())))
          or (v_alt.kunde_id = v_kunde and v_alt.abo_id is not null and v_abo is not null and v_alt.abo_id <> v_abo
              and (v_alt.status = 'strittig' or (v_alt.status = 'aktiv' and v_alt.gueltig_bis > now())))) then
        v_ergebnis := 'konflikt';
      else
        update public.abos t set kunde_id = null where t.kunde_id = v_kunde and t.user_id <> v_nutzer;
        insert into public.abos as t (user_id, status, gueltig_bis, quelle, kunde_id, abo_id, stand_zeit)
        values (v_nutzer, v_status, v_bis, 'stripe', v_kunde, v_abo, null)
        on conflict (user_id) do update
        set kunde_id = excluded.kunde_id,
            abo_id = excluded.abo_id,
            quelle = 'stripe',
            stand_zeit = null,
            status = case when t.status in ('aktiv', 'gekuendigt') and t.gueltig_bis > excluded.gueltig_bis
                          then t.status else excluded.status end,
            gueltig_bis = case when t.status in ('aktiv', 'gekuendigt')
                               then greatest(t.gueltig_bis, excluded.gueltig_bis) else excluded.gueltig_bis end,
            -- ein neues Abo erbt weder offene Streite noch die Erstattungs-Sperre des alten
            offene_streite = case when t.abo_id is distinct from excluded.abo_id then 0 else t.offene_streite end,
            zahlung_zurueck_am = case when t.abo_id is distinct from excluded.abo_id then null else t.zahlung_zurueck_am end,
            letzte_zahlung_am = case when t.abo_id is distinct from excluded.abo_id then null else t.letzte_zahlung_am end;
        perform public.abo_hole_nach(v_kunde, v_abo);
        v_ergebnis := 'zugeordnet';
      end if;
    end if;
  else
    select t.user_id into v_ziel from public.abos t where t.kunde_id = v_kunde for update;
    if v_ziel is null then
      v_ergebnis := 'wartet';
    else
      update public.stripe_ereignisse t set user_id = v_ziel where t.id = v_id;
      v_ergebnis := public.abo_wende_an(v_ziel, v_typ, v_zeit, v_abo, v_status, v_bis, v_plan);
    end if;
  end if;

  update public.stripe_ereignisse t set ergebnis = v_ergebnis where t.id = v_id;
  delete from public.stripe_ereignisse t where t.eingegangen_am < now() - interval '90 days';
  return v_ergebnis;
end;
$$;

-- ---------------------------------------------------------------------------
-- Befund 1: offene Bezahlseite je Konto
-- ---------------------------------------------------------------------------
create table if not exists public.abo_kassen (
  user_id uuid primary key references auth.users (id) on delete cascade,
  sitzung_id text not null,
  kassen_url text not null,
  ablauf timestamptz not null,
  erstellt_am timestamptz not null default now(),
  constraint abo_kassen_sitzung check (sitzung_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,250}$'),
  constraint abo_kassen_url check (char_length(kassen_url) <= 5000 and kassen_url ~ '^https://checkout\.stripe\.com/')
);

-- Offene Seite, die noch mindestens 2 Minuten gilt (sonst lieber eine neue)
create or replace function public.abo_kasse_offen(p_user uuid)
returns table (kassen_url text, ablauf timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select k.kassen_url, k.ablauf from public.abo_kassen k
  where k.user_id = p_user and k.ablauf > now() + interval '2 minutes';
$$;

-- Merkt eine neu angelegte Seite. Gilt schon eine andere, bleibt die alte und ihre Adresse kommt zurueck: Der Aufrufer
-- beendet dann seine eigene bei Stripe (Wettlauf zweier Kassen).
create or replace function public.abo_kasse_merken(p_user uuid, p_sitzung text, p_url text, p_ablauf timestamptz)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.abo_kassen;
begin
  perform pg_advisory_xact_lock(hashtextextended('abo_kasse:' || p_user::text, 0));
  select * into v from public.abo_kassen k where k.user_id = p_user;
  if found and v.sitzung_id <> p_sitzung and v.ablauf > now() then
    return v.kassen_url;
  end if;
  insert into public.abo_kassen as k (user_id, sitzung_id, kassen_url, ablauf)
  values (p_user, p_sitzung, p_url, p_ablauf)
  on conflict (user_id) do update set sitzung_id = excluded.sitzung_id, kassen_url = excluded.kassen_url,
    ablauf = excluded.ablauf, erstellt_am = now();
  return p_url;
end;
$$;

-- ---------------------------------------------------------------------------
-- Befund 7: Erstattung eines Widerrufs vormerken
-- ---------------------------------------------------------------------------
create table if not exists public.abo_erstattungen (
  abo_id text primary key,
  user_id uuid references auth.users (id) on delete set null,
  charge_id text not null,
  betrag_cent integer not null,
  stand text not null default 'offen',
  refund_id text,
  erstellt_am timestamptz not null default now(),
  erledigt_am timestamptz,
  constraint abo_erstattungen_abo check (abo_id ~ '^sub_[A-Za-z0-9]{1,200}$'),
  constraint abo_erstattungen_charge check (charge_id ~ '^(ch|py)_[A-Za-z0-9]{1,200}$'),
  constraint abo_erstattungen_betrag check (betrag_cent > 0),
  constraint abo_erstattungen_stand check (stand in ('offen', 'erledigt'))
);

-- Einmal je Abo: Eine schon vorgemerkte Erstattung wird nie ueberschrieben (der erste Betrag gilt)
create or replace function public.abo_erstattung_vormerken(p_user uuid, p_abo text, p_charge text, p_betrag integer)
returns table (abo_id text, charge_id text, betrag_cent integer, stand text)
language sql
security definer
set search_path = ''
as $$
  insert into public.abo_erstattungen (abo_id, user_id, charge_id, betrag_cent)
  values (p_abo, p_user, p_charge, p_betrag)
  on conflict (abo_id) do nothing;
  select e.abo_id, e.charge_id, e.betrag_cent, e.stand from public.abo_erstattungen e where e.abo_id = p_abo;
$$;

create or replace function public.abo_erstattung_offen(p_user uuid)
returns table (abo_id text, charge_id text, betrag_cent integer, stand text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.abo_id, e.charge_id, e.betrag_cent, e.stand from public.abo_erstattungen e
  where e.user_id = p_user and e.stand = 'offen' order by e.erstellt_am;
$$;

create or replace function public.abo_erstattung_erledigt(p_abo text, p_refund text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.abo_erstattungen set stand = 'erledigt', refund_id = left(p_refund, 255), erledigt_am = now()
  where abo_id = p_abo and stand = 'offen';
$$;

-- ---------------------------------------------------------------------------
-- Befunde 9 und 10: Kuendigung zuerst sichern, Formular ohne Anmeldung
-- ---------------------------------------------------------------------------
alter table public.abo_vorgaenge add column if not exists stand text;
alter table public.abo_vorgaenge drop constraint if exists abo_vorgaenge_stand;
alter table public.abo_vorgaenge add constraint abo_vorgaenge_stand
  check (stand is null or stand in ('eingegangen', 'ausgefuehrt', 'fehlgeschlagen', 'ohne_vertrag'));
alter table public.abo_vorgaenge drop constraint if exists abo_vorgaenge_weg;
alter table public.abo_vorgaenge add constraint abo_vorgaenge_weg check (weg in ('angemeldet', 'link', 'formular'));
create index if not exists abo_vorgaenge_formular on public.abo_vorgaenge (lower(bestaetigung_an), erstellt_am) where weg = 'formular';

create or replace function public.abo_kuendigung_eingang(
  p_user uuid, p_weg text, p_abo text, p_kuendigung_art text, p_grund text, p_name text, p_wunsch_zum date,
  p_bestaetigung_an text, p_pruefung boolean, p_erklaerung text)
returns bigint
language sql
security definer
set search_path = ''
as $$
  insert into public.abo_vorgaenge (user_id, art, weg, abo_id, wirksam_zum, erstattet_cent, mail_gesendet,
    kuendigung_art, grund, name, wunsch_zum, bestaetigung_an, pruefung, erklaerung, stand)
  values (p_user, 'kuendigung', p_weg, p_abo, null, null, false,
    coalesce(p_kuendigung_art, 'ordentlich'), nullif(p_grund, ''), nullif(p_name, ''), p_wunsch_zum,
    nullif(p_bestaetigung_an, ''), coalesce(p_pruefung, false), p_erklaerung, 'eingegangen')
  returning id;
$$;

create or replace function public.abo_kuendigung_abschliessen(
  p_id bigint, p_stand text, p_wirksam timestamptz, p_mail boolean, p_erklaerung text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.abo_vorgaenge
  set stand = p_stand, wirksam_zum = coalesce(p_wirksam, wirksam_zum), mail_gesendet = coalesce(p_mail, mail_gesendet),
      erklaerung = coalesce(p_erklaerung, erklaerung)
  where id = p_id and art = 'kuendigung';
$$;

-- Kuendigung ohne Anmeldung (Paragraf 312k Abs. 2). Speichert JEDE Erklaerung (auch ohne passendes Konto: dann user_id
-- null und Flo prueft von Hand). Konto = bestaetigte Adresse mit einem Stripe-Abo. Bremse: hoechstens 3 Eingaenge je
-- Adresse und Stunde, sonst vorgang null (nichts gespeichert, der Aufrufer meldet 429).
create or replace function public.abo_formular_eingang(
  p_email text, p_name text, p_kuendigung_art text, p_grund text, p_wunsch_zum date, p_erklaerung text)
returns table (vorgang bigint, user_id uuid, email text, abo_id text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_adresse text := lower(trim(p_email));
  v_user uuid;
  v_email text;
  v_abo text;
  v_id bigint;
begin
  if v_adresse is null or char_length(v_adresse) not between 3 and 320 or v_adresse !~ '^[^[:space:]@]+@[^[:space:]@]+\.[a-z]{2,63}$' then
    raise exception 'ABO_FORMULAR_UNGUELTIG';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('abo_formular:' || v_adresse, 0));
  if (select count(*) from public.abo_vorgaenge g
      where g.weg = 'formular' and lower(g.bestaetigung_an) = v_adresse and g.erstellt_am > now() - interval '1 hour') >= 3 then
    return query select null::bigint, null::uuid, null::text, null::text;
    return;
  end if;
  select u.id, u.email, a.abo_id into v_user, v_email, v_abo
    from auth.users u join public.abos a on a.user_id = u.id
    where lower(u.email) = v_adresse and u.email_confirmed_at is not null and a.quelle = 'stripe' and a.abo_id is not null
    limit 1;
  insert into public.abo_vorgaenge (user_id, art, weg, abo_id, mail_gesendet, kuendigung_art, grund, name,
    wunsch_zum, bestaetigung_an, pruefung, erklaerung, stand)
  values (v_user, 'kuendigung', 'formular', v_abo, false, coalesce(p_kuendigung_art, 'ordentlich'), nullif(p_grund, ''),
    nullif(p_name, ''), p_wunsch_zum, v_adresse, p_kuendigung_art = 'ausserordentlich', p_erklaerung,
    case when v_user is null then 'ohne_vertrag' else 'eingegangen' end)
  returning id into v_id;
  return query select v_id, v_user, v_email, v_abo;
end;
$$;

-- ---------------------------------------------------------------------------
-- Befund 8: Kuendigungslink auch im Zahlungsrueckstand (ersetzt die Fassung aus abo-beenden-schema.sql)
-- ---------------------------------------------------------------------------
create or replace function public.abo_link_anlegen(p_email text, p_hash text, p_ablauf timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_email text;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_ablauf is null or p_ablauf > now() + interval '2 hours' then
    return false;
  end if;
  select u.id, u.email into v_user, v_email
    from auth.users u
    where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null
    limit 1;
  if v_user is null then
    return false;
  end if;
  -- Codex #334 Befund 8: jedes Stripe-Abo, auch lokal 'abgelaufen' (past_due). Ob es bei Stripe noch laeuft, prueft
  -- abo-beenden.js beim Kuendigen.
  if not exists (
    select 1 from public.abos a
    where a.user_id = v_user and a.quelle = 'stripe' and a.abo_id is not null
  ) then
    return false;
  end if;
  delete from public.abo_kuendigungs_links where erstellt_am < now() - interval '1 day';
  perform pg_advisory_xact_lock(hashtext('abo_link_' || v_user::text));
  if (select count(*) from public.abo_kuendigungs_links l
      where l.user_id = v_user and l.erstellt_am > now() - interval '1 hour') >= 3 then
    return false;
  end if;
  insert into public.abo_kuendigungs_links (hash, user_id, email, ablauf) values (p_hash, v_user, v_email, p_ablauf);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rechte: neue Tabellen nur Service-Rolle (RLS an, keine Policy), neue Funktionen nur Service-Rolle
-- ---------------------------------------------------------------------------
alter table public.abo_kassen enable row level security;
alter table public.abo_erstattungen enable row level security;
revoke all on table public.abo_kassen, public.abo_erstattungen from anon, authenticated, public;
grant select, insert, update, delete on table public.abo_kassen, public.abo_erstattungen to service_role;

revoke all on function public.abo_wende_an(uuid, text, timestamptz, text, text, timestamptz, text) from anon, authenticated, public, service_role;
revoke all on function public.abo_stripe_ereignis(text, text, timestamptz, text, text, uuid, text, timestamptz, text)
  from anon, authenticated, public;
grant execute on function public.abo_stripe_ereignis(text, text, timestamptz, text, text, uuid, text, timestamptz, text) to service_role;
revoke all on function public.abo_kasse_offen(uuid) from anon, authenticated, public;
revoke all on function public.abo_kasse_merken(uuid, text, text, timestamptz) from anon, authenticated, public;
revoke all on function public.abo_erstattung_vormerken(uuid, text, text, integer) from anon, authenticated, public;
revoke all on function public.abo_erstattung_offen(uuid) from anon, authenticated, public;
revoke all on function public.abo_erstattung_erledigt(text, text) from anon, authenticated, public;
revoke all on function public.abo_kuendigung_eingang(uuid, text, text, text, text, text, date, text, boolean, text) from anon, authenticated, public;
revoke all on function public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text) from anon, authenticated, public;
revoke all on function public.abo_formular_eingang(text, text, text, text, date, text) from anon, authenticated, public;
revoke all on function public.abo_link_anlegen(text, text, timestamptz) from anon, authenticated, public;
grant execute on function public.abo_kasse_offen(uuid) to service_role;
grant execute on function public.abo_kasse_merken(uuid, text, text, timestamptz) to service_role;
grant execute on function public.abo_erstattung_vormerken(uuid, text, text, integer) to service_role;
grant execute on function public.abo_erstattung_offen(uuid) to service_role;
grant execute on function public.abo_erstattung_erledigt(text, text) to service_role;
grant execute on function public.abo_kuendigung_eingang(uuid, text, text, text, text, text, date, text, boolean, text) to service_role;
grant execute on function public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text) to service_role;
grant execute on function public.abo_formular_eingang(text, text, text, text, date, text) to service_role;
grant execute on function public.abo_link_anlegen(text, text, timestamptz) to service_role;
