// Abo, Server-Seite (R31, 26.11.2026): fuehrt supabase/schema.sql, supabase/abo-schema.sql (zweimal: ein erneuter Lauf
// ist erlaubt), supabase/abo-rls-test.sql, supabase/abo-beenden-schema.sql und supabase/abo-beenden-rls-test.sql
// WIRKLICH aus, in PGlite (Postgres als WebAssembly, ohne Netz, ohne Supabase). Laeuft im CI-Job "sql"
// (.github/workflows/tests.yml); lokal nur, wenn PGlite im Arbeitsbaum liegt (npm install --no-save --ignore-scripts)
// oder PGLITE_PFAD auf eine installierte Fassung zeigt.
//   node tests/server-abo-sql.test.mjs
//
// Anlass: Bis R31 fuehrte die CI die Abo-SQL nie aus (tests/server-abo.test.mjs prueft nur Text). Beim Sammeln von #203
// und #79 hat git abo-schema.sql und abo-rls-test.sql still zusammengefuehrt, und der RLS-Test brach danach ab.
//
// WICHTIG: Die Auth-Attrappe bildet Supabase nur naeherungsweise nach (wie in tests/server-karte.test.mjs). service_role
// bekommt bypassrls wie bei Supabase, sonst sieht ist_premium_von die Zeilen in abos nicht. Ein gruener Lauf hier
// ersetzt NICHT den einmaligen Lauf von abo-rls-test.sql und abo-beenden-rls-test.sql im Supabase SQL Editor.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + info : ''));
}

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_PFAD
    ? pathToFileURL(path.join(process.env.PGLITE_PFAD, 'dist', 'index.js')).href
    : '@electric-sql/pglite'));
} catch (e) {
  console.log('FEHLER PGlite fehlt (nur im CI-Job "sql" installiert): ' + e.message);
  process.exit(1);
}

const ATTRAPPE = `
create schema if not exists auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid;
$$;
create or replace function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
$$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

// Fuehrt SQL aus; liefert { fehler } oder { letzte } (erste Zeile des letzten Ergebnisses mit Zeilen, als JSON)
async function lauf(db, sql) {
  try {
    const r = await db.exec(sql);
    const mitZeilen = r.filter((x) => x.rows && x.rows.length).pop();
    return { letzte: mitZeilen ? JSON.stringify(mitZeilen.rows[0]) : '' };
  } catch (e) {
    // Ein abgebrochener RLS-Test laesst die Transaktion offen: zurueckrollen, damit die naechste Pruefung eigene Fehler meldet
    try { await db.exec('rollback;'); } catch (f) { /* keine offene Transaktion */ }
    return { fehler: e.message };
  }
}

const db = new PGlite();
pruefe('Auth-Attrappe angelegt', !(await lauf(db, ATTRAPPE)).fehler);
for (const d of ['supabase/schema.sql', 'supabase/abo-schema.sql']) {
  const r = await lauf(db, lies(d));
  pruefe(d + ' laeuft', !r.fehler, r.fehler);
}
{
  const r = await lauf(db, lies('supabase/abo-schema.sql'));
  pruefe('abo-schema.sql laeuft ein zweites Mal (erneutes Einspielen ist erlaubt)', !r.fehler, r.fehler);
}
{
  const r = await lauf(db, lies('supabase/abo-rls-test.sql'));
  pruefe('abo-rls-test.sql meldet "Abo-RLS-Test erfolgreich" (Kaper-Fall, Erstattung, Rueckbuchung, RLS)',
    !r.fehler && r.letzte.includes('Abo-RLS-Test erfolgreich'), r.fehler || r.letzte);
}
{
  const r = await lauf(db, lies('supabase/abo-beenden-schema.sql'));
  pruefe('abo-beenden-schema.sql laeuft (nach abo-schema.sql)', !r.fehler, r.fehler);
}
{
  const r = await lauf(db, lies('supabase/abo-beenden-rls-test.sql'));
  pruefe('abo-beenden-rls-test.sql meldet "Abo-Beenden-RLS-Test erfolgreich"',
    !r.fehler && r.letzte.includes('Abo-Beenden-RLS-Test erfolgreich'), r.fehler || r.letzte);
}
// T-068 (Paragraf 312k): Kuendigungserklaerung speichern, additive Datei nach abo-beenden-schema.sql
for (const runde of [1, 2]) {
  const r = await lauf(db, lies('supabase/abo-kuendigung-312k-schema.sql'));
  pruefe(`abo-kuendigung-312k-schema.sql laeuft (${runde}. Mal, wiederholbar)`, !r.fehler, r.fehler);
}
{
  const r = await lauf(db, `
begin;
insert into auth.users (id, email) values ('a7777777-7777-4777-8777-777777777777', 'k-a@example.invalid'),
  ('b8888888-8888-4888-8888-888888888888', 'k-b@example.invalid');
select public.abo_kuendigung_eintragen('a7777777-7777-4777-8777-777777777777', 'angemeldet', 'sub_K1', now() + interval '20 days',
  true, 'ausserordentlich', 'Umzug zu Erika', 'Erika Probe', (now() + interval '3 days')::date, 'zweit@example.invalid', true,
  E'Kuendigungserklaerung\\nGrund: Umzug zu Erika\\nName: Erika Probe\\nabgegeben ueber die Schaltflaeche');
do $$
declare v public.abo_vorgaenge;
begin
  select * into v from public.abo_vorgaenge where user_id = 'a7777777-7777-4777-8777-777777777777';
  if v.art <> 'kuendigung' or v.kuendigung_art <> 'ausserordentlich' or v.grund <> 'Umzug zu Erika' or v.name <> 'Erika Probe'
    or v.bestaetigung_an <> 'zweit@example.invalid' or not v.pruefung or v.erklaerung not like '%Schaltflaeche%'
    or v.erstellt_am is null or v.mail_gesendet is not true then
    raise exception 'FEHLER: Erklaerung falsch gespeichert %', row_to_json(v);
  end if;
end;
$$;
-- RLS: das eigene Konto liest seine Erklaerung, ein fremdes Konto und anon nicht
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a7777777-7777-4777-8777-777777777777","role":"authenticated"}', true);
do $$ begin
  if (select count(*) from public.abo_vorgaenge where erklaerung is not null) <> 1 then raise exception 'FEHLER: eigene Erklaerung nicht lesbar'; end if;
end $$;
select set_config('request.jwt.claims', '{"sub":"b8888888-8888-4888-8888-888888888888","role":"authenticated"}', true);
do $$ begin
  if (select count(*) from public.abo_vorgaenge) <> 0 then raise exception 'FEHLER: fremdes Konto liest die Erklaerung'; end if;
end $$;
do $$ begin
  perform public.abo_kuendigung_eintragen('b8888888-8888-4888-8888-888888888888', 'angemeldet', null, null, false, 'ordentlich',
    null, null, null, null, false, 'x');
  raise exception 'FEHLER: Nutzer darf abo_kuendigung_eintragen aufrufen';
exception when insufficient_privilege then null;
end $$;
reset role;
set local role anon;
do $$ begin
  if (select count(*) from public.abo_vorgaenge) <> 0 then raise exception 'FEHLER: anon liest Erklaerungen'; end if;
exception when insufficient_privilege then null;
end $$;
reset role;
-- Konto weg: Name und Zweitadresse gehen mit, der Nachweis bleibt pseudonym
delete from auth.users where id = 'a7777777-7777-4777-8777-777777777777';
do $$
declare v public.abo_vorgaenge;
begin
  select * into v from public.abo_vorgaenge where abo_id = 'sub_K1';
  if v.id is null or v.user_id is not null or v.name is not null or v.bestaetigung_an is not null or v.grund is not null
    or v.erklaerung like '%Erika%' or v.erklaerung not like '%Name: (mit dem Konto gelöscht)%'
    or v.erklaerung not like '%Grund: (mit dem Konto gelöscht)%' or v.kuendigung_art <> 'ausserordentlich' then
    raise exception 'FEHLER: Kontoloeschen laesst Personendaten in der Erklaerung %', row_to_json(v);
  end if;
end;
$$;
select 'Erklaerung-312k ok' as ergebnis;
rollback;`);
  pruefe('312k: Erklaerung wird gespeichert, nur das eigene Konto liest sie, Kontoloeschen nimmt Name und Zweitadresse mit',
    !r.fehler && r.letzte.includes('Erklaerung-312k ok'), r.fehler || r.letzte);
}
{
  // Kaper-Schutz auch im offenen Zahlungsstreit (R31, Hauptfenster 26.11.2026): PR #79 fuehrt den Status 'strittig' ein.
  // Ein fremder Kauf mit der Nutzer-ID eines Kontos im Streit darf dessen Zeile nicht uebernehmen, sonst faende ein
  // spaeter gewonnener Streit (charge.dispute.closed) einen fremden kunde_id vor.
  const r = await lauf(db, `
begin;
insert into auth.users (id, email) values ('e5555555-5555-4555-8555-555555555555', 'abo-e@example.invalid');
insert into public.abos (user_id, status, plan, gueltig_bis, quelle, kunde_id, abo_id, stand_zeit, status_vor_streit, gueltig_bis_vor_streit)
values ('e5555555-5555-4555-8555-555555555555', 'strittig', 'monat', now() + interval '20 days', 'stripe', 'cus_E1', 'sub_E1',
  now() - interval '1 hour', 'aktiv', now() + interval '20 days');
do $$
declare
  r text;
  a public.abos;
begin
  r := public.abo_stripe_ereignis('evt_s1', 'checkout.session.completed', now(), 'cus_FREMD1', 'sub_FREMD1',
    'e5555555-5555-4555-8555-555555555555', 'aktiv', now() + interval '1 day', null);
  select * into a from public.abos where user_id = 'e5555555-5555-4555-8555-555555555555';
  if r <> 'konflikt' or a.kunde_id <> 'cus_E1' or a.abo_id <> 'sub_E1' or a.status <> 'strittig'
    or a.status_vor_streit <> 'aktiv' or exists (select 1 from public.abos where kunde_id = 'cus_FREMD1') then
    raise exception 'FEHLER: fremder Kauf hat das Konto im Streit uebernommen (%, %)', r, row_to_json(a);
  end if;
end;
$$;
select 'Streit-Fall ok' as ergebnis;
rollback;`);
  pruefe('fremder Kauf mit der Nutzer-ID eines Kontos im offenen Streit (strittig) wird abgewiesen (konflikt, Zeile unberuehrt)',
    !r.fehler && r.letzte.includes('Streit-Fall ok'), r.fehler || r.letzte);
}
{
  // Streit schuetzt IMMER, auch wenn der Zeitraum im Streit abgelaufen ist (Kaltreview D, 26.11.2026): abo_wende_an friert
  // gueltig_bis waehrend des Streits ein. Hinge der Schutz an gueltig_bis > now(), uebernaehme ein fremder Kauf die Zeile,
  // und der spaeter gewonnene Streit kaeme nie an (wartet).
  const r = await lauf(db, `
begin;
insert into auth.users (id, email) values ('f6666666-6666-4666-8666-666666666666', 'abo-f@example.invalid');
insert into public.abos (user_id, status, plan, gueltig_bis, quelle, kunde_id, abo_id, stand_zeit, status_vor_streit, gueltig_bis_vor_streit)
values ('f6666666-6666-4666-8666-666666666666', 'strittig', 'monat', now() - interval '5 days', 'stripe', 'cus_F1', 'sub_F1',
  now() - interval '40 days', 'aktiv', now() + interval '25 days');
do $$
declare
  r text;
  a public.abos;
begin
  r := public.abo_stripe_ereignis('evt_s2', 'checkout.session.completed', now() - interval '2 seconds', 'cus_FREMD2', 'sub_FREMD2',
    'f6666666-6666-4666-8666-666666666666', 'aktiv', now() + interval '1 day', null);
  select * into a from public.abos where user_id = 'f6666666-6666-4666-8666-666666666666';
  if r <> 'konflikt' or a.kunde_id <> 'cus_F1' or a.abo_id <> 'sub_F1' or a.status <> 'strittig'
    or exists (select 1 from public.abos where kunde_id = 'cus_FREMD2') then
    raise exception 'FEHLER: fremder Kauf hat das Konto im abgelaufenen Streit uebernommen (%, %)', r, row_to_json(a);
  end if;
  r := public.abo_stripe_ereignis('evt_s3', 'charge.dispute.closed', now() - interval '1 second', 'cus_F1', 'sub_F1',
    null, 'wiederherstellen', now() - interval '1 second', null);
  select * into a from public.abos where user_id = 'f6666666-6666-4666-8666-666666666666';
  if r <> 'neu' or a.status <> 'aktiv' or a.kunde_id <> 'cus_F1' or a.gueltig_bis < now() + interval '24 days'
    or not public.ist_premium_von('f6666666-6666-4666-8666-666666666666') then
    raise exception 'FEHLER: gewonnener Streit hat das eigene Konto nicht wiederhergestellt (%, %)', r, row_to_json(a);
  end if;
end;
$$;
select 'Streit-abgelaufen-Fall ok' as ergebnis;
rollback;`);
  pruefe('Streit mit abgelaufenem Zeitraum: fremder Kauf -> konflikt, gewonnener Streit stellt das eigene Konto wieder her',
    !r.fehler && r.letzte.includes('Streit-abgelaufen-Fall ok'), r.fehler || r.letzte);
}
// ---------------------------------------------------------------------------
// Codex-Pruefung #334 (02.12.2026, T-063): Folge-Datei zu abo-schema.sql (das seit 28.11. live ist). Je Befund ein Fall.
// ---------------------------------------------------------------------------
{
  let folge = null;
  try { folge = lies('supabase/abo-codex334-schema.sql'); } catch (e) { /* vor dem Fix: Faelle laufen gegen den alten Stand (rot) */ }
  if (folge) {
    for (const runde of [1, 2]) {
      const r = await lauf(db, folge);
      pruefe(`abo-codex334-schema.sql laeuft (${runde}. Mal, wiederholbar)`, !r.fehler, r.fehler);
    }
  } else pruefe('abo-codex334-schema.sql vorhanden', false, 'fehlt');
  const fall = async (name, rumpf) => {
    const r = await lauf(db, `begin;
insert into auth.users (id, email, email_confirmed_at) values ('c3333333-3333-4333-8333-333333333333', 'codex@example.invalid', now());
${rumpf}
select '${name} ok' as ergebnis;
rollback;`);
    return { ok: !r.fehler && r.letzte.includes(`${name} ok`), info: r.fehler || r.letzte };
  };
  const ZEILE = (abo, kunde) => `insert into public.abos (user_id, status, plan, gueltig_bis, quelle, kunde_id, abo_id, stand_zeit)
values ('c3333333-3333-4333-8333-333333333333', 'aktiv', 'monat', now() + interval '20 days', 'stripe', '${kunde}', '${abo}', now() - interval '1 hour');`;
  const PREM = `public.ist_premium_von('c3333333-3333-4333-8333-333333333333')`;
  {
    const r = await fall('B1', `${ZEILE('sub_D1', 'cus_D1')}
do $$ declare r text; a public.abos; begin
  r := public.abo_stripe_ereignis('evt_b1', 'checkout.session.completed', now(), 'cus_D1', 'sub_D2',
    'c3333333-3333-4333-8333-333333333333', 'aktiv', now() + interval '1 day', null);
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if r <> 'konflikt' or a.abo_id <> 'sub_D1' then raise exception 'FEHLER B1: zweites Abo desselben Kunden ueberschreibt das laufende (%, %)', r, a.abo_id; end if;
end $$;`);
    pruefe('Befund 1 (SQL): zweites laufendes Abo DESSELBEN Stripe-Kunden -> konflikt, die gespeicherte Abo-ID bleibt', r.ok, r.info);
  }
  {
    const r = await fall('B4', `${ZEILE('sub_R1', 'cus_R1')}
do $$ declare r text; begin
  r := public.abo_stripe_ereignis('evt_b4a', 'charge.refunded', now() - interval '30 minutes', 'cus_R1', 'sub_R1', null, 'abgelaufen', now() - interval '30 minutes', null);
  if ${PREM} then raise exception 'FEHLER B4: Vollerstattung nimmt Premium nicht (%)', r; end if;
  r := public.abo_stripe_ereignis('evt_b4b', 'customer.subscription.updated', now(), 'cus_R1', 'sub_R1', null, 'gekuendigt', now() + interval '20 days', 'monat');
  if ${PREM} then raise exception 'FEHLER B4: Kuendigung im Portal nach Vollerstattung schaltet Premium wieder frei (%)', r; end if;
  r := public.abo_stripe_ereignis('evt_b4c', 'invoice.paid', now() + interval '1 second', 'cus_R1', 'sub_R1', null, 'aktiv', now() + interval '50 days', null);
  if not ${PREM} then raise exception 'FEHLER B4: neue Zahlung nach der Erstattung gibt Premium nicht zurueck (%)', r; end if;
end $$;`);
    pruefe('Befund 4: nach Vollerstattung schaltet subscription.updated Premium NICHT wieder frei, erst eine neue Zahlung', r.ok, r.info);
  }
  {
    const r = await fall('B5', `${ZEILE('sub_S1', 'cus_S1')}
do $$ declare r text; a public.abos; begin
  r := public.abo_stripe_ereignis('evt_b5a', 'customer.subscription.updated', now(), 'cus_S1', 'sub_S1', null, 'aktiv', now() + interval '20 days', 'monat');
  r := public.abo_stripe_ereignis('evt_b5b', 'charge.dispute.created', now() - interval '1 second', 'cus_S1', 'sub_S1', null, 'strittig', now() - interval '1 second', null);
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if r = 'veraltet' or a.status <> 'strittig' or ${PREM} then raise exception 'FEHLER B5: verspaeteter Streit verworfen (%, %)', r, a.status; end if;
  r := public.abo_stripe_ereignis('evt_b5c', 'charge.refunded', now() - interval '2 seconds', 'cus_S1', 'sub_S1', null, 'abgelaufen', now() - interval '2 seconds', null);
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if r = 'veraltet' or a.status <> 'abgelaufen' then raise exception 'FEHLER B5: verspaetete Vollerstattung verworfen (%, %)', r, a.status; end if;
end $$;`);
    pruefe('Befund 5: verspaeteter Streit (und verspaetete Erstattung) wird trotz neuerem Abo-Ereignis verbucht', r.ok, r.info);
  }
  {
    const r = await fall('B6', `${ZEILE('sub_T1', 'cus_T1')}
do $$ declare r text; a public.abos; begin
  r := public.abo_stripe_ereignis('evt_b6a', 'charge.dispute.created', now() - interval '10 seconds', 'cus_T1', 'sub_T1', null, 'strittig', now(), null);
  r := public.abo_stripe_ereignis('evt_b6b', 'charge.dispute.created', now() - interval '9 seconds', 'cus_T1', 'sub_T1', null, 'strittig', now(), null);
  r := public.abo_stripe_ereignis('evt_b6c', 'charge.dispute.closed', now() - interval '5 seconds', 'cus_T1', 'sub_T1', null, 'wiederherstellen', now(), null);
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if a.status <> 'strittig' or ${PREM} then raise exception 'FEHLER B6: ein gewonnener Streit hebt den zweiten offenen auf (%)', a.status; end if;
  r := public.abo_stripe_ereignis('evt_b6d', 'charge.dispute.closed', now() - interval '4 seconds', 'cus_T1', 'sub_T1', null, 'wiederherstellen', now(), null);
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if a.status <> 'aktiv' or not ${PREM} then raise exception 'FEHLER B6: beide gewonnen, Premium nicht zurueck (%)', a.status; end if;
end $$;`);
    pruefe('Befund 6: zwei offene Streite, einer gewonnen -> bleibt strittig; erst beide gewonnen -> Premium zurueck', r.ok, r.info);
  }
  {
    const r = await fall('B6b', `${ZEILE('sub_U1', 'cus_U1')}
do $$ declare r text; a public.abos; begin
  r := public.abo_stripe_buchen('evt_b6e', 'charge.dispute.closed', now() - interval '5 seconds', 'cus_U1', 'sub_U1', null, 'wiederherstellen', now(), null, '{"streit_id":"dp_U1"}');
  r := public.abo_stripe_buchen('evt_b6f', 'charge.dispute.created', now() - interval '9 seconds', 'cus_U1', 'sub_U1', null, 'strittig', now(), null, '{"streit_id":"dp_U1"}');
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if a.status <> 'aktiv' or not ${PREM} then raise exception 'FEHLER B6b: gewonnen vor eroeffnet zugestellt -> bleibt faelschlich strittig (%)', a.status; end if;
  r := public.abo_stripe_buchen('evt_b6g', 'charge.dispute.created', now() - interval '3 seconds', 'cus_U1', 'sub_U1', null, 'strittig', now(), null, '{"streit_id":"dp_U2"}');
  r := public.abo_stripe_buchen('evt_b6h', 'charge.dispute.closed', now() - interval '2 seconds', 'cus_U1', 'sub_U1', null, 'abgelaufen', now(), null, '{"streit_id":"dp_U2"}');
  r := public.abo_stripe_ereignis('evt_b6i', 'customer.subscription.updated', now(), 'cus_U1', 'sub_U1', null, 'aktiv', now() + interval '20 days', 'monat');
  if ${PREM} then raise exception 'FEHLER B6b: verlorener Streit, danach subscription.updated schaltet Premium wieder frei'; end if;
end $$;`);
    pruefe('Befund 5/6: gewonnen vor eroeffnet zugestellt -> nicht strittig; verlorener Streit sperrt wie eine Erstattung', r.ok, r.info);
  }
  {
    const r = await fall('B8', `${ZEILE('sub_V1', 'cus_V1')}
update public.abos set status = 'abgelaufen' where user_id = 'c3333333-3333-4333-8333-333333333333';
do $$ begin
  if to_regprocedure('public.abo_link_anlegen(text, text, timestamptz)') is null then raise exception 'FEHLER B8: abo_link_anlegen fehlt'; end if;
  if not public.abo_link_anlegen('codex@example.invalid', repeat('a', 64), now() + interval '1 hour') then
    raise exception 'FEHLER B8: Abo im Zahlungsrueckstand (lokal abgelaufen) bekommt keinen Kuendigungslink';
  end if;
end $$;`);
    pruefe('Befund 8 (SQL): Kuendigungslink auch fuer ein Abo im Zahlungsrueckstand (lokal abgelaufen, Stripe entscheidet)', r.ok, r.info);
  }
  {
    // Neue Bausteine: Kasse merken (1), Erstattung vormerken (7), Kuendigung vor Stripe sichern (10), Formular ohne Anmeldung (9)
    const r = await fall('Bausteine', `${ZEILE('sub_W1', 'cus_W1')}
do $$ declare u text; v bigint; z record; n int; begin
  u := public.abo_kasse_merken('c3333333-3333-4333-8333-333333333333', 'cs_test_A1', 'https://checkout.stripe.com/c/pay/cs_test_A1', now() + interval '40 minutes');
  u := public.abo_kasse_merken('c3333333-3333-4333-8333-333333333333', 'cs_test_B1', 'https://checkout.stripe.com/c/pay/cs_test_B1', now() + interval '40 minutes');
  if u <> 'https://checkout.stripe.com/c/pay/cs_test_A1' then raise exception 'FEHLER: zweite Kasse ersetzt die offene (%)', u; end if;
  if (select count(*) from public.abo_kasse_offen('c3333333-3333-4333-8333-333333333333')) <> 1 then raise exception 'FEHLER: offene Kasse nicht lesbar'; end if;
  perform public.abo_erstattung_vormerken('c3333333-3333-4333-8333-333333333333', 'sub_W1', 'ch_W1', 1500);
  perform public.abo_erstattung_vormerken('c3333333-3333-4333-8333-333333333333', 'sub_W1', 'ch_ANDERS', 9999);
  select * into z from public.abo_erstattung_offen('c3333333-3333-4333-8333-333333333333');
  if z.charge_id <> 'ch_W1' or z.betrag_cent <> 1500 then raise exception 'FEHLER: Vormerkung ueberschrieben (%)', row_to_json(z); end if;
  perform public.abo_erstattung_erledigt('sub_W1', 're_W1');
  if exists (select 1 from public.abo_erstattung_offen('c3333333-3333-4333-8333-333333333333')) then raise exception 'FEHLER: erledigte Erstattung noch offen'; end if;
  v := public.abo_kuendigung_eingang('c3333333-3333-4333-8333-333333333333', 'angemeldet', 'sub_W1', 'ordentlich', null, null, null, null, false, 'Erklaerung vorlaeufig');
  if public.abo_kuendigung_abschliessen(v, 'ausgefuehrt', now() + interval '20 days', true, 'Erklaerung endgueltig', gen_random_uuid()) then raise exception 'FEHLER: Abschluss ohne gueltige Laufkennung'; end if;
  perform public.abo_kuendigung_abschliessen(v, 'ausgefuehrt', now() + interval '20 days', true, 'Erklaerung endgueltig', public.abo_lauf_nehmen('sub_W1', 'kuendigung'));
  if not exists (select 1 from public.abo_vorgaenge where id = v and stand = 'ausgefuehrt' and mail_gesendet and erklaerung = 'Erklaerung endgueltig') then
    raise exception 'FEHLER: Kuendigung nicht abgeschlossen'; end if;
  select * into z from public.abo_formular_eingang('codex@example.invalid', 'Erika Probe', 'ordentlich', null, null, 'Formular-Erklaerung');
  if z.user_id <> 'c3333333-3333-4333-8333-333333333333' or z.vorgang is null then raise exception 'FEHLER: Formular findet das Konto nicht (%)', row_to_json(z); end if;
  select * into z from public.abo_formular_eingang('niemand@example.invalid', null, 'ordentlich', null, null, 'Formular-Erklaerung');
  if z.user_id is not null or z.vorgang is null then raise exception 'FEHLER: Formular ohne Konto nicht gespeichert (%)', row_to_json(z); end if;
  for n in 1..3 loop perform public.abo_formular_eingang('flut@example.invalid', null, 'ordentlich', null, null, 'x'); end loop;
  select * into z from public.abo_formular_eingang('flut@example.invalid', null, 'ordentlich', null, null, 'x');
  if z.vorgang is null or z.mail_frei then raise exception 'FEHLER: 4. Eingang ohne Konto gesperrt oder Mail frei (#354 Punkt 7)'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
do $$ begin
  perform public.abo_formular_eingang('x@example.invalid', null, 'ordentlich', null, null, 'x');
  raise exception 'FEHLER: Nutzer darf abo_formular_eingang aufrufen';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform 1 from public.abo_kassen;
  raise exception 'FEHLER: Nutzer liest abo_kassen';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform 1 from public.abo_erstattungen;
  raise exception 'FEHLER: Nutzer liest abo_erstattungen';
exception when insufficient_privilege then null; end $$;
reset role;`);
    pruefe('Bausteine: Kasse merken, Erstattung vormerken, Kuendigung vor Stripe sichern, Formular; Nutzer kommen an nichts davon',
      r.ok, r.info);
  }
  // -------------------------------------------------------------------------
  // Codex-Pruefung #351 (02.12.2026, T-063, Zweig so/R35-abo-codex-runde2): Punkte 4, 6, Periodenentzug, Drossel, Rueckweg
  // -------------------------------------------------------------------------
  const BUCHE = (id, typ, zeit, abo, kunde, status, bis, bezug) =>
    `r := public.abo_stripe_buchen('${id}', '${typ}', ${zeit}, '${kunde}', '${abo}', null, '${status}', ${bis}, null, ${bezug});`;
  {
    // Punkt 6: A offen; B kommt als "gewonnen" VOR seiner Eroeffnung. Bisher fiel der Zaehler auf null und gab Premium frei.
    const r = await fall('P6', `${ZEILE('sub_D6', 'cus_D6')}
do $$ declare r text; a public.abos; begin
  ${BUCHE('evt_p6a', 'charge.dispute.created', "now() - interval '10 seconds'", 'sub_D6', 'cus_D6', 'strittig', 'now()', `'{"streit_id":"dp_A"}'`)}
  ${BUCHE('evt_p6b', 'charge.dispute.closed', "now() - interval '8 seconds'", 'sub_D6', 'cus_D6', 'wiederherstellen', 'now()', `'{"streit_id":"dp_B"}'`)}
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if a.status <> 'strittig' or ${PREM} then raise exception 'FEHLER P6: gewonnen vor eroeffnet gibt Premium trotz offenem Streit A frei (%)', a.status; end if;
  ${BUCHE('evt_p6c', 'charge.dispute.created', "now() - interval '9 seconds'", 'sub_D6', 'cus_D6', 'strittig', 'now()', `'{"streit_id":"dp_B"}'`)}
  ${BUCHE('evt_p6d', 'charge.dispute.closed', "now() - interval '5 seconds'", 'sub_D6', 'cus_D6', 'wiederherstellen', 'now()', `'{"streit_id":"dp_A"}'`)}
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if a.status <> 'aktiv' or not ${PREM} then raise exception 'FEHLER P6: verspaetet eroeffneter, schon entschiedener Streit B haelt das Abo fest (%)', a.status; end if;
  if (select count(*) from public.abo_streite where user_id = 'c3333333-3333-4333-8333-333333333333' and stand = 'gewonnen') <> 2 then
    raise exception 'FEHLER P6: Zustand je Dispute-ID nicht gespeichert'; end if;
end $$;`);
    pruefe('Punkt 6: Zustand je Dispute-ID; "gewonnen" vor "eroeffnet" gibt nichts frei, erst wenn A gewonnen ist', r.ok, r.info);
  }
  {
    // Periodenentzug: Vorperiode (in_P1) heute erstattet, der Folgemonat (in_P2) ist bezahlt -> Premium bleibt.
    const r = await fall('Periode', `${ZEILE('sub_P1', 'cus_P1')}
do $$ declare r text; a public.abos; begin
  ${BUCHE('evt_pp1', 'invoice.paid', "now() - interval '40 days'", 'sub_P1', 'cus_P1', 'aktiv', "now() - interval '10 days'", `'{"rechnung_id":"in_P1"}'`)}
  ${BUCHE('evt_pp2', 'invoice.paid', "now() - interval '10 days'", 'sub_P1', 'cus_P1', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_P2"}'`)}
  ${BUCHE('evt_pp3', 'charge.refunded', 'now()', 'sub_P1', 'cus_P1', 'abgelaufen', 'now()', "jsonb_build_object('rechnung_id', 'in_P1', 'periode_ende', now() - interval '10 days')")}
  if not ${PREM} then raise exception 'FEHLER Periode: Erstattung der Vorperiode sperrt den bezahlten Folgemonat (%)', r; end if;
  ${BUCHE('evt_pp4', 'customer.subscription.updated', "now() + interval '1 second'", 'sub_P1', 'cus_P1', 'aktiv', "now() + interval '20 days'", 'null')}
  if not ${PREM} then raise exception 'FEHLER Periode: nach Vorperioden-Erstattung sperrt das naechste Abo-Ereignis (%)', r; end if;
  ${BUCHE('evt_pp5', 'charge.refunded', "now() + interval '2 seconds'", 'sub_P1', 'cus_P1', 'abgelaufen', "now() + interval '2 seconds'", `'{"rechnung_id":"in_P2"}'`)}
  if ${PREM} then raise exception 'FEHLER Periode: Erstattung der laufenden Periode laesst Premium stehen (%)', r; end if;
  ${BUCHE('evt_pp6', 'invoice.paid', "now() + interval '3 seconds'", 'sub_P1', 'cus_P1', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_P2"}'`)}
  if ${PREM} or r <> 'zurueckgezahlt' then raise exception 'FEHLER Periode: verspaetet zugestellte, schon erstattete Rechnung gibt Premium zurueck (%)', r; end if;
end $$;`);
    pruefe('Periodenentzug: nach Rechnung und Leistungszeitraum (Vorperiode erstattet -> Premium bleibt; laufende erstattet -> weg)', r.ok, r.info);
  }
  {
    // Drossel (seit #354 getrennt je Weg, gebremst werden nur Mails): 3 je Adresse und Stunde, Gesamtgrenze je Stunde
    const r = await fall('Drossel', `${ZEILE('sub_Q1', 'cus_Q1')}
do $$ declare z record; n int; begin
  for n in 1..3 loop
    if not public.abo_link_anlegen('codex@example.invalid', repeat(n::text, 64), now() + interval '1 hour') then
      raise exception 'FEHLER Drossel: Link % schon gesperrt', n; end if;
  end loop;
  if public.abo_link_anlegen('codex@example.invalid', repeat('d', 64), now() + interval '1 hour') then
    raise exception 'FEHLER Drossel: vierter Link noch moeglich'; end if;
  select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
  if z.vorgang is null or not z.mail_frei then raise exception 'FEHLER Drossel: Links bremsen das Formular'; end if;
  insert into public.abo_versand (adresse, weg) select 'flut' || g || '@example.invalid', 'formular' from generate_series(1, 300) g;
  select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
  if z.vorgang is null or z.mail_frei then raise exception 'FEHLER Drossel: Gesamtgrenze bremst nicht die Mail oder sperrt die Kuendigung'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
do $$ begin
  perform 1 from public.abo_versand;
  raise exception 'FEHLER: Nutzer liest abo_versand';
exception when insufficient_privilege then null; end $$;
reset role;`);
    pruefe('Drossel: Mailbudget je Weg (3 je Adresse und Stunde) plus Gesamtgrenze, Kuendigung nie gesperrt', r.ok, r.info);
  }
  // -------------------------------------------------------------------------
  // Codex-Proben an #354 (02.12.2026, Kopf 7d20af8e, Vault "Codex-Pruefung Abo 354"): je Punkt der Ausloeser, erst rot
  // -------------------------------------------------------------------------
  const BEZ = (rechnung, ende) => `jsonb_build_object('rechnung_id', '${rechnung}', 'periode_ende', ${ende})`;
  {
    const r = await fall('C2', `do $$ declare r text; z text; begin
  ${BUCHE('evt_w1', 'customer.subscription.created', "now() - interval '1000 seconds'", 'sub_W1', 'cus_W1', 'aktiv', "now() + interval '20 days'", 'null')}
  ${BUCHE('evt_w2', 'charge.dispute.created', "now() - interval '60 seconds'", 'sub_W1', 'cus_W1', 'strittig', 'now()', `'{"streit_id":"dp_WA"}'`)}
  ${BUCHE('evt_w3', 'charge.dispute.created', "now() - interval '50 seconds'", 'sub_W1', 'cus_W1', 'strittig', 'now()', `'{"streit_id":"dp_WB"}'`)}
  ${BUCHE('evt_w4', 'charge.dispute.closed', "now() - interval '40 seconds'", 'sub_W1', 'cus_W1', 'wiederherstellen', 'now()', `'{"streit_id":"dp_WA"}'`)}
  if r <> 'wartet' then raise exception 'FEHLER C2 Aufbau %', r; end if;
  r := public.abo_stripe_buchen('evt_w5', 'checkout.session.completed', now() - interval '1100 seconds', 'cus_W1', 'sub_W1', 'c3333333-3333-4333-8333-333333333333', 'aktiv', now() + interval '1 day', null, null);
  if ${PREM} then raise exception 'FEHLER C2: Premium frei trotz offenem Streit dp_WB'; end if;
  select string_agg(streit_id || '=' || stand, ',' order by streit_id) into z from public.abo_streite where user_id = 'c3333333-3333-4333-8333-333333333333';
  if z is distinct from 'dp_WA=gewonnen,dp_WB=offen' then raise exception 'FEHLER C2: Streit-IDs verloren (%)', z; end if;
  ${BUCHE('evt_w6', 'charge.dispute.closed', 'now()', 'sub_W1', 'cus_W1', 'wiederherstellen', 'now()', `'{"streit_id":"dp_WB"}'`)}
  if not ${PREM} then raise exception 'FEHLER C2: beide gewonnen, Premium kommt nicht zurueck (%)', r; end if;
end $$;`);
    pruefe('#354-2: wartende Webhooks behalten ihre Streit-IDs (Premium erst, wenn kein Streit mehr offen ist)', r.ok, r.info);
  }
  {
    const r = await fall('C2b', `insert into auth.users (id, email) values ('d4444444-4444-4444-8444-444444444444', 'w2@example.invalid');
do $$ declare n int; begin
  for n in 1..2 loop
    perform public.abo_stripe_ereignis('evt_wx' || n, 'charge.dispute.created', now() - interval '1 minute', 'cus_WX' || n, 'sub_WX' || n, null, 'strittig', now(), null);
    perform public.abo_stripe_ereignis('evt_wy' || n, 'checkout.session.completed', now() - interval '2 minutes', 'cus_WX' || n, 'sub_WX' || n,
      case n when 1 then 'c3333333-3333-4333-8333-333333333333'::uuid else 'd4444444-4444-4444-8444-444444444444'::uuid end, 'aktiv', now() + interval '1 day', null);
  end loop;
  if ${PREM} or public.ist_premium_von('d4444444-4444-4444-8444-444444444444') then
    raise exception 'FEHLER C2b: zwei Streite ohne ID teilen sich einen Schluessel, ein Konto bleibt frei'; end if;
end $$;`);
    pruefe('#354-2: wartende Streite ohne ID zweier Konten teilen sich keinen Schluessel', r.ok, r.info);
  }
  {
    const r = await fall('C6', `${ZEILE('sub_O1', 'cus_O1')}
do $$ declare z record; n int; m text; begin
  foreach m in array array['codex@example.invalid', 'unbekannt@example.invalid'] loop
    for n in 1..3 loop perform public.abo_link_anlegen(m, md5(m || n) || md5(n || m), now() + interval '1 hour'); end loop;
    select * into z from public.abo_formular_eingang(m, null, 'ordentlich', null, null, 'x');
    if z.vorgang is null then raise exception 'FEHLER C6: Formular fuer % nach drei Links gesperrt (verraet das Abo)', m; end if;
  end loop;
end $$;`);
    pruefe('#354-6: drei Links plus Formular antworten mit und ohne Abo gleich (kein Verrat ueber das Budget)', r.ok, r.info);
    const r2 = await fall('C7', `${ZEILE('sub_O2', 'cus_O2')}
do $$ declare z record; n int; begin
  for n in 1..6 loop
    select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x' || n);
    if z.vorgang is null or z.user_id is null then raise exception 'FEHLER C7: Antrag % gesperrt (Pflichtweg ohne Anmeldung)', n; end if;
    if z.mail_frei is distinct from (n <= 3) then raise exception 'FEHLER C7: Mailbremse falsch bei %', n; end if;
  end loop;
  if (select count(*) from public.abo_vorgaenge where user_id = 'c3333333-3333-4333-8333-333333333333' and weg = 'formular') <> 6 then raise exception 'FEHLER C7: Erklaerung verloren'; end if;
end $$;`);
    pruefe('#354-7: fremde Antraege sperren das Kundenformular nicht, jede Erklaerung wird gespeichert (nur Mails gebremst)', r2.ok, r2.info);
  }
  {
    const AUFBAU8 = (n, rueck) => `${ZEILE(`sub_F${n}`, `cus_F${n}`)}
update public.abos set stand_zeit = now() - interval '1 day' where user_id = 'c3333333-3333-4333-8333-333333333333';
do $$ declare r text; begin
  ${BUCHE(`evt_f${n}a`, 'invoice.paid', "now() - interval '1000 seconds'", `sub_F${n}`, `cus_F${n}`, 'aktiv', "now() - interval '100 seconds'", `'{"rechnung_id":"in_F${n}Alt"}'`)}
  ${BUCHE(`evt_f${n}b`, 'charge.refunded', rueck, `sub_F${n}`, `cus_F${n}`, 'abgelaufen', 'now()', BEZ(`in_F${n}Alt`, "now() - interval '100 seconds'"))}
  if ${PREM} then raise exception 'FEHLER C8 Aufbau'; end if;`;
    const r = await fall('C8', `${AUFBAU8(1, 'now()')}
  ${BUCHE('evt_f1c', 'invoice.paid', "now() - interval '10 seconds'", 'sub_F1', 'cus_F1', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_F1Neu"}'`)}
  if not ${PREM} then raise exception 'FEHLER C8: bezahlte Folgerechnung bleibt nach Vorperioden-Erstattung gesperrt (%)', r; end if;
  ${BUCHE('evt_f1d', 'customer.subscription.updated', "now() + interval '1 second'", 'sub_F1', 'cus_F1', 'aktiv', "now() + interval '20 days'", 'null')}
  if not ${PREM} then raise exception 'FEHLER C8: danach wieder gesperrt (%)', r; end if;
end $$;`);
    pruefe('#354-8: Folgerechnung trifft nach der Vorperioden-Erstattung ein -> Premium', r.ok, r.info);
    const r2 = await fall('C8b', `${AUFBAU8(2, "now() - interval '5 seconds'")}
  ${BUCHE('evt_f2c', 'customer.subscription.deleted', 'now()', 'sub_F2', 'cus_F2', 'abgelaufen', 'now()', 'null')}
  ${BUCHE('evt_f2d', 'invoice.paid', "now() - interval '10 seconds'", 'sub_F2', 'cus_F2', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_F2Neu"}'`)}
  if ${PREM} then raise exception 'FEHLER C8b: verspaetete Rechnung belebt ein beendetes Abo (%)', r; end if;
end $$;`);
    pruefe('#354-8: eine verspaetete Rechnung belebt ein inzwischen beendetes Abo nicht', r2.ok, r2.info);
  }
  {
    // Q3 A und B (Kaltreview Fund 1 und 6): kein Nachbau aus dem Bestand, sondern Abbruch, wenn Stripe-Daten ohne den
    // neuen Zustand da sind (erstes Einspielen oder Wieder-vor nach dem Rueckweg)
    const zurueck = lies('supabase/abo-codex334-zurueck.sql') + lies('supabase/abo-schema.sql') + lies('supabase/abo-beenden-schema.sql');
    const VIER = `insert into auth.users (id, email) select ('e000000' || g || '-0000-4000-8000-000000000000')::uuid, 'alt' || g || '@example.invalid' from generate_series(1, 4) g;
insert into public.abos (user_id, status, quelle, gueltig_bis) select ('e000000' || g || '-0000-4000-8000-000000000000')::uuid, 'aktiv', 'manuell', now() + interval '1 year' from generate_series(1, 4) g;
create temp table vorher on commit drop as select a.user_id, a.status, a.quelle, a.gueltig_bis, a.plan, a.kunde_id, a.abo_id, a.stand_zeit from public.abos a;`;
    const GLEICH = `do $$ begin
  if exists (select * from vorher except select a.user_id, a.status, a.quelle, a.gueltig_bis, a.plan, a.kunde_id, a.abo_id, a.stand_zeit from public.abos a)
    or exists (select 1 from public.abos where zahlung_zurueck_am is not null)
    or (select count(*) from public.abos) <> 4 or exists (select 1 from public.abo_zahlungen) or exists (select 1 from public.abo_streite) then
    raise exception 'FEHLER A: Abos ohne Stripe veraendert'; end if;
end $$;`;
    const r = await fall('A', `${zurueck}${VIER}${folge}${GLEICH}${folge}${GLEICH}`);
    pruefe('Q3-A: vier Abos ohne Stripe bleiben beim ersten und zweiten Einspielen unveraendert', r.ok, r.info);
    const abbruch = async (name, sql) => { const x = await fall(name, sql + folge); return !x.ok && /ABO_STRIPE_BESTAND/.test(String(x.info)); };
    pruefe('Q3-A: Stripe-Abo ohne neuen Zustand -> Abbruch', await abbruch('A2', `${zurueck}${ZEILE('sub_A2', 'cus_A2')}`));
    pruefe('Q3-A: Stripe-Ereignis ohne neuen Zustand -> Abbruch', await abbruch('A3', `${zurueck}
select public.abo_stripe_ereignis('evt_a3', 'customer.subscription.created', now(), 'cus_A3', 'sub_A3', null, 'aktiv', now() + interval '20 days', null);`));
    const BEZAHLT = `${ZEILE('sub_B1', 'cus_B1')}
select public.abo_stripe_buchen('evt_q3b', 'invoice.paid', now(), 'cus_B1', 'sub_B1', null, 'aktiv', now() + interval '20 days', null, '{"rechnung_id":"in_B1"}');`;
    pruefe('Q3-B: Rueckweg und wieder vor mit zahlendem Kunden -> Abbruch statt stillem Umstellen', await abbruch('B1', `${BEZAHLT}${zurueck}`));
    pruefe('Q3-B: altes Schema hat zwischendurch gebucht (Ereignis ohne Bezug) -> Abbruch', await abbruch('B2', `${BEZAHLT}
update public.stripe_ereignisse set bezug = null;`));
    const r2 = await fall('A4', `${BEZAHLT}
create temp table vorher2 on commit drop as select to_jsonb(a) z from public.abos a union all select to_jsonb(z) from public.abo_zahlungen z;
${folge}
do $$ begin
  if exists (select z from vorher2 except (select to_jsonb(a) from public.abos a union all select to_jsonb(z) from public.abo_zahlungen z)) or not ${PREM} then
    raise exception 'FEHLER A4: erneutes Einspielen veraendert Daten'; end if;
end $$;`);
    pruefe('Q3-A: erneutes Einspielen mit neuem Zustand ist ein No-op', r2.ok, r2.info);
    const wache = folge.indexOf('ABO_STRIPE_BESTAND: ');
    pruefe('Q3-A: die Pruefung steht vor der ersten Aenderung', wache > 0 && wache < folge.search(/^(alter|create|drop|insert|update)\b/m));
  }
  {
    // Q3 E (Fund 4)
    const r = await fall('E', `${ZEILE('sub_G1', 'cus_G1')}
update public.abos set stand_zeit = now() - interval '60 days' where user_id = 'c3333333-3333-4333-8333-333333333333';
do $$ declare r text; am timestamptz; begin
  ${BUCHE('evt_g1', 'invoice.paid', "now() - interval '40 days'", 'sub_G1', 'cus_G1', 'aktiv', "now() - interval '10 days'", `'{"rechnung_id":"in_GAlt"}'`)}
  ${BUCHE('evt_g2', 'charge.refunded', "now() - interval '3 days'", 'sub_G1', 'cus_G1', 'abgelaufen', "now() - interval '3 days'", 'null')}
  select zahlung_zurueck_am into am from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  ${BUCHE('evt_g3', 'charge.refunded', "now() - interval '2 days'", 'sub_G1', 'cus_G1', 'abgelaufen', "now() - interval '2 days'", BEZ('in_GAlt', "now() - interval '10 days'"))}
  if am is null or am is distinct from (select zahlung_zurueck_am from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333') then
    raise exception 'FEHLER E: zweite Erstattung ueberschreibt den Zeitpunkt der Sperre'; end if;
  ${BUCHE('evt_g4', 'invoice.paid', "now() - interval '10 days'", 'sub_G1', 'cus_G1', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_GNeu"}'`)}
  if ${PREM} then raise exception 'FEHLER E: Erstattung ohne Rechnung durch spaete Folgerechnung aufgehoben (%)', r; end if;
end $$;`);
    pruefe('Q3-E: Erstattung ohne Rechnung bleibt gesperrt, zweite Erstattung ueberschreibt die Sperre nicht', r.ok, r.info);
    const r2 = await fall('E2', `${ZEILE('sub_G2', 'cus_G2')}
update public.abos set stand_zeit = now() - interval '60 days' where user_id = 'c3333333-3333-4333-8333-333333333333';
do $$ declare r text; begin
  ${BUCHE('evt_g5', 'invoice.paid', "now() - interval '40 days'", 'sub_G2', 'cus_G2', 'aktiv', "now() - interval '10 days'", `'{"rechnung_id":"in_G2Alt"}'`)}
  ${BUCHE('evt_g6', 'charge.refunded', "now() - interval '3 days'", 'sub_G2', 'cus_G2', 'abgelaufen', "now() - interval '3 days'", BEZ('in_G2Alt', "now() - interval '10 days'"))}
  ${BUCHE('evt_g7', 'charge.refunded', "now() - interval '2 days'", 'sub_G2', 'cus_G2', 'abgelaufen', "now() - interval '2 days'", 'null')}
  ${BUCHE('evt_g8', 'invoice.paid', "now() - interval '10 days'", 'sub_G2', 'cus_G2', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_G2Neu"}'`)}
  if ${PREM} then raise exception 'FEHLER E2: umgekehrte Reihenfolge hebt die Sperre auf (%)', r; end if;
end $$;`);
    pruefe('Q3-E: auch in umgekehrter Reihenfolge (Rechnung zuerst, dann ohne) bleibt gesperrt', r2.ok, r2.info);
  }
  {
    // Q3 F (Fund 5 und 7): zwei Streite mit echten IDs, vier Minuten auseinander, 'gewonnen' vor 'eroeffnet'
    const r = await fall('F', `${ZEILE('sub_H1', 'cus_H1')}
do $$ declare r text; begin
  ${BUCHE('evt_h1', 'charge.dispute.created', "now() - interval '10 minutes'", 'sub_H1', 'cus_H1', 'strittig', 'now()', `'{"streit_id":"dp_HA"}'`)}
  ${BUCHE('evt_h2', 'charge.dispute.closed', "now() - interval '2 minutes'", 'sub_H1', 'cus_H1', 'wiederherstellen', 'now()', `'{"streit_id":"dp_HB"}'`)}
  ${BUCHE('evt_h3', 'charge.dispute.created', "now() - interval '6 minutes'", 'sub_H1', 'cus_H1', 'strittig', 'now()', `'{"streit_id":"dp_HB"}'`)}
  ${BUCHE('evt_h4', 'charge.dispute.created', "now() - interval '10 minutes'", 'sub_H1', 'cus_H1', 'strittig', 'now()', `'{"streit_id":"dp_HA"}'`)}
  if ${PREM} then raise exception 'FEHLER F: Streit A offen, trotzdem Premium'; end if;
  ${BUCHE('evt_h5', 'charge.dispute.closed', 'now()', 'sub_H1', 'cus_H1', 'wiederherstellen', 'now()', `'{"streit_id":"dp_HA"}'`)}
  if not ${PREM} then raise exception 'FEHLER F: beide gewonnen, Premium kommt nicht zurueck (%)', r; end if;
end $$;`);
    pruefe('Q3-F: zwei Streite mit echten IDs, jede Reihenfolge, Premium genau nach dem letzten Sieg', r.ok, r.info);
  }
  {
    // Q3 C (Fund 2): immer speichern, aber Stripe hoechstens einmal je Abo (24 Stunden) und Gesamtbremse fuers Ausfuehren
    const r = await fall('C', `${ZEILE('sub_K1', 'cus_K1')}
do $$ declare z record; n int; m int := 0; begin
  for n in 1..50 loop
    select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
    if z.ausfuehren then m := m + 1; end if;
  end loop;
  if m <> 1 then raise exception 'FEHLER C: % Ausfuehrungen statt einer', m; end if;
  if (select count(*) from public.abo_vorgaenge where abo_id = 'sub_K1' and stand = 'eingegangen') <> 50 then raise exception 'FEHLER C: Erklaerung nicht gespeichert'; end if;
  update public.abo_vorgaenge set erstellt_am = now() - interval '25 hours';
  select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
  if not z.ausfuehren then raise exception 'FEHLER C: nach 24 Stunden gesperrt'; end if;
  update public.abo_vorgaenge set erstellt_am = now() - interval '25 hours';
  insert into public.abo_vorgaenge (user_id, art, weg, abo_id, mail_gesendet, kuendigung_art, stand)
  select 'c3333333-3333-4333-8333-333333333333', 'kuendigung', 'formular', 'sub_K' || (g + 100), false, 'ordentlich', 'eingegangen' from generate_series(1, 100) g;
  update public.abo_vorgaenge set freigegeben = true where abo_id like 'sub_K___';
  select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
  if z.vorgang is null or z.ausfuehren then raise exception 'FEHLER C: Gesamtbremse fehlt oder sperrt das Speichern'; end if;
end $$;`);
    pruefe('Q3-C: 50 Formulare: alle gespeichert, Stripe einmal je Abo, Gesamtbremse nur fuers Ausfuehren', r.ok, r.info);
  }
  {
    // Q4 A und C (7a F1 bis F3): nur freigegebene Ausfuehrungen zaehlen, fehlgeschlagene sperren nicht, hoechstens 3 am Tag
    const FORM = (m) => `select * into z from public.abo_formular_eingang('${m}', null, 'ordentlich', null, null, 'x');`;
    const r = await fall('F1', `${ZEILE('sub_L1', 'cus_L1')}
do $$ declare z record; n int; t text := ''; begin
  for n in 1..5 loop
    ${FORM('codex@example.invalid')}
    t := t || case when z.ausfuehren then 'j' else 'n' end;
    update public.abo_vorgaenge set erstellt_am = erstellt_am - interval '23 hours';
  end loop;
  if t <> 'jnjnj' then raise exception 'FEHLER F1: alle 23 Stunden ein Formular: %', t; end if;
end $$;`);
    pruefe('Q4-A: alle 23 Stunden ein Formular sperrt das Abo nicht dauerhaft', r.ok, r.info);
    const r2 = await fall('F2', `${ZEILE('sub_L2', 'cus_L2')}
insert into auth.users (id, email, email_confirmed_at) values ('d4444444-4444-4444-8444-444444444444', 'q4@example.invalid', now());
insert into public.abos (user_id, status, plan, gueltig_bis, quelle, kunde_id, abo_id)
values ('d4444444-4444-4444-8444-444444444444', 'aktiv', 'monat', now() + interval '9 days', 'stripe', 'cus_L3', 'sub_L3');
do $$ declare z record; n int; begin
  for n in 1..120 loop ${FORM('codex@example.invalid')} end loop;
  ${FORM('q4@example.invalid')}
  if not z.ausfuehren then raise exception 'FEHLER F2: 120 Formulare auf eine Adresse sperren eine andere Kundin'; end if;
end $$;`);
    pruefe('Q4-A: 120 Formulare auf eine Adresse sperren andere Kunden nicht', r2.ok, r2.info);
    const r3 = await fall('F3', `${ZEILE('sub_L4', 'cus_L4')}
do $$ declare z record; n int; t text := ''; begin
  for n in 1..5 loop
    ${FORM('codex@example.invalid')}
    t := t || case when z.ausfuehren then 'j' else 'n' end;
    if z.ausfuehren then perform public.abo_kuendigung_abschliessen(z.vorgang, 'fehlgeschlagen', null, false, null); end if;
  end loop;
  if t <> 'jjjnn' then raise exception 'FEHLER F3: Versuche nach Fehlschlag: %', t; end if;
end $$;`);
    pruefe('Q4-C: nach Fehlschlag erneut ausfuehrbar, hoechstens 3 Versuche je Abo und Tag', r3.ok, r3.info);
  }
  {
    // Q7 W11/W12: Widerruf vor dem DELETE sichern, je Abo genau ein Nachweis
    const r = await fall('W11', `${ZEILE('sub_M1', 'cus_M1')}
do $$ declare a bigint; b bigint; w public.abo_vorgaenge; begin
  a := public.abo_widerruf_eingang('c3333333-3333-4333-8333-333333333333', 'sub_M1', null);
  select * into w from public.abo_vorgaenge where id = a;
  if w.art <> 'widerruf' or w.stand <> 'eingegangen' or w.erstattet_cent is not null then raise exception 'FEHLER W11 Eingang'; end if;
  perform public.abo_kuendigung_abschliessen(a, 'ausgefuehrt', now(), true, 'x');
  if (select stand from public.abo_vorgaenge where id = a) <> 'eingegangen' then raise exception 'FEHLER W11 fremder Abschluss'; end if;
  perform public.abo_widerruf_abschliessen(a, now(), 2700, true);
  b := public.abo_widerruf_eingang('c3333333-3333-4333-8333-333333333333', 'sub_M1', null);
  select * into w from public.abo_vorgaenge where id = a;
  if b <> a or w.stand <> 'ausgefuehrt' or w.erstattet_cent <> 2700 or not w.mail_gesendet or w.wirksam_zum is null then raise exception 'FEHLER W11 Abschluss'; end if;
  perform public.abo_widerruf_abschliessen(a, now(), null, false);
  select * into w from public.abo_vorgaenge where id = a;
  if w.erstattet_cent <> 2700 or not w.mail_gesendet then raise exception 'FEHLER W11 zweiter Abschluss verschlechtert'; end if;
  if has_function_privilege('anon', 'public.abo_widerruf_eingang(uuid, text, integer)', 'execute')
    or has_function_privilege('authenticated', 'public.abo_widerruf_abschliessen(bigint, timestamptz, integer, boolean)', 'execute') then raise exception 'FEHLER W11 Rechte'; end if;
end $$;`);
    pruefe('Q7-W11: Widerruf gesichert, ein Nachweis je Abo, Abschluss, Rechte', r.ok, r.info);
  }
  {
    // Codex d1dc4bcf Befund 1: der Eingang wird vor der Zahlungssuche gespeichert; die Null kann danach nachkommen
    const r = await fall('R31', `${ZEILE('sub_R1', 'cus_R1')}
do $$ declare a bigint; begin
  a := public.abo_widerruf_eingang('c3333333-3333-4333-8333-333333333333', 'sub_R1', null);
  update public.abo_vorgaenge set erstellt_am = now() - interval '5 days' where id = a;
  if public.abo_widerruf_eingang('c3333333-3333-4333-8333-333333333333', 'sub_R1', 0) <> a then raise exception 'FEHLER R31: zweite Zeile'; end if;
  if (select erstattet_cent from public.abo_vorgaenge where id = a) is distinct from 0 then raise exception 'FEHLER R31: Null nicht nachgetragen'; end if;
  if (select erstellt_am from public.abo_vorgaenge where id = a) > now() - interval '4 days' then raise exception 'FEHLER R31: Eingang verschoben'; end if;
  perform public.abo_widerruf_abschliessen(a, now(), 2700, true);
  perform public.abo_widerruf_eingang('c3333333-3333-4333-8333-333333333333', 'sub_R1', 0);
  if (select erstattet_cent from public.abo_vorgaenge where id = a) <> 2700 then raise exception 'FEHLER R31: abgeschlossener Betrag ueberschrieben'; end if;
end $$;`);
    pruefe('R3-1: Widerruf-Eingang: Zeitpunkt bleibt, Null nachtragbar, Abgeschlossenes unveraendert', r.ok, r.info);
  }
  {
    // Codex d1dc4bcf Befund 2: Sperre je Auftrag zwischen Automatik und Handerstattung
    const r = await fall('R32', `${ZEILE('sub_R2', 'cus_R2')}
do $$ declare u uuid := 'c3333333-3333-4333-8333-333333333333'; begin
  perform public.abo_erstattung_vormerken(u, 'sub_R2', 'ch_R2', 1403);
  if not public.abo_erstattung_beanspruchen('sub_R2') then raise exception 'FEHLER R32: Automatik bekommt die Sperre nicht'; end if;
  if not public.abo_erstattung_beanspruchen('sub_R2') then raise exception 'FEHLER R32: zweiter Automatiklauf ausgesperrt (Idempotency-Key deckt ihn)'; end if;
  if public.abo_erstattung_von_hand('sub_R2') <> 'warten' then raise exception 'FEHLER R32: Handerstattung waehrend der Automatik'; end if;
  update public.abo_erstattungen set lauf_bis = now() - interval '1 second';
  if public.abo_erstattung_von_hand('sub_R2') <> 'hand' then raise exception 'FEHLER R32: nach Ablauf gesperrt'; end if;
  if public.abo_erstattung_von_hand('sub_R2') <> 'hand' then raise exception 'FEHLER R32: wiederholt'; end if;
  if public.abo_erstattung_beanspruchen('sub_R2') then raise exception 'FEHLER R32: Automatik trotz Hand'; end if;
  if (select count(*) from public.abo_erstattung_offen(u) o where o.stand = 'hand') <> 1 then raise exception 'FEHLER R32: Handauftrag unsichtbar'; end if;
  perform public.abo_erstattung_erledigt('sub_R2', 're_R2');
  if public.abo_erstattung_von_hand('sub_R2') <> 'erledigt' or public.abo_erstattung_beanspruchen('sub_R2') then raise exception 'FEHLER R32: erledigt'; end if;
  if public.abo_erstattung_von_hand('sub_Fehlt') <> 'unbekannt' or public.abo_erstattung_beanspruchen('sub_Fehlt') then raise exception 'FEHLER R32: unbekannt'; end if;
  perform public.abo_erstattung_vormerken(u, 'sub_R3', 'ch_R3', 10);
  perform public.abo_erstattung_pruefen('sub_R3', 're_R3');
  if (select e.stand || e.refund_id from public.abo_erstattungen e where e.abo_id = 'sub_R3') <> 'pruefenre_R3' or public.abo_erstattung_beanspruchen('sub_R3') then raise exception 'FEHLER R32: pruefen'; end if;
  if public.abo_erstattung_von_hand('sub_R3') <> 'pruefen' then raise exception 'FEHLER R32: pruefen von Hand'; end if;
  if has_function_privilege('anon', 'public.abo_erstattung_von_hand(text)', 'execute') or has_function_privilege('authenticated', 'public.abo_erstattung_beanspruchen(text)', 'execute')
    or has_function_privilege('authenticated', 'public.abo_erstattung_pruefen(text, text)', 'execute') or not has_function_privilege('service_role', 'public.abo_erstattung_beanspruchen(text)', 'execute') then raise exception 'FEHLER R32 Rechte'; end if;
end $$;`);
    pruefe('R3-2: Sperre je Auftrag: Automatik, warten, Hand, erledigt, pruefen, Rechte', r.ok, r.info);
  }
  {
    // Codex d1dc4bcf Befund 4: Handpruefungs-Antraege verdraengen die echte Kuendigung nicht, bleiben aber begrenzt
    const EIN = (tag) => `select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, ${tag}, 'x');`;
    const SPAET = "(now() + interval '400 days')::date";
    const r = await fall('R34', `${ZEILE('sub_R4', 'cus_R4')}
do $$ declare z record; n int; t text := ''; begin
  for n in 1..6 loop ${EIN(SPAET)}
    t := t || case when z.ausfuehren then 'j' else 'n' end;
    if z.ausfuehren then perform public.abo_kuendigung_abschliessen(z.vorgang, 'fehlgeschlagen', null, false, null); end if;
  end loop;
  if t <> 'jjjnnn' then raise exception 'FEHLER R34: Handpruefung nicht begrenzt (%)', t; end if;
  ${EIN("(now() + interval '2 days')::date")}
  if not z.ausfuehren then raise exception 'FEHLER R34: Kuendigung zu einem Tag vor dem Periodenende verdraengt'; end if;
  ${EIN('null')}
  if not z.ausfuehren then raise exception 'FEHLER R34: echte Kuendigung zum naechsten Termin verdraengt'; end if;
  ${EIN('null')}
  if z.ausfuehren then raise exception 'FEHLER R34: zweite gleiche in 24 Stunden'; end if;
  ${EIN(SPAET)}
  if (select count(*) from public.abo_vorgaenge where abo_id = 'sub_R4') <> 10 then raise exception 'FEHLER R34: Erklaerung verloren'; end if;
end $$;`);
    pruefe('R3-4: drei spaete Wuensche eines Fremden verdraengen die echte Kuendigung nicht und bleiben begrenzt', r.ok, r.info);
    const r2 = await fall('R34b', `${ZEILE('sub_R5', 'cus_R5')}
do $$ declare z record; begin
  insert into public.abo_vorgaenge (user_id, art, weg, abo_id, mail_gesendet, kuendigung_art, stand, freigegeben, formular_klasse)
  select null, 'kuendigung', 'formular', 'sub_X' || g, false, 'ordentlich', 'fehlgeschlagen', true, 'spaet' from generate_series(1, 100) g;
  ${EIN(SPAET)}
  if z.ausfuehren then raise exception 'FEHLER R34b: Gesamtbremse fuer spaete Wuensche fehlt'; end if;
  ${EIN('null')}
  if not z.ausfuehren then raise exception 'FEHLER R34b: 100 spaete Wuensche anderer Abos sperren alle echten Kuendigungen'; end if;
end $$;`);
    pruefe('R3-4: auch die Gesamtbremse je Stunde gilt je Klasse', r2.ok, r2.info);
    const r3 = await fall('R34c', `${ZEILE('sub_R6', 'cus_R6')}
do $$ declare z record; n int; begin
  for n in 1..3 loop ${EIN('null')} perform public.abo_kuendigung_abschliessen(z.vorgang, 'fehlgeschlagen', null, false, null); end loop;
  ${EIN('null')}
  if z.ausfuehren then raise exception 'FEHLER R34c: vierter Versuch sofort'; end if;
  update public.abo_vorgaenge set erstellt_am = erstellt_am - interval '61 minutes';
  ${EIN('null')}
  if not z.ausfuehren then raise exception 'FEHLER R34c: drei Fehlversuche (Stripe gestoert) sperren einen ganzen Tag'; end if;
end $$;`);
    pruefe('R3-4: drei Handpruefungen bei gestoertem Stripe sperren nur eine Stunde, nicht den Tag', r3.ok, r3.info);
  }
  {
    // P6: Ruecknahme genau einer Kuendigung ohne Anmeldung
    const H = (c) => `'${c.repeat(64)}'`;
    const EIN = `select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');`;
    const ANLEGEN = (h, ende = "now() + interval '20 days'") => `public.abo_ruecknahme_anlegen(${H(h)}, z.vorgang, extract(epoch from ${ende})::bigint, 1700, null)`;
    const r = await fall('P6a', `${ZEILE('sub_P1', 'cus_P1')}
do $$ declare z record; g record; begin
  ${EIN}
  if not ${ANLEGEN('a')} then raise exception 'FEHLER P6a: anlegen'; end if;
  if (select ablauf from public.abo_ruecknahmen) > now() + interval '14 days 1 second' then raise exception 'FEHLER P6a: laenger als 14 Tage'; end if;
  if not public.abo_kuendigung_abschliessen(z.vorgang, 'ausgefuehrt', now() + interval '20 days', true, null, public.abo_lauf_nehmen(z.abo_id, 'kuendigung')) then raise exception 'FEHLER P6: ausgefuehrt'; end if;
  delete from public.abo_laeufe;
  if (select x.grund from public.abo_ruecknahme_greifen(${H('b')}) x) <> 'ungueltig' then raise exception 'FEHLER P6a: fremder Hash'; end if;
  select * into g from public.abo_ruecknahme_greifen(${H('a')});
  if g.grund <> 'ok' or g.vorgang <> z.vorgang or g.abo_id <> 'sub_P1' or g.gesetzt <> 1700 then raise exception 'FEHLER P6a: greifen %', g; end if;
  if (select x.grund from public.abo_ruecknahme_greifen(${H('a')}) x) <> 'laeuft' then raise exception 'FEHLER P6a: gleichzeitig'; end if;
  if public.abo_ruecknahme_abschliessen(${H('a')}, gen_random_uuid()) <> 'abgelaufen' then raise exception 'FEHLER P6a: fremde Laufkennung'; end if;
  if public.abo_ruecknahme_abschliessen(${H('a')}, g.lauf) <> 'fertig' or public.abo_ruecknahme_abschliessen(${H('a')}, g.lauf) <> 'schon_fertig' then raise exception 'FEHLER P6a: abschliessen'; end if;
  if (select v.stand from public.abo_vorgaenge v where v.id = z.vorgang) <> 'zurueckgenommen' then raise exception 'FEHLER P6a: stand'; end if;
  if (select x.grund from public.abo_ruecknahme_greifen(${H('a')}) x) <> 'benutzt' then raise exception 'FEHLER P6a: einmalig'; end if;
  ${EIN}
  if z.ausfuehren then raise exception 'FEHLER P6a: nach der Ruecknahme sofort wieder automatisch kuendbar (Pingpong)'; end if;
  if has_table_privilege('anon', 'public.abo_ruecknahmen', 'select') or has_table_privilege('authenticated', 'public.abo_ruecknahmen', 'select')
    or has_function_privilege('anon', 'public.abo_ruecknahme_greifen(text)', 'execute') or has_function_privilege('authenticated', 'public.abo_ruecknahme_abschliessen(text, uuid)', 'execute')
    or has_function_privilege('anon', 'public.abo_ruecknahme_anlegen(text, bigint, bigint, bigint, bigint)', 'execute')
    or has_table_privilege('anon', 'public.abo_laeufe', 'select') or has_table_privilege('authenticated', 'public.abo_laeufe', 'select')
    or exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated']) b where p.proname in ('abo_lauf_nehmen', 'abo_lauf_gilt', 'abo_lauf_freigeben',
      'abo_vorgang_pruefen', 'abo_ruecknahme_pruefen', 'abo_ruecknahme_grund', 'abo_kuendigung_abschliessen') and has_function_privilege(b, p.oid, 'execute'))
    or not has_function_privilege('service_role', 'public.abo_ruecknahme_greifen(text)', 'execute') then raise exception 'FEHLER P6a: Rechte'; end if;
end $$;`);
    pruefe('P6: Ruecknahme einmalig, begrenzt, nur Service-Rolle, kein Pingpong', r.ok, r.info);
    const r2 = await fall('P6b', `${ZEILE('sub_P2', 'cus_P2')}
do $$ declare z record; n bigint; begin
  ${EIN}
  perform ${ANLEGEN('c')};
  if not public.abo_kuendigung_abschliessen(z.vorgang, 'ausgefuehrt', now() + interval '20 days', true, null, public.abo_lauf_nehmen(z.abo_id, 'kuendigung')) then raise exception 'FEHLER P6: ausgefuehrt'; end if;
  delete from public.abo_laeufe;
  perform public.abo_ruecknahme_greifen(${H('c')});
  n := public.abo_kuendigung_eingang('c3333333-3333-4333-8333-333333333333', 'angemeldet', 'sub_P2', 'ordentlich', null, null, null, null, false, 'x');
  if public.abo_ruecknahme_abschliessen(${H('c')}, (select lauf from public.abo_laeufe)) <> 'konflikt' then raise exception 'FEHLER P6b: spaetere Erklaerung uebergangen'; end if;
  if (select v.stand from public.abo_vorgaenge v where v.id = z.vorgang) <> 'ausgefuehrt' then raise exception 'FEHLER P6b: trotzdem zurueckgenommen'; end if;
  delete from public.abo_laeufe;
  if (select x.grund from public.abo_ruecknahme_greifen(${H('c')}) x) <> 'neuer' then raise exception 'FEHLER P6b: spaetere angemeldete Kuendigung'; end if;
  delete from public.abo_vorgaenge where id = n;
  update public.abo_ruecknahmen set ablauf = now() - interval '1 second';
  if (select x.grund from public.abo_ruecknahme_greifen(${H('c')}) x) <> 'ungueltig' then raise exception 'FEHLER P6b: abgelaufen'; end if;
  update public.abo_ruecknahmen set ende = extract(epoch from now())::bigint - 1;
  if (select x.grund from public.abo_ruecknahme_greifen(${H('c')}) x) <> 'zu_spaet' then raise exception 'FEHLER P6b: nach Periodenende'; end if;
  if ${ANLEGEN('d', "now() - interval '1 day'")} then raise exception 'FEHLER P6b: Ende schon vorbei'; end if;
  z.vorgang := public.abo_kuendigung_eingang('c3333333-3333-4333-8333-333333333333', 'angemeldet', 'sub_P2', 'ordentlich', null, null, null, null, false, 'x');
  if ${ANLEGEN('e')} then raise exception 'FEHLER P6b: Link fuer eine angemeldete Kuendigung'; end if;
end $$;`);
    pruefe('P6: nie eine spaetere oder angemeldete Kuendigung, Ablauf, Periodenende', r2.ok, r2.info);
    const weg = await fall('P6c', `${lies('supabase/abo-codex334-zurueck.sql')}
do $$ begin
  if to_regclass('public.abo_ruecknahmen') is not null or exists (select 1 from pg_proc where proname ~ '^abo_(ruecknahme_|lauf_|vorgang_pruefen)') or to_regclass('public.abo_laeufe') is not null then raise exception 'FEHLER P6c: Rueckweg laesst Reste'; end if;
end $$;`);
    pruefe('P6: Rueckweg entfernt Tabelle und Funktionen der Ruecknahme', weg.ok, weg.info);
    pruefe('P6: Schema legt die Ruecknahme an', /create table if not exists public\.abo_ruecknahmen/.test(lies('supabase/abo-codex334-schema.sql')));
  }
  {
    // Codex d1dc4bcf Befund 3 und Verdacht: Rueckweg sichert jeden Bezug und sperrt vor dem Kopieren gegen Schreiben
    const zur = lies('supabase/abo-codex334-zurueck.sql');
    const r = await fall('R33', `${ZEILE('sub_R7', 'cus_R7')}
do $$ declare r text; begin
  ${BUCHE('evt_r7', 'charge.dispute.created', 'now()', 'sub_R7', 'cus_R7', 'strittig', 'now()', `'{"streit_id":"dp_R7","rechnung_id":"in_R7"}'`)}
  if r <> 'neu' then raise exception 'FEHLER R33 Aufbau %', r; end if;
end $$;
create temp table soll on commit drop as select e.id, e.bezug from public.stripe_ereignisse e where e.bezug is not null;
${zur}
do $$ begin
  if not exists (select 1 from soll) then raise exception 'FEHLER R33 Aufbau leer'; end if;
  if exists (select s.id, s.bezug from soll s except select k.zeile ->> 'id', k.zeile -> 'bezug' from public.abo_rueckweg_sicherung k where k.tabelle = 'stripe_ereignisse.bezug') then
    raise exception 'FEHLER R33: Bezug eines verarbeiteten Ereignisses verloren'; end if;
end $$;`);
    pruefe('R3-3: Rueckweg sichert ALLE Bezuege (auch verarbeitete Ereignisse)', r.ok, r.info);
    const kopf = zur.slice(0, zur.indexOf('create table'));
    const sperre = await fall('R33s', `create table public.abo_rueckweg_sicherung (id bigserial primary key, tabelle text not null, zeile jsonb not null, gesichert_am timestamptz not null default now());
create table public.r33_gesehen (n int);
create function public.r33_wache() returns trigger language plpgsql as $f$ begin
  insert into public.r33_gesehen select count(distinct l.relation) from pg_locks l where l.mode = 'AccessExclusiveLock' and l.granted and l.relation in
    ('public.abo_erstattungen'::regclass, 'public.abo_zahlungen'::regclass, 'public.abo_streite'::regclass, 'public.stripe_ereignisse'::regclass, 'public.abos'::regclass, 'public.abo_vorgaenge'::regclass);
  return new; end $f$;
create trigger r33 before insert on public.abo_rueckweg_sicherung for each row execute function public.r33_wache();
${ZEILE('sub_R8', 'cus_R8')}
select public.abo_erstattung_vormerken('c3333333-3333-4333-8333-333333333333', 'sub_R8', 'ch_R8', 1234);
${zur}
do $$ begin
  if not exists (select 1 from public.r33_gesehen) or (select min(n) from public.r33_gesehen) <> 6 then
    raise exception 'FEHLER R33s: beim Kopieren gesperrt: % von 6 Tabellen', (select min(n) from public.r33_gesehen); end if;
end $$;`);
    pruefe('R3-Verdacht: Rueckweg haelt beim Kopieren alle sechs Tabellen gesperrt (kein paralleles Schreiben)', sperre.ok, sperre.info);
    const block = (zur.match(/do \$\$[\s\S]*?\$\$;/g) || []).find((b) => /lock table/i.test(b)) || '';
    pruefe('R3-Verdacht: Sperren, Kopieren und Loeschen stehen in EINER Anweisung (gilt auch ohne umschliessende Transaktion)',
      /lock table/i.test(block) && /insert into public\.abo_rueckweg_sicherung/i.test(block) && /drop table/i.test(block) && /drop column if exists bezug/i.test(block)
      && !/^(drop table|alter table public\.stripe_ereignisse)/im.test(zur.replace(block, '')));
    // Befund 5: Anleitung nennt die passende Serverfassung aller drei Functions
    const anl = lies('supabase/ANLEITUNG.md');
    for (const [name, text] of [['Kopf der Datei', kopf], ['ANLEITUNG.md', anl.slice(anl.indexOf('5b. **'), anl.indexOf('6. **Bereitstellen:** `npx supabase functions deploy abo-beenden'))]]) {
      pruefe(`R3-5: ${name} nennt fuer den Rueckweg Commit, Webhook, Kasse und den Rueckweg-Modus von abo-beenden (8eb2bf68 Befund 5)`, /8aa982dfdf8c4ffb88f53189b79594255e5493f9/.test(text)
        && ['stripe-webhook', 'abo-kasse'].every((x) => text.includes(`functions deploy ${x}`)) && text.includes('secrets set ABO_RUECKWEG=1') && !text.includes('functions deploy abo-beenden'));
    }
    pruefe('R3-2: ANLEITUNG verlangt vor jeder Handerstattung die Sperre und nennt das Restfenster', /abo_erstattung_von_hand\('<abo_id>'\)/.test(anl) && /Restfenster/.test(anl));
  }
  {
    // Rueckweg: offene Erstattung (Geld des Kunden) wird vor dem Loeschen dauerhaft gesichert
    let zurueck = '';
    try { zurueck = lies('supabase/abo-codex334-zurueck.sql'); } catch (e) { /* unten rot */ }
    const r = await fall('Rueckweg', `${ZEILE('sub_Z1', 'cus_Z1')}
select public.abo_erstattung_vormerken('c3333333-3333-4333-8333-333333333333', 'sub_Z1', 'ch_Z1', 1234);
${zurueck}
do $$ begin
  if to_regclass('public.abo_erstattungen') is not null then raise exception 'FEHLER Rueckweg: abo_erstattungen noch da'; end if;
  if to_regclass('public.abo_rueckweg_sicherung') is null
    or not exists (select 1 from public.abo_rueckweg_sicherung where tabelle = 'abo_erstattungen' and zeile ->> 'charge_id' = 'ch_Z1'
                   and (zeile ->> 'betrag_cent')::int = 1234 and zeile ->> 'stand' = 'offen') then
    raise exception 'FEHLER Rueckweg: offene Erstattung vor dem Loeschen nicht gesichert'; end if;
end $$;`);
    pruefe('Rueckweg: offene Erstattungen (Geldauftraege) werden vor dem Loeschen in abo_rueckweg_sicherung gesichert', r.ok, r.info);
  }
  {
    // Die bisherigen RLS-Tests laufen auch MIT der Folge-Datei (Kaper-Fall, Erstattung, Rueckbuchung, Links)
    const a = await lauf(db, lies('supabase/abo-rls-test.sql'));
    const b = await lauf(db, lies('supabase/abo-beenden-rls-test.sql'));
    pruefe('mit abo-codex334-schema.sql: abo-rls-test.sql und abo-beenden-rls-test.sql weiter erfolgreich',
      !a.fehler && a.letzte.includes('Abo-RLS-Test erfolgreich') && !b.fehler && b.letzte.includes('Abo-Beenden-RLS-Test erfolgreich'),
      a.fehler || b.fehler || a.letzte + ' / ' + b.letzte);
  }
  {
    // Rueckweg: zurueck-Datei, dann abo-schema.sql und abo-beenden-schema.sql erneut -> alter Stand, alte Tests gruen;
    // danach laesst sich die Folge-Datei wieder einspielen
    const z = await lauf(db, lies('supabase/abo-codex334-zurueck.sql'));
    const s1 = await lauf(db, lies('supabase/abo-schema.sql'));
    const s2 = await lauf(db, lies('supabase/abo-beenden-schema.sql'));
    const weg = await lauf(db, "select to_regclass('public.abo_kassen') is null and to_regclass('public.abo_erstattungen') is null"
      + " and to_regprocedure('public.abo_formular_eingang(text, text, text, text, date, text)') is null"
      + " and not exists (select 1 from information_schema.columns where table_name = 'abos' and column_name in ('offene_streite', 'zahlung_zurueck_am', 'letzte_zahlung_am'))"
      + " and position('offene_streite' in pg_get_functiondef('public.abo_wende_an(uuid, text, timestamptz, text, text, timestamptz, text)'::regprocedure)) = 0 as ok;");
    const t1 = await lauf(db, lies('supabase/abo-rls-test.sql'));
    const t2 = await lauf(db, lies('supabase/abo-beenden-rls-test.sql'));
    const neu = await lauf(db, lies('supabase/abo-codex334-schema.sql'));
    pruefe('Rueckweg codex334: zurueck + abo-schema + abo-beenden erneut -> neue Teile weg, alte Funktionen zurueck, alte Tests gruen, erneut einspielbar',
      !z.fehler && !s1.fehler && !s2.fehler && weg.letzte === '{"ok":true}' && !t1.fehler && t1.letzte.includes('erfolgreich')
      && !t2.fehler && t2.letzte.includes('erfolgreich') && !neu.fehler,
      z.fehler || s1.fehler || s2.fehler || weg.fehler || weg.letzte || t1.fehler || t2.fehler || neu.fehler);
  }
}

{
  // Die RLS-Tests rollen zurueck: Danach liegen keine Testzeilen in der Datenbank
  const r = await lauf(db, 'select (select count(*) from public.abos) as abos, (select count(*) from auth.users) as nutzer;');
  pruefe('nach den Tests keine Testzeilen uebrig (alles zurueckgerollt)', !r.fehler && r.letzte === '{"abos":0,"nutzer":0}', r.fehler || r.letzte);
}

{
  // Q4: die Datei als EIN Aufruf ist eine Transaktion (so fuehrt der SQL Editor sie aus): Fehler am Ende -> nichts bleibt
  const z0 = await lauf(db, lies('supabase/abo-codex334-zurueck.sql') + lies('supabase/abo-schema.sql') + lies('supabase/abo-beenden-schema.sql'));
  const kaputt = await lauf(db, lies('supabase/abo-codex334-schema.sql') + '\nselect 1 / 0;');
  const rest = await lauf(db, "select to_regclass('public.abo_zahlungen') is null and not exists (select 1 from information_schema.columns where table_name = 'abos' and column_name = 'zahlung_zurueck_am') as ok;");
  const heil = await lauf(db, lies('supabase/abo-codex334-schema.sql'));
  pruefe('Q4: ein Fehler mitten in der Datei laesst nichts zurueck (ein Aufruf = eine Transaktion)',
    !z0.fehler && /division/.test(String(kaputt.fehler)) && rest.letzte === '{"ok":true}' && !heil.fehler, z0.fehler || kaputt.fehler || rest.letzte || heil.fehler);
  // Kaltreview #334 Punkt 7: Rueckweg fuer Kuendigen und Widerrufen. 312k zuerst, dann abo-beenden; danach ist alles weg,
  // die Abo-Tabellen bleiben, und ein erneutes Einspielen klappt wieder (Hin- und Rueckweg mehrfach gehbar).
  const z1 = await lauf(db, lies('supabase/abo-kuendigung-312k-zurueck.sql'));
  const z2 = await lauf(db, lies('supabase/abo-beenden-zurueck.sql'));
  const weg = await lauf(db, "select to_regclass('public.abo_vorgaenge') is null and to_regclass('public.abo_kuendigungs_links') is null"
    + " and to_regprocedure('public.abo_link_anlegen(text, text, timestamptz)') is null and to_regclass('public.abos') is not null as ok;");
  const neu1 = await lauf(db, lies('supabase/abo-beenden-schema.sql'));
  const neu2 = await lauf(db, lies('supabase/abo-kuendigung-312k-schema.sql'));
  const test = await lauf(db, lies('supabase/abo-beenden-rls-test.sql'));
  pruefe('Rueckweg abo-beenden: 312k-zurueck und beenden-zurueck laufen, Tabellen und Funktionen weg, abos bleibt, Neu-Einspielen + RLS-Test gruen',
    !z1.fehler && !z2.fehler && weg.letzte === '{"ok":true}' && !neu1.fehler && !neu2.fehler && !test.fehler,
    z1.fehler || z2.fehler || weg.letzte || neu1.fehler || neu2.fehler || test.fehler);
}

// Codex 8eb2bf68: Laeufe desselben Abos gegen die echte SQL (eigene Datenbank)
const { laufTests } = await import('./server-abo-lauf.mjs');
await laufTests((n, gut, info) => pruefe(n, gut, info === undefined ? undefined : JSON.stringify(info).slice(0, 1500)), PGlite);

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
