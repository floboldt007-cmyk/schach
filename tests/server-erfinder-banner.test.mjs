// Erfinder-Banner als Karten-Banner (T-054, supabase/erfinder-banner-schema.sql, eingespielt 02.12.2026). Flo-Regel
// 22.11.2026: "Was du besitzt und traegst, sieht auch dein Gegner", nur mit Beleg vom Server. Der Beleg ist eine Zeile in
// banner_besitz mit quelle 'sonder', angelegt und entfernt nur von Triggern auf sonderstuecke. karte_waehle und karte_von
// bleiben unveraendert (SQL-Warnung im Laufzettel) und pruefen wie immer gegen banner_besitz. Laeuft auf dem Stand wie
// live und noch einmal nach karte-besitz-sicht-schema.sql (andere Fassung von karte_waehle/karte_von).
// Lokal nur mit PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
//   node tests/server-erfinder-banner.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + info : ''));
}
function ende() {
  console.log(`\n${ok}/${gesamt} bestanden`);
  process.exit(ok === gesamt ? 0 : 1);
}

const DATEI = 'supabase/erfinder-banner-schema.sql';
const ZURUECK = 'supabase/erfinder-banner-zurueck.sql';
pruefe('Schema- und Rueckweg-Datei vorhanden', existsSync(path.join(WURZEL, DATEI)) && existsSync(path.join(WURZEL, ZURUECK)));
if (ok < gesamt) ende();
const SCHEMA = lies(DATEI);
const ohneKommentare = (t) => t.split('\n').map((z) => z.replace(/--.*$/, '')).join('\n');
pruefe('kein grant in Schema und Rueckweg', !/\bgrant\b/i.test(ohneKommentare(SCHEMA)) && !/\bgrant\b/i.test(ohneKommentare(lies(ZURUECK))));
pruefe('keine neue Fassung von karte_waehle, karte_von oder karte_konstanten',
  !/function\s+public\.(karte_waehle|karte_von|karte_konstanten)\b/.test(ohneKommentare(SCHEMA)));

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch (e) {
  console.log('FEHLER PGlite fehlt (nur im CI-Job "sql" installiert): ' + e.message);
  process.exit(1);
}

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
// Stand wie live: dieselbe Kette wie tests/server-karte-besitz-sicht.test.mjs (BISHER), dazu die Verwaltung
const LIVE = ['supabase/schema.sql', 'supabase/abo-schema.sql', 'supabase/online-schema.sql', 'supabase/kronen-schema.sql',
  'supabase/raetsel-duell-schema.sql', 'supabase/raetsel-duell-daten.sql', 'supabase/karte-schema.sql',
  'supabase/liga-bild-schema.sql', 'supabase/daten-schema.sql', 'supabase/zwei-ligen-schema.sql', 'supabase/daten-schema.sql',
  'supabase/werkstatt-schema.sql', 'supabase/pionier-schema.sql', 'supabase/karte-elo-schema.sql', 'supabase/karte-sondertitel-schema.sql',
  'supabase/karte-besitz-schema.sql', 'supabase/karte-titel-schema.sql', 'supabase/verwaltung-schema.sql'];

const F = 'f1000000-0000-4000-8000-0000000000f1';   // Flo, Erfinder und Verwalter
const G = 'f2000000-0000-4000-8000-0000000000a2';   // Gegner
const STUECK = 'erfinder-banner-blatt-0';
const BANNER = 'erfinder-blatt-0';

async function lauf(db, name, sql) {
  try { await db.exec(sql); return null; } catch (e) { return `${name}: ${e.message}`; }
}
async function als(db, uid, sql) {
  await db.exec(`select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', false); set role authenticated;`);
  try { return (await db.query(sql)).rows[0]; } catch (e) { return { fehler: e.message }; } finally {
    await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`);
  }
}
const waehle = (db, uid, banner) => als(db, uid, `select public.karte_waehle('${banner}', null, null, 'P', 'standard', 'ohne') as r`);
const zeigt = async (db, uid) => (await db.query(`select public.karte_von('${uid}') ->> 'banner' as b`)).rows[0].b;
const besitz = async (db, uid) => (await db.query(`select quelle from public.banner_besitz where user_id = '${uid}' and banner = '${BANNER}'`)).rows;
const gibStueck = (db, uid) => db.exec(`insert into public.sonderstuecke (stueck_id, art, user_id) values ('${STUECK}', 'banner', ${uid ? `'${uid}'` : 'null'})
  on conflict (stueck_id) do update set user_id = excluded.user_id`);

async function neueDb() {
  const db = new PGlite();
  let f = await lauf(db, 'Attrappe', ATTRAPPE);
  for (const d of LIVE) f = f || await lauf(db, d, lies(d));
  if (!f) await db.exec(`insert into auth.users (id, email) values ('${F}', 'f@x'), ('${G}', 'g@x');
    insert into public.verwalter (user_id) values ('${F}');`);
  return { db, f };
}

// ---------- Teil 1: Bestandsstueck vor dem Einspielen wird nachgetragen ----------
for (const fassung of ['live', 'nach karte-besitz-sicht']) {
  const { db, f } = await neueDb();
  pruefe(`[${fassung}] Stand wie live laeuft`, !f, f);
  if (f) ende();
  await gibStueck(db, F);
  pruefe(`[${fassung}] vorher: Erfinder-Banner ist nicht waehlbar (KARTE_BANNER)`, /KARTE_BANNER/.test((await waehle(db, F, BANNER)).fehler || ''));

  let e = await lauf(db, DATEI, SCHEMA);
  pruefe(`[${fassung}] erfinder-banner-schema.sql laeuft`, !e, e);
  e = await lauf(db, DATEI + ' (zweites Mal)', SCHEMA);
  pruefe(`[${fassung}] wiederholbar`, !e, e);
  if (fassung !== 'live') {
    e = await lauf(db, 'karte-besitz-sicht-schema.sql', lies('supabase/karte-besitz-sicht-schema.sql'));
    pruefe(`[${fassung}] karte-besitz-sicht-schema.sql laeuft danach`, !e, e);
  }
  pruefe(`[${fassung}] Bestandsstueck: Beleg mit quelle sonder nachgetragen`, JSON.stringify(await besitz(db, F)) === '[{"quelle":"sonder"}]', JSON.stringify(await besitz(db, F)));
  const w = await waehle(db, F, BANNER);
  pruefe(`[${fassung}] Erfinder waehlt das Banner`, !w.fehler, w.fehler);
  pruefe(`[${fassung}] karte_von zeigt dem Gegner das Erfinder-Banner`, await zeigt(db, F) === BANNER, await zeigt(db, F));
  const k = await als(db, F, `select public.karte_mein_stand() -> 'banner' as b`);
  pruefe(`[${fassung}] karte_mein_stand listet es in den eigenen Bannern`, !k.fehler && (k.b || []).includes(BANNER), k.fehler || JSON.stringify(k.b));

  // ohne Stueck: kein Banner
  pruefe(`[${fassung}] Gegner ohne Stueck: KARTE_BANNER`, /KARTE_BANNER/.test((await waehle(db, G, BANNER)).fehler || ''));
  const selbst = await als(db, G, `insert into public.banner_besitz (user_id, banner, quelle) values ('${G}', '${BANNER}', 'sonder')`);
  pruefe(`[${fassung}] Spieler kann sich den Beleg nicht selbst schreiben`, !!selbst.fehler, 'ging durch');
  const verw = await als(db, F, `select public.verwaltung_banner('${G}', '${BANNER}', true)`);
  pruefe(`[${fassung}] Verwaltung kann das Erfinder-Banner nicht vergeben`, /VERWALTUNG_BANNER_UNBEKANNT/.test(verw.fehler || ''), verw.fehler || 'ging durch');

  // Besitzerwechsel und Entziehen
  await gibStueck(db, G);
  pruefe(`[${fassung}] Besitzerwechsel: alter Besitzer verliert den Beleg, neuer bekommt ihn`,
    (await besitz(db, F)).length === 0 && (await besitz(db, G)).length === 1);
  pruefe(`[${fassung}] alter Besitzer: gespeicherte Wahl zeigt wieder start`, await zeigt(db, F) === 'start', await zeigt(db, F));
  await gibStueck(db, null);
  pruefe(`[${fassung}] Stueck ohne Besitzer: kein Beleg mehr`, (await besitz(db, G)).length === 0);
  await gibStueck(db, F);
  await db.exec(`delete from public.sonderstuecke where stueck_id = '${STUECK}'`);
  pruefe(`[${fassung}] Stueck geloescht: Beleg weg`, (await besitz(db, F)).length === 0);
  // ein anderes Sonderstueck legt keinen Banner-Beleg an
  await db.exec(`insert into public.sonderstuecke (stueck_id, art, user_id) values ('erfinder-titel', 'titel', '${F}')`);
  pruefe(`[${fassung}] anderes Sonderstueck: kein Banner-Beleg`, (await db.query(`select count(*)::int as n from public.banner_besitz where quelle = 'sonder'`)).rows[0].n === 0);
  // Verwaltung entzieht keinen sonder-Beleg
  await gibStueck(db, F);
  const weg = await als(db, F, `select public.verwaltung_banner('${F}', '${BANNER}', false)`);
  pruefe(`[${fassung}] Verwaltung nimmt den sonder-Beleg nicht weg`, (await besitz(db, F)).length === 1, weg.fehler || 'Beleg fehlt');

  // Rueckweg
  e = await lauf(db, ZURUECK, lies(ZURUECK));
  pruefe(`[${fassung}] Rueckweg laeuft`, !e, e);
  pruefe(`[${fassung}] Rueckweg: Beleg weg, Gegner sieht start`, (await besitz(db, F)).length === 0 && await zeigt(db, F) === 'start', await zeigt(db, F));
  const rest = (await db.query(`select count(*)::int as n from pg_trigger where tgname like 'erfinder_banner%'`)).rows[0].n;
  pruefe(`[${fassung}] Rueckweg: Trigger weg`, rest === 0, rest);
  const check = await lauf(db, 'liga-banner', `insert into public.banner_besitz (user_id, banner, quelle) values ('${G}', 'saison-holz', 'verwaltung')`);
  pruefe(`[${fassung}] Rueckweg: Quelle verwaltung bleibt erlaubt`, !check, check);
  e = await lauf(db, ZURUECK + ' (zweites Mal)', lies(ZURUECK));
  pruefe(`[${fassung}] Rueckweg wiederholbar`, !e, e);
  e = await lauf(db, DATEI + ' (nach Rueckweg)', SCHEMA);
  pruefe(`[${fassung}] nach dem Rueckweg wieder einspielbar, Beleg wieder da`, !e && (await besitz(db, F)).length === 1, e);
  await db.close();
}

// ---------- RLS-Test-Datei (fuer den SQL Editor) laeuft hier mit ----------
{
  const { db } = await neueDb();
  await db.exec(SCHEMA);
  let e = await lauf(db, 'erfinder-banner-rls-test.sql', lies('supabase/erfinder-banner-rls-test.sql'));
  pruefe('erfinder-banner-rls-test.sql besteht auf dem Stand nach dem Einspielen', !e, e);
  await db.close();
}

// ---------- Warnung in supabase/ANLEITUNG.md: Verwaltungs-SQL scheitert, solange 'sonder'-Zeilen da sind ----------
for (const datei of ['supabase/verwaltung-schema.sql', 'supabase/verwaltung-zurueck.sql']) {
  const { db } = await neueDb();
  await db.exec(SCHEMA);
  await gibStueck(db, F);
  let e = await lauf(db, datei, lies(datei));
  await db.exec('rollback;');
  pruefe(`${datei} scheitert am Check, solange 'sonder'-Zeilen da sind`, /banner_besitz_quelle/.test(e || ''), e || 'lief durch');
  e = await lauf(db, ZURUECK, lies(ZURUECK)) || await lauf(db, datei, lies(datei));
  pruefe(`${datei} laeuft nach erfinder-banner-zurueck.sql`, !e, e);
  if (datei.endsWith('verwaltung-schema.sql')) {
    e = await lauf(db, DATEI, SCHEMA);
    pruefe('danach erfinder-banner-schema.sql: Beleg wieder da', !e && (await besitz(db, F)).length === 1, e);
  }
  await db.close();
  // Ohne 'sonder'-Zeilen laeuft die Datei durch, der Trigger bliebe aber mit einem Check ohne 'sonder' zurueck
  const leer = (await neueDb()).db;
  await leer.exec(SCHEMA);
  e = await lauf(leer, datei, lies(datei));
  pruefe(`${datei} laeuft bei 0 Zeilen auch ohne Rueckweg durch`, !e, e);
  e = await gibStueck(leer, F).then(() => null, (x) => x.message);
  pruefe(`${datei} ohne Rueckweg: danach scheitert das Vergeben am Check`, /banner_besitz_quelle/.test(e || ''), e || 'lief durch');
  await leer.close();
  const gut = (await neueDb()).db;
  await gut.exec(SCHEMA);
  e = await lauf(gut, ZURUECK, lies(ZURUECK)) || await lauf(gut, datei, lies(datei)) || await gibStueck(gut, F).then(() => null, (x) => x.message);
  pruefe(`${datei} nach dem Rueckweg bei 0 Zeilen: Vergeben geht`, !e, e);
  await gut.close();
}
{
  const a = lies('supabase/ANLEITUNG.md');
  const t = a.slice(a.indexOf('**Erfinder-Banner (eingespielt'), a.indexOf('**Rückweg:** `supabase/verwaltung-zurueck.sql`'));
  pruefe('ANLEITUNG: Rueckweg immer zuerst, ohne Bedingung', /immer, ohne\s+Bedingung/.test(t) && !/Bei mehr als 0/.test(t));
}
ende();
