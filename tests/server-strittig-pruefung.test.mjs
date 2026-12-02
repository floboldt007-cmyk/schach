// Strittig nur mit Beleg (supabase/strittig-pruefung-schema.sql, noch nicht eingespielt, R33 29.11.2026, Codex-Pruefung
// Befund 2): fuehrt online-schema.sql, kronen-schema.sql und den Vorschlag WIRKLICH aus, in PGlite (ohne Netz, ohne
// Supabase). Gewertete Partie mit passender Stellung: strittig abgelehnt, Partie laeuft weiter, Aufgabe wird gewertet.
// Gewertete Partie mit verfaelschter Stellung: strittig beendet sie wie bisher, auch bei laufender eigener Uhr.
// Ungewertete Partie: wie heute. kronen-rls-test.sql besteht weiter, der Rueckweg stellt den alten Stand her.
// Lokal nur mit PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
//   node tests/server-strittig-pruefung.test.mjs                 voller Test
//   node tests/server-strittig-pruefung.test.mjs --ohne-vorschlag Rot-Probe: dieselben Pruefungen gegen den alten Stand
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

const A = 'a1000000-0000-4000-8000-0000000000a1';   // Weiss
const B = 'b2000000-0000-4000-8000-0000000000b2';   // Schwarz, verliert
const ALS = (uid) => `select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', false); set role authenticated;`;
const BESITZER = `reset role; select set_config('request.jwt.claims', '', false);`;
// Narrenmatt-Weg bis kurz vor dem Matt: Weiss droht Dxf7#, Schwarz ist am Zug
const ZUEGE = [
  ['e2e4', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', A],
  ['e7e5', 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2', B],
  ['f1c4', 'rnbqkbnr/pppp1ppp/8/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR b KQkq - 1 2', A],
  ['b8c6', 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 2 3', B],
  ['d1h5', 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3', A],
];

async function versuch(db, sql) {
  try { await db.exec(sql); return null; } catch (e) { return e; }
}
async function partie(db, id) {
  await db.exec(BESITZER);
  return (await db.query(`select status, grund, ergebnis, zuege, am_zug from public.partien_online where id = '${id}'`)).rows[0];
}
// Gewertete Partie A gegen B wie aus der Gegnersuche (gewertet setzt nur der Server), Zuege ueber den Weg der Edge Function
async function neuePartie(db, gewertet) {
  await db.exec(ALS(A));
  const p = (await db.query(`select * from public.online_erstelle('w', 300, 0)`)).rows[0];
  await db.exec(ALS(B));
  const bei = (await db.query(`select public.online_tritt_bei('${p.code}') as r`)).rows[0].r;
  if (bei?.fehler) throw new Error('Beitritt: ' + JSON.stringify(bei));
  await db.exec(BESITZER);
  if (gewertet) await db.exec(`update public.partien_online set gewertet = true where id = '${p.id}'`);
  for (let i = 0; i < ZUEGE.length; i++) {
    const [zug, fen, wer] = ZUEGE[i];
    await db.query(`select public.online_zug_verbuchen('${p.id}', '${wer}', '${zug}', '${fen}', '${fen.split(' ')[1]}',
      null, null, clock_timestamp(), ${i})`);
  }
  return p.id;
}
async function strittig(db, uid, id) {
  await db.exec(ALS(uid));
  try { await db.query(`select public.online_strittig('${id}')`); return null; } catch (e) { return e.message; }
}

const db = new PGlite();
let f = await versuch(db, ATTRAPPE) || await versuch(db, lies('supabase/online-schema.sql')) || await versuch(db, lies('supabase/kronen-schema.sql'));
pruefe('Attrappe, online-schema.sql und kronen-schema.sql laufen', !f, f?.message);
await db.exec(`insert into auth.users (id, email) values ('${A}', 'a@x'), ('${B}', 'b@x');`);

if (!OHNE) {
  await db.exec(BESITZER);
  f = await versuch(db, lies('supabase/strittig-pruefung-schema.sql')) || await versuch(db, lies('supabase/strittig-pruefung-schema.sql'));
  pruefe('Vorschlag spielt ein, auch zweimal (wiederholbar)', !f, f?.message);
} else console.log('-- Rot-Probe: Vorschlag NICHT eingespielt, alter Stand');

// Nachspielen allein: Grundstellung, die Partie oben, Rochade, en passant, Umwandlung, Unsinn
await db.exec(BESITZER);
if (!OHNE) {
  const r = (await db.query(`select
    public.online_zuege_passen('', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') as leer,
    public.online_zuege_passen('${ZUEGE.map((z) => z[0]).join(' ')}', '${ZUEGE.at(-1)[1]}') as partie,
    public.online_zuege_passen('e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1', 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4') as rochade,
    public.online_zuege_passen('e2e4 a7a6 e4e5 d7d5 e5d6', 'rnbqkbnr/1pp1pppp/p2P4/8/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 3') as ep,
    public.online_zuege_passen('a2a4 b7b5 a4b5 a7a6 b5a6 c8b7 a6b7 h7h6 b7a8q', 'Qn1qkbnr/2ppppp1/7p/8/8/8/1PPPPPPP/RNBQKBNR b KQk - 0 5') as umw,
    public.online_zuege_passen('e2e4', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1') as seite,
    public.online_zuege_passen('e2e4', 'rnbqkbnr/pppppppp/8/8/8/4P3/PPPP1PPP/RNBQKBNR b KQkq - 0 1') as brett,
    public.online_zuege_passen('e4 e5', 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2') as san`)).rows[0];
  pruefe('Nachspielen: Grundstellung, Partie, Rochade, en passant, Umwandlung passen',
    r.leer && r.partie && r.rochade && r.ep && r.umw, JSON.stringify(r));
  pruefe('Nachspielen: falsche Seite, falsches Brett, unlesbare Zuege passen nicht', !r.seite && !r.brett && !r.san, JSON.stringify(r));
}

// 1. Gewertet, Stellung passt: B steht vor dem Matt und meldet strittig
const g1 = await neuePartie(db, true);
let fehler = await strittig(db, B, g1);
let z = await partie(db, g1);
pruefe('Gewertet, Stellung passt: strittig wird abgelehnt (ONLINE_KEIN_WIDERSPRUCH)', fehler === 'ONLINE_KEIN_WIDERSPRUCH', fehler);
pruefe('Gewertet, Stellung passt: die Partie laeuft weiter, B ist am Zug', z.status === 'laeuft' && z.grund === null && z.am_zug === 'b', JSON.stringify(z));
fehler = await strittig(db, A, g1);
pruefe('Gewertet, Stellung passt: auch der Gegner kann sie nicht strittig beenden', fehler === 'ONLINE_KEIN_WIDERSPRUCH', fehler);
// die Niederlage zaehlt: B gibt auf, die Kronen-Buchung feuert
await db.exec(ALS(B));
f = await versuch(db, `select public.online_gib_auf('${g1}')`);
z = await partie(db, g1);
const buchungen = (await db.query(`select count(*)::int as n from public.kronen_buchungen where quelle = 'online' and ref = '${g1}'`).catch(() => ({ rows: [{ n: -1 }] }))).rows[0].n;
pruefe('Danach: Aufgabe von B endet gewertet 1-0, Kronen werden gebucht', !f && z.status === 'beendet' && z.ergebnis === '1-0' && buchungen === 2,
  (f?.message || '') + JSON.stringify(z) + ' buchungen ' + buchungen);

// 2. Gewertet, Stellung verfaelscht (die Dame von B ist weg): strittig beendet sie, auch bei laufender Uhr von B
const g2 = await neuePartie(db, true);
await db.exec(BESITZER);
await db.exec(`update public.partien_online set fen = 'r1b1kbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3',
  letzter_zug_am = clock_timestamp() - interval '30 seconds' where id = '${g2}'`);
fehler = await strittig(db, B, g2);
z = await partie(db, g2);
pruefe('Gewertet, Stellung verfaelscht: strittig beendet die Partie ohne Ergebnis', !fehler && z.status === 'beendet' && z.grund === 'strittig' && z.ergebnis === null,
  (fehler || '') + JSON.stringify(z));

// 3. Ungewertet (Einladung unter Freunden), Stellung passt: wie heute
const g3 = await neuePartie(db, false);
fehler = await strittig(db, B, g3);
z = await partie(db, g3);
pruefe('Ungewertet: strittig beendet die Partie wie heute', !fehler && z.status === 'beendet' && z.grund === 'strittig', (fehler || '') + JSON.stringify(z));

if (!OHNE) {
  // Hilfen sind nur intern
  await db.exec(ALS(A));
  f = await versuch(db, `select public.online_zuege_passen('', '')`);
  pruefe('Angemeldete Nutzer koennen die Hilfen nicht aufrufen', f && /permission denied/.test(f.message), f?.message);

  // Der RLS-Test der Kronen (gewertete Partien, Stand nach kronen-schema.sql) besteht mit dem Vorschlag weiter.
  // online-rls-test.sql gilt fuer online-schema.sql allein (feste Liste der Security-Definer-Funktionen ohne die
  // Gegnersuche); seine strittig-Faelle sind ungewertete Einladungen und oben in Fall 3 abgedeckt.
  const db2 = new PGlite();
  f = await versuch(db2, ATTRAPPE) || await versuch(db2, lies('supabase/online-schema.sql')) || await versuch(db2, lies('supabase/kronen-schema.sql'))
    || await versuch(db2, lies('supabase/strittig-pruefung-schema.sql')) || await versuch(db2, lies('supabase/kronen-rls-test.sql'));
  pruefe('kronen-rls-test.sql besteht mit dem Vorschlag', !f, f?.message);

  // Rueckweg: alter Stand, auch zweimal
  await db.exec(BESITZER);
  f = await versuch(db, lies('supabase/strittig-pruefung-zurueck.sql')) || await versuch(db, lies('supabase/strittig-pruefung-zurueck.sql'));
  pruefe('Rueckweg laeuft, auch zweimal', !f, f?.message);
  const h = (await db.query(`select count(*)::int as n from pg_proc where proname in ('online_zuege_passen', 'online_zug_anwenden')`)).rows[0].n;
  pruefe('Rueckweg: die Hilfen sind weg', h === 0, h);
  const g4 = await neuePartie(db, true);
  fehler = await strittig(db, B, g4);
  z = await partie(db, g4);
  pruefe('Rueckweg: gewertete Partie laesst sich wieder ohne Pruefung strittig beenden (alter Stand)', !fehler && z.grund === 'strittig', (fehler || '') + JSON.stringify(z));
  f = await versuch(db, lies('supabase/strittig-pruefung-schema.sql'));
  pruefe('Nach dem Rueckweg spielt der Vorschlag wieder ein', !f, f?.message);
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
