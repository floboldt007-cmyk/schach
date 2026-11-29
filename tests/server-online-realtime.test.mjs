// Vorschlag Realtime fuer Online-Partien (supabase/online-realtime-schema.sql, T-033, noch nicht eingespielt): fuehrt die
// bisherigen Schemas, die Ergaenzung und den Rueckweg WIRKLICH aus, in PGlite (ohne Netz, ohne Supabase). Die Ergaenzung
// nimmt nur partien_online in die Publication supabase_realtime auf, wiederholbar; eine schon vorhandene Mitgliedschaft
// bleibt; Policies, Rechte und Daten bleiben unveraendert; ohne Publication bricht sie mit klarer Meldung ab; der
// Rueckweg nimmt die Tabelle wieder heraus und ist ebenfalls wiederholbar.
// Lokal nur mit PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
//   node tests/server-online-realtime.test.mjs
import { readFileSync } from 'node:fs';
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

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch (e) {
  console.log('FEHLER PGlite fehlt (nur im CI-Job "sql" installiert): ' + e.message);
  process.exit(1);
}

// wie tests/server-online-elo.test.mjs (Supabase-Rollen und auth.uid() nachgebaut)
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
const BISHER = ['supabase/schema.sql', 'supabase/abo-schema.sql', 'supabase/online-schema.sql'];
const SCHEMA = lies('supabase/online-realtime-schema.sql');
const ZURUECK = lies('supabase/online-realtime-zurueck.sql');

async function lauf(db, name, sql) {
  try { await db.exec(sql); return null; } catch (e) { return `${name}: ${e.message}`; }
}
async function neueDb({ publication = true } = {}) {
  const db = new PGlite();
  let f = await lauf(db, 'Attrappe', ATTRAPPE);
  for (const d of BISHER) f = f || await lauf(db, d, lies(d));
  // In Supabase gibt es die Publication immer (anfangs ohne Tabellen)
  if (publication) f = f || await lauf(db, 'Publication', 'create publication supabase_realtime;');
  return { db, f };
}
const mitglied = async (db) => (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`)).rows.map((r) => r.tablename).join(',');
const zustand = async (db) => JSON.stringify({
  policies: (await db.query(`select policyname, cmd, qual from pg_policies where schemaname = 'public' and tablename = 'partien_online' order by 1`)).rows,
  rechte: (await db.query(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'partien_online' order by 1, 2`)).rows,
  rls: (await db.query(`select relrowsecurity from pg_class where oid = 'public.partien_online'::regclass`)).rows,
});

{
  const { db, f } = await neueDb();
  pruefe('Bisherige Schemas laufen in PGlite', f === null, f);
  const vorher = await zustand(db);
  const zeilen = (await db.query('select count(*)::int as n from public.partien_online')).rows[0].n;
  let x = await lauf(db, 'online-realtime-schema.sql', SCHEMA);
  pruefe('Ergaenzung laeuft', x === null, x);
  pruefe('Danach ist genau partien_online Mitglied von supabase_realtime', await mitglied(db) === 'partien_online', await mitglied(db));
  x = await lauf(db, 'online-realtime-schema.sql (2.)', SCHEMA);
  pruefe('Ergaenzung ist wiederholbar (zweiter Lauf ohne Fehler, weiter genau eine Mitgliedschaft)', x === null && await mitglied(db) === 'partien_online', x);
  pruefe('Policies, Tabellenrechte und RLS bleiben unveraendert', await zustand(db) === vorher);
  pruefe('Keine Daten veraendert', (await db.query('select count(*)::int as n from public.partien_online')).rows[0].n === zeilen);
  x = await lauf(db, 'online-realtime-zurueck.sql', ZURUECK);
  pruefe('Rueckweg laeuft und nimmt partien_online wieder heraus', x === null && await mitglied(db) === '', x);
  x = await lauf(db, 'online-realtime-zurueck.sql (2.)', ZURUECK);
  pruefe('Rueckweg ist wiederholbar', x === null && await mitglied(db) === '', x);
  pruefe('Nach dem Rueckweg: Policies, Rechte und RLS wie vorher', await zustand(db) === vorher);
  await db.close();
}
{
  // Gegenprobe: ohne Publication (falsche Datenbank) bricht die Ergaenzung ab statt still nichts zu tun
  const { db, f } = await neueDb({ publication: false });
  const x = await lauf(db, 'online-realtime-schema.sql', SCHEMA);
  pruefe('Ohne Publication supabase_realtime: klarer Abbruch', f === null && /Publication supabase_realtime fehlt/.test(x || ''), x);
  await db.close();
}
{
  // schon vorher Mitglied (z. B. im Dashboard eingeschaltet): Ergaenzung aendert nichts
  const { db, f } = await neueDb();
  const y = f || await lauf(db, 'vorher Mitglied', 'alter publication supabase_realtime add table public.partien_online;');
  const x = await lauf(db, 'online-realtime-schema.sql', SCHEMA);
  pruefe('Schon Mitglied: Ergaenzung laeuft ohne Fehler und laesst es dabei', y === null && x === null && await mitglied(db) === 'partien_online', y || x);
  await db.close();
}
{
  // statisch: die Dateien fassen nichts anderes an
  const ohneKommentar = (s) => s.split('\n').filter((z) => !/^\s*--/.test(z)).join('\n').toLowerCase();
  const s = ohneKommentar(SCHEMA);
  const z = ohneKommentar(ZURUECK);
  pruefe('Ergaenzung: nur "alter publication supabase_realtime add table public.partien_online", keine Policy, kein Recht, kein Loeschen',
    (s.match(/alter publication/g) || []).length === 1 && /alter publication supabase_realtime add table public\.partien_online;/.test(s)
    && !/\b(create|drop|alter)\s+policy\b|\bgrant\b|\brevoke\b|\bdelete\b|\btruncate\b|\bdrop table\b|\bupdate\b/.test(s));
  pruefe('Rueckweg: nur "alter publication supabase_realtime drop table public.partien_online"',
    (z.match(/alter publication/g) || []).length === 1 && /alter publication supabase_realtime drop table public\.partien_online;/.test(z)
    && !/\b(create|drop|alter)\s+policy\b|\bgrant\b|\brevoke\b|\bdelete\b|\btruncate\b|\bupdate\b/.test(z));
  pruefe('App: Schalter ONLINE_REALTIME steht auf false, solange die Ergaenzung nicht eingespielt ist',
    /export const ONLINE_REALTIME = false;/.test(lies('js/konto-config.js')));
}

console.log(`${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
