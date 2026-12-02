-- Folge-Datei zur Codex-Pruefung des Sammel-Abos #334 (02.12.2026, T-063). MUSS MIT FLO EINGESPIELT WERDEN.
-- Reihenfolge im Supabase SQL Editor: schema.sql, abo-schema.sql (seit 28.11.2026 live), abo-beenden-schema.sql,
-- abo-kuendigung-312k-schema.sql, DANN diese Datei. Wiederholbar. Rueckweg: abo-codex334-zurueck.sql.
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
--      hebt es auf. #351: Erstattungen VOR dieser Datei werden aus stripe_ereignisse nachgetragen (Abschnitt Bestand).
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
-- Befunde 2, 3 und 11 sind reine Server-Logik (stripe.js, abo-beenden.js).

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
  -- 'altbestand:sub_...' traegt fuer Abos von vor dieser Datei die zuletzt bezahlte Periode (aus stripe_ereignisse)
  constraint abo_zahlungen_rechnung check (rechnung_id ~ '^(in_[A-Za-z0-9]{1,200}|altbestand:sub_[A-Za-z0-9]{1,200})$'),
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
  -- dp_/du_ von Stripe; 'altbestand:<konto>[:evt_...]' fuer einen Streit von vor dieser Datei; 'ohne_id:evt_...' nur
  -- fuer den alten Aufruf abo_stripe_ereignis ohne Bezug
  constraint abo_streite_id check (streit_id ~ '^((dp|du)_[A-Za-z0-9]{1,200}|altbestand:[0-9a-f-]{36}(:evt_[A-Za-z0-9]{1,200})?|ohne_id:evt_[A-Za-z0-9]{1,200})$'),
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
-- ohne Bezug auf. bezug (jsonb, alles freiwillig): rechnung_id, periode_ende, bezahlt_am, streit_id, streit_beginn,
-- ereignis_id.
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
  v_bezahlt timestamptz;
  v_beginn timestamptz;
  v_lauf text;
  v_sid text;
  v_alt text;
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
  begin
    v_bezahlt := (bezug ->> 'bezahlt_am')::timestamptz;
  exception when others then
    v_bezahlt := null;
  end;
  begin
    v_beginn := (bezug ->> 'streit_beginn')::timestamptz;
  exception when others then
    v_beginn := null;
  end;

  -- Bezahlte Rechnung merken, auch wenn das Ereignis sonst veraltet ist (Periodenentzug braucht jede Zahlung)
  if art = 'invoice.paid' and v_rechnung is not null and v_abo is not null then
    insert into public.abo_zahlungen as z (rechnung_id, user_id, abo_id, periode_ende, bezahlt_am)
    values (v_rechnung, ziel, v_abo, neu_bis, coalesce(v_bezahlt, zeit))
    on conflict (rechnung_id) do update
    set periode_ende = greatest(coalesce(z.periode_ende, excluded.periode_ende), excluded.periode_ende),
        bezahlt_am = coalesce(z.bezahlt_am, excluded.bezahlt_am);
    -- #354 Punkt 3: Rechnungen von vor dieser Datei sind nur als 'altbestand' bekannt. Ist der zurueckgezahlt, gehoert
    -- eine Rechnung, die vor der Erstattung bezahlt wurde (ohne Zahlzeitpunkt: deren Periode nicht spaeter endet), dazu.
    update public.abo_zahlungen z
    set zurueck_am = b.zurueck_am
    from public.abo_zahlungen b
    where z.rechnung_id = v_rechnung and z.zurueck_am is null
      and b.rechnung_id = 'altbestand:' || v_abo and b.zurueck_am is not null
      and case when v_bezahlt is not null then v_bezahlt <= b.zurueck_am
               when b.periode_ende is not null then neu_bis <= b.periode_ende
               else zeit <= b.zurueck_am end;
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
      -- #354 Punkt 4: Eine unbekannte ID schliesst einen Streit von vor dieser Datei (altbestand, ohne_id) nur, wenn der
      -- Beginn passt (Stripe nennt ihn im Streit). Sonst kann sie ein ganz anderer Streit sein, dessen 'eroeffnet' noch
      -- unterwegs ist: gemerkt, aber nichts freigegeben. Ganz ohne ID (alter Aufruf) bleibt es beim aeltesten offenen.
      if v_sid is null then
        select s.streit_id into v_alt from public.abo_streite s
        where s.user_id = ziel and s.abo_id is not distinct from v_abo and s.stand = 'offen'
          and (s.streit_id like 'altbestand:%' or s.streit_id like 'ohne_id:%')
        order by s.eroeffnet_am nulls first limit 1;
      elsif v_beginn is not null and not exists (select 1 from public.abo_streite s where s.streit_id = v_sid) then
        select s.streit_id into v_alt from public.abo_streite s
        where s.user_id = ziel and s.abo_id is not distinct from v_abo and s.stand = 'offen'
          and (s.streit_id like 'altbestand:%' or s.streit_id like 'ohne_id:%')
          and s.eroeffnet_am between v_beginn - interval '10 minutes' and v_beginn + interval '10 minutes'
        order by abs(extract(epoch from s.eroeffnet_am - v_beginn)) limit 1;
      end if;
      update public.abo_streite s
      set stand = case when neu_status = 'abgelaufen' then 'verloren' else 'gewonnen' end, entschieden_am = zeit
      where s.streit_id = v_alt and s.stand = 'offen';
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
      -- #354 Punkt 1: die altbestand-Zahlung steht fuer dieselbe (oder eine fruehere) Periode und geht mit zurueck
      update public.abo_zahlungen z set zurueck_am = zeit
      where z.rechnung_id = 'altbestand:' || v_abo and z.zurueck_am is null and z.periode_ende <= v_ende;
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
          zahlung_zurueck_am = greatest(coalesce(a.zahlung_zurueck_am, zeit), zeit),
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
      and exists (select 1 from public.abo_zahlungen z where z.abo_id = v_abo and z.zurueck_am = a.zahlung_zurueck_am)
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
-- null und Flo prueft von Hand). Konto = bestaetigte Adresse mit einem Stripe-Abo. mail_frei = false: gebremst wird nur
-- die Bestaetigungsmail, nie die Kuendigung (#354 Punkt 7: fremde Antraege duerfen den Pflichtweg nicht sperren).
drop function if exists public.abo_formular_eingang(text, text, text, text, date, text);
create function public.abo_formular_eingang(
  p_email text, p_name text, p_kuendigung_art text, p_grund text, p_wunsch_zum date, p_erklaerung text)
returns table (vorgang bigint, user_id uuid, email text, abo_id text, mail_frei boolean)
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
  return query select v_id, v_user, v_email, v_abo, v_user is not null and public.abo_versand_frei(v_adresse, 'formular');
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

-- ---------------------------------------------------------------------------
-- Bestand (#351 Punkt 4): Zustaende von VOR dieser Datei nachtragen. Wiederholbar: jede Anweisung prueft, ob ihr
-- Zustand schon steht, und eine spaetere bezahlte Rechnung hebt eine alte Erstattung auf.
-- ---------------------------------------------------------------------------
-- a) Zuletzt bezahlte Periode je Abo (aus invoice.paid in stripe_ereignisse, 90 Tage Aufbewahrung)
insert into public.abo_zahlungen (rechnung_id, user_id, abo_id, periode_ende, bezahlt_am)
select 'altbestand:' || a.abo_id, a.user_id, a.abo_id, max(e.gueltig_bis), max(e.erstellt)
from public.abos a
join public.stripe_ereignisse e on e.user_id = a.user_id and e.abo_id = a.abo_id and e.typ = 'invoice.paid'
where a.abo_id ~ '^sub_[A-Za-z0-9]{1,200}$'
  -- #354 Punkt 1: nur fuer Abos ohne echte Rechnungszeile, sonst entsteht beim erneuten Einspielen eine Scheinzahlung
  and not exists (select 1 from public.abo_zahlungen z where z.abo_id = a.abo_id and z.rechnung_id like 'in\_%')
group by a.user_id, a.abo_id
on conflict (rechnung_id) do nothing;

-- b) Vollerstattung oder verlorener Streit, nach dem nicht mehr bezahlt wurde: Sperre setzen. Eine Erstattung ohne
-- Abo-ID (alter Webhook) zaehlt, wenn der Stripe-Kunde nie ein anderes Abo hatte, oder wenn sie Premium wirklich
-- genommen hat ('neu') und das heutige Abo nicht erst danach begonnen hat (#354 Punkt 5). Abos mit echten Rechnungs-
-- zeilen fuehrt abo_wende_bezug selbst, sie werden hier nie angefasst (#354 Punkt 1: erneutes Einspielen).
with zurueck as (
  select a.user_id, max(e.erstellt) as am
  from public.abos a
  join public.stripe_ereignisse e on e.user_id = a.user_id
    and (e.typ = 'charge.refunded' or (e.typ = 'charge.dispute.closed' and e.status = 'abgelaufen'))
    and (e.abo_id = a.abo_id
         or (e.abo_id is null and e.kunde_id = a.kunde_id
             and not exists (select 1 from public.stripe_ereignisse x
                             where x.kunde_id = a.kunde_id and x.abo_id is not null and x.abo_id <> a.abo_id))
         or (e.abo_id is null and e.kunde_id = a.kunde_id and e.ergebnis = 'neu'
             and not exists (select 1 from public.stripe_ereignisse x
                             where x.kunde_id = a.kunde_id and x.abo_id = a.abo_id and x.erstellt > e.erstellt
                               and x.typ in ('checkout.session.completed', 'customer.subscription.created'))))
    and coalesce(e.ergebnis, '') <> 'vorperiode'
  where a.quelle = 'stripe' and a.abo_id is not null and a.zahlung_zurueck_am is null
    and not exists (select 1 from public.abo_zahlungen z where z.abo_id = a.abo_id and z.rechnung_id like 'in\_%')
  group by a.user_id
)
update public.abos a
set zahlung_zurueck_am = z.am, status = 'abgelaufen', gueltig_bis = least(a.gueltig_bis, z.am),
    status_vor_streit = null, gueltig_bis_vor_streit = null
from zurueck z
where a.user_id = z.user_id
  and not exists (select 1 from public.stripe_ereignisse p
                  where p.user_id = a.user_id and p.abo_id = a.abo_id and p.typ = 'invoice.paid' and p.erstellt > z.am);

-- c) Die zuletzt bezahlte Periode eines gesperrten Abos ist die erstattete
update public.abo_zahlungen z
set zurueck_am = a.zahlung_zurueck_am
from public.abos a
where z.rechnung_id = 'altbestand:' || a.abo_id and a.zahlung_zurueck_am is not null and z.zurueck_am is null
  and coalesce(z.bezahlt_am, '-infinity'::timestamptz) <= a.zahlung_zurueck_am
  and not exists (select 1 from public.abo_zahlungen x where x.abo_id = a.abo_id and x.rechnung_id like 'in\_%');

-- #354 Punkt 3: auch ohne bekannte Zahlung (Ereignisse aelter als 90 Tage) muss die Erstattung stehen bleiben
insert into public.abo_zahlungen (rechnung_id, user_id, abo_id, zurueck_am)
select 'altbestand:' || a.abo_id, a.user_id, a.abo_id, a.zahlung_zurueck_am
from public.abos a
where a.abo_id ~ '^sub_[A-Za-z0-9]{1,200}$' and a.zahlung_zurueck_am is not null
  and not exists (select 1 from public.abo_zahlungen x where x.abo_id = a.abo_id and x.rechnung_id like 'in\_%')
on conflict (rechnung_id) do nothing;

-- d) Streite von vor dieser Datei (status 'strittig', Dispute-ID nie gespeichert): je Eroeffnung eine offene Zeile
-- 'altbestand:<konto>:<ereignis>' mit ihrem Beginn, abzueglich schon entschiedener (die juengsten bleiben offen). Ist
-- keine Eroeffnung mehr da, eine Zeile 'altbestand:<konto>'. Ein 'gewonnen' schliesst sie nur bei passendem Beginn
-- (abo_wende_bezug, #354 Punkt 4). Passt keiner, klaert Flo von Hand im Stripe-Dashboard:
--   select * from public.abo_streite where stand = 'offen' and streit_id like 'altbestand:%';
with strittig as (
  select a.user_id, a.abo_id, a.kunde_id, a.stand_zeit
  from public.abos a
  where a.status = 'strittig'
    and not exists (select 1 from public.abo_streite s where s.user_id = a.user_id and s.abo_id is not distinct from a.abo_id and s.stand = 'offen')
), auf as (
  select t.user_id, t.abo_id, e.id, e.erstellt,
    row_number() over (partition by t.user_id order by e.erstellt desc, e.id) as nr,
    count(*) over (partition by t.user_id)
      - (select count(*) from public.stripe_ereignisse c where c.user_id = t.user_id and c.typ = 'charge.dispute.closed'
           and coalesce(c.ergebnis, '') not in ('fremdes_abo', 'wartet') and (c.abo_id is null or c.abo_id = t.abo_id)) as rest
  from strittig t
  join public.stripe_ereignisse e on e.user_id = t.user_id and e.typ = 'charge.dispute.created'
    and coalesce(e.ergebnis, '') not in ('fremdes_abo', 'wartet') and (e.abo_id is null or e.abo_id = t.abo_id)
)
insert into public.abo_streite (streit_id, user_id, abo_id, stand, eroeffnet_am)
select 'altbestand:' || auf.user_id || ':' || auf.id, auf.user_id, auf.abo_id, 'offen', auf.erstellt
from auf where auf.nr <= greatest(auf.rest, 1)
union all
select 'altbestand:' || t.user_id, t.user_id, t.abo_id, 'offen', t.stand_zeit
from strittig t where not exists (select 1 from auf where auf.user_id = t.user_id)
on conflict (streit_id) do nothing;
