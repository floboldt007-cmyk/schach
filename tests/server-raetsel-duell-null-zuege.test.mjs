// Raetsel-Duell: wer 0 Zuege hat, verliert (T-034, Flo 22.11.2026: "Nichtstun darf dem Gegner nichts wegnehmen").
// Gegen Menschen (gewertet und Freundschaft): hat einer 0 Zuege (fertig gemeldet oder nie gespielt) und der andere
// mindestens 1, gewinnt der andere; im gewerteten Duell mit Kronen und Raetsel-Elo wie bei einem normalen Sieg (Paar-
// Tagesgrenze wie immer). Beide 0 Zuege: keine Wertung wie bisher. KI-Duelle unveraendert (0 Zuege: keine Kronen).
// Bisher: ohne Zug des Gegners gab es keine Wertung, und wer nur einen falschen Zug machte, stand sogar als Verlierer da.
// Der Test spielt in PGlite die Schemas wie live ein, dann supabase/raetsel-duell-ki-sofort-schema.sql (vorwaerts, darin
// die Regel), supabase/raetsel-duell-null-zuege-zurueck.sql (Rueckweg nur fuer diese Regel) und wieder vorwaerts.
// Laeuft im CI-Job "sql" (PGlite); lokal: npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11
//   node tests/server-raetsel-duell-null-zuege.test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
const VORWAERTS = 'supabase/raetsel-duell-ki-sofort-schema.sql';
const RUECKWEG = 'supabase/raetsel-duell-null-zuege-zurueck.sql';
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

// Auth-Attrappe wie tests/server-raetsel-duell-ki-sofort.test.mjs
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

async function lauf(db, name, sql) {
  try {
    await db.exec(sql);
    return null;
  } catch (e) {
    return `${name}: ${e.message}`;
  }
}

const db = new PGlite();
pruefe('Auth-Attrappe angelegt', (await lauf(db, 'Attrappe', ATTRAPPE)) === null);
for (const datei of ['supabase/schema.sql', 'supabase/abo-schema.sql', 'supabase/online-schema.sql', 'supabase/kronen-schema.sql',
  'supabase/raetsel-duell-schema.sql', 'supabase/raetsel-duell-daten.sql', 'supabase/karte-schema.sql',
  'supabase/liga-bild-schema.sql', 'supabase/daten-schema.sql', 'supabase/zwei-ligen-schema.sql']) {
  const f = await lauf(db, datei, lies(datei));
  pruefe(`${datei} laeuft`, f === null, f);
}
{
  let f = await lauf(db, VORWAERTS, lies(VORWAERTS));
  pruefe(`${VORWAERTS} laeuft`, f === null, f);
  f = await lauf(db, `${VORWAERTS} (zweites Mal)`, lies(VORWAERTS));
  pruefe(`${VORWAERTS} ist wiederholbar`, f === null, f);
}

let nr = 0;
async function neuerNutzer() {
  nr++;
  const u = `00000000-0000-4000-a000-${String(nr).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email) values ($1, $2)', [u, `n${nr}@example.invalid`]);
  return u;
}
// Duell zwischen zwei Menschen, Start `vor` Sekunden zurueck
async function menschDuell({ vor, art = 'gewertet', a = null, b = null }) {
  a = a || await neuerNutzer();
  b = b || await neuerNutzer();
  const d = (await db.query(`select public.duell_anlegen($1, $2::uuid, $3::uuid, null) as id`, [art, a, b])).rows[0].id;
  await db.query(`update public.duelle set start_am = now() - make_interval(secs => $2::double precision), status = 'laeuft'
    where id = $1`, [d, vor]);
  return { d, a, b };
}
const zug = async (u, d, ankunftNach, richtig = true) => {
  try {
    const r = (await db.query(`select public.duell_zug_verbuchen($1, $2, (select idx from public.duell_spieler where duell = $2
      and user_id = $1), 0, $4::boolean, true, (select x.start_am from public.duelle x where x.id = $2)
      + make_interval(secs => $3::double precision)) as z`, [u, d, ankunftNach, richtig])).rows[0].z;
    return { r };
  } catch (e) {
    return { f: e.message };
  }
};
async function ichFertig(u, d) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [u]);
  try {
    return { r: (await db.query('select public.duell_ich_fertig($1) as s', [d])).rows[0] };
  } catch (e) {
    return { f: e.message };
  } finally {
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const nachEnde = (d) => db.query(`update public.duelle set start_am = now() - interval '184 seconds' where id = $1`, [d]);
const auswerten = async (d) => (await db.query('select (public.duell_auswerten($1)).status as s', [d])).rows[0].s;
const ergebnis = async (d) => (await db.query('select ergebnis from public.duelle where id = $1', [d])).rows[0].ergebnis;
const buchungen = async (u, quelle = 'duell') => (await db.query(
  'select count(*)::int as n from public.kronen_buchungen where user_id = $1 and quelle = $2', [u, quelle])).rows[0].n;
const elo = async (u) => (await db.query('select elo, elo_n from public.raetsel_stand where user_id = $1', [u])).rows[0] || null;

// Fall 1: A spielt einen falschen Zug, B nie. A gewinnt mit Kronen und Elo (bisher: Sieger B, keine Wertung)
async function fallEinFalscherZug(praefix) {
  const { d, a, b } = await menschDuell({ vor: 30 });
  const z = await zug(a, d, 10, false);
  await nachEnde(d);
  const st = await auswerten(d);
  return { d, a, b, z, st, erg: await ergebnis(d), ba: await buchungen(a), bb: await buchungen(b), ea: await elo(a), eb: await elo(b), praefix };
}
{
  const r = await fallEinFalscherZug('1');
  pruefe('1: Vorbereitung: der falsche Zug von A ist verbucht', r.z.r && r.z.r.fehler === 1, JSON.stringify(r.z));
  pruefe('1: Duell beendet, Sieger A (B hat 0 Zuege)', r.st === 'beendet' && r.erg === 'a', JSON.stringify({ st: r.st, erg: r.erg }));
  pruefe('1: Kronen gebucht fuer A (Sieg) und B (Niederlage) wie bei einem normalen Sieg', r.ba === 1 && r.bb === 1,
    JSON.stringify({ a: r.ba, b: r.bb }));
  pruefe('1: Raetsel-Elo: A steigt, B faellt', r.ea && r.eb && r.ea.elo > 1000 && r.eb.elo < 1000 && r.ea.elo_n === 1,
    JSON.stringify({ a: r.ea, b: r.eb }));
}
// Fall 1b: ein richtiger Zug von A, B nie: ebenso Sieg A mit Wertung
{
  const { d, a, b } = await menschDuell({ vor: 30 });
  await zug(a, d, 10, true);
  await nachEnde(d);
  await auswerten(d);
  pruefe('1b: ein richtiger Zug gegen 0 Zuege: Sieg A mit Kronen fuer beide', (await ergebnis(d)) === 'a'
    && (await buchungen(a)) === 1 && (await buchungen(b)) === 1);
}
// Fall 2: B meldet sich mit 0 Zuegen fertig, A spielt und meldet fertig: sofort beendet, A gewinnt mit Wertung
{
  const { d, a, b } = await menschDuell({ vor: 20 });
  const xb = await ichFertig(b, d);
  await zug(a, d, 10, false);
  const xa = await ichFertig(a, d);
  pruefe('2: B fertig mit 0 Zuegen, A fertig: das Duell endet sofort', xa.r?.s?.status === 'beendet', JSON.stringify(xa.r?.s || xa.f || xb.f));
  pruefe('2: Sieger A mit Kronen fuer beide', (await ergebnis(d)) === 'a' && (await buchungen(a)) === 1 && (await buchungen(b)) === 1,
    JSON.stringify({ erg: await ergebnis(d), a: await buchungen(a), b: await buchungen(b) }));
  pruefe('2: A sieht seinen Sieg', xa.r?.s?.ergebnis === 'sieg', xa.r?.s?.ergebnis);
}
// Fall 2b: dasselbe gespiegelt (A hat 0 Zuege): Sieger B
{
  const { d, a, b } = await menschDuell({ vor: 30 });
  await zug(b, d, 12, true);
  await nachEnde(d);
  await auswerten(d);
  pruefe('2b: A mit 0 Zuegen, B mit 1: Sieger B mit Kronen fuer beide', (await ergebnis(d)) === 'b'
    && (await buchungen(a)) === 1 && (await buchungen(b)) === 1);
}
// Fall 3: beide 0 Zuege: keine Wertung wie bisher
{
  const { d, a, b } = await menschDuell({ vor: 184 });
  await auswerten(d);
  pruefe('3: beide 0 Zuege: beendet, keine Kronen, keine Elo', (await buchungen(a)) === 0 && (await buchungen(b)) === 0
    && (await elo(a)) === null && (await elo(b)) === null, JSON.stringify({ erg: await ergebnis(d) }));
}
// Fall 4: Freundschaft: A spielt, B nie: Sieger A, aber nie Kronen (Freundschaft wertet nie)
{
  const { d, a, b } = await menschDuell({ vor: 30, art: 'freundschaft' });
  await zug(a, d, 10, false);
  await nachEnde(d);
  await auswerten(d);
  pruefe('4: Freundschaft: Sieger A, keine Kronen', (await ergebnis(d)) === 'a' && (await buchungen(a)) === 0 && (await buchungen(b)) === 0,
    JSON.stringify({ erg: await ergebnis(d) }));
}
// Fall 5: KI-Duell ohne Zug des Spielers: unveraendert keine Kronen
{
  const u = await neuerNutzer();
  const d = (await db.query(`select public.duell_anlegen('ki', $1::uuid, null, 1200) as id`, [u])).rows[0].id;
  await nachEnde(d);
  const st = await auswerten(d);
  pruefe('5: KI-Duell mit 0 Zuegen: beendet, keine Kronen (Regel nur gegen Menschen)', st === 'beendet' && (await buchungen(u, 'duell_ki')) === 0);
}
// Fall 6: Paar-Tagesgrenze (3 gewertete Duelle je Paar und Tag) gilt auch fuer den Sieg gegen 0 Zuege
{
  const a = await neuerNutzer();
  const b = await neuerNutzer();
  for (let i = 0; i < 3; i++) {
    const { d } = await menschDuell({ vor: 30, a, b });
    await zug(a, d, 10, true);
    await zug(b, d, 11, true);
    await nachEnde(d);
    await auswerten(d);
  }
  const vorher = await buchungen(a);
  const { d } = await menschDuell({ vor: 30, a, b });
  await zug(a, d, 10, false);
  await nachEnde(d);
  await auswerten(d);
  pruefe('6: drei Duelle gebucht, das vierte (Sieg gegen 0 Zuege) bucht nichts mehr', vorher === 3 && (await buchungen(a)) === 3
    && (await ergebnis(d)) === 'a', JSON.stringify({ vorher, nachher: await buchungen(a), erg: await ergebnis(d) }));
}
// G) der RLS-Test der zwei Ligen laeuft weiter ohne FEHLER
{
  const f = await lauf(db, 'zwei-ligen-rls-test.sql', lies('supabase/zwei-ligen-rls-test.sql'));
  pruefe('G: supabase/zwei-ligen-rls-test.sql laeuft weiter ohne FEHLER', f === null, f);
  if (f !== null) await lauf(db, 'Aufraeumen nach Fehler', 'rollback;');
}

// Rueckweg nur fuer T-034: alte Regel (0 Zuege des Gegners: keine Wertung), R27 bleibt
{
  let f = await lauf(db, RUECKWEG, lies(RUECKWEG));
  pruefe(`${RUECKWEG} laeuft`, f === null, f);
  f = await lauf(db, `${RUECKWEG} (zweites Mal)`, lies(RUECKWEG));
  pruefe(`${RUECKWEG} ist wiederholbar`, f === null, f);
  const r = await fallEinFalscherZug('R');
  pruefe('Rueckweg: alte Regel wieder da (ohne Zug von B keine Kronen)', r.st === 'beendet' && r.ba === 0 && r.bb === 0,
    JSON.stringify({ st: r.st, erg: r.erg, a: r.ba, b: r.bb }));
  const r27 = (await db.query(`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('duell_ich_fertig', 'duell_spieler_offen_bis')`)).rows[0].n;
  pruefe('Rueckweg: R27 (duell_ich_fertig, duell_spieler_offen_bis) bleibt', r27 === 2, r27);
  {
    const { d, a, b } = await menschDuell({ vor: 20 });
    await ichFertig(b, d);
    await zug(a, d, 10, true);
    const xa = await ichFertig(a, d);
    pruefe('Rueckweg: Sofort-Ende gegen Menschen wirkt weiter', xa.r?.s?.status === 'beendet', JSON.stringify(xa.r?.s || xa.f));
  }
  f = await lauf(db, 'zwei-ligen-rls-test.sql (nach Rueckweg)', lies('supabase/zwei-ligen-rls-test.sql'));
  pruefe('Rueckweg: zwei-ligen-rls-test.sql laeuft ohne FEHLER', f === null, f);
  if (f !== null) await lauf(db, 'Aufraeumen nach Fehler', 'rollback;');
  f = await lauf(db, `${VORWAERTS} (nach Rueckweg)`, lies(VORWAERTS));
  pruefe(`${VORWAERTS} laeuft nach dem Rueckweg wieder`, f === null, f);
  const w = await fallEinFalscherZug('W');
  pruefe('wieder vorwaerts: Sieg gegen 0 Zuege wieder mit Kronen', w.erg === 'a' && w.ba === 1 && w.bb === 1,
    JSON.stringify({ erg: w.erg, a: w.ba, b: w.bb }));
}

await db.close();
console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
