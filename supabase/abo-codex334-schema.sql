-- Folge-Datei zur Codex-Pruefung des Sammel-Abos #334 (02.12.2026, T-063). MUSS MIT FLO EINGESPIELT WERDEN.
-- Reihenfolge im Supabase SQL Editor: schema.sql, abo-schema.sql (seit 28.11.2026 live), abo-beenden-schema.sql,
-- abo-kuendigung-312k-schema.sql, DANN diese Datei, immer GANZ in einem Aufruf (dann ist sie eine Transaktion; mit psql:
-- psql -1 -v ON_ERROR_STOP=1). Kein begin/commit hier: ein Abbruch liesse die Verbindung sonst haengen. Wiederholbar. Rueckweg: abo-codex334-zurueck.sql.
-- abo-schema.sql selbst bleibt unveraendert (live); diese Datei ersetzt zwei seiner Funktionen mit gleicher Signatur und
-- ergaenzt Spalten, Tabellen und Funktionen. Danach im SQL Editor abo-rls-test.sql und abo-beenden-rls-test.sql laufen
-- lassen. Die Edge Functions abo-stripe-webhook, abo-kasse und abo-beenden gehoeren zur selben Lieferung: Der Webhook
-- ruft ab jetzt abo_stripe_buchen auf (ohne diese Datei 500, Stripe stellt dann erneut zu).
--
-- Was sie behebt (Nummern = Befunde der Codex-Pruefungen #334 und #351):
--   1  Zwei offene Kassen ergaben zwei Abos. Neu: abo_kassen merkt je Konto die offene Bezahlseite, abo-kasse.js gibt
--      sie wieder aus (abo_kasse_offen) und beendet bei einem Wettlauf die zweite (abo_kasse_merken). Dazu weist der
--      Webhook ein zweites laufendes Abo DESSELBEN Stripe-Kunden als 'konflikt' ab, statt die Abo-ID zu ueberschreiben.
--      (#351: Den Vertragsbestand bei Stripe prueft abo-kasse.js vor jeder neuen Bezahlseite.)
--   4  Eine Vollerstattung (und ein verlorener Streit) setzt abos.zahlung_zurueck_am. Solange es steht, schaltet ein
--      Abo-Ereignis (created/updated) Premium nicht wieder frei; erst eine NEUE bezahlte Rechnung oder ein neuer Kauf
--      hebt es auf.
--   5  Erstattung und Streit haengen nicht an der Zeit des letzten Abo-Ereignisses (Stripe stellt sie oft spaeter zu).
--   6  #351: Streite werden je Dispute-ID gefuehrt (abo_streite: offen, gewonnen, verloren). Premium kommt erst zurueck,
--      wenn fuer das Abo kein Streit mehr offen ist. Ein 'gewonnen', das vor seinem 'eroeffnet' ankommt, wird gemerkt
--      und gibt nichts frei; das verspaetete 'eroeffnet' oeffnet den entschiedenen Streit nicht wieder.
--      Periodenentzug (#351): Bezahlte Rechnungen stehen in abo_zahlungen (Rechnungs-ID, Ende des Leistungszeitraums).
--      Eine Erstattung nimmt Premium nur, wenn sie die zuletzt bezahlte Periode betrifft; die Erstattung einer
--      Vorperiode laesst den bezahlten Folgemonat stehen ('vorperiode'). Massgeblich sind Rechnung und Zeitraum, nicht
--      die Ereigniszeit. Ohne Rechnungs-ID (nicht ermittelbar) nimmt eine Vollerstattung Premium (sicher fuer das Geld).
--   7  abo_erstattungen merkt die Erstattung eines Widerrufs (Charge, Betrag) VOR dem Beenden des Abos, damit ein
--      gescheiterter Refund spaeter nachgeholt werden kann (#351: auch fuer ein altes Abo nach einem Neukauf).
--   8  abo_link_anlegen verlangt kein laufendes Premium mehr, nur ein Stripe-Abo (Zahlungsrueckstand = lokal
--      'abgelaufen', bei Stripe noch kuendbar). Ob es noch laeuft, entscheidet abo-beenden.js bei Stripe.
--   9  abo_formular_eingang nimmt eine Kuendigung OHNE Anmeldung entgegen (Paragraf 312k Abs. 2) und speichert JEDE
--      Erklaerung. Drossel (abo_versand, nur als Hash der Adresse): gebremst werden nur die MAILS, Formular und Link
--      getrennt (je 3 je Adresse und Stunde, je 300 je Stunde insgesamt). #354: Das gemeinsame Budget verriet, ob es ein
--      Abo gibt, und drei fremde Antraege sperrten den Pflichtweg.
--  10  abo_kuendigung_eingang speichert die Erklaerung VOR dem Stripe-Aufruf (stand 'eingegangen'),
--      abo_kuendigung_abschliessen traegt danach Wirkung, Mail-Status und Endtext nach.
--      #354 W11: abo_widerruf_eingang / abo_widerruf_abschliessen tun dasselbe fuer den Widerruf (je Abo eine Zeile).
-- Befunde 2, 3 und 11 sind reine Server-Logik (stripe.js, abo-beenden.js).

-- Kein Nachbau aus dem Bestand (live gemessen 02.12.2026: kein Stripe-Abo, kein Stripe-Ereignis). Gibt es Stripe-Daten
-- ohne den Zustand dieser Datei (auch: Rueckweg gegangen, oder das alte Schema hat zwischendurch gebucht), bricht sie
-- hier ab und aendert nichts. Nie von Hand umgehen: dann fehlen Erstattungen und Streite, erst gemeinsam klaeren.
do $$
declare
  v_fehlt boolean;
begin
  if to_regclass('public.abo_zahlungen') is null or not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stripe_ereignisse' and column_name = 'bezug') then
    v_fehlt := exists (select 1 from public.stripe_ereignisse)
      or exists (select 1 from public.abos a where a.kunde_id is not null or a.abo_id is not null);
  else
    execute 'select exists (select 1 from public.stripe_ereignisse e where e.bezug is null)' into v_fehlt;
  end if;
  if v_fehlt then
    raise exception 'ABO_STRIPE_BESTAND: Stripe-Abos oder Stripe-Ereignisse ohne den Zustand von abo-codex334-schema.sql. Nichts geaendert.';
  end if;
end;
$$;

alter table public.abos add column if not exists zahlung_zurueck_am timestamptz;
-- #354 Punkt 2: Rechnung und Streit eines Ereignisses, damit ein wartendes Ereignis sie beim Nachholen noch kennt
alter table public.stripe_ereignisse add column if not exists bezug jsonb;

-- ---------------------------------------------------------------------------
-- #351 Periodenentzug: bezahlte Rechnungen je Abo
-- ---------------------------------------------------------------------------
create table if not exists public.abo_zahlungen (
  rechnung_id text primary key,
  user_id uuid references auth.users (id) on delete cascade,
  abo_id text not null,
  -- Ende des bezahlten Leistungszeitraums (Rechnungszeilen, wie gueltig_bis bei invoice.paid)
  periode_ende timestamptz,
  bezahlt_am timestamptz,
  zurueck_am timestamptz,
  constraint abo_zahlungen_rechnung check (rechnung_id ~ '^in_[A-Za-z0-9]{1,200}$'),
  constraint abo_zahlungen_abo check (abo_id ~ '^sub_[A-Za-z0-9]{1,200}$')
);
create index if not exists abo_zahlungen_abo on public.abo_zahlungen (abo_id);

-- ---------------------------------------------------------------------------
-- #351 Punkt 6: Zustand je Streit (Dispute-ID)
-- ---------------------------------------------------------------------------
create table if not exists public.abo_streite (
  streit_id text primary key,
  user_id uuid references auth.users (id) on delete cascade,
  abo_id text,
  stand text not null,
  eroeffnet_am timestamptz,
  entschieden_am timestamptz,
  -- dp_/du_ von Stripe; 'ohne_id:evt_...' nur fuer den alten Aufruf abo_stripe_ereignis ohne Bezug
  constraint abo_streite_id check (streit_id ~ '^((dp|du)_[A-Za-z0-9]{1,200}|ohne_id:evt_[A-Za-z0-9]{1,200})$'),
  constraint abo_streite_stand check (stand in ('offen', 'gewonnen', 'verloren'))
);
create index if not exists abo_streite_konto on public.abo_streite (user_id, abo_id) where stand = 'offen';

-- ---------------------------------------------------------------------------
-- Drossel: Mailbudget, je Weg getrennt (#354 Punkte 6 und 7)
-- ---------------------------------------------------------------------------
create table if not exists public.abo_versand (
  id bigserial primary key,
  -- md5 der normalisierten Adresse, nie die Adresse selbst; Zeilen leben hoechstens 2 Stunden
  adresse text not null,
  weg text not null,
  erstellt_am timestamptz not null default now(),
  constraint abo_versand_weg check (weg in ('formular', 'link'))
);
create index if not exists abo_versand_zeit on public.abo_versand (erstellt_am);
create index if not exists abo_versand_adresse on public.abo_versand (adresse, erstellt_am);

-- true: die Mail ist erlaubt und gezaehlt. Je Weg hoechstens 3 je Adresse und Stunde und 300 je Stunde insgesamt.
-- Getrennt nach Weg (#354): sonst zeigt der eine Weg, ob der andere ein Abo gefunden hat.
create or replace function public.abo_versand_frei(p_adresse text, p_weg text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text := md5('abo_versand:' || lower(trim(coalesce(p_adresse, ''))));
begin
  perform pg_advisory_xact_lock(hashtextextended('abo_versand', 0));
  delete from public.abo_versand v where v.erstellt_am < now() - interval '2 hours';
  if (select count(*) from public.abo_versand v where v.weg = p_weg and v.erstellt_am > now() - interval '1 hour') >= 300 then
    return false;
  end if;
  if (select count(*) from public.abo_versand v where v.weg = p_weg and v.adresse = k and v.erstellt_am > now() - interval '1 hour') >= 3 then
    return false;
  end if;
  insert into public.abo_versand (adresse, weg) values (k, p_weg);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Befunde 4, 5, 6 und Periodenentzug: abo_wende_bezug. abo_wende_an (gleiche Signatur wie in abo-schema.sql) ruft sie
-- ohne Bezug auf. bezug (jsonb, alles freiwillig): rechnung_id, periode_ende, streit_id, ereignis_id.
-- ---------------------------------------------------------------------------
create or replace function public.abo_wende_bezug(
  ziel uuid, art text, zeit timestamptz, abo text, neu_status text, neu_bis timestamptz, neu_plan text, bezug jsonb)
returns text
language plpgsql
set search_path = public
as $$
declare
  a public.abos;
  v_abo text;
  v_rechnung text := nullif(bezug ->> 'rechnung_id', '');
  v_ende timestamptz;
  v_rest timestamptz;
  v_lauf text;
  v_sid text;
  v_entzug boolean := false;
begin
  select * into a from public.abos t where t.user_id = ziel for update;
  if not found then
    return 'wartet';
  end if;
  if a.abo_id is not null and abo is not null and a.abo_id <> abo then
    return 'fremdes_abo';
  end if;
  v_abo := coalesce(a.abo_id, abo);
  if v_rechnung is not null and v_rechnung !~ '^in_[A-Za-z0-9]{1,200}$' then
    v_rechnung := null;
  end if;
  begin
    v_ende := (bezug ->> 'periode_ende')::timestamptz;
  exception when others then
    v_ende := null;
  end;

  -- Bezahlte Rechnung merken, auch wenn das Ereignis sonst veraltet ist (Periodenentzug braucht jede Zahlung)
  if art = 'invoice.paid' and v_rechnung is not null and v_abo is not null then
    insert into public.abo_zahlungen as z (rechnung_id, user_id, abo_id, periode_ende, bezahlt_am)
    values (v_rechnung, ziel, v_abo, neu_bis, zeit)
    on conflict (rechnung_id) do update
    set periode_ende = greatest(coalesce(z.periode_ende, excluded.periode_ende), excluded.periode_ende),
        bezahlt_am = coalesce(z.bezahlt_am, excluded.bezahlt_am);
    if exists (select 1 from public.abo_zahlungen z where z.rechnung_id = v_rechnung and z.zurueck_am is not null) then
      -- das Geld dieser Rechnung ist schon zurueck (verspaetet zugestellt): keine neue Zahlung
      update public.abos t set plan = coalesce(neu_plan, a.plan) where t.user_id = ziel;
      return 'zurueckgezahlt';
    end if;
  end if;

  -- Streit (Punkt 6): Zustand je Dispute-ID
  if art in ('charge.dispute.created', 'charge.dispute.closed') then
    v_sid := nullif(bezug ->> 'streit_id', '');
    if v_sid is not null and v_sid !~ '^(dp|du)_[A-Za-z0-9]{1,200}$' then
      v_sid := null;
    end if;
    if art = 'charge.dispute.created' then
      v_sid := coalesce(v_sid, 'ohne_id:' || coalesce(nullif(bezug ->> 'ereignis_id', ''), 'evt_unbekannt'));
      -- ein schon entschiedener Streit (Entscheidung vorab zugestellt) bleibt entschieden
      insert into public.abo_streite as s (streit_id, user_id, abo_id, stand, eroeffnet_am)
      values (v_sid, ziel, v_abo, 'offen', zeit)
      on conflict (streit_id) do update set eroeffnet_am = coalesce(s.eroeffnet_am, excluded.eroeffnet_am);
    else
      -- Unbekannte ID: merken, nichts anderes schliessen. Ganz ohne ID (alter Aufruf): der aelteste offene ohne ID.
      if v_sid is null then
        select s.streit_id into v_sid from public.abo_streite s
        where s.user_id = ziel and s.abo_id is not distinct from v_abo and s.stand = 'offen' and s.streit_id like 'ohne_id:%'
        order by s.eroeffnet_am nulls first limit 1;
      end if;
      if v_sid is not null then
        insert into public.abo_streite as s (streit_id, user_id, abo_id, stand, entschieden_am)
        values (v_sid, ziel, v_abo, case when neu_status = 'abgelaufen' then 'verloren' else 'gewonnen' end, zeit)
        on conflict (streit_id) do update
        set stand = case when s.stand = 'offen' then excluded.stand else s.stand end,
            entschieden_am = coalesce(s.entschieden_am, excluded.entschieden_am);
      end if;
    end if;
  end if;

  -- Geld zurueck: Vollerstattung oder verlorener Streit
  if art = 'charge.refunded' or (art = 'charge.dispute.closed' and neu_status = 'abgelaufen') then
    v_entzug := true;
    if v_rechnung is not null and v_abo is not null then
      insert into public.abo_zahlungen as z (rechnung_id, user_id, abo_id, periode_ende, zurueck_am)
      values (v_rechnung, ziel, v_abo, v_ende, zeit)
      on conflict (rechnung_id) do update
      set zurueck_am = coalesce(z.zurueck_am, excluded.zurueck_am), periode_ende = coalesce(z.periode_ende, excluded.periode_ende)
      returning z.periode_ende into v_ende;
      select max(z.periode_ende) into v_rest from public.abo_zahlungen z
      where z.abo_id = v_abo and z.zurueck_am is null and z.rechnung_id <> v_rechnung;
      if v_ende is not null and v_rest is not null and v_rest > v_ende then
        -- Vorperiode: der spaeter bezahlte Zeitraum bleibt
        v_entzug := false;
      end if;
    elsif exists (select 1 from public.stripe_ereignisse p
                  where p.user_id = ziel and p.typ = 'invoice.paid' and p.erstellt > zeit
                    and p.abo_id is not distinct from v_abo and p.ergebnis in ('neu', 'veraltet')) then
      -- Notweg nur OHNE Rechnungs-ID (nicht ermittelbar): Nach dieser Zahlung wurde schon wieder bezahlt, sie betrifft
      -- also eine fruehere Periode
      return 'veraltet';
    end if;
    if v_entzug then
      update public.abos t
      set status = 'abgelaufen', gueltig_bis = least(a.gueltig_bis, neu_bis),
          status_vor_streit = null, gueltig_bis_vor_streit = null,
          zahlung_zurueck_am = coalesce(a.zahlung_zurueck_am, zeit),
          abo_id = coalesce(a.abo_id, abo), quelle = 'stripe', stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
      where t.user_id = ziel;
      return 'neu';
    end if;
    if art = 'charge.refunded' then
      update public.abos t set stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit) where t.user_id = ziel;
      return 'vorperiode';
    end if;
  end if;

  if art in ('charge.dispute.created', 'charge.dispute.closed') then
    if exists (select 1 from public.abo_streite s where s.user_id = ziel and s.abo_id is not distinct from v_abo and s.stand = 'offen') then
      if a.status <> 'strittig' and a.zahlung_zurueck_am is null then
        update public.abos t
        set status_vor_streit = a.status, gueltig_bis_vor_streit = a.gueltig_bis, status = 'strittig',
            abo_id = coalesce(a.abo_id, abo), quelle = 'stripe', stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
        where t.user_id = ziel;
      else
        update public.abos t set stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit) where t.user_id = ziel;
      end if;
    elsif a.status = 'strittig' and a.status_vor_streit is not null and a.gueltig_bis_vor_streit is not null then
      -- kein Streit mehr offen (gewonnen oder Vorperiode verloren): der Stand von vorher kommt zurueck
      update public.abos t
      set status = a.status_vor_streit, gueltig_bis = a.gueltig_bis_vor_streit,
          status_vor_streit = null, gueltig_bis_vor_streit = null,
          quelle = 'stripe', stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit)
      where t.user_id = ziel;
    else
      update public.abos t set stand_zeit = greatest(coalesce(a.stand_zeit, zeit), zeit) where t.user_id = ziel;
    end if;
    return case when art = 'charge.dispute.closed' and neu_status = 'abgelaufen' then 'vorperiode' else 'neu' end;
  end if;

  if a.stand_zeit is not null and zeit < a.stand_zeit then
    -- #354 Punkt 8: Die Folgerechnung trifft erst nach der Erstattung der Vorperiode ein. Sie ist bezahlt und reicht
    -- weiter als alles Erstattete, also faellt die Sperre. Nicht, wenn die Sperre von einer Erstattung ohne Rechnung
    -- kommt, ein Streit offen ist oder das Abo inzwischen beendet wurde (juengstes Abo-Ereignis).
    if art = 'invoice.paid' and v_rechnung is not null and a.status = 'abgelaufen' and neu_bis > now()
      and a.zahlung_zurueck_am is not null
      and not exists (select 1 from public.stripe_ereignisse p where p.user_id = ziel and (p.abo_id is null or p.abo_id = v_abo)
                      and (p.typ = 'charge.refunded' or (p.typ = 'charge.dispute.closed' and p.status = 'abgelaufen'))
                      and p.ergebnis = 'neu' and p.bezug ->> 'rechnung_id' is null)
      and not exists (select 1 from public.abo_zahlungen z where z.abo_id = v_abo and z.zurueck_am is not null
                      and (z.periode_ende is null or z.periode_ende >= neu_bis))
      and not exists (select 1 from public.abo_streite s where s.user_id = ziel and s.abo_id is not distinct from v_abo and s.stand = 'offen') then
      select p.status into v_lauf from public.stripe_ereignisse p
      where p.user_id = ziel and p.abo_id = v_abo and p.typ like 'customer.subscription.%' and p.erstellt >= zeit
      order by p.erstellt desc, (p.typ = 'customer.subscription.deleted') desc, p.eingegangen_am desc limit 1;
      if v_lauf is distinct from 'abgelaufen' then
        update public.abos t
        set status = case when v_lauf = 'gekuendigt' then 'gekuendigt' else 'aktiv' end, gueltig_bis = neu_bis,
            zahlung_zurueck_am = null, plan = coalesce(neu_plan, a.plan), quelle = 'stripe'
        where t.user_id = ziel;
        return 'neu';
      end if;
    end if;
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
        plan = coalesce(neu_plan, a.plan), abo_id = coalesce(a.abo_id, abo), quelle = 'stripe', stand_zeit = zeit
    where t.user_id = ziel;
  elsif art = 'invoice.paid' then
    if v_rechnung is null and a.zahlung_zurueck_am is not null and zeit <= a.zahlung_zurueck_am then
      -- ohne Rechnungs-ID: eine Rechnung von vor der Erstattung (verspaetet zugestellt) ist keine neue Zahlung
      update public.abos t set plan = coalesce(neu_plan, a.plan), stand_zeit = zeit where t.user_id = ziel;
      return 'zurueckgezahlt';
    end if;
    update public.abos t
    set status = case when a.status = 'gekuendigt' then 'gekuendigt' else 'aktiv' end,
        gueltig_bis = case when a.zahlung_zurueck_am is not null then neu_bis else greatest(a.gueltig_bis, neu_bis) end,
        zahlung_zurueck_am = null,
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

-- Gleiche Signatur wie in abo-schema.sql: ohne Bezug
create or replace function public.abo_wende_an(
  ziel uuid, art text, zeit timestamptz, abo text, neu_status text, neu_bis timestamptz, neu_plan text)
returns text
language sql
set search_path = public
as $$
  select public.abo_wende_bezug(ziel, art, zeit, abo, neu_status, neu_bis, neu_plan, null);
$$;

-- #354 Punkt 2: wie in abo-schema.sql, aber MIT Bezug (Streit-ID, Rechnung) des wartenden Ereignisses
create or replace function public.abo_hole_nach(kunde text, abo text default null)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_ziel uuid;
  e record;
  n integer := 0;
begin
  if kunde is null or kunde !~ '^cus_[A-Za-z0-9]{1,200}$' or (abo is not null and abo !~ '^sub_[A-Za-z0-9]{1,200}$') then
    raise exception 'ABO_EREIGNIS_UNGUELTIG';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('abo:' || kunde, 0));
  select t.user_id into v_ziel from public.abos t where t.kunde_id = kunde for update;
  if v_ziel is null then
    raise exception 'ABO_KUNDE_UNBEKANNT';
  end if;
  for e in
    select w.id, w.typ, w.erstellt, w.abo_id, w.status, w.gueltig_bis, w.plan, w.bezug
    from public.stripe_ereignisse w
    where w.kunde_id = kunde
      and (w.ergebnis = 'wartet' or (w.ergebnis = 'fremdes_abo' and abo is not null and w.abo_id = abo))
    order by w.erstellt, w.eingegangen_am
  loop
    update public.stripe_ereignisse t
    set ergebnis = public.abo_wende_bezug(v_ziel, e.typ, e.erstellt, e.abo_id, e.status, e.gueltig_bis, e.plan,
          coalesce(e.bezug, '{}'::jsonb) || jsonb_build_object('ereignis_id', e.id)),
        user_id = v_ziel
    where t.id = e.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Befund 1 (Datenbank-Teil) und #351: abo_stripe_buchen = abo_stripe_ereignis mit Bezug (Rechnung, Zeitraum, Streit).
-- Der Webhook ruft nur noch sie auf. abo_stripe_ereignis behaelt seine Signatur (live, Tests) und ruft sie ohne Bezug.
-- Geaendert gegenueber abo-schema.sql nur der Kauf: ein zweites laufendes Abo desselben Stripe-Kunden ist 'konflikt',
-- und ein neues Abo beginnt ohne die Erstattungs-Sperre des alten (Streite und Zahlungen haengen am Abo).
-- ---------------------------------------------------------------------------
create or replace function public.abo_stripe_buchen(
  ereignis_id text,
  typ text,
  erstellt timestamptz,
  kunde_id text,
  abo_id text default null,
  nutzer uuid default null,
  status text default null,
  gueltig_bis timestamptz default null,
  plan text default null,
  bezug jsonb default null)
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
  v_bezug jsonb := case when jsonb_typeof(bezug) = 'object' then bezug else '{}'::jsonb end || jsonb_build_object('ereignis_id', ereignis_id);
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

  insert into public.stripe_ereignisse as t (id, typ, erstellt, kunde_id, abo_id, status, gueltig_bis, plan, bezug)
  values (v_id, v_typ, v_zeit, v_kunde, v_abo, v_status, v_bis, v_plan, v_bezug)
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
      -- ist der neue Kauf ein ehrlicher Neuabschluss und wird zugeordnet (abo-rls-test.sql 12c). Verhindert wird das
      -- Doppelabo schon vorher: abo-kasse.js legt keine Bezahlseite an, solange bei Stripe ein Vertrag laeuft (#351).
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
            -- ein neues Abo erbt die Erstattungs-Sperre des alten nicht
            zahlung_zurueck_am = case when t.abo_id is distinct from excluded.abo_id then null else t.zahlung_zurueck_am end;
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
      v_ergebnis := public.abo_wende_bezug(v_ziel, v_typ, v_zeit, v_abo, v_status, v_bis, v_plan, v_bezug);
    end if;
  end if;

  update public.stripe_ereignisse t set ergebnis = v_ergebnis where t.id = v_id;
  delete from public.stripe_ereignisse t where t.eingegangen_am < now() - interval '90 days';
  return v_ergebnis;
end;
$$;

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
language sql
security definer
set search_path = public
as $$
  select public.abo_stripe_buchen(ereignis_id, typ, erstellt, kunde_id, abo_id, nutzer, status, gueltig_bis, plan, null);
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
  constraint abo_erstattungen_betrag check (betrag_cent > 0)
);
-- Codex d1dc4bcf Befund 2: Sperre je Auftrag. offen = die Automatik darf (lauf_bis: sie laeuft gerade), hand = Flo hat
-- uebernommen (die Automatik zahlt nie), pruefen = bezahlt, aber bei Stripe ist mehr zurueck als der Auftrag
alter table public.abo_erstattungen add column if not exists lauf_bis timestamptz;
-- Wiederholer (B11): nur abo_widerruf_abschliessen setzt nachhol_ab, alte Auftraege bleiben Handarbeit
alter table public.abo_erstattungen add column if not exists nachhol_ab timestamptz;
alter table public.abo_erstattungen add column if not exists nachhol_versuche integer not null default 0;
alter table public.abo_erstattungen drop constraint if exists abo_erstattungen_stand;
alter table public.abo_erstattungen add constraint abo_erstattungen_stand check (stand in ('offen', 'hand', 'pruefen', 'erledigt'));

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
  where e.user_id = p_user and e.stand in ('offen', 'hand') order by e.erstellt_am;
$$;

-- Automatik (abo-beenden.js) unmittelbar vor dem Lesen und Zahlen. true: sie darf. Die Sperre laeuft nach 15 Minuten ab
-- (laenger lebt kein Aufruf der Function) und wird bewusst nie frueher freigegeben: ein zweiter Lauf kann noch zahlen.
-- Zwei Automatiklaeufe sperren sich nicht, sie teilen den Idempotency-Key.
create or replace function public.abo_erstattung_beanspruchen(p_abo text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.abo_erstattungen e set lauf_bis = clock_timestamp() + interval '15 minutes'
    where e.abo_id = p_abo and e.stand = 'offen';
  return found;
end;
$$;

-- Flo vor JEDER Handerstattung (ANLEITUNG 5b). Nur bei 'hand' darf im Dashboard erstattet werden.
-- 'warten': die Automatik laeuft noch (bis 15 Minuten); 'erledigt', 'pruefen', 'unbekannt': nicht erstatten.
create or replace function public.abo_erstattung_von_hand(p_abo text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.abo_erstattungen;
begin
  select * into v from public.abo_erstattungen e where e.abo_id = p_abo for update;
  if not found then return 'unbekannt'; end if;
  if v.stand <> 'offen' then return v.stand; end if;
  if v.lauf_bis > clock_timestamp() then return 'warten'; end if;
  update public.abo_erstattungen e set stand = 'hand' where e.abo_id = p_abo;
  return 'hand';
end;
$$;

-- Bezahlt, aber die Charge zeigt mehr Erstattung als diesen Auftrag (Restfenster getroffen): Flo sieht nach
create or replace function public.abo_erstattung_pruefen(p_abo text, p_refund text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.abo_erstattungen set stand = 'pruefen', refund_id = left(p_refund, 255), erledigt_am = now()
  where abo_id = p_abo and stand in ('offen', 'hand');
$$;

-- Ist der Widerruf schon abgeschlossen, ist das eine nachgeholte Erstattung (B13): Betrag in den Vorgang und in derselben
-- Transaktion die zweite Kundenmail vormerken (abo_meldungen, kunde_erstattet; der Wiederholer sendet sie)
create or replace function public.abo_erstattung_erledigt(p_abo text, p_refund text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cent integer;
  v_id bigint;
begin
  update public.abo_erstattungen e set stand = 'erledigt', refund_id = left(p_refund, 255), erledigt_am = now()
  where e.abo_id = p_abo and e.stand in ('offen', 'hand', 'pruefen') returning e.betrag_cent into v_cent;
  if v_cent is null then return; end if;
  update public.abo_vorgaenge x set erstattet_cent = v_cent
  where x.id = (select max(y.id) from public.abo_vorgaenge y where y.abo_id = p_abo and y.art = 'widerruf' and y.stand = 'ausgefuehrt')
    and x.erstattet_cent is null returning x.id into v_id;
  if v_id is not null then
    insert into public.abo_meldungen (vorgang, art, klasse, offen_ab) values (v_id, 'kunde_erstattet', 'kunde', clock_timestamp()) on conflict do nothing;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Befunde 9 und 10: Kuendigung zuerst sichern, Formular ohne Anmeldung
-- ---------------------------------------------------------------------------
alter table public.abo_vorgaenge add column if not exists stand text;
-- Formular: die Ausfuehrung bei Stripe wurde freigegeben (nur sie zaehlt fuer die Bremse)
alter table public.abo_vorgaenge add column if not exists freigegeben boolean not null default false;
-- Codex d1dc4bcf Befund 4: je Klasse ein eigenes Budget, damit Handpruefungs-Antraege die echte Kuendigung nie verdraengen:
-- naechster (kein Wunschtag), frueh (Wunschtag bis zum Periodenende), spaet (danach oder Periodenende unbekannt: Handpruefung)
alter table public.abo_vorgaenge add column if not exists formular_klasse text;
alter table public.abo_vorgaenge drop constraint if exists abo_vorgaenge_formular_klasse;
alter table public.abo_vorgaenge add constraint abo_vorgaenge_formular_klasse
  check (formular_klasse is null or formular_klasse in ('naechster', 'frueh', 'spaet'));
alter table public.abo_vorgaenge drop constraint if exists abo_vorgaenge_stand;
alter table public.abo_vorgaenge add constraint abo_vorgaenge_stand
  check (stand is null or stand in ('eingegangen', 'ausgefuehrt', 'fehlgeschlagen', 'ohne_vertrag', 'zurueckgenommen'));
alter table public.abo_vorgaenge drop constraint if exists abo_vorgaenge_weg;
alter table public.abo_vorgaenge add constraint abo_vorgaenge_weg check (weg in ('angemeldet', 'link', 'formular'));
-- Pruefauftrag fuer Flo (Codex 8eb2bf68): warum dieser Vorgang von Hand anzusehen ist, oder warum er nicht ausgefuehrt wurde
alter table public.abo_vorgaenge add column if not exists pruefgrund text;
-- Wiederholer (B9, unten): ab wann und wie oft schon versucht; null = nie automatisch
alter table public.abo_vorgaenge add column if not exists nachhol_ab timestamptz;
alter table public.abo_vorgaenge add column if not exists nachhol_versuche integer not null default 0;
create index if not exists abo_vorgaenge_nachholen on public.abo_vorgaenge (nachhol_ab) where nachhol_ab is not null;

-- Gilt eine Zeile als Erklaerung des Kunden (Nachreview 1afe4989 W1, W2)? Offen oder ausgefuehrt, oder Ausgang unbekannt; ein
-- Formular nur, wenn es freigegeben war. Abgelehntes und fremde Formulare zaehlen nicht (sie bleiben sichtbar und gemeldet).
create or replace function public.abo_erklaerung_echt(p_stand text, p_grund text, p_weg text, p_frei boolean)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_stand in ('eingegangen', 'ausgefuehrt') or (p_stand = 'fehlgeschlagen' and p_grund is not distinct from 'ausgang_unbekannt'))
    and (p_weg <> 'formular' or p_frei);
$$;

-- Technischer Grund: spaeter noch einmal versuchen. Alles andere ist Handarbeit.
create or replace function public.abo_grund_technisch(p_grund text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_grund in ('stripe_unlesbar', 'stripe', 'server', 'nicht_eingerichtet', 'lauf_besetzt', 'lauf_abgelaufen', 'lauf_fehlt', 'ausgang_unbekannt', 'absturz');
$$;
create index if not exists abo_vorgaenge_formular on public.abo_vorgaenge (lower(bestaetigung_an), erstellt_am) where weg = 'formular';

-- ---------------------------------------------------------------------------
-- Sperre je Abo (Codex 8eb2bf68, Befunde 9, 10, 12, 13): Kuendigen, Ruecknehmen und das Beenden beim Widerruf desselben Abos
-- schreiben nie gleichzeitig bei Stripe. Jeder Lauf hat eine Kennung; wer sie verloren hat, schreibt nichts mehr.
-- Ist der Ausgang eines Stripe-POST unbekannt, gibt abo-beenden.js die Sperre NICHT frei: sie haelt bis 'bis', danach
-- nimmt sie der naechste Lauf (und liest zuerst den Stand bei Stripe).
-- ---------------------------------------------------------------------------
create table if not exists public.abo_laeufe (
  abo_id text primary key,
  lauf uuid not null,
  art text not null,
  bis timestamptz not null,
  constraint abo_laeufe_art check (art in ('kuendigung', 'ruecknahme', 'widerruf'))
);
alter table public.abo_laeufe enable row level security;
revoke all on table public.abo_laeufe from anon, authenticated, public;
grant select on table public.abo_laeufe to service_role;

-- Laufkennung, oder null: ein anderer Lauf haelt das Abo
create or replace function public.abo_lauf_nehmen(p_abo text, p_art text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v uuid := gen_random_uuid();
begin
  insert into public.abo_laeufe as l (abo_id, lauf, art, bis) values (p_abo, v, p_art, clock_timestamp() + interval '2 minutes')
    on conflict (abo_id) do update set lauf = excluded.lauf, art = excluded.art, bis = excluded.bis
    -- Das Beenden beim Widerruf ist endgueltig: es wartet nie auf einen (vielleicht abgestuerzten) Kuendigungslauf, der
    -- verliert seine Kennung und schreibt nichts mehr; ein schon laufender POST trifft ein beendetes Abo.
    where l.bis <= clock_timestamp() or (p_art = 'widerruf' and l.art = 'kuendigung');
  return case when found then v end;
end;
$$;

-- Haelt dieser Lauf das Abo noch mindestens p_sekunden? Sperrt die Zeile bis zum Ende der Transaktion (Abschluss).
create or replace function public.abo_lauf_gilt(p_abo text, p_lauf uuid, p_sekunden integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.abo_laeufe l where l.abo_id = p_abo and l.lauf = p_lauf
    and l.bis > clock_timestamp() + make_interval(secs => p_sekunden) for update;
  return found;
end;
$$;

create or replace function public.abo_lauf_freigeben(p_abo text, p_lauf uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.abo_laeufe where abo_id = p_abo and lauf = p_lauf;
$$;

-- Pruefauftrag; p_fehlt: zugleich 'fehlgeschlagen' (nur, wenn noch nichts ausgefuehrt ist). Der Eingang bleibt als Nachweis.
-- Antwort: der Stand danach (B13 W2, W3: wer nur seine Antwort verloren hat, meldet nichts Falsches).
drop function if exists public.abo_vorgang_pruefen(bigint, text, boolean);
create function public.abo_vorgang_pruefen(p_id bigint, p_grund text, p_fehlt boolean)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  update public.abo_vorgaenge
  set pruefgrund = left(p_grund, 100), stand = case when p_fehlt and stand = 'eingegangen' then 'fehlgeschlagen' else stand end,
      nachhol_ab = case when not p_fehlt and public.abo_grund_technisch(p_grund) then nachhol_ab end
  -- ein technischer Grund gehoert nur an eine offene Erklaerung (ein anderer Lauf kann sie inzwischen ausgefuehrt haben)
  where id = p_id and (not p_fehlt or stand in ('eingegangen', 'fehlgeschlagen')) and (p_fehlt or stand = 'eingegangen' or not public.abo_grund_technisch(p_grund))
    and (stand <> 'ausgefuehrt' or pruefgrund is distinct from 'verlaengert_nach_eingang');
  select jsonb_build_object('stand', v.stand, 'wirksam', v.wirksam_zum, 'erklaerung', v.erklaerung, 'grund', v.pruefgrund)
  from public.abo_vorgaenge v where v.id = p_id;
$$;

create or replace function public.abo_kuendigung_eingang(
  p_user uuid, p_weg text, p_abo text, p_kuendigung_art text, p_grund text, p_name text, p_wunsch_zum date,
  p_bestaetigung_an text, p_pruefung boolean, p_erklaerung text)
returns bigint
language sql
security definer
set search_path = ''
as $$
  insert into public.abo_vorgaenge (user_id, art, weg, abo_id, wirksam_zum, erstattet_cent, mail_gesendet,
    kuendigung_art, grund, name, wunsch_zum, bestaetigung_an, pruefung, erklaerung, stand, nachhol_ab)
  values (p_user, 'kuendigung', p_weg, p_abo, null, null, false,
    coalesce(p_kuendigung_art, 'ordentlich'), nullif(p_grund, ''), nullif(p_name, ''), p_wunsch_zum,
    nullif(p_bestaetigung_an, ''), coalesce(p_pruefung, false), p_erklaerung, 'eingegangen', clock_timestamp() + interval '5 minutes')
  returning id;
$$;

-- Widerruf: Erklaerung vor dem Beenden sichern. Je Abo eine offene oder ausgefuehrte Zeile (zweiter Klick bekommt dieselbe);
-- nach einer Ablehnung beginnt eine neue (W3), sonst bliebe der Nachweis des spaeteren Widerrufs 'fehlgeschlagen'.
-- p_erstattet: 0 = sicher nichts zu erstatten, sonst null (traegt der Abschluss nach)
create or replace function public.abo_widerruf_eingang(p_user uuid, p_abo text, p_erstattet integer)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('abo_widerruf_' || p_abo, 0));
  select v.id into v_id from public.abo_vorgaenge v where v.art = 'widerruf' and v.abo_id = p_abo
    -- 'frist_vorbei' bleibt fuer dieses Abo endgueltig, da genuegt eine Zeile
    and (v.stand in ('eingegangen', 'ausgefuehrt') or (v.stand = 'fehlgeschlagen' and v.pruefgrund = 'frist_vorbei')) order by v.id desc limit 1;
  if v_id is null then
    insert into public.abo_vorgaenge (user_id, art, weg, abo_id, erstattet_cent, mail_gesendet, stand, nachhol_ab)
    values (p_user, 'widerruf', 'angemeldet', p_abo, p_erstattet, false, 'eingegangen', clock_timestamp() + interval '5 minutes')
    returning id into v_id;
  elsif p_erstattet is not null then
    -- Codex d1dc4bcf Befund 1: gespeichert wird vor der Zahlungssuche, die Null kommt danach. Der Eingang bleibt.
    update public.abo_vorgaenge v set erstattet_cent = coalesce(v.erstattet_cent, p_erstattet) where v.id = v_id and v.stand = 'eingegangen';
  end if;
  return v_id;
end;
$$;

create or replace function public.abo_widerruf_abschliessen(p_id bigint, p_wirksam timestamptz, p_erstattet integer, p_mail boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.abo_vorgaenge
  set stand = 'ausgefuehrt', wirksam_zum = coalesce(wirksam_zum, p_wirksam), erstattet_cent = coalesce(p_erstattet, erstattet_cent),
      mail_gesendet = mail_gesendet or coalesce(p_mail, false), nachhol_ab = null,
      pruefgrund = case when public.abo_grund_technisch(pruefgrund) then null else pruefgrund end
  where id = p_id and art = 'widerruf' and stand in ('eingegangen', 'ausgefuehrt');
  -- Ist die Erstattung dieses Widerrufs noch offen, holt der Wiederholer sie nach (abo_nachhol_erstattung)
  update public.abo_erstattungen e set nachhol_ab = clock_timestamp() + interval '15 minutes'
  from public.abo_vorgaenge v
  where v.id = p_id and v.art = 'widerruf' and v.stand = 'ausgefuehrt' and e.abo_id = v.abo_id and e.stand = 'offen' and e.nachhol_ab is null and e.nachhol_versuche = 0;
$$;

-- Erlaubte Wechsel: eingegangen -> ausgefuehrt (nur mit gueltiger Laufkennung) | fehlgeschlagen. Alles andere aendert nur
-- den Mailvermerk: ein spaeter Abschluss ueberschreibt nie 'zurueckgenommen' (Befund 12). p_stand null: nur Mailvermerk.
drop function if exists public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text);
create or replace function public.abo_kuendigung_abschliessen(
  p_id bigint, p_stand text, p_wirksam timestamptz, p_mail boolean, p_erklaerung text, p_lauf uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.abo_vorgaenge;
  v_ok boolean;
begin
  select * into v from public.abo_vorgaenge x where x.id = p_id and x.art = 'kuendigung' for update;
  if not found then return false; end if;
  v_ok := v.stand = 'eingegangen' and (p_stand in ('eingegangen', 'fehlgeschlagen')
    or (p_stand = 'ausgefuehrt' and public.abo_lauf_gilt(v.abo_id, p_lauf, 0)));
  if v_ok then
    update public.abo_vorgaenge x
    set stand = p_stand, wirksam_zum = coalesce(p_wirksam, x.wirksam_zum), mail_gesendet = x.mail_gesendet or coalesce(p_mail, false),
        erklaerung = coalesce(p_erklaerung, x.erklaerung),
        nachhol_ab = case when p_stand = 'eingegangen' then x.nachhol_ab end,
        pruefgrund = case when p_stand = 'ausgefuehrt' and public.abo_grund_technisch(x.pruefgrund) then null else x.pruefgrund end
    where x.id = p_id;
    return true;
  end if;
  update public.abo_vorgaenge x
  set mail_gesendet = x.mail_gesendet or coalesce(p_mail, false),
      pruefgrund = case when p_stand = 'ausgefuehrt' and x.stand = 'eingegangen' then 'lauf_abgelaufen' else x.pruefgrund end
  where x.id = p_id;
  return p_stand is null;
end;
$$;

-- B13 (N2): Offene Kuendigungen dieses Abos bis p_vorgang, erklaert VOR Beginn der laufenden Periode: die Verlaengerung geht
-- nicht zu Lasten des Kunden. Nicht mitgezaehlt: ein Wunschtag nach der Verlaengerung, nicht freigegebene Formulare und alles
-- vor einer Ruecknahme (danach wollte der Kunde das Abo behalten) oder mit pruefgrund ende_aufgehoben (Handfall). Nur intern.
create or replace function public.abo_kuendigung_alte(p_abo text, p_vorgang bigint, p_start timestamptz)
returns table (id bigint, erstellt_am timestamptz, weg text) -- kein Zeilentyp: der hinge am Rueckweg der Tabelle
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query select v.id, v.erstellt_am, v.weg from public.abo_vorgaenge v
  where v.abo_id = p_abo and v.id <= p_vorgang and v.art = 'kuendigung' and v.stand = 'eingegangen' and v.erstellt_am < p_start and v.pruefgrund is distinct from 'ende_aufgehoben'
    and public.abo_erklaerung_echt(v.stand, v.pruefgrund, v.weg, v.freigegeben)
    and (v.wunsch_zum is null or v.wunsch_zum <= (p_start at time zone 'Europe/Berlin')::date)
    and not exists (select 1 from public.abo_ruecknahmen r where r.abo_id = p_abo and r.verbraucht_am > v.erstellt_am);
end;
$$;

-- null: die Periode hat nicht nach dem Eingang begonnen. Sonst { eingang, sofort }. sofort (unumkehrbar beenden) nur, wenn
-- p_vorgang und der Eingang nicht aus dem Formular kommen, das jeder abschicken kann (B14); eingang ist dann der frueheste davon.
create or replace function public.abo_kuendigung_verlaengert(p_abo text, p_vorgang bigint, p_start timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when x.alle is not null then jsonb_build_object('eingang', coalesce(x.echt, x.alle), 'sofort', x.echt is not null) end
  from (select min(v.erstellt_am) alle, min(v.erstellt_am) filter (where v.weg <> 'formular'
      and exists (select 1 from public.abo_vorgaenge e where e.id = p_vorgang and e.weg <> 'formular')) echt
    from public.abo_kuendigung_alte(p_abo, p_vorgang, p_start) v) x;
$$;

-- B15 (S2): true = eine gesetzte Kuendigung wurde wohl aufgehoben (Stripe-Portal), nie automatisch beenden. p_marke: Vorgang, dessen
-- Kuendigung bei Stripe zuletzt gewirkt hat; p_steht: bei Stripe ist jetzt ein Ende gesetzt. Nur Abo-Ereignisse zaehlen
-- (invoice.paid sagt nichts ueber eine Kuendigung). Beim Eingang schon gekuendigt und jetzt nicht mehr, zwischen Eingang und Verlaengerung
-- gekuendigt (dann haette sich nichts verlaengert) oder danach gekuendigt und jetzt nicht mehr.
create or replace function public.abo_kuendigung_aufgehoben(p_abo text, p_vorgang bigint, p_start timestamptz, p_marke bigint, p_steht boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_marke >= x.erste, false)
    or exists (select 1 from public.stripe_ereignisse e where e.abo_id = p_abo and e.status = 'gekuendigt'
      and e.typ like 'customer.subscription.%' and e.erstellt >= date_trunc('second', x.eingang) and (e.erstellt <= p_start or not p_steht))
    or (not p_steht and coalesce((select e.status = 'gekuendigt' from public.stripe_ereignisse e where e.abo_id = p_abo
      and e.typ like 'customer.subscription.%' and e.erstellt < date_trunc('second', x.eingang)
      order by e.erstellt desc, (e.status = 'gekuendigt') desc limit 1), false))
  from (select min(v.id) erste, min(v.erstellt_am) eingang from public.abo_kuendigung_alte(p_abo, p_vorgang, p_start) v) x;
$$;

-- Abschluss. p_wirksam null: sofort beendet, wirksam zum Eingang; sonst laeuft das Abo bis p_wirksam (B14). In EINER
-- Transaktion: dieser Vorgang und die alten sind ausgefuehrt (bei p_wirksam nur alte Formulare, Angemeldetes bleibt offen), Grund, Betreibermeldung. Geld bewegt hier nichts: die Erstattung ist Handarbeit.
create or replace function public.abo_kuendigung_verlaengert_fertig(p_id bigint, p_lauf uuid, p_start timestamptz, p_wirksam timestamptz, p_erklaerung text, p_meldung text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_abo text;
  v_eingang timestamptz;
  v_alte bigint[];
begin
  select x.abo_id into v_abo from public.abo_vorgaenge x where x.id = p_id;
  select array_agg(a.id) into v_alte from public.abo_kuendigung_alte(v_abo, p_id, p_start) a where p_wirksam is null or a.weg = 'formular';
  v_eingang := coalesce(p_wirksam, (public.abo_kuendigung_verlaengert(v_abo, p_id, p_start) ->> 'eingang')::timestamptz);
  if v_eingang is null or public.abo_kuendigung_abschliessen(p_id, 'ausgefuehrt', v_eingang, false, p_erklaerung, p_lauf) is not true then return false; end if;
  update public.abo_vorgaenge x set stand = 'ausgefuehrt', wirksam_zum = v_eingang, nachhol_ab = null, pruefgrund = 'verlaengert_nach_eingang'
  where x.id = p_id or (x.id = any(v_alte) and x.stand = 'eingegangen');
  insert into public.abo_meldungen (vorgang, art, klasse, offen_ab, meldung) values (p_id, 'verlaengert', 'konto', clock_timestamp(), left(p_meldung, 2000)) on conflict do nothing;
  return true;
end;
$$;

-- Kuendigung ohne Anmeldung (Paragraf 312k Abs. 2). Speichert JEDE Erklaerung (auch ohne passendes Konto: dann user_id
-- null und Flo prueft von Hand). Konto = bestaetigte Adresse mit einem Stripe-Abo. mail_frei: Bremse der
-- Bestaetigungsmail (#354 Punkt 7: fremde Antraege duerfen den Pflichtweg nicht sperren). ausfuehren: gleich bei Stripe
-- kuendigen, hoechstens einmal je Abo in 24 Stunden (nach Fehlschlag erneut, 3 Versuche je Stunde) und 100 je Stunde
-- insgesamt, alles je Klasse (formular_klasse). Nur freigegebene zaehlen, sonst sperren fremde Antraege den Weg; sonst
-- bleibt der Vorgang 'eingegangen' und Flo prueft von Hand (Abfrage: ANLEITUNG).
drop function if exists public.abo_formular_eingang(text, text, text, text, date, text);
create function public.abo_formular_eingang(
  p_email text, p_name text, p_kuendigung_art text, p_grund text, p_wunsch_zum date, p_erklaerung text)
returns table (vorgang bigint, user_id uuid, email text, abo_id text, mail_frei boolean, ausfuehren boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_adresse text := lower(trim(p_email));
  v_user uuid;
  v_email text;
  v_abo text;
  v_bis timestamptz;
  v_klasse text;
  v_id bigint;
  v_aus boolean;
begin
  if v_adresse is null or char_length(v_adresse) not between 3 and 320 or v_adresse !~ '^[^[:space:]@]+@[^[:space:]@]+\.[a-z]{2,63}$' then
    raise exception 'ABO_FORMULAR_UNGUELTIG';
  end if;
  select u.id, u.email, a.abo_id, a.gueltig_bis into v_user, v_email, v_abo, v_bis
    from auth.users u join public.abos a on a.user_id = u.id
    where lower(u.email) = v_adresse and u.email_confirmed_at is not null and a.quelle = 'stripe' and a.abo_id is not null
    limit 1;
  perform pg_advisory_xact_lock(hashtextextended('abo_formular', 0));
  v_klasse := case when p_wunsch_zum is null then 'naechster'
    when p_wunsch_zum <= (v_bis at time zone 'Europe/Berlin')::date then 'frueh' else 'spaet' end;
  -- Befund 11: nach einer Ruecknahme 24 Stunden keine automatische Kuendigung, egal mit welchem Wunschtermin
  v_aus := v_user is not null
    and not exists (select 1 from public.abo_ruecknahmen r where r.abo_id = v_abo and r.verbraucht_am > now() - interval '24 hours')
    and not exists (select 1 from public.abo_vorgaenge v where v.freigegeben and v.abo_id = v_abo and coalesce(v.formular_klasse, 'naechster') = v_klasse
      and v.stand <> 'fehlgeschlagen' and not (v.stand = 'eingegangen' and coalesce(public.abo_grund_technisch(v.pruefgrund), false))
      and v.erstellt_am > now() - interval '24 hours')
    and (select count(*) from public.abo_vorgaenge v where v.freigegeben and v.abo_id = v_abo and coalesce(v.formular_klasse, 'naechster') = v_klasse
      and v.erstellt_am > now() - interval '1 hour') < 3
    and (select count(*) from public.abo_vorgaenge v where v.freigegeben and coalesce(v.formular_klasse, 'naechster') = v_klasse
      and v.erstellt_am > now() - interval '1 hour') < 100;
  insert into public.abo_vorgaenge (user_id, art, weg, abo_id, mail_gesendet, kuendigung_art, grund, name,
    wunsch_zum, bestaetigung_an, pruefung, erklaerung, stand, freigegeben, formular_klasse, nachhol_ab)
  values (v_user, 'kuendigung', 'formular', v_abo, false, coalesce(p_kuendigung_art, 'ordentlich'), nullif(p_grund, ''),
    nullif(p_name, ''), p_wunsch_zum, v_adresse, p_kuendigung_art = 'ausserordentlich', p_erklaerung,
    case when v_user is null then 'ohne_vertrag' else 'eingegangen' end, v_aus, v_klasse,
    case when v_aus then clock_timestamp() + interval '5 minutes' end)
  returning id into v_id;
  return query select v_id, v_user, v_email, v_abo, v_user is not null and public.abo_versand_frei(v_adresse, 'formular'), v_aus;
end;
$$;

-- ---------------------------------------------------------------------------
-- P6 (Flo, 02.12.2026): "Das war ich nicht" - Ruecknahme genau einer Formular-Kuendigung per Link aus der Mail
-- Nur der SHA-256 der Kennung. ende/gesetzt: Stand bei Stripe nach dieser Kuendigung (cancel_at, canceled_at),
-- vorher: cancel_at davor. Gueltig bis zum Ende der bezahlten Zeit, hoechstens 14 Tage, einmal.
-- ---------------------------------------------------------------------------
create table if not exists public.abo_ruecknahmen (
  hash text primary key,
  vorgang bigint not null unique, -- bewusst ohne Fremdschluessel: abo-beenden-zurueck.sql muss abo_vorgaenge loeschen koennen
  user_id uuid not null references auth.users (id) on delete cascade,
  abo_id text not null,
  ende bigint not null,
  gesetzt bigint not null,
  vorher bigint,
  ablauf timestamptz not null,
  verbraucht_am timestamptz,
  erstellt_am timestamptz not null default now(),
  constraint abo_ruecknahmen_hash check (hash ~ '^[0-9a-f]{64}$')
);
alter table public.abo_ruecknahmen drop column if exists lauf_bis;
alter table public.abo_ruecknahmen enable row level security;
revoke all on table public.abo_ruecknahmen from anon, authenticated, public;
grant select, insert, update, delete on table public.abo_ruecknahmen to service_role;

create or replace function public.abo_ruecknahme_anlegen(p_hash text, p_vorgang bigint, p_ende bigint, p_gesetzt bigint, p_vorher bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.abo_ruecknahmen r where r.ablauf < now() - interval '90 days';
  insert into public.abo_ruecknahmen (hash, vorgang, user_id, abo_id, ende, gesetzt, vorher, ablauf)
    select p_hash, v.id, v.user_id, v.abo_id, p_ende, p_gesetzt, p_vorher, least(to_timestamp(p_ende), now() + interval '14 days')
    from public.abo_vorgaenge v
    where v.id = p_vorgang and v.art = 'kuendigung' and v.weg = 'formular' and v.freigegeben and v.user_id is not null
      and v.abo_id is not null and to_timestamp(p_ende) > now()
    on conflict do nothing;
  return found;
end;
$$;

-- Jede spaetere echte Erklaerung zu diesem Abo sperrt (abo_erklaerung_echt, im Zweifel nie zuruecknehmen)
create or replace function public.abo_ruecknahme_neuer(p_abo text, p_vorgang bigint)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (select 1 from public.abo_vorgaenge v where v.abo_id = p_abo and v.id > p_vorgang
    and public.abo_erklaerung_echt(v.stand, v.pruefgrund, v.weg, v.freigegeben));
$$;

-- Direkt vor dem Schreiben bei Stripe: ok | abgelaufen (Sperre verloren) | ausgefuehrt (eine spaeter erklaerte Kuendigung wirkt
-- schon: die Reihenfolge der Vorgaenge zaehlt, nicht die der Laeufe, W6) | spaeter, erledigt (nur der Wiederholer)
create or replace function public.abo_lauf_darf(p_abo text, p_lauf uuid, p_sekunden integer, p_vorgang bigint, p_nachholen boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.abo_lauf_gilt(p_abo, p_lauf, p_sekunden) then return 'abgelaufen'; end if;
  if p_nachholen and not exists (select 1 from public.abo_vorgaenge v where v.id = p_vorgang and v.stand = 'eingegangen') then return 'erledigt'; end if;
  if p_nachholen and public.abo_ruecknahme_neuer(p_abo, p_vorgang) then return 'spaeter'; end if;
  if exists (select 1 from public.abo_vorgaenge v where v.abo_id = p_abo and v.id > p_vorgang and v.art = 'kuendigung' and v.stand = 'ausgefuehrt') then return 'ausgefuehrt'; end if;
  return 'ok';
end;
$$;

-- Zustand eines Links ohne Sperre: ok | ungueltig | benutzt | zu_spaet | neuer
create or replace function public.abo_ruecknahme_grund(r public.abo_ruecknahmen, p_sekunden integer)
returns text
language sql
security definer
set search_path = ''
as $$
  select case
    when r.hash is null then 'ungueltig'
    when r.verbraucht_am is not null then 'benutzt'
    when to_timestamp(r.ende) <= clock_timestamp() + make_interval(secs => p_sekunden) then 'zu_spaet'
    when public.abo_ruecknahme_neuer(r.abo_id, r.vorgang) then 'neuer'
    when r.ablauf <= clock_timestamp() then 'ungueltig'
    else 'ok' end;
$$;

-- grund: ok | ungueltig | benutzt | zu_spaet | neuer | laeuft. Bei ok haelt der Aufrufer die Sperre des Abos (lauf).
drop function if exists public.abo_ruecknahme_greifen(text);
create or replace function public.abo_ruecknahme_greifen(p_hash text)
returns table (grund text, vorgang bigint, user_id uuid, abo_id text, ende bigint, gesetzt bigint, vorher bigint, lauf uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.abo_ruecknahmen;
begin
  select * into r from public.abo_ruecknahmen x where x.hash = p_hash for update;
  grund := public.abo_ruecknahme_grund(r, 0);
  if grund = 'ok' then
    lauf := public.abo_lauf_nehmen(r.abo_id, 'ruecknahme');
    if lauf is null then
      grund := 'laeuft';
    else
      vorgang := r.vorgang; user_id := r.user_id; abo_id := r.abo_id; ende := r.ende; gesetzt := r.gesetzt; vorher := r.vorher;
    end if;
  end if;
  return next;
end;
$$;

-- Direkt vor dem POST: ok | abgelaufen (Sperre verloren) | benutzt | neuer | zu_spaet | ungueltig. 30 Sekunden Luft: die
-- beiden Versuche mit je 10 s Abbruch liegen sicher vor dem Ende der Sperre und vor dem Periodenende (Befund 13).
create or replace function public.abo_ruecknahme_pruefen(p_hash text, p_lauf uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.abo_ruecknahmen;
  g text;
begin
  select * into r from public.abo_ruecknahmen x where x.hash = p_hash for update;
  g := public.abo_ruecknahme_grund(r, 30);
  if g <> 'ok' then return g; end if;
  if not public.abo_lauf_gilt(r.abo_id, p_lauf, 30) then return 'abgelaufen'; end if;
  -- ab hier kann die Kuendigung bei Stripe weg sein: bricht der Lauf ab, bleibt das als Pruefauftrag sichtbar
  update public.abo_vorgaenge v set pruefgrund = 'ruecknahme_laeuft' where v.id = r.vorgang;
  return 'ok';
end;
$$;

-- fertig | fertig_neben (dazu steht ein nicht freigegebenes Formular, das Flo ansehen muss) | schon_fertig (ein anderer Lauf hat dieselbe Ruecknahme abgeschlossen) | konflikt (neuere Erklaerung) | abgelaufen
-- | zu_spaet | ungueltig. Nur fertig aendert den Vorgang; konflikt, abgelaufen und zu_spaet legen einen Pruefauftrag an.
drop function if exists public.abo_ruecknahme_abschliessen(text);
create or replace function public.abo_ruecknahme_abschliessen(p_hash text, p_lauf uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.abo_ruecknahmen;
  g text;
begin
  select * into r from public.abo_ruecknahmen x where x.hash = p_hash for update;
  g := public.abo_ruecknahme_grund(r, 0);
  g := case g when 'benutzt' then 'schon_fertig' when 'neuer' then 'konflikt' else g end;
  -- Ablauf des Links (14 Tage) waehrend des Laufs schadet nicht, er war beim Start gueltig
  if g in ('ok', 'ungueltig') and r.hash is not null then
    g := case when public.abo_lauf_gilt(r.abo_id, p_lauf, 0) then 'fertig' else 'abgelaufen' end;
  end if;
  if g = 'fertig' then
    update public.abo_ruecknahmen x set verbraucht_am = clock_timestamp() where x.hash = p_hash;
    update public.abo_vorgaenge v set stand = 'zurueckgenommen', pruefgrund = null
      where v.id = r.vorgang and v.stand in ('eingegangen', 'ausgefuehrt');
    update public.abo_vorgaenge v set pruefgrund = 'neben_ruecknahme', nachhol_ab = null
      where v.abo_id = r.abo_id and v.id > r.vorgang and v.weg = 'formular' and v.stand in ('eingegangen', 'fehlgeschlagen');
    if found then return 'fertig_neben'; end if;
  elsif g in ('konflikt', 'abgelaufen', 'zu_spaet') then
    update public.abo_vorgaenge v set pruefgrund = 'ruecknahme_' || g where v.id = r.vorgang;
  end if;
  return g;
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
  -- #351 Drossel: gezaehlt wird nur, wenn wirklich eine Mail rausgeht (Konto mit Abo); eine Fantasieadresse speichert
  -- hier nichts. Die Antwort an den Aufrufer ist immer gleich (abo-beenden.js).
  if not public.abo_versand_frei(lower(trim(p_email)), 'link') then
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
alter table public.abo_zahlungen enable row level security;
alter table public.abo_streite enable row level security;
alter table public.abo_versand enable row level security;
revoke all on table public.abo_kassen, public.abo_erstattungen, public.abo_zahlungen, public.abo_streite, public.abo_versand
  from anon, authenticated, public;
revoke all on sequence public.abo_versand_id_seq from anon, authenticated, public;
grant select, insert, update, delete on table public.abo_kassen, public.abo_erstattungen, public.abo_zahlungen, public.abo_streite
  to service_role;
grant select on table public.abo_versand to service_role;

revoke all on function public.abo_wende_an(uuid, text, timestamptz, text, text, timestamptz, text) from anon, authenticated, public, service_role;
revoke all on function public.abo_wende_bezug(uuid, text, timestamptz, text, text, timestamptz, text, jsonb) from anon, authenticated, public, service_role;
revoke all on function public.abo_hole_nach(text, text) from anon, authenticated, public, service_role;
revoke all on function public.abo_versand_frei(text, text) from anon, authenticated, public, service_role;
revoke all on function public.abo_stripe_ereignis(text, text, timestamptz, text, text, uuid, text, timestamptz, text)
  from anon, authenticated, public;
grant execute on function public.abo_stripe_ereignis(text, text, timestamptz, text, text, uuid, text, timestamptz, text) to service_role;
revoke all on function public.abo_stripe_buchen(text, text, timestamptz, text, text, uuid, text, timestamptz, text, jsonb)
  from anon, authenticated, public;
grant execute on function public.abo_stripe_buchen(text, text, timestamptz, text, text, uuid, text, timestamptz, text, jsonb) to service_role;
revoke all on function public.abo_kasse_offen(uuid) from anon, authenticated, public;
revoke all on function public.abo_kasse_merken(uuid, text, text, timestamptz) from anon, authenticated, public;
revoke all on function public.abo_erstattung_vormerken(uuid, text, text, integer) from anon, authenticated, public;
revoke all on function public.abo_erstattung_offen(uuid) from anon, authenticated, public;
revoke all on function public.abo_erstattung_erledigt(text, text) from anon, authenticated, public;
revoke all on function public.abo_erstattung_beanspruchen(text) from anon, authenticated, public;
revoke all on function public.abo_erstattung_von_hand(text) from anon, authenticated, public;
revoke all on function public.abo_erstattung_pruefen(text, text) from anon, authenticated, public;
revoke all on function public.abo_kuendigung_eingang(uuid, text, text, text, text, text, date, text, boolean, text) from anon, authenticated, public;
revoke all on function public.abo_widerruf_eingang(uuid, text, integer) from anon, authenticated, public;
revoke all on function public.abo_widerruf_abschliessen(bigint, timestamptz, integer, boolean) from anon, authenticated, public;
revoke all on function public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text, uuid) from anon, authenticated, public;
revoke all on function public.abo_formular_eingang(text, text, text, text, date, text) from anon, authenticated, public;
revoke all on function public.abo_ruecknahme_anlegen(text, bigint, bigint, bigint, bigint) from anon, authenticated, public;
revoke all on function public.abo_ruecknahme_neuer(text, bigint) from anon, authenticated, public;
revoke all on function public.abo_ruecknahme_greifen(text) from anon, authenticated, public;
revoke all on function public.abo_ruecknahme_abschliessen(text, uuid) from anon, authenticated, public;
revoke all on function public.abo_lauf_nehmen(text, text) from anon, authenticated, public;
revoke all on function public.abo_lauf_gilt(text, uuid, integer) from anon, authenticated, public;
revoke all on function public.abo_lauf_freigeben(text, uuid) from anon, authenticated, public;
revoke all on function public.abo_vorgang_pruefen(bigint, text, boolean) from anon, authenticated, public;
revoke all on function public.abo_ruecknahme_pruefen(text, uuid) from anon, authenticated, public;
revoke all on function public.abo_ruecknahme_grund(public.abo_ruecknahmen, integer) from anon, authenticated, public, service_role;
revoke all on function public.abo_link_anlegen(text, text, timestamptz) from anon, authenticated, public;
grant execute on function public.abo_kasse_offen(uuid) to service_role;
grant execute on function public.abo_kasse_merken(uuid, text, text, timestamptz) to service_role;
grant execute on function public.abo_erstattung_vormerken(uuid, text, text, integer) to service_role;
grant execute on function public.abo_erstattung_offen(uuid) to service_role;
grant execute on function public.abo_erstattung_erledigt(text, text) to service_role;
grant execute on function public.abo_erstattung_beanspruchen(text) to service_role;
grant execute on function public.abo_erstattung_von_hand(text) to service_role;
grant execute on function public.abo_erstattung_pruefen(text, text) to service_role;
grant execute on function public.abo_kuendigung_eingang(uuid, text, text, text, text, text, date, text, boolean, text) to service_role;
grant execute on function public.abo_widerruf_eingang(uuid, text, integer) to service_role;
grant execute on function public.abo_widerruf_abschliessen(bigint, timestamptz, integer, boolean) to service_role;
grant execute on function public.abo_kuendigung_abschliessen(bigint, text, timestamptz, boolean, text, uuid) to service_role;
grant execute on function public.abo_formular_eingang(text, text, text, text, date, text) to service_role;
grant execute on function public.abo_ruecknahme_anlegen(text, bigint, bigint, bigint, bigint) to service_role;
grant execute on function public.abo_ruecknahme_neuer(text, bigint) to service_role;
grant execute on function public.abo_ruecknahme_greifen(text) to service_role;
grant execute on function public.abo_ruecknahme_abschliessen(text, uuid) to service_role;
grant execute on function public.abo_lauf_nehmen(text, text) to service_role;
grant execute on function public.abo_lauf_gilt(text, uuid, integer) to service_role;
grant execute on function public.abo_lauf_freigeben(text, uuid) to service_role;
grant execute on function public.abo_vorgang_pruefen(bigint, text, boolean) to service_role;
grant execute on function public.abo_ruecknahme_pruefen(text, uuid) to service_role;
grant execute on function public.abo_link_anlegen(text, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Wiederholer (B9, Nachreview 1afe4989 N1): gespeicherte, noch nicht ausgefuehrte Erklaerungen holt abo-beenden.js
-- (Aktion nachholen) selbst nach. Nur vorwaerts (Kuendigung setzen, Widerruf beenden), nie etwas wiederherstellen.
-- Anfassen darf er nur Zeilen mit nachhol_ab: die setzen allein abo_kuendigung_eingang, abo_widerruf_eingang und
-- abo_formular_eingang (nur freigegebene). Alte Zeilen und die aus dem Rueckweg-Modus haben keins und bleiben Handarbeit.
-- ---------------------------------------------------------------------------
create table if not exists public.abo_meldungen (
  vorgang bigint not null, -- ohne Fremdschluessel wie abo_ruecknahmen
  art text not null,
  klasse text not null,
  am timestamptz not null default clock_timestamp(),
  offen_ab timestamptz, -- gesetzt: noch nicht zugestellt, ab dann darf nachgesendet werden; null: zugestellt oder nicht noetig
  versuche integer not null default 0,
  primary key (vorgang, art)
);
alter table public.abo_meldungen add column if not exists offen_ab timestamptz;
alter table public.abo_meldungen add column if not exists versuche integer not null default 0;
-- fertiger Text fuer den Betreiber (Nummern, Zeiten, Betraege), damit auch die nachgesendete Meldung alles nennt
alter table public.abo_meldungen add column if not exists meldung text;
alter table public.abo_meldungen enable row level security;
revoke all on table public.abo_meldungen from anon, authenticated, public, service_role;

-- Meldung an den Betreiber hoechstens einmal je Vorgang und Anlass: einzeln | sammel | keine. Je Klasse ein eigenes
-- Stundenbudget, damit fremde Formulare (fremd) die Meldung einer echten Erklaerung (konto) nie verdraengen.
create or replace function public.abo_meldung_nehmen(p_vorgang bigint, p_art text, p_klasse text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grenze integer := case when p_klasse = 'fremd' then 5 else 20 end;
  v_zahl integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('abo_meldung_' || p_klasse, 0));
  delete from public.abo_meldungen m where m.am < now() - interval '1 year';
  insert into public.abo_meldungen (vorgang, art, klasse, offen_ab) values (p_vorgang, p_art, p_klasse, clock_timestamp() + interval '15 minutes')
    on conflict do nothing;
  if not found then
    -- nicht zugestellt und wieder frei (abo_meldung_zurueck): der neue Anlass darf es auch versuchen
    update public.abo_meldungen m set offen_ab = clock_timestamp() + interval '15 minutes'
      where m.vorgang = p_vorgang and m.art = p_art and m.offen_ab <= clock_timestamp();
    return case when found then 'einzeln' else 'keine' end;
  end if;
  select count(*) into v_zahl from public.abo_meldungen m where m.klasse = p_klasse and m.am > clock_timestamp() - interval '1 hour';
  if v_zahl > v_grenze + 1 then
    update public.abo_meldungen m set offen_ab = null where m.vorgang = p_vorgang and m.art = p_art;
    return 'keine';
  end if;
  return case when v_zahl <= v_grenze then 'einzeln' else 'sammel' end;
end;
$$;

create or replace function public.abo_meldung_fertig(p_vorgang bigint, p_art text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.abo_meldungen m set offen_ab = null where m.vorgang = p_vorgang and m.art = p_art;
$$;

-- Mail nicht rausgegangen: der naechste Anlass oder der Wiederholer darf es wieder versuchen
create or replace function public.abo_meldung_zurueck(p_vorgang bigint, p_art text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.abo_meldungen m set offen_ab = clock_timestamp() where m.vorgang = p_vorgang and m.art = p_art and m.offen_ab is not null;
$$;

-- Eine nicht zugestellte Meldung zum Nachsenden. Nach 7 Versuchen bleibt sie offen stehen: die Server-Probe bleibt dann rot.
-- email, cent: nur fuer die Kundenmail 'kunde_erstattet', sonst null
drop function if exists public.abo_meldung_offen();
create function public.abo_meldung_offen()
returns table (vorgang bigint, art text, versuch integer, email text, cent integer, meldung text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.abo_meldungen;
  v_warten integer[] := array[15, 60, 240, 720, 1440, 1440, 60];
begin
  select m.* into v from public.abo_meldungen m where m.offen_ab <= clock_timestamp() and m.versuche < 7
    order by m.offen_ab limit 1 for update skip locked;
  if not found then return; end if;
  update public.abo_meldungen m set versuche = m.versuche + 1, offen_ab = clock_timestamp() + make_interval(mins => v_warten[v.versuche + 1])
    where m.vorgang = v.vorgang and m.art = v.art;
  if v.art = 'kunde_erstattet' then
    select x.erstattet_cent, u.email into cent, email from public.abo_vorgaenge x
      left join auth.users u on u.id = x.user_id and u.email_confirmed_at is not null where x.id = v.vorgang;
  end if;
  vorgang := v.vorgang; art := v.art; versuch := v.versuche + 1; meldung := v.meldung;
  return next;
end;
$$;

-- Eine offene Erstattung eines AUSGEFUEHRTEN Widerrufs. Gezahlt wird nur ueber sicherErstatten (abo-beenden.js): Sperre des
-- Auftrags, vorhandene Refunds, gleicher Idempotency-Key. Hat Flo uebernommen (stand 'hand'), kommt sie hier nie vor.
create or replace function public.abo_nachhol_erstattung()
returns table (was text, vorgang bigint, abo_id text, charge_id text, betrag_cent integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.abo_erstattungen;
  v_warten integer[] := array[15, 60, 240, 720, 1440, 1440, 60];
begin
  select e.* into v from public.abo_erstattungen e where e.stand = 'offen' and e.nachhol_ab <= clock_timestamp()
      and exists (select 1 from public.abo_vorgaenge x where x.abo_id = e.abo_id and x.art = 'widerruf' and x.stand = 'ausgefuehrt')
      and not exists (select 1 from public.abo_vorgaenge x where x.abo_id = e.abo_id and x.art = 'widerruf' and x.stand = 'eingegangen')
    order by e.nachhol_ab limit 1 for update skip locked;
  if not found then return; end if;
  if v.nachhol_versuche >= 7 then
    was := 'aufgegeben';
    update public.abo_erstattungen e set nachhol_ab = null where e.abo_id = v.abo_id;
  else
    was := 'laufen';
    update public.abo_erstattungen e set nachhol_versuche = e.nachhol_versuche + 1,
      nachhol_ab = clock_timestamp() + make_interval(mins => v_warten[v.nachhol_versuche + 1]) where e.abo_id = v.abo_id;
  end if;
  select max(x.id) into vorgang from public.abo_vorgaenge x where x.abo_id = v.abo_id and x.art = 'widerruf' and x.stand = 'ausgefuehrt';
  -- W1 (B13): die Meldung steht in derselben Transaktion; stuerzt der Lauf danach ab, sendet sie der naechste
  if was = 'aufgegeben' then
    insert into public.abo_meldungen (vorgang, art, klasse, offen_ab) values (abo_nachhol_erstattung.vorgang, 'erstattung_aufgegeben', 'konto', clock_timestamp()) on conflict do nothing;
  end if;
  abo_id := v.abo_id; charge_id := v.charge_id; betrag_cent := v.betrag_cent;
  return next;
end;
$$;

-- Liegt etwas laenger als p_seit faellig da: Erklaerung, Erstattung oder Meldung
create or replace function public.abo_nachhol_faellig(p_seit interval)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.abo_vorgaenge v where v.stand = 'eingegangen' and v.nachhol_ab <= clock_timestamp() - p_seit)
    or exists (select 1 from public.abo_erstattungen e where e.stand = 'offen' and e.nachhol_ab <= clock_timestamp() - p_seit)
    or exists (select 1 from public.abo_meldungen m where m.offen_ab <= clock_timestamp() - p_seit);
$$;

-- Einmal-Token des Anstosses: nur der SHA-256, 5 Minuten, einmal
create table if not exists public.abo_nachhol_token (
  hash text primary key,
  ablauf timestamptz not null
);
alter table public.abo_nachhol_token enable row level security;
revoke all on table public.abo_nachhol_token from anon, authenticated, public, service_role;

-- Adresse der Function abo-beenden. Standard leer: dann stoesst nichts an. Setzt nur Flo im SQL Editor.
create table if not exists public.abo_nachhol_ziel (
  id boolean primary key default true check (id),
  url text check (url is null or url ~ '^https://[a-z0-9.-]+/functions/v1/abo-beenden$')
);
insert into public.abo_nachhol_ziel (id) values (true) on conflict (id) do nothing;
alter table public.abo_nachhol_ziel enable row level security;
revoke all on table public.abo_nachhol_ziel from anon, authenticated, public, service_role;

create or replace function public.abo_nachhol_token_nehmen(p_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ok boolean;
begin
  delete from public.abo_nachhol_token t where t.hash = p_hash returning t.ablauf > clock_timestamp() into v_ok;
  delete from public.abo_nachhol_token t where t.ablauf < clock_timestamp() - interval '1 hour';
  return coalesce(v_ok, false);
end;
$$;

-- pg_cron, alle 10 Minuten: nichts | nicht_eingerichtet | gesendet. Ruft die Function nur, wenn etwas faellig ist.
create or replace function public.abo_nachhol_anstoss()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_token text;
begin
  if not public.abo_nachhol_faellig(interval '0') then
    return 'nichts';
  end if;
  select z.url into v_url from public.abo_nachhol_ziel z;
  if v_url is null or not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post') then
    raise warning 'abo_nachhol_anstoss: pg_net oder abo_nachhol_ziel.url fehlt, offene Erklaerungen werden nicht nachgeholt';
    return 'nicht_eingerichtet';
  end if;
  v_token := encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text, 'utf8')), 'hex');
  insert into public.abo_nachhol_token (hash, ablauf)
    values (encode(sha256(convert_to(v_token, 'utf8')), 'hex'), clock_timestamp() + interval '5 minutes');
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_url, jsonb_build_object('aktion', 'nachholen', 'token', v_token), jsonb_build_object('Content-Type', 'application/json');
  return 'gesendet';
end;
$$;

-- Naechste faellige Erklaerungen. Der Zaehler steht VOR dem Lauf, ein Absturz kostet also einen Versuch und laeuft nie endlos.
-- was: laufen | aufgegeben (nach 7 Versuchen) | spaeter (es gibt eine spaetere echte Erklaerung); die beiden letzten nur melden.
create or replace function public.abo_nachhol_nehmen(p_anzahl integer)
returns table (was text, vorgang bigint, user_id uuid, email text, art text, weg text, abo_id text, kuendigung_art text,
  grund text, name text, wunsch_zum text, bestaetigung_an text, erstellt_am text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.abo_vorgaenge;
  v_warten integer[] := array[15, 60, 240, 720, 1440, 1440, 60];
begin
  for v in select x.* from public.abo_vorgaenge x where x.stand = 'eingegangen' and x.nachhol_ab <= clock_timestamp()
    order by x.nachhol_ab limit greatest(1, least(p_anzahl, 5)) for update skip locked loop
    if public.abo_ruecknahme_neuer(v.abo_id, v.id) then was := 'spaeter';
    elsif v.nachhol_versuche >= 7 then was := 'aufgegeben';
    else was := 'laufen'; end if;
    if was = 'laufen' then
      update public.abo_vorgaenge x set nachhol_versuche = x.nachhol_versuche + 1,
        nachhol_ab = clock_timestamp() + make_interval(mins => v_warten[v.nachhol_versuche + 1]) where x.id = v.id;
    else
      update public.abo_vorgaenge x set nachhol_ab = null,
        pruefgrund = case was when 'spaeter' then 'spaetere_erklaerung' else 'wiederholer_aufgegeben' end where x.id = v.id;
      -- W1 (B13): wie bei abo_nachhol_erstattung
      insert into public.abo_meldungen (vorgang, art, klasse, offen_ab) values (v.id, was, 'konto', clock_timestamp()) on conflict do nothing;
    end if;
    vorgang := v.id; user_id := v.user_id; art := v.art; weg := v.weg; abo_id := v.abo_id; kuendigung_art := v.kuendigung_art;
    grund := v.grund; name := v.name; wunsch_zum := v.wunsch_zum::text; bestaetigung_an := v.bestaetigung_an;
    erstellt_am := to_char(v.erstellt_am at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    select u.email into email from auth.users u where u.id = v.user_id and u.email_confirmed_at is not null;
    return next;
  end loop;
end;
$$;

-- Fuer die taegliche Server-Probe (oeffentlich, nur ein Wahrheitswert): seit ueber 60 Minuten faellig und nicht angefasst
-- heisst, der Anstoss steht. Jeder Versuch schiebt nachhol_ab weiter.
create or replace function public.abo_nachhol_ueberfaellig()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.abo_nachhol_faellig(interval '60 minutes');
$$;

revoke all on function public.abo_erklaerung_echt(text, text, text, boolean) from anon, authenticated, public, service_role;
revoke all on function public.abo_grund_technisch(text) from anon, authenticated, public, service_role;
revoke all on function public.abo_nachhol_anstoss() from anon, authenticated, public, service_role;
revoke all on function public.abo_nachhol_token_nehmen(text) from anon, authenticated, public;
revoke all on function public.abo_nachhol_nehmen(integer) from anon, authenticated, public;
revoke all on function public.abo_meldung_nehmen(bigint, text, text) from anon, authenticated, public;
revoke all on function public.abo_meldung_zurueck(bigint, text) from anon, authenticated, public;
revoke all on function public.abo_kuendigung_alte(text, bigint, timestamptz) from anon, authenticated, public, service_role;
revoke all on function public.abo_kuendigung_verlaengert(text, bigint, timestamptz) from anon, authenticated, public;
revoke all on function public.abo_kuendigung_verlaengert_fertig(bigint, uuid, timestamptz, timestamptz, text, text) from anon, authenticated, public;
grant execute on function public.abo_kuendigung_verlaengert(text, bigint, timestamptz) to service_role;
revoke all on function public.abo_kuendigung_aufgehoben(text, bigint, timestamptz, bigint, boolean) from anon, authenticated, public;
grant execute on function public.abo_kuendigung_aufgehoben(text, bigint, timestamptz, bigint, boolean) to service_role;
grant execute on function public.abo_kuendigung_verlaengert_fertig(bigint, uuid, timestamptz, timestamptz, text, text) to service_role;
revoke all on function public.abo_meldung_fertig(bigint, text) from anon, authenticated, public;
revoke all on function public.abo_meldung_offen() from anon, authenticated, public;
revoke all on function public.abo_nachhol_erstattung() from anon, authenticated, public;
revoke all on function public.abo_nachhol_faellig(interval) from anon, authenticated, public, service_role;
grant execute on function public.abo_meldung_fertig(bigint, text) to service_role;
grant execute on function public.abo_meldung_offen() to service_role;
grant execute on function public.abo_nachhol_erstattung() to service_role;
revoke all on function public.abo_lauf_darf(text, uuid, integer, bigint, boolean) from anon, authenticated, public;
revoke all on function public.abo_nachhol_ueberfaellig() from public;
grant execute on function public.abo_nachhol_token_nehmen(text) to service_role;
grant execute on function public.abo_nachhol_nehmen(integer) to service_role;
grant execute on function public.abo_meldung_nehmen(bigint, text, text) to service_role;
grant execute on function public.abo_meldung_zurueck(bigint, text) to service_role;
grant execute on function public.abo_lauf_darf(text, uuid, integer, bigint, boolean) to service_role;
grant execute on function public.abo_nachhol_ueberfaellig() to anon, authenticated, service_role;

-- Anstoss einplanen (gleicher Name = ersetzt). Ohne pg_cron nur ein Hinweis; die Server-Probe wird dann nach 60 Minuten rot.
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    execute $sql$select cron.schedule('abo-nachholen', '*/10 * * * *', 'select public.abo_nachhol_anstoss()')$sql$;
  else
    raise notice 'Abo: pg_cron ist nicht eingeschaltet, offene Erklaerungen werden nicht von selbst nachgeholt (ANLEITUNG lesen)';
  end if;
end;
$$;
