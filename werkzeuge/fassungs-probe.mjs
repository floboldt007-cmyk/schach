// Fassungs-Probe: welche Fassung jeder public-Funktion laeuft live, und welche Dateien stellen den Stand von main her?
//
// Anlass (02.12.2026): zwei-ligen-rls-test.sql war live rot bei "Haengezeit". online_haengt lief in der Fassung aus
// online-schema.sql statt aus zwei-ligen-schema.sql (vermutlich lief online-schema.sql spaeter noch einmal). Eine
// gewertete haengende Partie galt damit nach 10 min statt nach 30 s als verlassen. Niemand hatte es gemerkt, weil
// kein Werkzeug den Live-Stand je Funktion mit dem Repo verglich.
//
// So geht es:
//   1. Im Supabase SQL Editor supabase/fassungs-probe.sql ausfuehren (nur lesend), die Zelle in live.json kopieren.
//   2. node werkzeuge/fassungs-probe.mjs --live live.json        (Bericht)
//      node werkzeuge/fassungs-probe.mjs --live live.json --json (maschinenlesbar)
//      --zusatz supabase/x-schema.sql  kennt zusaetzlich die Fassungen einer Datei, die NICHT auf main liegt
//      (z. B. aus einem offenen PR, der schon eingespielt wurde); sie zaehlt nur zur Zuordnung, nie zum Soll.
//
// Wie verglichen wird: PGlite (Postgres als WebAssembly, ohne Netz) spielt die Schema-Dateien in der Soll-Reihenfolge
// ein und fuehrt nach JEDER Datei genau die Abfrage aus supabase/fassungs-probe.sql aus. So kennt das Werkzeug je
// Funktion jede Fassung, die eine Datei erzeugt, mit demselben Fingerabdruck wie live (md5 des Rumpfs ohne Leerraum).
// Verglichen wird nie der rohe Dateitext und nie pg_get_functiondef (formatiert neu).
//
// Ergebnis je Funktion:
//   GLEICH      live = Soll (Einstellungen wie search_path werden mit geprueft und als Hinweis genannt)
//   ALT         live = eine fruehere Fassung; genannt wird, aus welcher Datei sie stammt und welche Datei sie ersetzen sollte
//   ABWEICHEND  live = keine Fassung, die eine Datei erzeugt (von Hand geaendert, aus einem Zweig, unbekannt)
//   FEHLT       auf main definiert, live nicht vorhanden
//   NUR-LIVE    live vorhanden, auf main in keiner Datei
// Danach die Einspiel-Liste: die Dateien in Soll-Reihenfolge, die den Stand von main wiederherstellen, samt der
// Dateien, die dadurch erneut laufen muessen (eine Datei setzt beim Einspielen alle ihre Funktionen zurueck).
//
// Grenzen: geprueft werden Funktionen (Rumpf und Einstellungen). Tabellen, Spalten, Rechte (grant), Trigger-Zuordnungen,
// Cron-Jobs und Policies prueft diese Probe NICHT; dafuer bleiben die *-rls-test.sql-Dateien.
//
// Lokal braucht es PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11),
// genau wie der CI-Job "sql".
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.isAbsolute(d) ? d : path.join(WURZEL, d), 'utf8');

// Soll-Reihenfolge. Quellen: die Kette der Server-Tests (tests/server-daten.test.mjs, server-benutzername-bestaetigt),
// die Kopfzeilen der Dateien ("nach kronen- und zwei-ligen-schema.sql", "NEUESTE Fassung von ...") und
// supabase/ANLEITUNG.md. Regeln, die daraus folgen und die die Reihenfolge erfuellen muss:
//   zwei-ligen nach kronen und liga-bild; online-elo, saison, karte-besitz-sicht und raetsel-duell-ki-sofort nach
//   zwei-ligen; saison nach weltrang (meine_daten); karte-besitz-sicht nach allen karte-*; strittig-pruefung nach online.
// meine_daten steht in daten-, weltrang- und saison-schema.sql zeichengleich (gemessen 02.12.2026), darum darf
// daten-schema.sql laut ANLEITUNG jederzeit erneut laufen; tests/fassungs-probe.test.mjs haelt das fest.
export const ORDNUNG = [
  'schema', 'online-schema', 'freunde-schema', 'abo-schema', 'werkstatt-schema', 'pionier-schema', 'coach-schema',
  'schule-schema', 'kronen-schema', 'zaehler-schema', 'karte-schema', 'raetsel-duell-schema', 'liga-bild-schema',
  'zwei-ligen-schema', 'daten-schema', 'verwaltung-schema', 'benutzername-sperre-schema', 'benutzername-bestaetigt-schema',
  'gegner-effekte-schema', 'weltrang-schema', 'saison-schema', 'online-elo-schema', 'karte-elo-schema',
  'karte-titel-schema', 'karte-sondertitel-schema', 'karte-besitz-schema', 'karte-besitz-sicht-schema',
  'raetsel-duell-ki-sofort-schema', 'strittig-pruefung-schema',
];
// Vorschlaege: liegen auf main, sollen aber (noch) nicht live sein. Ihre Fassungen kennt die Probe zur Zuordnung.
export const VORSCHLAEGE = ['weltrang-karte-schema'];

// Supabase-Umgebung, soweit die Schemata sie brauchen (wie tests/server-*.test.mjs)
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
// Funktionen der Attrappe selbst zaehlen nie (liegen in auth, nicht in public); public ist vorher leer.
export const ATTRAPPE_FUER_TEST = ATTRAPPE;

export const ABFRAGE = lies('supabase/fassungs-probe.sql');
const schluessel = (f) => `${f.n}(${f.a})`;

// Live-Ergebnis tolerant lesen: das reine JSON-Feld, eine Zeile {fassungs_probe: ...} oder der Editor-Export als Liste
export function liesLive(text) {
  let w = JSON.parse(text.trim().replace(/^﻿/, ''));
  for (let i = 0; i < 3; i++) {
    if (typeof w === 'string') w = JSON.parse(w);
    else if (Array.isArray(w) && w.length && w[0] && typeof w[0] === 'object' && 'fassungs_probe' in w[0]) w = w[0].fassungs_probe;
    else if (w && !Array.isArray(w) && typeof w === 'object' && 'fassungs_probe' in w) w = w.fassungs_probe;
  }
  if (!Array.isArray(w) || w.some((f) => !f || typeof f.n !== 'string' || typeof f.h !== 'string')) {
    throw new Error('Live-Datei hat nicht die Form der Fassungs-Probe (Liste aus {n, a, h, c})');
  }
  return w;
}

// Definitionen je Datei (Namen), um die Einspiel-Liste zu schliessen; Kommentare vorher raus
export function namenIn(sql) {
  const t = sql.split('\n').map((z) => z.replace(/--.*$/, '')).join('\n');
  return new Set([...t.matchAll(/create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+public\.([a-z0-9_]+)\s*\(/gi)].map((m) => m[1].toLowerCase()));
}

async function abfrage(db) {
  const r = await db.query(ABFRAGE);
  const w = r.rows[0].fassungs_probe;
  return typeof w === 'string' ? JSON.parse(w) : w;
}

// Baut die Soll-Datenbank und merkt sich je Funktion alle Fassungen samt Herkunft.
// dateien: Liste von {name, sql, rolle: 'soll' | 'vorschlag' | 'zusatz'}; 'soll' muss vor den anderen stehen.
export async function bauGeschichte(PGlite, dateien) {
  const db = new PGlite();
  await db.exec(ATTRAPPE);
  const fassungen = new Map();   // h -> [{datei, schluessel}]
  let soll = new Map();          // schluessel -> {h, c, datei}: Stand nach der letzten Soll-Datei
  const definiert = new Map();   // datei -> Set(namen)
  let vorher = new Map();
  for (const d of dateien) {
    try { await db.exec(d.sql); } catch (e) { throw new Error(`PGlite: ${d.name} laesst sich nicht einspielen: ${e.message}`); }
    definiert.set(d.name, namenIn(d.sql));
    const jetzt = new Map((await abfrage(db)).map((f) => [schluessel(f), f]));
    // Eine Datei "erzeugt" eine Fassung, wenn sie die Funktion neu anlegt, aendert oder (gleich) neu definiert
    const erzeugt = (k, f) => { const a = vorher.get(k); return !a || a.h !== f.h || a.c !== f.c || definiert.get(d.name).has(f.n); };
    for (const [k, f] of jetzt) {
      if (!erzeugt(k, f)) continue;
      if (!fassungen.has(f.h)) fassungen.set(f.h, []);
      fassungen.get(f.h).push({ datei: d.name, schluessel: k, rolle: d.rolle });
    }
    if (d.rolle === 'soll') {
      soll = new Map([...jetzt].map(([k, f]) => [k, { h: f.h, c: f.c, datei: erzeugt(k, f) ? d.name : soll.get(k).datei }]));
    }
    vorher = jetzt;
  }
  await db.close();
  return { fassungen, soll, definiert };
}

// Vergleicht live mit dem Soll. Gibt je Funktion eine Zeile und die Einspiel-Liste zurueck.
export function vergleiche(geschichte, live, ordnung = ORDNUNG) {
  const { fassungen, soll, definiert } = geschichte;
  const liveMap = new Map(live.map((f) => [schluessel(f), f]));
  const zeilen = [];
  for (const [k, s] of soll) {
    const l = liveMap.get(k);
    if (!l) { zeilen.push({ funktion: k, ergebnis: 'FEHLT', soll: s.datei }); continue; }
    if (l.h === s.h) {
      zeilen.push({ funktion: k, ergebnis: 'GLEICH', soll: s.datei, hinweis: l.c !== s.c ? `Einstellungen live "${l.c}", Soll "${s.c}"` : undefined });
      continue;
    }
    const herkunft = (fassungen.get(l.h) || []).filter((x) => x.schluessel === k).map((x) => x.datei);
    if (herkunft.length) zeilen.push({ funktion: k, ergebnis: 'ALT', soll: s.datei, live: herkunft.join(' / ') });
    else zeilen.push({ funktion: k, ergebnis: 'ABWEICHEND', soll: s.datei });
  }
  for (const [k] of liveMap) {
    if (soll.has(k)) continue;
    const herkunft = (fassungen.get(liveMap.get(k).h) || []).filter((x) => x.schluessel === k).map((x) => x.datei);
    zeilen.push({ funktion: k, ergebnis: 'NUR-LIVE', live: herkunft.length ? herkunft.join(' / ') : undefined });
  }
  zeilen.sort((a, b) => a.funktion.localeCompare(b.funktion));

  // Welche Soll-Dateien laufen live (mindestens eine ihrer Fassungen ist live zu sehen)?
  const liveDateien = new Set();
  for (const l of live) for (const x of fassungen.get(l.h) || []) if (x.schluessel === schluessel(l)) liveDateien.add(x.datei);
  // Startmenge: die Soll-Datei jeder Funktion, die nicht GLEICH ist
  const kaputt = zeilen.filter((z) => ['ALT', 'ABWEICHEND', 'FEHLT'].includes(z.ergebnis));
  const nieLive = new Set(ordnung.filter((d) => !liveDateien.has(d) && [...soll.values()].some((s) => s.datei === d)));
  const noetig = new Set(kaputt.map((z) => z.soll).filter((d) => !nieLive.has(d)));
  // Huelle: eine Datei setzt beim Einspielen alle ihre Funktionen auf ihre Fassung; gehoert eine davon im Soll einer
  // SPAETEREN Datei, die live laeuft, muss diese danach erneut laufen.
  const rang = (d) => ordnung.indexOf(d);
  const grund = new Map([...noetig].map((d) => [d, 'stellt ' + kaputt.filter((z) => z.soll === d).map((z) => z.funktion.replace(/\(.*$/, '')).filter((v, i, a) => a.indexOf(v) === i).join(', ') + ' wieder her']));
  for (let geaendert = true; geaendert;) {
    geaendert = false;
    for (const d of [...noetig]) {
      for (const n of definiert.get(d) || []) {
        for (const [k, s] of soll) {
          if (k.startsWith(n + '(') && rang(s.datei) > rang(d) && !noetig.has(s.datei) && !nieLive.has(s.datei)) {
            noetig.add(s.datei); grund.set(s.datei, `danach erneut, weil ${d} ${n} zuruecksetzt`); geaendert = true;
          }
        }
      }
    }
  }
  const einspielen = [...noetig].sort((a, b) => rang(a) - rang(b)).map((d) => ({ datei: `supabase/${d}.sql`, grund: grund.get(d) }));
  const nichtLive = [...nieLive].filter((d) => kaputt.some((z) => z.soll === d)).map((d) => `supabase/${d}.sql`);
  return { zeilen, einspielen, nichtLive };
}

export async function ladePGlite() {
  try { return (await import('@electric-sql/pglite')).PGlite; } catch (e) {
    throw new Error('PGlite fehlt: npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11 (' + e.message + ')');
  }
}

// Kopfzeilen-Regel "Diese Datei ist die NEUESTE Fassung von a, b und c": diese Datei muss die letzte im Soll sein, die
// diese Funktionen definiert. Widerspricht die Reihenfolge, ist das Soll falsch und die Probe bricht ab.
export function pruefeKopfzeilen(definiert, ordnung = ORDNUNG) {
  const fehler = [];
  for (const d of ordnung) {
    const m = lies(`supabase/${d}.sql`).match(/NEUESTE Fassung von ([a-z0-9_, ]+?)(?: und ([a-z0-9_]+))?\./);
    if (!m) continue;
    const namen = m[1].split(',').map((x) => x.trim()).filter(Boolean).concat(m[2] ? [m[2]] : []);
    for (const n of namen) {
      const letzte = ordnung.filter((x) => (definiert.get(x) || new Set()).has(n)).pop();
      if (letzte !== d) fehler.push(`${d}: Kopfzeile nennt sich NEUESTE Fassung von ${n}, im Soll steht ${letzte} spaeter`);
    }
  }
  return fehler;
}

export function sollDateien(zusatz = []) {
  return [
    ...ORDNUNG.map((d) => ({ name: d, sql: lies(`supabase/${d}.sql`), rolle: 'soll' })),
    ...VORSCHLAEGE.map((d) => ({ name: d, sql: lies(`supabase/${d}.sql`), rolle: 'vorschlag' })),
    ...zusatz.map((p) => ({ name: path.basename(p).replace(/\.sql$/, ''), sql: lies(p), rolle: 'zusatz' })),
  ];
}

function bericht({ zeilen, einspielen, nichtLive }) {
  const z = (e) => zeilen.filter((x) => x.ergebnis === e);
  const out = [];
  out.push(`Fassungs-Probe: ${zeilen.length} Funktionen. GLEICH ${z('GLEICH').length}, ALT ${z('ALT').length}, ABWEICHEND ${z('ABWEICHEND').length}, FEHLT ${z('FEHLT').length}, NUR-LIVE ${z('NUR-LIVE').length}`);
  for (const e of ['ALT', 'ABWEICHEND', 'FEHLT', 'NUR-LIVE']) {
    if (!z(e).length) continue;
    out.push('', e + ':');
    for (const x of z(e)) {
      if (e === 'ALT') out.push(`  ${x.funktion}  live aus ${x.live}, Soll aus ${x.soll}`);
      else if (e === 'NUR-LIVE') out.push(`  ${x.funktion}${x.live ? '  (Fassung aus ' + x.live + ', nicht im Soll)' : ''}`);
      else out.push(`  ${x.funktion}  Soll aus ${x.soll}`);
    }
  }
  const hinweise = zeilen.filter((x) => x.hinweis);
  if (hinweise.length) { out.push('', 'GLEICH, aber andere Einstellungen:'); for (const x of hinweise) out.push(`  ${x.funktion}  ${x.hinweis}`); }
  out.push('', einspielen.length ? 'Einspiel-Liste (in dieser Reihenfolge, je die ganze Datei, danach der passende *-rls-test.sql):' : 'Einspiel-Liste: nichts noetig.');
  einspielen.forEach((x, i) => out.push(`  ${i + 1}. ${x.datei}  (${x.grund})`));
  if (einspielen.length) out.push(`  ${einspielen.length + 1}. notify pgrst, 'reload schema';`);
  if (nichtLive.length) {
    out.push('', 'Nie eingespielt (keine ihrer Fassungen ist live), darum NICHT in der Liste. Erst einspielen, wenn Flo das will:');
    for (const d of nichtLive) out.push('  ' + d);
  }
  return out.join('\n');
}

async function haupt(argv) {
  const i = argv.indexOf('--live');
  if (i < 0 || !argv[i + 1]) {
    console.log('Aufruf: node werkzeuge/fassungs-probe.mjs --live live.json [--json] [--zusatz datei.sql ...]');
    return 2;
  }
  const zusatz = argv.flatMap((a, j) => (a === '--zusatz' && argv[j + 1] ? [argv[j + 1]] : []));
  for (const p of zusatz) if (!existsSync(path.resolve(p))) { console.log('FEHLER Zusatzdatei fehlt: ' + p); return 2; }
  const live = liesLive(readFileSync(argv[i + 1], 'utf8'));
  const PGlite = await ladePGlite();
  const g = await bauGeschichte(PGlite, sollDateien(zusatz.map((p) => path.resolve(p))));
  const kopf = pruefeKopfzeilen(g.definiert);
  if (kopf.length) { console.log('FEHLER Soll-Reihenfolge widerspricht Kopfzeilen:\n  ' + kopf.join('\n  ')); return 2; }
  const v = vergleiche(g, live);
  console.log(argv.includes('--json') ? JSON.stringify(v, null, 2) : bericht(v));
  return v.zeilen.every((x) => x.ergebnis === 'GLEICH') ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  haupt(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.log('FEHLER ' + e.message); process.exitCode = 2; });
}
