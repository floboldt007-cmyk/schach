// Nachtrag online_haengt (02.12.2026): supabase/online-haengt-nachtrag-schema.sql und sein Rueckweg
// supabase/online-haengt-nachtrag-zurueck.sql. Anlass: live lief die Fassung aus online-schema.sql, weil online-schema.sql
// nach zwei-ligen-schema.sql noch einmal eingespielt wurde (Fassungs-Probe, PR #352).
// 1. Wache: Die Funktionen und revoke-Zeilen sind zeichengleich mit ihren Quellen (zwei-ligen-schema.sql bzw. online-schema.sql).
// 2. PGlite (Postgres als WebAssembly, ohne Netz, ohne Supabase): Kette wie tests/server-zwei-ligen.test.mjs, dann
//    online-schema.sql noch einmal (der Live-Fehler): Abschnitt 14 von zwei-ligen-rls-test.sql ist rot und der Fingerabdruck
//    (dieselbe Formel wie supabase/fassungs-probe.sql) weicht ab. Nach dem Nachtrag: Fingerabdruck wie nach zwei-ligen,
//    Abschnitt 14 gruen, Rechte zu. Nach dem Rueckweg wieder wie online-schema, danach Nachtrag erneut (wiederholbar).
// Laeuft im CI-Job "sql"; lokal nur mit PGlite (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8').replace(/\r\n/g, '\n');
const NACHTRAG = 'supabase/online-haengt-nachtrag-schema.sql';
const RUECKWEG = 'supabase/online-haengt-nachtrag-zurueck.sql';

let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + info : ''));
}

// ---------- 1. Wache: zeichengleich mit der Quelle ----------
// Alle create-Bloecke von online_haengt einer Datei (vom "create or replace function public.online_haengt(" bis "$$;")
const bloecke = (sql) => [...sql.matchAll(/create or replace function public\.online_haengt\([\s\S]*?\n\$\$;/g)].map((m) => m[0]);
const revokes = (sql) => sql.split('\n').filter((z) => /^revoke all on function public\.online_haengt\(/.test(z));
for (const [datei, quelle] of [[NACHTRAG, 'supabase/zwei-ligen-schema.sql'], [RUECKWEG, 'supabase/online-schema.sql']]) {
  const d = lies(datei), q = lies(quelle);
  const bd = bloecke(d), bq = bloecke(q);
  pruefe(`${datei}: zwei Funktionen, zeichengleich mit ${quelle}`, bd.length === 2 && bq.length === 2 && bd.every((b, i) => b === bq[i]),
    `${bd.length} gegen ${bq.length}`);
  pruefe(`${datei}: revoke-Zeilen zeichengleich mit ${quelle}`, JSON.stringify(revokes(d)) === JSON.stringify(revokes(q)) && revokes(d).length === 2,
    JSON.stringify(revokes(d)));
  pruefe(`${datei}: Kopf "EINSPIELEN nur mit Flo"`, d.startsWith('-- EINSPIELEN nur mit Flo.'));
  const ohne = d.replace(/--[^\n]*/g, '');
  pruefe(`${datei}: nichts ausser den zwei Funktionen, revoke und notify`,
    !/\b(drop|delete|update|insert|alter|truncate|grant)\b/i.test(ohne.replace(/\$\$[\s\S]*?\$\$/g, ''))
      && (ohne.match(/create or replace function/g) || []).length === 2);
}

// ---------- 2. PGlite ----------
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
// Kette wie tests/server-zwei-ligen.test.mjs, dann zwei-ligen-schema.sql
const KETTE = ['supabase/schema.sql', 'supabase/abo-schema.sql', 'supabase/online-schema.sql', 'supabase/kronen-schema.sql',
  'supabase/raetsel-duell-schema.sql', 'supabase/raetsel-duell-daten.sql', 'supabase/karte-schema.sql',
  'supabase/liga-bild-schema.sql', 'supabase/daten-schema.sql', 'supabase/zwei-ligen-schema.sql'];

// Fingerabdruck wie supabase/fassungs-probe.sql (prosrc ohne Leerraum, md5) plus Einstellungen
const ABDRUCK = `select pg_get_function_identity_arguments(p.oid) as a,
    md5(regexp_replace(coalesce(p.prosrc, ''), '[ \\t\\n\\r]+', '', 'g')) as h, coalesce(array_to_string(p.proconfig, ';'), '') as c
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'online_haengt' order by 1`;
const RECHTE = `select r.rolname, pg_get_function_identity_arguments(p.oid) as a, has_function_privilege(r.rolname, p.oid, 'execute') as darf
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace cross join (values ('anon'), ('authenticated')) r(rolname)
  where s.nspname = 'public' and p.proname = 'online_haengt'`;

// Abschnitt 14 aus zwei-ligen-rls-test.sql (Haengezeit), mit den zwei Konten, die er braucht
const RLS = lies('supabase/zwei-ligen-rls-test.sql');
const a14 = RLS.indexOf('-- ---------- 14. Haengezeit');
const e14 = RLS.indexOf('-- ---------- ', a14 + 10);
const ABSCHNITT_14 = RLS.slice(a14, e14);
pruefe('Abschnitt 14 aus zwei-ligen-rls-test.sql gefunden', a14 > 0 && e14 > a14 && ABSCHNITT_14.includes('online_haengt'));

const db = new PGlite();
await db.exec(ATTRAPPE);
for (const d of KETTE) await db.exec(lies(d));
await db.exec(`insert into auth.users (id, email) values ('f6000000-0000-4000-8000-000000000006', 'f@example.invalid'),
  ('b8000000-0000-4000-8000-000000000008', 'h@example.invalid') on conflict do nothing;`);

const abdruck = async () => JSON.stringify((await db.query(ABDRUCK)).rows);
const abschnitt14 = async () => { try { await db.exec(ABSCHNITT_14); return null; } catch (e) { return e.message; } };
const rechteZu = async () => (await db.query(RECHTE)).rows.every((r) => r.darf === false);

const soll = await abdruck();
let f = await abschnitt14();
pruefe('Soll (nach zwei-ligen): Abschnitt 14 gruen', f === null, f);

await db.exec(lies('supabase/online-schema.sql'));
const alt = await abdruck();
pruefe('Live-Fehler nachgestellt (online-schema.sql erneut): Fingerabdruck weicht ab', alt !== soll);
f = await abschnitt14();
pruefe('Live-Fehler nachgestellt: Abschnitt 14 rot', f !== null && /Haengezeit/.test(f), f);

await db.exec(lies(NACHTRAG));
pruefe('Nachtrag: Fingerabdruck beider online_haengt wie nach zwei-ligen (Fassungs-Probe GLEICH)', (await abdruck()) === soll);
f = await abschnitt14();
pruefe('Nachtrag: Abschnitt 14 gruen', f === null, f);
pruefe('Nachtrag: anon und authenticated duerfen online_haengt nicht ausfuehren', await rechteZu());

await db.exec(lies(RUECKWEG));
pruefe('Rueckweg: Fingerabdruck wieder wie online-schema.sql', (await abdruck()) === alt);
f = await abschnitt14();
pruefe('Rueckweg: Abschnitt 14 wieder rot (alte 10-Minuten-Regel)', f !== null, f);
pruefe('Rueckweg: Rechte bleiben zu', await rechteZu());

await db.exec(lies(NACHTRAG));
await db.exec(lies(NACHTRAG));
pruefe('Nachtrag wiederholbar (zweimal hintereinander): GLEICH und Abschnitt 14 gruen', (await abdruck()) === soll && (await abschnitt14()) === null);
await db.close();

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
