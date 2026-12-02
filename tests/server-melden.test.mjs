// Spieler melden (supabase/melden-schema.sql, noch nicht eingespielt, T-012 Teil B, R34 01.12.2026): fuehrt schema.sql,
// online-schema.sql und den Vorschlag WIRKLICH aus, in PGlite (ohne Netz, ohne Supabase). Prueft Rechte (niemand liest
// die Tabelle, Melder immer auth.uid()), Tagesgrenze, Partie-Weg, Speicherdauer, Loeschen mit dem Konto, den
// RLS-Test fuer den SQL Editor und den Rueckweg.
// Lokal nur mit PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
//   node tests/server-melden.test.mjs                 voller Test
//   node tests/server-melden.test.mjs --ohne-vorschlag Rot-Probe: dieselben Pruefungen ohne melden-schema.sql
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
const OHNE = process.argv.includes('--ohne-vorschlag');
let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + info : ''));
}

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch (e) {
  console.log('FEHLER PGlite fehlt (nur im CI-Job "sql" installiert): ' + e.message);
  process.exit(1);
}

const ATTRAPPE = `
create schema if not exists auth;
create table auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid;
$$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

const A = 'a1000000-0000-4000-8000-0000000000a1';
const B = 'b2000000-0000-4000-8000-0000000000b2';
const C = 'c3000000-0000-4000-8000-0000000000c3';
const ALS = (uid) => `select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', false); set role authenticated;`;
const BESITZER = `reset role; select set_config('request.jwt.claims', '', false);`;

async function versuch(db, sql) {
  try { await db.exec(sql); return null; } catch (e) { return e; }
}
async function wert(db, sql) {
  const r = await db.query(sql);
  const z = r.rows[0];
  return z ? Object.values(z)[0] : undefined;
}
async function neueDb(mitVorschlag = !OHNE) {
  const db = new PGlite();
  let f = await versuch(db, ATTRAPPE);
  for (const d of ['schema.sql', 'online-schema.sql', ...(mitVorschlag ? ['melden-schema.sql'] : [])]) {
    f = f || await versuch(db, lies('supabase/' + d));
    if (f) throw new Error(d + ': ' + f.message);
  }
  await db.exec(`insert into auth.users (id, email) values ('${A}', 'a@x.invalid'), ('${B}', 'b@x.invalid'), ('${C}', 'c@x.invalid');
    insert into public.profile (user_id, benutzername) values ('${A}', 'Anna_A'), ('${B}', 'Bert_B'), ('${C}', 'Cleo_C');`);
  return db;
}

const db = await neueDb();
pruefe('Schema-Dateien laufen in PGlite', true);
pruefe('melden-schema.sql ist wiederholbar', OHNE || (await versuch(db, lies('supabase/melden-schema.sql'))) === null);

// ---------- Schalter: ohne SQL kein melde_stand ----------
const gibtStand = await wert(db, `select to_regprocedure('public.melde_stand()') is not null`);
pruefe('melde_stand gibt es (Schalter der App an)', gibtStand === true);

// ---------- Rechte ----------
const recht = async (rolle, obj, art, typ = 'table') => wert(db, `select has_${typ}_privilege('${rolle}', '${obj}', '${art}')`).catch(() => null);
pruefe('authenticated liest meldungen nicht', await recht('authenticated', 'public.meldungen', 'select') === false);
pruefe('authenticated legt meldungen nicht direkt an', await recht('authenticated', 'public.meldungen', 'insert') === false);
pruefe('anon liest meldungen nicht', await recht('anon', 'public.meldungen', 'select') === false);
pruefe('RLS auf meldungen an', await wert(db, `select relrowsecurity from pg_class where oid = to_regclass('public.meldungen')`) === true);
pruefe('keine Policy auf meldungen', Number(await wert(db, `select count(*) from pg_policies where tablename = 'meldungen'`)) === 0);
pruefe('anon ruft melde_spieler nicht auf',
  await recht('anon', 'public.melde_spieler(text, text, text, uuid)', 'execute', 'function') === false);
pruefe('authenticated ruft melde_spieler auf',
  await recht('authenticated', 'public.melde_spieler(text, text, text, uuid)', 'execute', 'function') === true);
pruefe('Nutzer rufen meldungen_aufraeumen nicht auf',
  await recht('authenticated', 'public.meldungen_aufraeumen()', 'execute', 'function') === false);

// ---------- Melden per Name ----------
const melde = async (uid, args) => {
  await db.exec(ALS(uid));
  try { return await wert(db, `select public.melde_spieler(${args})`); } finally { await db.exec(BESITZER); }
};
let r = await melde(A, `'bert_b', 'verhalten', E'  sagt\\tboeses  '`).catch((e) => ({ fehler: e.message }));
pruefe('A meldet B per Name', r?.ok === true && r.rest === 4, JSON.stringify(r));
const zeile = (await db.query(`select melder, gemeldet, grund, notiz, gemeldeter_name, stand from public.meldungen`).catch(() => ({ rows: [] }))).rows;
pruefe('genau eine Zeile, Melder ist A', zeile.length === 1 && zeile[0].melder === A && zeile[0].gemeldet === B, JSON.stringify(zeile));
pruefe('Text gesaeubert, Name festgehalten, Stand offen',
  zeile[0]?.notiz === 'sagt boeses' && zeile[0]?.gemeldeter_name === 'Bert_B' && zeile[0]?.stand === 'offen', JSON.stringify(zeile[0]));
r = await melde(A, `'Bert_B', 'name'`).catch((e) => ({ fehler: e.message }));
pruefe('derselbe Spieler am selben Tag: schon gemeldet, keine zweite Zeile',
  r?.schon === true && Number(await wert(db, 'select count(*) from public.meldungen').catch(() => -1)) === 1, JSON.stringify(r));
r = await melde(A, `'anna_a', 'name'`).catch((e) => ({ fehler: e.message }));
pruefe('sich selbst: MELDEN_SELBST', r?.fehler === 'MELDEN_SELBST', JSON.stringify(r));
r = await melde(A, `'niemand_da', 'name'`).catch((e) => ({ fehler: e.message }));
pruefe('unbekannter Name: MELDEN_UNBEKANNT', r?.fehler === 'MELDEN_UNBEKANNT', JSON.stringify(r));
r = await melde(A, `'cleo_c', 'werbung'`).catch((e) => ({ fehler: e.message }));
pruefe('falscher Grund: MELDEN_UNGUELTIG', r?.fehler === 'MELDEN_UNGUELTIG', JSON.stringify(r));
r = await melde(A, `'cleo_c', 'name', repeat('x', 301)`).catch((e) => ({ fehler: e.message }));
pruefe('Text ueber 300 Zeichen: MELDEN_UNGUELTIG', r?.fehler === 'MELDEN_UNGUELTIG', JSON.stringify(r));
r = await melde(A, `'x''; drop table public.profile; --', 'name'`).catch((e) => ({ fehler: e.message }));
pruefe('Name ausserhalb des Formats: MELDEN_UNGUELTIG', r?.fehler === 'MELDEN_UNGUELTIG', JSON.stringify(r));

// ---------- direkt in die Tabelle (im Namen eines anderen) geht nicht ----------
await db.exec(ALS(A));
let f = await versuch(db, `insert into public.meldungen (melder, gemeldet, grund, tag) values ('${C}', '${B}', 'name', current_date)`);
pruefe('direktes Anlegen im Namen eines anderen abgelehnt', f && /permission denied/i.test(f.message), f?.message);
f = await versuch(db, 'select * from public.meldungen');
pruefe('eigene Meldung ueber die Tabelle nicht lesbar', f && /permission denied/i.test(f.message), f?.message);
await db.exec(BESITZER);

// ---------- Grenze 5 je Tag ----------
const extra = [];
for (let i = 1; i <= 5; i++) {
  const id = `e${i}000000-0000-4000-8000-00000000000${i}`;
  extra.push(id);
  await db.exec(`insert into auth.users (id) values ('${id}'); insert into public.profile (user_id, benutzername) values ('${id}', 'extra_${i}')`);
}
const antworten = [];
for (let i = 1; i <= 5; i++) antworten.push(await melde(A, `'extra_${i}', 'name'`).catch((e) => ({ fehler: e.message })));
pruefe('Meldungen 2 bis 5 gehen, Rest zaehlt herunter', antworten.slice(0, 4).map((x) => x?.rest).join(',') === '3,2,1,0',
  JSON.stringify(antworten));
pruefe('die sechste am Tag: MELDEN_GRENZE', antworten[4]?.fehler === 'MELDEN_GRENZE', JSON.stringify(antworten[4]));
await db.exec(ALS(A));
const stand = await wert(db, 'select public.melde_stand()').catch((e) => ({ fehler: e.message }));
await db.exec(BESITZER);
pruefe('melde_stand: rest 0, max 5, notiz_max 300', stand?.rest === 0 && stand.max === 5 && stand.notiz_max === 300, JSON.stringify(stand));
pruefe('ohne Anmeldung: MELDEN_ANMELDEN',
  (await wert(db, `select public.melde_spieler('bert_b', 'name')`).catch(() => null))?.fehler === 'MELDEN_ANMELDEN');
// am naechsten Melde-Tag geht es wieder (die Zeilen von heute auf gestern geschoben)
await db.exec(`update public.meldungen set tag = tag - 1`).catch(() => null);
r = await melde(A, `'extra_5', 'name'`).catch((e) => ({ fehler: e.message }));
pruefe('am naechsten Tag wieder frei', r?.ok === true && r.rest === 4, JSON.stringify(r));

// ---------- aus einer Online-Partie ----------
await db.exec(ALS(A));
const p = (await db.query(`select * from public.online_erstelle('w', 300, 0)`)).rows[0];
await db.exec(ALS(B));
const bei = await wert(db, `select public.online_tritt_bei('${p.code}')`);
await db.exec(BESITZER);
pruefe('Partie A gegen B angelegt', !bei?.fehler, JSON.stringify(bei));
r = await melde(C, `null, 'verhalten', null, '${p.id}'`).catch((e) => ({ fehler: e.message }));
pruefe('Fremder meldet aus fremder Partie: MELDEN_UNBEKANNT', r?.fehler === 'MELDEN_UNBEKANNT', JSON.stringify(r));
r = await melde(B, `'cleo_c', 'verhalten', 'Spielverzoegerung', '${p.id}'`).catch((e) => ({ fehler: e.message }));
pruefe('B meldet aus der Partie', r?.ok === true, JSON.stringify(r));
const pz = (await db.query(`select gemeldet, partie from public.meldungen where melder = '${B}'`).catch(() => ({ rows: [] }))).rows;
pruefe('der Server nimmt den Gegner aus der Partie, nicht den mitgeschickten Namen',
  pz.length === 1 && pz[0].gemeldet === A && pz[0].partie === p.id, JSON.stringify(pz));

// ---------- Speicherdauer ----------
await db.exec(`update public.meldungen set am = now() - interval '7 months', tag = tag - 220 where melder = '${B}'`).catch(() => null);
const weg = await wert(db, 'select public.meldungen_aufraeumen()').catch(() => null);
pruefe('Aufraeumen loescht Meldungen ueber 6 Monate', weg === 1 &&
  Number(await wert(db, `select count(*) from public.meldungen where melder = '${B}'`)) === 0, weg);
pruefe('frische Meldungen bleiben', Number(await wert(db, `select count(*) from public.meldungen where melder = '${A}'`).catch(() => 0)) === 6);

// ---------- Auskunft an einen Gemeldeten (ANLEITUNG): genau die Abfrage, die Flo ausfuehrt ----------
{
  const anl = lies('supabase/ANLEITUNG.md');
  const ab = anl.slice(anl.indexOf('**Auskunft an einen Gemeldeten'));
  const sql = anl.includes('**Auskunft an einen Gemeldeten') ? (ab.match(/```sql\n([\s\S]*?)```/) || [])[1] || '' : '';
  const db5 = await neueDb();
  await db5.exec(`insert into public.meldungen (melder, gemeldet, grund, notiz, gemeldeter_name, partie, tag) values
    ('${A}', '${B}', 'name', 'Text von A', 'bert_b', '0f8fad5b-d9cb-469f-a165-70867728950e', '2026-12-01'), ('${B}', '${A}', 'verhalten', 'Text von B', 'anna', null, '2026-12-01')`);
  const frage = (mail) => db5.query(sql.replace('konto@beispiel.de', mail)).catch((e) => ({ rows: [{ fehler: e.message }] }));
  const x = await frage(' B@x.invalid');
  pruefe('Auskunft: nur die Meldung ueber diesen einen Gemeldeten', sql !== '' && x.rows.length === 1 && x.rows[0].notiz === 'Text von A', JSON.stringify(x.rows));
  pruefe('Auskunft: ohne Melder, Partie und Kennung', sql !== '' && x.rows.length === 1 && Object.keys(x.rows[0]).sort().join() === 'am,gemeldeter_name,grund,notiz,stand', JSON.stringify(x.rows));
  pruefe('Auskunft: unbekannte Adresse gibt nichts, die Abfrage aendert nichts', sql !== '' && (await frage('niemand@x.invalid')).rows.length === 0 && !/insert|update|delete/i.test(sql));
}

// ---------- Loeschen mit dem Konto ----------
await db.exec(`delete from auth.users where id = '${B}'`);
pruefe('Konto des Gemeldeten geloescht: seine Meldungen weg',
  Number(await wert(db, `select count(*) from public.meldungen where gemeldet = '${B}'`).catch(() => -1)) === 0);
await db.exec(`delete from auth.users where id = '${A}'`);
pruefe('Konto des Melders geloescht: seine Meldungen weg',
  Number(await wert(db, `select count(*) from public.meldungen where melder = '${A}'`).catch(() => -1)) === 0);

// ---------- RLS-Test fuer den SQL Editor ----------
const db2 = await neueDb();
let g = await versuch(db2, lies('supabase/melden-rls-test.sql'));
const rest = await wert(db2, `select count(*) from auth.users where email like 'melden-%'`);
pruefe('supabase/melden-rls-test.sql laeuft gruen und hinterlaesst nichts', !g && Number(rest) === 0, g?.message);
if (!OHNE) {
  const db3 = await neueDb(false);
  g = await versuch(db3, lies('supabase/melden-rls-test.sql'));
  pruefe('Gegenprobe: ohne melden-schema.sql ist der RLS-Test rot', !!g, 'lief gruen');
}

// ---------- Rueckweg ----------
if (!OHNE) {
  const db4 = await neueDb();
  await db4.exec(ALS(A));
  await db4.query(`select public.melde_spieler('bert_b', 'name')`);
  await db4.exec(BESITZER);
  g = await versuch(db4, lies('supabase/melden-zurueck.sql'));
  pruefe('melden-zurueck.sql laeuft', !g, g?.message);
  pruefe('melden-zurueck.sql ist wiederholbar', !(await versuch(db4, lies('supabase/melden-zurueck.sql'))));
  pruefe('nach dem Rueckweg gibt es melde_stand nicht mehr (App-Knopf aus)',
    await wert(db4, `select to_regprocedure('public.melde_stand()') is null`) === true);
  pruefe('nach dem Rueckweg keine Melde-Funktion mehr',
    Number(await wert(db4, `select count(*) from pg_proc where proname like 'melde%' and pronamespace = 'public'::regnamespace`)) === 0);
  pruefe('Rueckweg behaelt die Meldungen (kein Datenverlust ohne Entscheidung)',
    Number(await wert(db4, 'select count(*) from public.meldungen')) === 1);
  g = await versuch(db4, lies('supabase/melden-schema.sql'));
  pruefe('danach laesst sich melden-schema.sql wieder einspielen', !g, g?.message);
  await db4.exec(ALS(A));
  r = await wert(db4, `select public.melde_spieler('bert_b', 'name')`);
  await db4.exec(BESITZER);
  pruefe('alte Meldung zaehlt danach weiter (schon gemeldet)', r?.schon === true, JSON.stringify(r));
}

console.log(`\n${ok}/${gesamt} Pruefungen bestanden${OHNE ? ' (ohne Vorschlag, Rot erwartet)' : ''}`);
process.exit(ok === gesamt ? 0 : 1);
