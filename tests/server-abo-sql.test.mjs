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
  perform public.abo_kuendigung_abschliessen(v, 'ausgefuehrt', now() + interval '20 days', true, 'Erklaerung endgueltig');
  if not exists (select 1 from public.abo_vorgaenge where id = v and stand = 'ausgefuehrt' and mail_gesendet and erklaerung = 'Erklaerung endgueltig') then
    raise exception 'FEHLER: Kuendigung nicht abgeschlossen'; end if;
  select * into z from public.abo_formular_eingang('codex@example.invalid', 'Erika Probe', 'ordentlich', null, null, 'Formular-Erklaerung');
  if z.user_id <> 'c3333333-3333-4333-8333-333333333333' or z.vorgang is null then raise exception 'FEHLER: Formular findet das Konto nicht (%)', row_to_json(z); end if;
  select * into z from public.abo_formular_eingang('niemand@example.invalid', null, 'ordentlich', null, null, 'Formular-Erklaerung');
  if z.user_id is not null or z.vorgang is null then raise exception 'FEHLER: Formular ohne Konto nicht gespeichert (%)', row_to_json(z); end if;
  for n in 1..3 loop perform public.abo_formular_eingang('flut@example.invalid', null, 'ordentlich', null, null, 'x'); end loop;
  select * into z from public.abo_formular_eingang('flut@example.invalid', null, 'ordentlich', null, null, 'x');
  if z.vorgang is not null then raise exception 'FEHLER: Formular ohne Bremse (4. Eingang in einer Stunde gespeichert)'; end if;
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
    pruefe('Bausteine: Kasse merken, Erstattung vormerken, Kuendigung vor Stripe sichern, Formular mit Bremse; Nutzer kommen an nichts davon',
      r.ok, r.info);
  }
  // -------------------------------------------------------------------------
  // Codex-Pruefung #351 (02.12.2026, T-063, Zweig so/R35-abo-codex-runde2): Punkte 4, 6, Periodenentzug, Drossel, Rueckweg
  // -------------------------------------------------------------------------
  const BUCHE = (id, typ, zeit, abo, kunde, status, bis, bezug) =>
    `r := public.abo_stripe_buchen('${id}', '${typ}', ${zeit}, '${kunde}', '${abo}', null, '${status}', ${bis}, null, ${bezug});`;
  {
    // Punkt 4: vor der Migration erstattet (altes Schema, Ergebnis wie damals), danach hat ein subscription.updated
    // Premium schon wieder freigeschaltet. Die Migration muss den Erstattungs-Zustand aus stripe_ereignisse herstellen.
    const r = await fall('P4', `${ZEILE('sub_BF1', 'cus_BF1')}
insert into public.stripe_ereignisse (id, typ, erstellt, kunde_id, abo_id, status, gueltig_bis, user_id, ergebnis) values
  ('evt_bf1', 'invoice.paid', now() - interval '10 days', 'cus_BF1', 'sub_BF1', 'aktiv', now() + interval '20 days', 'c3333333-3333-4333-8333-333333333333', 'neu'),
  ('evt_bf2', 'charge.refunded', now() - interval '5 days', 'cus_BF1', null, 'abgelaufen', now() - interval '5 days', 'c3333333-3333-4333-8333-333333333333', 'neu'),
  ('evt_bf3', 'customer.subscription.updated', now() - interval '4 days', 'cus_BF1', 'sub_BF1', 'gekuendigt', now() + interval '20 days', 'c3333333-3333-4333-8333-333333333333', 'neu');
update public.abos set zahlung_zurueck_am = null where user_id = 'c3333333-3333-4333-8333-333333333333';
${folge || ''}
${folge || ''}
do $$ declare r text; a public.abos; begin
  select * into a from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333';
  if a.zahlung_zurueck_am is null or ${PREM} then raise exception 'FEHLER P4: Erstattung vor der Migration nicht nachgetragen (%, %)', a.zahlung_zurueck_am, a.status; end if;
  r := public.abo_stripe_ereignis('evt_bf4', 'customer.subscription.updated', now(), 'cus_BF1', 'sub_BF1', null, 'aktiv', now() + interval '20 days', 'monat');
  if ${PREM} then raise exception 'FEHLER P4: nach der Migration schaltet subscription.updated Premium wieder frei (%)', r; end if;
end $$;`);
    pruefe('Punkt 4: vor der Migration erstattetes Abo bekommt den Erstattungs-Zustand (Backfill, zweimal eingespielt), updated gibt kein Premium',
      r.ok, r.info);
  }
  {
    const r = await fall('P4b', `${ZEILE('sub_BF2', 'cus_BF2')}
insert into public.stripe_ereignisse (id, typ, erstellt, kunde_id, abo_id, status, gueltig_bis, user_id, ergebnis) values
  ('evt_bf5', 'charge.refunded', now() - interval '40 days', 'cus_BF2', 'sub_BF2', 'abgelaufen', now() - interval '40 days', 'c3333333-3333-4333-8333-333333333333', 'neu'),
  ('evt_bf6', 'invoice.paid', now() - interval '10 days', 'cus_BF2', 'sub_BF2', 'aktiv', now() + interval '20 days', 'c3333333-3333-4333-8333-333333333333', 'neu');
${folge || ''}
do $$ begin
  if (select zahlung_zurueck_am from public.abos where user_id = 'c3333333-3333-4333-8333-333333333333') is not null or not ${PREM} then
    raise exception 'FEHLER P4b: Erstattung, nach der schon wieder bezahlt wurde, sperrt das Abo'; end if;
end $$;`);
    pruefe('Punkt 4: Backfill sperrt NICHT, wenn nach der alten Erstattung wieder bezahlt wurde', r.ok, r.info);
  }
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
    // Drossel: Formular und Link teilen sich ein Budget je Adresse (3 je Stunde), dazu eine Gesamtgrenze je Stunde
    const r = await fall('Drossel', `${ZEILE('sub_Q1', 'cus_Q1')}
do $$ declare z record; begin
  perform public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
  perform public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
  if not public.abo_link_anlegen('codex@example.invalid', repeat('c', 64), now() + interval '1 hour') then
    raise exception 'FEHLER Drossel: dritter Versand (Link) schon gesperrt'; end if;
  select * into z from public.abo_formular_eingang('codex@example.invalid', null, 'ordentlich', null, null, 'x');
  if z.vorgang is not null then raise exception 'FEHLER Drossel: Formular und Link haben getrennte Budgets (4. Versand gespeichert)'; end if;
  if public.abo_link_anlegen('codex@example.invalid', repeat('d', 64), now() + interval '1 hour') then
    raise exception 'FEHLER Drossel: Link nach 3 Formular-/Link-Versanden noch moeglich'; end if;
  insert into public.abo_versand (adresse, weg) select 'flut' || g || '@example.invalid', 'formular' from generate_series(1, 300) g;
  select * into z from public.abo_formular_eingang('frisch@example.invalid', null, 'ordentlich', null, null, 'x');
  if z.vorgang is not null then raise exception 'FEHLER Drossel: keine Gesamtgrenze je Stunde (wechselnde Fantasieadressen)'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
do $$ begin
  perform 1 from public.abo_versand;
  raise exception 'FEHLER: Nutzer liest abo_versand';
exception when insufficient_privilege then null; end $$;
reset role;`);
    pruefe('Drossel: gemeinsames Versandbudget fuer Formular und Link (3 je Adresse und Stunde) plus Gesamtgrenze je Stunde', r.ok, r.info);
  }
  // -------------------------------------------------------------------------
  // Codex-Proben an #354 (02.12.2026, Kopf 7d20af8e, Vault "Codex-Pruefung Abo 354"): je Punkt der Ausloeser, erst rot
  // -------------------------------------------------------------------------
  const K3 = 'c3333333-3333-4333-8333-333333333333';
  const EREIGNIS = (id, typ, zeit, abo, kunde, status, bis, ergebnis = 'neu') =>
    `insert into public.stripe_ereignisse (id, typ, erstellt, kunde_id, abo_id, status, gueltig_bis, user_id, ergebnis) values
  ('${id}', '${typ}', ${zeit}, '${kunde}', ${abo ? `'${abo}'` : 'null'}, '${status}', ${bis}, '${K3}', '${ergebnis}');`;
  const BEZ = (rechnung, ende) => `jsonb_build_object('rechnung_id', '${rechnung}', 'periode_ende', ${ende})`;
  {
    const r = await fall('C1a', `${ZEILE('sub_M1', 'cus_M1')}
do $$ declare r text; begin
  ${BUCHE('evt_m1a', 'invoice.paid', "now() - interval '20 minutes'", 'sub_M1', 'cus_M1', 'aktiv', "now() - interval '2 minutes'", `'{"rechnung_id":"in_MAlt"}'`)}
  ${BUCHE('evt_m1b', 'invoice.paid', "now() - interval '10 seconds'", 'sub_M1', 'cus_M1', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_MNeu"}'`)}
  ${BUCHE('evt_m1c', 'charge.refunded', 'now()', 'sub_M1', 'cus_M1', 'abgelaufen', 'now()', BEZ('in_MAlt', "now() - interval '2 minutes'"))}
  if r <> 'vorperiode' or not ${PREM} then raise exception 'FEHLER C1a Aufbau (%)', r; end if;
end $$;
${folge}
do $$ begin
  if not ${PREM} then raise exception 'FEHLER C1a: Datei erneut eingespielt sperrt den bezahlten Folgemonat'; end if;
  if exists (select 1 from public.abo_zahlungen where rechnung_id = 'altbestand:sub_M1') then raise exception 'FEHLER C1a: kuenstliche Zahlung fuer ein Abo mit echten Rechnungen'; end if;
end $$;`);
    pruefe('#354-1: Datei erneut eingespielt: Vorperioden-Erstattung sperrt den bezahlten Folgemonat nicht, keine kuenstliche Zahlung', r.ok, r.info);
  }
  {
    const r = await fall('C1b', `${ZEILE('sub_M2', 'cus_M2')}
${EREIGNIS('evt_m2a', 'invoice.paid', "now() - interval '20 minutes'", 'sub_M2', 'cus_M2', 'aktiv', "now() + interval '20 days'")}
${folge}
do $$ declare r text; begin
  ${BUCHE('evt_m2b', 'charge.refunded', 'now()', 'sub_M2', 'cus_M2', 'abgelaufen', 'now()', BEZ('in_MZwei', "now() + interval '20 days'"))}
  if ${PREM} then raise exception 'FEHLER C1b: Erstattung laesst Premium'; end if;
  if exists (select 1 from public.abo_zahlungen where rechnung_id = 'altbestand:sub_M2' and zurueck_am is null) then
    raise exception 'FEHLER C1b: kuenstliche altbestand-Zahlung ueberlebt die echte Erstattung derselben Periode'; end if;
  ${BUCHE('evt_m2c', 'charge.refunded', "now() + interval '1 second'", 'sub_M2', 'cus_M2', 'abgelaufen', 'now()', BEZ('in_MEins', "now() + interval '10 days'"))}
  if r = 'vorperiode' then raise exception 'FEHLER C1b: alles erstattet, trotzdem vorperiode'; end if;
end $$;`);
    pruefe('#354-1: die echte Erstattung derselben Periode nimmt auch die altbestand-Zahlung zurueck', r.ok, r.info);
  }
  {
    const r = await fall('C2', `do $$ declare r text; z text; begin
  ${BUCHE('evt_w1', 'customer.subscription.created', "now() - interval '1000 seconds'", 'sub_W1', 'cus_W1', 'aktiv', "now() + interval '20 days'", 'null')}
  ${BUCHE('evt_w2', 'charge.dispute.created', "now() - interval '60 seconds'", 'sub_W1', 'cus_W1', 'strittig', 'now()', `'{"streit_id":"dp_WA"}'`)}
  ${BUCHE('evt_w3', 'charge.dispute.created', "now() - interval '50 seconds'", 'sub_W1', 'cus_W1', 'strittig', 'now()', `'{"streit_id":"dp_WB"}'`)}
  ${BUCHE('evt_w4', 'charge.dispute.closed', "now() - interval '40 seconds'", 'sub_W1', 'cus_W1', 'wiederherstellen', 'now()', `'{"streit_id":"dp_WA"}'`)}
  if r <> 'wartet' then raise exception 'FEHLER C2 Aufbau %', r; end if;
  r := public.abo_stripe_buchen('evt_w5', 'checkout.session.completed', now() - interval '1100 seconds', 'cus_W1', 'sub_W1', '${K3}', 'aktiv', now() + interval '1 day', null, null);
  if ${PREM} then raise exception 'FEHLER C2: Premium frei trotz offenem Streit dp_WB'; end if;
  select string_agg(streit_id || '=' || stand, ',' order by streit_id) into z from public.abo_streite where user_id = '${K3}';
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
      case n when 1 then '${K3}'::uuid else 'd4444444-4444-4444-8444-444444444444'::uuid end, 'aktiv', now() + interval '1 day', null);
  end loop;
  if ${PREM} or public.ist_premium_von('d4444444-4444-4444-8444-444444444444') then
    raise exception 'FEHLER C2b: zwei Streite ohne ID teilen sich einen Schluessel, ein Konto bleibt frei'; end if;
end $$;`);
    pruefe('#354-2: wartende Streite ohne ID zweier Konten teilen sich keinen Schluessel', r.ok, r.info);
  }
  {
    const r = await fall('C3', `${ZEILE('sub_E1', 'cus_E1')}
update public.abos set status = 'abgelaufen' where user_id = '${K3}';
${EREIGNIS('evt_e1a', 'invoice.paid', "now() - interval '2000 seconds'", 'sub_E1', 'cus_E1', 'aktiv', "now() + interval '20 days'")}
${EREIGNIS('evt_e1b', 'charge.refunded', "now() - interval '1000 seconds'", 'sub_E1', 'cus_E1', 'abgelaufen', "now() - interval '1000 seconds'")}
${folge}
do $$ declare r text; begin
  ${BUCHE('evt_e1c', 'invoice.paid', 'now()', 'sub_E1', 'cus_E1', 'aktiv', "now() + interval '20 days'", `'{"rechnung_id":"in_EAlt"}'`)}
  if ${PREM} or r <> 'zurueckgezahlt' then raise exception 'FEHLER C3: erstattete Rechnung mit neuer Event-ID schaltet frei (%)', r; end if;
  ${BUCHE('evt_e1d', 'invoice.paid', "now() + interval '1 second'", 'sub_E1', 'cus_E1', 'aktiv', "now() + interval '20 days'", "jsonb_build_object('rechnung_id', 'in_EAlt2', 'bezahlt_am', now() - interval '2000 seconds')")}
  if ${PREM} then raise exception 'FEHLER C3: vor der Erstattung bezahlte Rechnung schaltet frei (%)', r; end if;
  ${BUCHE('evt_e1e', 'invoice.paid', "now() + interval '2 seconds'", 'sub_E1', 'cus_E1', 'aktiv', "now() + interval '50 days'", "jsonb_build_object('rechnung_id', 'in_ENeu', 'bezahlt_am', now() + interval '2 seconds')")}
  if not ${PREM} then raise exception 'FEHLER C3: echte neue Zahlung nach der Erstattung schaltet nicht frei (%)', r; end if;
end $$;`);
    pruefe('#354-3: alte erstattete Rechnung mit neuer Event-ID schaltet nicht frei, eine echte neue Zahlung schon', r.ok, r.info);
  }
  {
    const STRITTIG = (abo, kunde) => `${ZEILE(abo, kunde)}
update public.abos set status = 'strittig', status_vor_streit = 'aktiv', gueltig_bis_vor_streit = now() + interval '20 days' where user_id = '${K3}';`;
    const r = await fall('C4', `${STRITTIG('sub_S1', 'cus_S1')}
${folge}
do $$ declare r text; begin
  ${BUCHE('evt_s1a', 'charge.dispute.closed', 'now()', 'sub_S1', 'cus_S1', 'wiederherstellen', 'now()', `'{"streit_id":"dp_SB"}'`)}
  if ${PREM} then raise exception 'FEHLER C4: B gewonnen vor B eroeffnet gibt den migrierten Streit A frei (%)', r; end if;
end $$;`);
    pruefe('#354-4: migrierter Streit A bleibt offen, wenn B gewonnen vor B eroeffnet ankommt', r.ok, r.info);
    const r2 = await fall('C4b', `${STRITTIG('sub_S2', 'cus_S2')}
${EREIGNIS('evt_s2a', 'charge.dispute.created', "now() - interval '5 days'", 'sub_S2', 'cus_S2', 'strittig', 'now()')}
${EREIGNIS('evt_s2b', 'charge.dispute.created', "now() - interval '3 days'", 'sub_S2', 'cus_S2', 'strittig', 'now()')}
${folge}
${folge}
do $$ declare r text; begin
  if (select count(*) from public.abo_streite where user_id = '${K3}' and stand = 'offen') <> 2 then raise exception 'FEHLER C4b: zwei alte Streite, aber nicht zwei offene Zeilen'; end if;
  ${BUCHE('evt_s2c', 'charge.dispute.closed', 'now()', 'sub_S2', 'cus_S2', 'wiederherstellen', 'now()', "jsonb_build_object('streit_id', 'dp_S2A', 'streit_beginn', now() - interval '5 days' - interval '2 seconds')")}
  if ${PREM} then raise exception 'FEHLER C4b: erster gewonnen, zweiter alter Streit offen, trotzdem Premium'; end if;
  ${BUCHE('evt_s2d', 'charge.dispute.closed', "now() + interval '1 second'", 'sub_S2', 'cus_S2', 'wiederherstellen', 'now()', "jsonb_build_object('streit_id', 'dp_S2B', 'streit_beginn', now() - interval '3 days')")}
  if not ${PREM} then raise exception 'FEHLER C4b: beide alten Streite gewonnen, Premium kommt nicht zurueck (%)', r; end if;
end $$;
${folge}
do $$ begin
  if not ${PREM} or exists (select 1 from public.abo_streite where user_id = '${K3}' and stand = 'offen') then raise exception 'FEHLER C4b: erneutes Einspielen oeffnet alte Streite wieder'; end if;
end $$;`);
    pruefe('#354-4: zwei migrierte Streite werden einzeln gefuehrt und ueber ihren Beginn zugeordnet', r2.ok, r2.info);
  }
  {
    const r = await fall('C5', `${ZEILE('sub_V1', 'cus_V1')}
update public.abos set status = 'abgelaufen' where user_id = '${K3}';
${EREIGNIS('evt_v1a', 'checkout.session.completed', "now() - interval '2000 seconds'", 'sub_VAlt', 'cus_V1', 'aktiv', 'now()', 'zugeordnet')}
${EREIGNIS('evt_v1b', 'charge.refunded', "now() - interval '1000 seconds'", null, 'cus_V1', 'abgelaufen', 'now()')}
${folge}
do $$ declare r text; begin
  ${BUCHE('evt_v1c', 'customer.subscription.updated', 'now()', 'sub_V1', 'cus_V1', 'aktiv', "now() + interval '20 days'", 'null')}
  if ${PREM} then raise exception 'FEHLER C5: alte Erstattung ohne Abo-ID wird wieder aktiv (%)', r; end if;
end $$;`);
    pruefe('#354-5: alte Erstattung ohne Abo-ID bei mehreren Vertraegen bleibt gesperrt, solange sie noch wirkt', r.ok, r.info);
    const r2 = await fall('C5b', `${ZEILE('sub_V2', 'cus_V2')}
${EREIGNIS('evt_v2a', 'checkout.session.completed', "now() - interval '5000 seconds'", 'sub_VA2', 'cus_V2', 'aktiv', 'now()', 'zugeordnet')}
${EREIGNIS('evt_v2b', 'charge.refunded', "now() - interval '4000 seconds'", null, 'cus_V2', 'abgelaufen', 'now()')}
${EREIGNIS('evt_v2c', 'checkout.session.completed', "now() - interval '3000 seconds'", 'sub_V2', 'cus_V2', 'aktiv', 'now()', 'zugeordnet')}
${folge}
do $$ begin
  if not ${PREM} then raise exception 'FEHLER C5b: Erstattung des ALTEN Vertrags sperrt das danach gekaufte Abo'; end if;
end $$;`);
    pruefe('#354-5: die Erstattung des alten Vertrags sperrt ein danach gekauftes Abo nicht', r2.ok, r2.info);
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
  if (select count(*) from public.abo_vorgaenge where user_id = '${K3}' and weg = 'formular') <> 6 then raise exception 'FEHLER C7: Erklaerung verloren'; end if;
end $$;`);
    pruefe('#354-7: fremde Antraege sperren das Kundenformular nicht, jede Erklaerung wird gespeichert (nur Mails gebremst)', r2.ok, r2.info);
  }
  {
    const AUFBAU8 = (n, rueck) => `${ZEILE(`sub_F${n}`, `cus_F${n}`)}
update public.abos set stand_zeit = now() - interval '1 day' where user_id = '${K3}';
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

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
