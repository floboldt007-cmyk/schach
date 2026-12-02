// Raetsel-Duell "schon gesehen" (T-077, Flo 29.11.2026): Spieler bekommen moeglichst nur Raetsel, die keiner der beiden
// je im Duell gezeigt bekam; ist im Fenster jedes schon gesehen, das am laengsten nicht gesehene, nie ein Abbruch. Beide
// Spieler haben weiter dieselbe Folge. Der Test spielt in PGlite (Postgres als WebAssembly, ohne Netz, ohne Supabase) die
// Schemas wie live ein, dann supabase/raetsel-duell-gesehen-schema.sql (vorwaerts, zweimal), den RLS-Test,
// supabase/raetsel-duell-gesehen-zurueck.sql (Rueckweg, zweimal: Funktionen wortgleich wie vorher) und wieder vorwaerts.
// Laeuft im CI-Job "sql" (nicht in tests/alle.mjs, dort fehlt PGlite); lokal nur mit PGlite in node_modules
// (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
//   node tests/server-raetsel-duell-gesehen.test.mjs
//   GESEHEN_OHNE=1 node tests/server-raetsel-duell-gesehen.test.mjs   Neuerung gleich wieder zurueckgenommen (zeigt das Rot)
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
const VORWAERTS = 'supabase/raetsel-duell-gesehen-schema.sql';
const RUECKWEG = 'supabase/raetsel-duell-gesehen-zurueck.sql';
const RLS = 'supabase/raetsel-duell-gesehen-rls-test.sql';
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
create table auth.users (id uuid primary key, email text, created_at timestamptz not null default now(),
  last_sign_in_at timestamptz, raw_app_meta_data jsonb not null default '{}', raw_user_meta_data jsonb not null default '{}');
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
// Reihenfolge wie live in Supabase (wie tests/server-raetsel-duell-ki-sofort.test.mjs)
for (const datei of ['supabase/schema.sql', 'supabase/abo-schema.sql', 'supabase/online-schema.sql', 'supabase/kronen-schema.sql',
  'supabase/raetsel-duell-schema.sql', 'supabase/raetsel-duell-daten.sql', 'supabase/karte-schema.sql',
  'supabase/liga-bild-schema.sql', 'supabase/daten-schema.sql', 'supabase/zwei-ligen-schema.sql']) {
  const f = await lauf(db, datei, lies(datei));
  pruefe(`${datei} laeuft`, f === null, f);
}

const DEFS = ['duell_anlegen(text,uuid,uuid,integer)', 'duell_beitreten(text)'];
const quelltexte = async () => {
  const r = {};
  for (const f of DEFS) r[f] = (await db.query(`select pg_get_functiondef('public.${f}'::regprocedure) as t`)).rows[0].t;
  return r;
};
const vorher = await quelltexte();

// meine_daten(): Kopie in dieser Datei, saison-schema.sql und weltrang-schema.sql zeichengleich mit daten-schema.sql
// (Lehre Kaltreview R19-saison 14.11.2026: Flo spielt nur die neue Datei ein)
{
  const fnMeine = (s) => { const a = s.indexOf('create or replace function public.meine_daten()'); if (a < 0) return null;
    return s.slice(a, s.indexOf('\n$$;', s.indexOf('as $$', a)) + 4); };
  const daten = fnMeine(lies('supabase/daten-schema.sql'));
  pruefe('meine_daten in daten-schema.sql nennt duell_gesehen', !!daten && daten.includes("to_regclass('public.duell_gesehen')"));
  // T-029 (#315): dieselbe Fassung traegt den Postfach-Block, sonst nimmt diese Datei ihn beim Einspielen wieder heraus
  pruefe('meine_daten in daten-schema.sql nennt auch postfach_briefe (gleiche Fassung wie postfach-schema.sql)',
    !!daten && daten.includes("to_regclass('public.postfach_briefe')") && daten.includes("'postfach', postfach"));
  // Spieler melden (#346): jede Kopie traegt alle drei Teile, die zuletzt eingespielte gewinnt. Bewusst alt: nur der Auskunft-Rueckweg
  const kopien = readdirSync(path.join(WURZEL, 'supabase')).filter((x) => x.endsWith('.sql') && x !== 'daten-auskunft-zurueck.sql' && fnMeine(lies('supabase/' + x)));
  pruefe('Kopien von meine_daten() gefunden', kopien.length >= 6, kopien.join());
  for (const x of kopien) {
    const fehlt = ['meldungen', 'postfach_briefe', 'duell_gesehen'].filter((t) => !fnMeine(lies('supabase/' + x)).includes(`to_regclass('public.${t}')`));
    pruefe(`meine_daten() in ${x}: Meldungen, Postfach und gemerkte Raetsel`, fehlt.length === 0, fehlt.join());
  }
  for (const d of [VORWAERTS, 'supabase/saison-schema.sql', 'supabase/weltrang-schema.sql']) {
    pruefe(`meine_daten in ${d} == daten-schema.sql, zeichengleich`, fnMeine(lies(d)) === daten);
  }
}

let f = await lauf(db, VORWAERTS, lies(VORWAERTS));
pruefe(`${VORWAERTS} laeuft`, f === null, f);
f = await lauf(db, `${VORWAERTS} (zweites Mal)`, lies(VORWAERTS));
pruefe(`${VORWAERTS} ist wiederholbar`, f === null, f);
f = await lauf(db, RLS, lies(RLS));
pruefe(`${RLS} laeuft ohne FEHLER (rollt zurueck)`, f === null, f);
pruefe('RLS-Test hinterlaesst keine Zeilen', (await db.query('select count(*)::int as n from public.duell_gesehen')).rows[0].n === 0);

const ohne = process.env.GESEHEN_OHNE === '1';
if (ohne) {
  f = await lauf(db, RUECKWEG, lies(RUECKWEG));
  pruefe(`${RUECKWEG} laeuft (GESEHEN_OHNE)`, f === null, f);
}

let nr = 0;
async function konto() {
  nr++;
  const u = `00000000-0000-4000-8000-${String(nr).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email) values ($1, $2)', [u, `g${nr}@example.invalid`]);
  return u;
}
const folgeVon = async (d) => (await db.query('select raetsel from public.duelle where id = $1', [d])).rows[0].raetsel;
const gesehenVon = async (u) => (await db.query('select raetsel from public.duell_gesehen where user_id = $1', [u])).rows.map((r) => r.raetsel);
const schnitt = (a, b) => { const s = new Set(b); return a.filter((x) => s.has(x)); };
// jede k-te Raetsel-ID (nach id sortiert, Rest r) als gesehen eintragen
const sieht = (u, k, r) => db.query(`insert into public.duell_gesehen (user_id, raetsel)
  select $1, x.id from (select d.id, row_number() over (order by d.id) as n from public.duell_raetsel d) x where x.n % $2 = $3
  on conflict do nothing`, [u, k, r]);
const als = async (u) => db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [u]);

// 1. Ohne Gedaechtnis dieselbe Folge wie bisher
if (!ohne) {
  const r = (await db.query(`select bool_and(public.duell_folge_gesehen(s, '{}') = public.duell_folge(s)) as gleich,
      bool_and(public.duell_folge_gesehen(s, null) = public.duell_folge(s)) as gleich_null
    from unnest(array['probe-1', 'probe-2', 'x']) s`)).rows[0];
  pruefe('1: ohne Spieler (leer und null) ergibt duell_folge_gesehen genau duell_folge(saat)', r.gleich && r.gleich_null, JSON.stringify(r));
}

// 2. KI-Duell: Ende verbucht die gezeigten Raetsel (0 bis idx), das naechste Duell meidet sie
{
  const u = await konto();
  const d = (await db.query(`select public.duell_anlegen('ki', $1::uuid, null, 1200) as id`, [u])).rows[0].id;
  await db.query(`update public.duelle set start_am = now() - interval '200 seconds' where id = $1`, [d]);
  await db.query(`update public.duell_spieler set idx = 9, geloest = 7, fehler = 2, zuege = 12 where duell = $1`, [d]);
  const st = (await db.query('select (public.duell_auswerten($1)).status as s', [d])).rows[0].s;
  const folge = await folgeVon(d);
  const g = await gesehenVon(u);
  pruefe('2: KI-Duell ausgewertet', st === 'beendet', st);
  pruefe('2: verbucht genau die 10 gezeigten Raetsel (0 bis idx 9)', g.length === 10 && schnitt(g, folge.slice(0, 10)).length === 10,
    JSON.stringify({ n: g.length }));
  const d2 = (await db.query(`select public.duell_anlegen('ki', $1::uuid, null, 1200) as id`, [u])).rows[0].id;
  const f2 = await folgeVon(d2);
  pruefe('2: naechstes KI-Duell hat 50 Raetsel, keins davon schon gesehen', f2.length === 50 && schnitt(f2, g).length === 0,
    JSON.stringify({ n: f2.length, doppelt: schnitt(f2, g) }));
}

// 3. Spieler ohne einen Zug: nichts verbucht
{
  const u = await konto();
  const d = (await db.query(`select public.duell_anlegen('ki', $1::uuid, null, 1200) as id`, [u])).rows[0].id;
  await db.query(`update public.duelle set status = 'beendet' where id = $1`, [d]);
  pruefe('3: ohne einen Zug wird nichts verbucht', (await gesehenVon(u)).length === 0);
}

// 3b. Ein Raetsel der Folge gibt es nicht mehr: das Duell endet trotzdem, verbucht wird der Rest
{
  const u = await konto();
  const d = (await db.query(`select public.duell_anlegen('ki', $1::uuid, null, 1200) as id`, [u])).rows[0].id;
  await db.query(`update public.duelle set start_am = now() - interval '200 seconds', raetsel[3] = 'gibt-es-nicht' where id = $1`, [d]);
  await db.query(`update public.duell_spieler set idx = 9, geloest = 7, zuege = 12 where duell = $1`, [d]);
  let st = null, fehler = null;
  try { st = (await db.query('select (public.duell_auswerten($1)).status as s', [d])).rows[0].s; } catch (e) { fehler = e.message; }
  const g = await gesehenVon(u);
  pruefe('3b: fehlendes Raetsel in der Folge: Duell endet, die 9 vorhandenen sind verbucht',
    st === 'beendet' && g.length === 9 && !g.includes('gibt-es-nicht'), JSON.stringify({ st, fehler, n: g.length }));
}

// 4. Gegnersuche (gewertet): Raetsel, die EINER der beiden sah, kommen nicht; beide Spieler sind im Duell
{
  const a = await konto();
  const b = await konto();
  await sieht(a, 3, 0);
  await sieht(b, 2, 0);
  const d = (await db.query(`select public.duell_anlegen('gewertet', $1::uuid, $2::uuid, null) as id`, [a, b])).rows[0].id;
  const folge = await folgeVon(d);
  const ga = await gesehenVon(a);
  const gb = await gesehenVon(b);
  const spieler = (await db.query('select count(*)::int as n from public.duell_spieler where duell = $1', [d])).rows[0].n;
  pruefe('4: gewertet: 50 Raetsel, keins von A gesehen, keins von B gesehen',
    folge.length === 50 && schnitt(folge, ga).length === 0 && schnitt(folge, gb).length === 0,
    JSON.stringify({ n: folge.length, a: schnitt(folge, ga).length, b: schnitt(folge, gb).length }));
  pruefe('4: beide Spieler im selben Duell (eine Folge fuer beide)', spieler === 2, spieler);
}

// 5. Freundschaft: der Beitritt rechnet die Folge fuer beide neu
{
  const a = await konto();
  const b = await konto();
  const d = (await db.query(`select public.duell_anlegen('freundschaft', $1::uuid, null, null) as id`, [a])).rows[0].id;
  const alt = await folgeVon(d);
  const code = (await db.query('select code from public.duelle where id = $1', [d])).rows[0].code;
  await db.query(`insert into public.duell_gesehen (user_id, raetsel) select $1, unnest($2::text[])`, [b, alt]);
  await als(b);
  const r = (await db.query('select public.duell_beitreten($1) as r', [code])).rows[0].r;
  await als('');
  const x = (await db.query('select status, b, start_am is not null as gestartet, raetsel from public.duelle where id = $1', [d])).rows[0];
  pruefe('5: Beitritt klappt wie bisher (laeuft, B eingetragen, Start gesetzt)',
    r && r.duell === d && x.status === 'laeuft' && x.b === b && x.gestartet, JSON.stringify({ r, status: x.status }));
  pruefe('5: neue Folge hat 50 Raetsel und keins, das B schon sah', x.raetsel.length === 50 && schnitt(x.raetsel, alt).length === 0,
    JSON.stringify({ n: x.raetsel.length, doppelt: schnitt(x.raetsel, alt).length }));
}

// 6. Alles gesehen: nie ein Abbruch, je Platz das am laengsten nicht gesehene
{
  const u = await konto();
  await db.query(`insert into public.duell_gesehen (user_id, raetsel, zuletzt_am)
    select $1, d.id, now() - make_interval(mins => (row_number() over (order by md5(d.id)))::integer) from public.duell_raetsel d`, [u]);
  const soll = (await db.query(`select g.raetsel from public.duell_gesehen g join public.duell_raetsel d on d.id = g.raetsel
    where g.user_id = $1 and d.rating between 540 and 660 order by g.zuletzt_am limit 1`, [u])).rows[0].raetsel;
  const d = (await db.query(`select public.duell_anlegen('ki', $1::uuid, null, 1200) as id`, [u])).rows[0].id;
  const folge = await folgeVon(d);
  pruefe('6: alles gesehen: trotzdem 50 Raetsel, ohne Doppel', folge.length === 50 && new Set(folge).size === 50, folge.length);
  pruefe('6: Platz 1 ist das am laengsten nicht gesehene im Fenster 540 bis 660', folge[0] === soll, JSON.stringify({ ist: folge[0], soll }));
}

// 7. Datenauskunft: meine_daten nennt die gesehenen Raetsel (nur fuer das eigene Konto)
if (!ohne) {
  const u = await konto();
  await sieht(u, 1000, 1);
  const n = (await gesehenVon(u)).length;
  await als(u);
  const md = (await db.query('select public.meine_daten() as m', [])).rows[0].m;
  await als('');
  const g = md && md.raetsel_duell && md.raetsel_duell.gesehen;
  pruefe('7: meine_daten.raetsel_duell.gesehen listet die eigenen gesehenen Raetsel', Array.isArray(g) && g.length === n && n > 0
    && g.every((x) => x.raetsel && x.zuletzt_am), JSON.stringify({ n, g: g && g.length }));
}

// 8. Konto loeschen nimmt die Zeilen mit
{
  const u = await konto();
  await sieht(u, 500, 1);
  await db.query('delete from auth.users where id = $1', [u]);
  pruefe('8: Konto geloescht: keine gesehen-Zeile bleibt', (await db.query('select count(*)::int as n from public.duell_gesehen where user_id = $1', [u])).rows[0].n === 0);
}

// 9. Rueckweg: Funktionen wortgleich wie vorher, Trigger und neue Funktionen weg, Tabelle bleibt; danach wieder vorwaerts
if (!ohne) {
  f = await lauf(db, RUECKWEG, lies(RUECKWEG));
  pruefe(`${RUECKWEG} laeuft`, f === null, f);
  f = await lauf(db, `${RUECKWEG} (zweites Mal)`, lies(RUECKWEG));
  pruefe(`${RUECKWEG} ist wiederholbar`, f === null, f);
  const nachher = await quelltexte();
  for (const def of DEFS) pruefe(`9: Rueckweg stellt ${def} wortgleich wieder her`, nachher[def] === vorher[def]);
  const rest = (await db.query(`select
      (select count(*)::int from pg_trigger where tgname = 'duell_gesehen_beim_ende') as trigger,
      to_regprocedure('public.duell_folge_gesehen(text,uuid[])') is null as folge_weg,
      to_regclass('public.duell_gesehen') is not null as tabelle_da`)).rows[0];
  pruefe('9: Trigger und Folge-Funktion weg, Tabelle bleibt (kein Datenverlust)', rest.trigger === 0 && rest.folge_weg && rest.tabelle_da, JSON.stringify(rest));
  f = await lauf(db, `${VORWAERTS} (nach Rueckweg)`, lies(VORWAERTS));
  pruefe(`${VORWAERTS} laeuft nach dem Rueckweg wieder`, f === null, f);
}

// 10. Mit dem vorbereiteten KI-Sofort-Ende (raetsel-duell-ki-sofort-schema.sql) verbucht der Trigger genauso
if (!ohne) {
  f = await lauf(db, 'supabase/raetsel-duell-ki-sofort-schema.sql', lies('supabase/raetsel-duell-ki-sofort-schema.sql'));
  pruefe('10: KI-Sofort-Ende laeuft auf der neuen Datei', f === null, f);
  const u = await konto();
  const d = (await db.query(`select public.duell_anlegen('ki', $1::uuid, null, 1200) as id`, [u])).rows[0].id;
  await db.query(`update public.duelle set start_am = now() - interval '200 seconds' where id = $1`, [d]);
  await db.query(`update public.duell_spieler set idx = 3, geloest = 3, zuege = 6 where duell = $1`, [d]);
  const st = (await db.query('select (public.duell_auswerten($1)).status as s', [d])).rows[0].s;
  pruefe('10: mit KI-Sofort-Ende: beendet und 4 Raetsel verbucht', st === 'beendet' && (await gesehenVon(u)).length === 4,
    JSON.stringify({ st, n: (await gesehenVon(u)).length }));
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
