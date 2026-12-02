// Datenauskunft (Art. 15/20, G-002 AC-06), Server-Seite: spielt ALLE Schemata in PGlite ein (Postgres als WebAssembly,
// ohne Netz, ohne Supabase) und prueft zweierlei:
//   1. Vollstaendigkeit: Jede Tabelle in public kommt in meine_daten() vor ODER steht unten in KEIN_KONTOBEZUG mit Grund.
//      Eine neue Tabelle macht diesen Test rot, bis jemand entschieden hat, ob sie in die Auskunft gehoert.
//   2. Inhalt: Fuer die Teile, die am 09.11.2026 dazukamen (Coach, Schule, Abo-Ereignisse, Editions-Ereignisse), liefert
//      meine_daten() die eigenen Zeilen und keine fremden.
// Laeuft im CI-Job "sql" (.github/workflows/tests.yml); lokal nur, wenn PGlite im Arbeitsbaum liegt
// (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
//   node tests/server-daten.test.mjs
//
// WICHTIG: Die Auth-Attrappe bildet Supabase nur naeherungsweise nach (wie in tests/server-kronen.test.mjs). Ein gruener
// Lauf hier ersetzt NICHT den einmaligen Lauf von daten-rls-test.sql im Supabase SQL Editor vor dem Einspielen.
import { readFileSync, readdirSync } from 'node:fs';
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

// Tabellen ohne Personenbezug zum Konto (oder bewusst nicht in der Auskunft), je mit Grund
const KEIN_KONTOBEZUG = {
  produkte: 'Katalog der Abo-Produkte, gleich fuer alle',
  editionen: 'Katalog der limitierten Editionen, gleich fuer alle',
  duell_raetsel: 'Raetsel-Sammlung (Lichess), gleich fuer alle',
  kronen_schalter: 'eine Schalter-Zeile fuer den Server',
  zaehler_tag: 'Tageszaehler je Schluessel, ohne Konto (zaehler-schema.sql)',
};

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

// Reihenfolge wie in supabase/ANLEITUNG.md: die Datenauskunft zuletzt, weil sie alle Teile mit ausgibt
const SCHEMATA = ['schema', 'online-schema', 'freunde-schema', 'abo-schema', 'werkstatt-schema', 'pionier-schema',
  'coach-schema', 'schule-schema', 'kronen-schema', 'zaehler-schema', 'karte-schema', 'raetsel-duell-schema',
  'liga-bild-schema', 'zwei-ligen-schema', 'karte-sondertitel-schema', 'weltrang-schema', 'melden-schema', 'daten-schema'];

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
for (const d of SCHEMATA) {
  const f = await lauf(db, d, lies(`supabase/${d}.sql`));
  pruefe(d + '.sql laeuft', f === null, f);
}
let f = await lauf(db, 'daten-schema.sql (zweites Mal)', lies('supabase/daten-schema.sql'));
pruefe('daten-schema.sql ist wiederholbar', f === null, f);

// ---------- 1. Vollstaendigkeit ----------
async function rumpf() {
  const r = await db.query(`select pg_get_functiondef('public.meine_daten()'::regprocedure) as d`);
  return r.rows[0].d;
}
const tabellen = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname not like '\\_backup\\_%' order by 1`)).rows.map((r) => r.relname);
pruefe('alle Schemata zusammen ergeben mehr als 40 Tabellen', tabellen.length > 40, tabellen.length);
let def = await rumpf();
const fehlt = tabellen.filter((t) => !KEIN_KONTOBEZUG[t] && !def.includes(`public.${t} `));
pruefe('jede Tabelle steht in meine_daten() oder in KEIN_KONTOBEZUG', fehlt.length === 0, fehlt.join(', '));
const veraltet = Object.keys(KEIN_KONTOBEZUG).filter((t) => !tabellen.includes(t));
pruefe('KEIN_KONTOBEZUG nennt nur Tabellen, die es gibt', veraltet.length === 0, veraltet.join(', '));
// Gegenprobe: eine Tabelle mit Konto-Spalte in KEIN_KONTOBEZUG waere ein Widerspruch
const mitKonto = (await db.query(`select distinct cl.relname from pg_constraint co
  join pg_class cl on cl.oid = co.conrelid join pg_namespace n on n.oid = cl.relnamespace
  where co.contype = 'f' and co.confrelid = 'auth.users'::regclass and n.nspname = 'public'`)).rows.map((r) => r.relname);
const widerspruch = mitKonto.filter((t) => KEIN_KONTOBEZUG[t]);
pruefe('keine Tabelle mit Verweis auf auth.users gilt als ohne Kontobezug', widerspruch.length === 0, widerspruch.join(', '));

// ---------- 2. Inhalt der neuen Teile: eigene Zeilen ja, fremde nein ----------
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
f = await lauf(db, 'Testdaten', `
insert into auth.users (id, email) values ('${A}', 'a@a.de'), ('${B}', 'b@b.de');
insert into public.coach_nutzung (user_id, tag, anzahl) values ('${A}', '2026-11-08', 3), ('${B}', '2026-11-08', 7);
insert into public.schule_versuche (user_id, tag, anzahl) values ('${A}', '2026-11-08', 2), ('${B}', '2026-11-08', 4);
insert into public.klassen (id, name, code, leitung) values
  ('00000000-0000-4000-8000-0000000000a1', 'Klasse Anna', 'ABCDEF', '${A}'),
  ('00000000-0000-4000-8000-0000000000b1', 'Klasse Bert', 'BCDEFG', '${B}');
insert into public.klassen_aufgaben (klasse, titel, art, ziel) values
  ('00000000-0000-4000-8000-0000000000a1', 'Aufgabe von Anna', 'bot', '{}'),
  ('00000000-0000-4000-8000-0000000000b1', 'Aufgabe von Bert', 'bot', '{}');
insert into public.klassen_mitglieder (id, klasse, user_id, anzeigename) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000b1', '${A}', 'Anni'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000a1', '${B}', 'Berti');
insert into public.klassen_fortschritt (mitglied, klasse, sterne) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000b1', 5),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000a1', 9);
insert into public.abos (user_id, status, gueltig_bis, quelle, kunde_id) values ('${A}', 'aktiv', now() + interval '30 days', 'stripe', 'cus_Anna1');
insert into public.stripe_ereignisse (id, typ, erstellt, kunde_id, user_id) values
  ('evt_AnnaMitKonto', 'invoice.paid', now(), 'cus_Anna1', '${A}'),
  ('evt_AnnaOhneKonto', 'invoice.paid', now(), 'cus_Anna1', null),
  ('evt_BertMitKonto', 'invoice.paid', now(), 'cus_Bert1', '${B}');
insert into public.editionen (produkt_id, name, auflage, verkauf_ab, verkauf_bis) values ('test-edition', 'Test', 10, now(), now() + interval '1 day');
insert into public.reservierungen (id, produkt_id, user_id) values
  ('00000000-0000-4000-8000-0000000000a3', 'test-edition', '${A}'),
  ('00000000-0000-4000-8000-0000000000b3', 'test-edition', '${B}');
insert into public.edition_ereignisse (id, typ, erstellt, reservierung_id) values
  ('evt_EditionAnna', 'checkout.session.expired', now(), '00000000-0000-4000-8000-0000000000a3'),
  ('evt_EditionBert', 'checkout.session.expired', now(), '00000000-0000-4000-8000-0000000000b3');
insert into public.meldungen (melder, gemeldet, grund, notiz, gemeldeter_name, tag) values
  ('${A}', '${B}', 'verhalten', 'Anna meldet Bert', 'Bert_B', '2026-12-01'),
  ('${B}', '${A}', 'name', 'Bert meldet Anna', 'Anna_A', '2026-12-01');
`);
pruefe('Testdaten fuer A und B angelegt', f === null, f);

async function auskunft(uid) {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try {
    return (await db.query('select public.meine_daten() as d')).rows[0].d;
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}
let d = await auskunft(A);
const text = JSON.stringify(d);
pruefe('Auskunft fuer A kommt', d && d.konto && d.konto.email === 'a@a.de', text.slice(0, 200));
pruefe('bisherige Schluessel bleiben', ['profil', 'partien_archiv', 'nutzung', 'freunde', 'kronen', 'karte', 'raetsel_duell',
  'abo', 'besitz', 'reservierungen'].every((k) => k in d), Object.keys(d).join());
pruefe('coach: eigene Nutzung je Tag', d.coach && d.coach.nutzung.length === 1 && d.coach.nutzung[0].anzahl === 3, JSON.stringify(d.coach));
const s = d.schule || {};
pruefe('schule: geleitete Klasse mit eigener Aufgabe', s.geleitete_klassen?.length === 1 && s.geleitete_klassen[0].name === 'Klasse Anna'
  && s.geleitete_klassen[0].aufgaben?.length === 1 && s.geleitete_klassen[0].aufgaben[0].titel === 'Aufgabe von Anna', JSON.stringify(s));
pruefe('schule: eigene Mitgliedschaft mit Fortschritt', s.mitgliedschaften?.length === 1 && s.mitgliedschaften[0].anzeigename === 'Anni'
  && s.mitgliedschaften[0].klasse === 'Klasse Bert' && s.mitgliedschaften[0].fortschritt?.sterne === 5, JSON.stringify(s));
pruefe('schule: eigene Beitrittsversuche', s.beitrittsversuche?.length === 1 && s.beitrittsversuche[0].anzahl === 2, JSON.stringify(s));
const ev = (d.abo_ereignisse || []).map((e) => e.id).sort().join();
pruefe('abo_ereignisse: eigene, auch ohne Konto-Verweis ueber die Kundennummer', ev === 'evt_AnnaMitKonto,evt_AnnaOhneKonto', ev);
const ed = (d.edition_ereignisse || []).map((e) => e.id).join();
pruefe('edition_ereignisse: nur die zur eigenen Reservierung', ed === 'evt_EditionAnna', ed);
// Spieler melden (T-012 Teil B): die selbst abgegebene Meldung mit dem Namen von damals, ohne Konto-Kennungen;
// die Meldung UEBER A (von B) fehlt, sonst verriete die Auskunft den Melder. B steht unten in "fremd": auch die
// Konto-Kennung des Gemeldeten darf nicht in A's Auskunft stehen.
const me = d.meldungen || [];
pruefe('meldungen: die eine selbst abgegebene, mit Name von damals', me.length === 1 && me[0].notiz === 'Anna meldet Bert'
  && me[0].gemeldeter_name === 'Bert_B' && me[0].grund === 'verhalten' && me[0].stand === 'offen', JSON.stringify(me));
pruefe('meldungen: ohne Konto-Kennungen (melder, gemeldet, id)', me.every((m) => !('melder' in m) && !('gemeldet' in m) && !('id' in m)),
  JSON.stringify(me));
const fremd = ['Berti', 'Aufgabe von Bert', 'evt_BertMitKonto', 'evt_EditionBert', B, '"sterne": 9', '"anzahl": 7', '"anzahl": 4',
  'Bert meldet Anna']
  .filter((x) => text.includes(x) || JSON.stringify(d, null, 1).includes(x));
pruefe('keine fremden Daten in der Auskunft von A', fremd.length === 0, fremd.join(', '));

d = await auskunft(B);
pruefe('B sieht die eigene Klasse und nichts von A', d.schule?.geleitete_klassen?.[0]?.name === 'Klasse Bert'
  && !JSON.stringify(d).includes('Anni') && !JSON.stringify(d).includes('evt_Anna'), JSON.stringify(d.schule));
pruefe('B sieht nur die eigene Meldung, nicht die von A ueber B', (d.meldungen || []).length === 1
  && d.meldungen[0].notiz === 'Bert meldet Anna' && !JSON.stringify(d).includes('Anna meldet Bert'), JSON.stringify(d.meldungen));

// anon darf nicht
let anonFehler = null;
try {
  await db.exec('set role anon;');
  await db.query('select public.meine_daten()');
} catch (e) { anonFehler = e.message; } finally { await db.exec('reset role;'); }
pruefe('anon darf meine_daten() nicht aufrufen', anonFehler !== null, anonFehler);

// ---------- Rueckweg: alte Funktion, danach wieder die neue ----------
// Kaltreview Paket 2: diese Fassung kennt die Weltrangliste nicht, die Zustimmung darf nicht still aus der Auskunft fallen
f = await lauf(db, 'daten-auskunft-zurueck.sql', lies('supabase/daten-auskunft-zurueck.sql'));
pruefe('daten-auskunft-zurueck.sql bricht ab, solange die Weltrangliste eingespielt ist', /ZUERST supabase\/weltrang-zurueck\.sql/.test(f || ''), f);
d = await auskunft(A);
pruefe('nach dem Abbruch: die Auskunft nennt die Weltrangliste weiter', d && 'weltrang' in (d.kronen || {}), Object.keys(d?.kronen || {}).join());
f = await lauf(db, 'weltrang-zurueck.sql', lies('supabase/weltrang-zurueck.sql'));
pruefe('weltrang-zurueck.sql laeuft', f === null, f);
// Spieler melden (T-012 Teil B): die alte Fassung kennt public.meldungen nicht. Solange die Tabelle besteht, bricht
// sie ab, auch leer (spaetere Meldungen fehlten sonst still) und auch nach melden-zurueck.sql (das die Tabelle stehen
// laesst); erst Flos Entscheid (hier: entfernen) gibt den Weg frei.
f = await lauf(db, 'daten-auskunft-zurueck.sql', lies('supabase/daten-auskunft-zurueck.sql'));
pruefe('daten-auskunft-zurueck.sql bricht ab, solange Meldungen liegen', /ZUERST ueber public\.meldungen entscheiden/.test(f || ''), f);
d = await auskunft(A);
pruefe('nach dem Abbruch: die Auskunft nennt die eigene Meldung weiter', (d?.meldungen || []).length === 1, JSON.stringify(d?.meldungen));
f = await lauf(db, 'melden-zurueck.sql', lies('supabase/melden-zurueck.sql'));
pruefe('melden-zurueck.sql laeuft', f === null, f);
f = await lauf(db, 'daten-auskunft-zurueck.sql', lies('supabase/daten-auskunft-zurueck.sql'));
pruefe('nach melden-zurueck.sql bricht es weiter ab (die Meldungen liegen noch)', /ZUERST ueber public\.meldungen entscheiden/.test(f || ''), f);
f = await lauf(db, 'Flos Entscheid: Meldungen leeren', 'delete from public.meldungen;');
pruefe('Meldungen geleert', f === null, f);
f = await lauf(db, 'daten-auskunft-zurueck.sql', lies('supabase/daten-auskunft-zurueck.sql'));
pruefe('auch bei leerer Meldungs-Tabelle bricht es ab', /ZUERST ueber public\.meldungen entscheiden/.test(f || ''), f);
f = await lauf(db, 'Flos Entscheid: Tabelle entfernen', 'drop table if exists public.meldungen;');
pruefe('Meldungs-Tabelle entfernt', f === null, f);
// Gemerkte Raetsel (T-077), Postfach (T-029): solange die Tabelle da ist (auch leer, der Trigger schreibt weiter),
// bricht der Auskunft-Rueckweg ab
const WEGWEISER = { duell_gesehen: 'raetsel-duell-gesehen-zurueck.sql laesst sie stehen, Entscheid Flo', postfach_briefe: 'supabase/postfach-zurueck.sql' };
for (const [tab, form, werte, teil] of [
  ['duell_gesehen', 'user_id uuid, raetsel text, zuletzt_am timestamptz default now()', `(user_id, raetsel) values ('${A}', 'r-anna')`, (x) => x.raetsel_duell?.gesehen],
  ['postfach_briefe', 'id uuid default gen_random_uuid(), user_id uuid, art text, erstellt_am timestamptz default now()', `(user_id, art) values ('${A}', 'begruessung')`, (x) => x.postfach]]) {
  f = await lauf(db, tab, `create table public.${tab} (${form}); insert into public.${tab} ${werte};`);
  pruefe(`Tabelle ${tab} mit Zeile angelegt`, f === null, f);
  d = await auskunft(A);
  pruefe(`die Auskunft nennt ${tab}`, teil(d)?.length === 1, JSON.stringify(teil(d)));
  f = await lauf(db, 'daten-auskunft-zurueck.sql', lies('supabase/daten-auskunft-zurueck.sql'));
  pruefe(`daten-auskunft-zurueck.sql bricht ab, solange ${tab} besteht`, /ZUERST /.test(f || '') && (f || '').includes(WEGWEISER[tab]), f);
  f = await lauf(db, 'leeren', `delete from public.${tab};`);
  pruefe(`${tab} geleert`, f === null, f);
  f = await lauf(db, 'daten-auskunft-zurueck.sql', lies('supabase/daten-auskunft-zurueck.sql'));
  pruefe(`daten-auskunft-zurueck.sql bricht auch ab, wenn ${tab} leer ist`, /ZUERST /.test(f || '') && (f || '').includes(WEGWEISER[tab]), f);
  f = await lauf(db, 'entfernen', `drop table public.${tab};`);
  pruefe(`${tab} entfernt`, f === null, f);
}
f = await lauf(db, 'daten-auskunft-zurueck.sql', lies('supabase/daten-auskunft-zurueck.sql'));
pruefe('nach weltrang-zurueck.sql und entfernter Meldungs-Tabelle laeuft daten-auskunft-zurueck.sql', f === null, f);
d = await auskunft(A);
pruefe('nach dem Rueckweg: alte Auskunft ohne die neuen Teile', d && !('coach' in d) && 'kronen' in d, Object.keys(d || {}).join());
f = await lauf(db, 'weltrang-schema.sql (nach Rueckweg)', lies('supabase/weltrang-schema.sql'));
pruefe('weltrang-schema.sql laesst sich danach wieder einspielen', f === null, f);
f = await lauf(db, 'daten-schema.sql (nach Rueckweg)', lies('supabase/daten-schema.sql'));
pruefe('daten-schema.sql laesst sich danach wieder einspielen', f === null, f);
d = await auskunft(A);
pruefe('danach ist die volle Auskunft wieder da', d && 'coach' in d && 'schule' in d && 'weltrang' in (d.kronen || {}), Object.keys(d || {}).join());
f = await lauf(db, 'melden-schema.sql (nach Rueckweg)', lies('supabase/melden-schema.sql'));
pruefe('melden-schema.sql laesst sich danach wieder einspielen, die Auskunft hat den Teil meldungen', f === null
  && Array.isArray((await auskunft(A)).meldungen), f);

// Gleichstand mit Postfach (#315) und gemerkten Raetseln (#340): jede Kopie von meine_daten() traegt alle drei Teile, sonst
// verliert die Auskunft einen davon, je nachdem, welche Datei zuletzt laeuft. Nur daten-auskunft-zurueck.sql ist bewusst alt.
const kopien = readdirSync(path.join(WURZEL, 'supabase')).filter((x) => x.endsWith('.sql') && x !== 'daten-auskunft-zurueck.sql'
  && /function public\.meine_daten\(/.test(lies('supabase/' + x)));
pruefe('Kopien von meine_daten() gefunden', kopien.length >= 5, kopien.join());
for (const x of kopien) {
  const s = lies('supabase/' + x);
  const teil = s.slice(s.indexOf('function public.meine_daten('));
  const fehlt = ['meldungen', 'postfach_briefe', 'duell_gesehen'].filter((t) => !teil.includes(`to_regclass('public.${t}')`));
  pruefe(`meine_daten() in ${x}: Meldungen, Postfach und gemerkte Raetsel`, fehlt.length === 0, fehlt.join());
}
// Ausgefuehrt, mit Tabellen in der Form von #315 und #340 (dort noch nicht eingespielt): nur eigene Zeilen
d = await auskunft(A);
pruefe('ohne die Tabellen: postfach leer, gesehen fehlt', Array.isArray(d.postfach) && d.postfach.length === 0 && !('gesehen' in d.raetsel_duell),
  JSON.stringify([d.postfach, d.raetsel_duell]));
f = await lauf(db, 'Tabellen wie #315 und #340', `
create table if not exists public.postfach_briefe (id uuid primary key default gen_random_uuid(), user_id uuid not null, art text not null,
  erstellt_am timestamptz not null default now());
create table if not exists public.duell_gesehen (user_id uuid not null, raetsel text not null, zuletzt_am timestamptz not null default now());
insert into public.postfach_briefe (user_id, art) values ('${A}', 'begruessung'), ('${B}', 'aufstieg');
insert into public.duell_gesehen (user_id, raetsel) values ('${A}', 'r-anna'), ('${B}', 'r-bert');
insert into public.meldungen (melder, gemeldet, grund, tag) values ('${A}', '${B}', 'name', '2026-12-02');`);
pruefe('Tabellen wie #315 und #340 angelegt', f === null, f);
d = await auskunft(A);
pruefe('alle drei Teile zusammen, nur eigene', d.postfach?.length === 1 && d.postfach[0].art === 'begruessung' && !('user_id' in d.postfach[0])
  && d.raetsel_duell?.gesehen?.length === 1 && d.raetsel_duell.gesehen[0].raetsel === 'r-anna' && d.meldungen?.length === 1,
  JSON.stringify([d.postfach, d.raetsel_duell?.gesehen, d.meldungen]));

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
