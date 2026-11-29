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

{
  // Loeschfrist der Nachweise (29.11.2026): drei Jahre nach dem Ende des Jahres; massgeblich ist der spaetere von
  // Eingang und Wirkung. Drei Zeilen: alt (Eingang vor 5 Jahren), jung (vor 1 Jahr), laufend (Eingang vor 5 Jahren,
  // wirkt erst in einem Jahr). Rot-Probe: ohne die Datei loest ein neuer Vorgang nichts aus, die alte Zeile bleibt.
  const anlegen = "delete from public.abo_vorgaenge;"
    + " insert into public.abo_vorgaenge (art, weg, erstellt_am, wirksam_zum) values"
    + " ('kuendigung', 'angemeldet', now() - interval '5 years', now() - interval '5 years'),"
    + " ('widerruf', 'link', now() - interval '1 year', null),"
    + " ('kuendigung', 'link', now() - interval '5 years', now() + interval '1 year');";
  const neuerVorgang = "select public.abo_vorgang_eintragen(null, 'kuendigung', 'angemeldet', null, now(), null, false);";
  const zaehle = "select count(*) filter (where erstellt_am < now() - interval '4 years' and wirksam_zum < now()) as alt,"
    + " count(*) filter (where erstellt_am > now() - interval '2 years' and erstellt_am < now() - interval '1 day') as jung,"
    + " count(*) filter (where wirksam_zum > now()) as laufend, count(*) as alle from public.abo_vorgaenge;";
  const ohne = await lauf(db, 'begin; ' + anlegen + neuerVorgang + zaehle + ' rollback;');
  pruefe('Rot-Probe ohne Loeschfrist: der alte Nachweis bleibt nach einem neuen Vorgang stehen',
    !ohne.fehler && ohne.letzte === '{"alt":1,"jung":1,"laufend":1,"alle":4}', ohne.fehler || ohne.letzte);
  const ein = await lauf(db, lies('supabase/abo-vorgaenge-frist-schema.sql'));
  const zwei = await lauf(db, lies('supabase/abo-vorgaenge-frist-schema.sql'));
  pruefe('abo-vorgaenge-frist-schema.sql laeuft (auch zweimal)', !ein.fehler && !zwei.fehler, ein.fehler || zwei.fehler);
  const mit = await lauf(db, 'begin; ' + anlegen + neuerVorgang + zaehle + ' rollback;');
  pruefe('Loeschfrist: neuer Vorgang loescht den alten Nachweis, der junge und der noch laufende bleiben',
    !mit.fehler && mit.letzte === '{"alt":0,"jung":1,"laufend":1,"alle":3}', mit.fehler || mit.letzte);
  const direkt = await lauf(db, "begin; delete from public.abo_vorgaenge; alter table public.abo_vorgaenge disable trigger abo_vorgaenge_frist; "
    + anlegen + " alter table public.abo_vorgaenge enable trigger abo_vorgaenge_frist;"
    + " select public.abo_vorgaenge_alte_loeschen() as geloescht; rollback;");
  pruefe('abo_vorgaenge_alte_loeschen() (fuer pg_cron) loescht genau den einen alten Nachweis', !direkt.fehler && direkt.letzte === '{"geloescht":1}',
    direkt.fehler || direkt.letzte);
  // Grenze am Berliner Jahresbeginn vor drei Jahren, in einer Sitzung mit timezone UTC (so laufen Supabase und pg_cron;
  // Kaltreview #343): 30 Minuten davor ist weg, 30 Minuten danach (in UTC noch das Vorjahr) bleibt.
  const jahrBerlin = "((date_trunc('year', now() at time zone 'Europe/Berlin') - interval '3 years') at time zone 'Europe/Berlin')";
  const grenze = await lauf(db, "begin; set local timezone = 'UTC'; delete from public.abo_vorgaenge;"
    + " alter table public.abo_vorgaenge disable trigger abo_vorgaenge_frist;"
    + " insert into public.abo_vorgaenge (art, weg, erstellt_am) values"
    + " ('widerruf', 'link', " + jahrBerlin + " - interval '30 minutes'),"
    + " ('widerruf', 'link', " + jahrBerlin + " + interval '30 minutes');"
    + " alter table public.abo_vorgaenge enable trigger abo_vorgaenge_frist;"
    // Zaehlen in einer EIGENEN Abfrage: dieselbe Abfrage saehe noch den Stand vor dem Loeschen
    + " select public.abo_vorgaenge_alte_loeschen() as geloescht;"
    + " select count(*) filter (where erstellt_am >= " + jahrBerlin + ") as jung, count(*) as rest"
    + " from public.abo_vorgaenge; rollback;");
  pruefe('Grenze: Jahr J ist ab 01.01. J+4 weg, Jahr J+1 bleibt', !grenze.fehler && grenze.letzte === '{"jung":1,"rest":1}',
    grenze.fehler || grenze.letzte);
  const rechte = await lauf(db, "select has_function_privilege('anon', 'public.abo_vorgaenge_alte_loeschen()', 'execute') as anon,"
    + " has_function_privilege('authenticated', 'public.abo_vorgaenge_alte_loeschen()', 'execute') as auth;");
  pruefe('Aufraeumen nicht fuer anon und angemeldete Nutzer', !rechte.fehler && rechte.letzte === '{"anon":false,"auth":false}', rechte.fehler || rechte.letzte);
  const zurueck = await lauf(db, lies('supabase/abo-vorgaenge-frist-zurueck.sql'));
  const nachher = await lauf(db, 'begin; ' + anlegen + neuerVorgang + zaehle + ' rollback;');
  pruefe('Rueckweg Frist: laeuft, danach loest ein neuer Vorgang wieder nichts aus (Nachweise bleiben)',
    !zurueck.fehler && nachher.letzte === '{"alt":1,"jung":1,"laufend":1,"alle":4}', zurueck.fehler || nachher.fehler || nachher.letzte);
  await lauf(db, lies('supabase/abo-vorgaenge-frist-schema.sql'));
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
