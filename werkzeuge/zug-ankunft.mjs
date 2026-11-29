// Zug-Ankunft (T-033, 28.11.2026, Flo: "noch zu langsam"): wie lange braucht ein Zug des Gegners vom Verbuchen auf dem
// Server bis zur Meldung beiAenderung() in js/online.js beobachte(), also bis die Oberflaeche ihn anzeigen kann?
// MODELLMESSUNG ohne Netz: der Server ist eine Attrappe mit fester REST-Laufzeit (--rest, Vorgabe 120 ms) und, mit
// Realtime, fester Zustellzeit der Meldung (--zustellung, Vorgabe 80 ms). Gemessen wird die echte Logik von beobachte()
// mit echten Timern (600-ms- und 2-s-Takt laufen in Echtzeit). Die echte Probe mit zwei Geraeten ersetzt das nicht.
//
// Ablauf je Fall: ich (u1, Weiss) und der Gegner (u2) ziehen abwechselnd; der Gegner verbucht nach einer zufaelligen
// Bedenkzeit (--denken, Vorgabe 300..1500 ms) einen Zug; ich antworte nach 400 ms wie die Oberflaeche (Antwort der
// Edge Function -> beobachter.kenne()). Faelle:
//   normal          beobachte mit partie + seit (so ruft js/ui/online.js nach dem Laden auf)
//   neuladen-seit   beobachte NUR mit seit, ohne partie, waehrend der Gegner am Zug ist (Kandidat aus T-033)
//   zug-gescheitert mein Zug scheitert einmal (kein kenne()), der zweite Versuch gelingt (Kandidat aus T-033)
// Mit Realtime (nur wenn js/online-realtime.js da ist): dieselben Faelle mit Attrappen-Kanal, plus
//   kanal-weg      der Kanal bricht mitten in der Partie weg (Rueckfall auf den Takt, Wiederverbinden)
//
//   node werkzeuge/zug-ankunft.mjs [--zuege=30] [--rest=120] [--zustellung=80] [--nur=normal,kanal-weg] [--ohne-realtime]
//   Ausgabe: Tabelle je Fall (Median, p90, max in ms, Abfragen je Minute) und eine Zeile ERGEBNIS {json}
//   Ausgang 0 = gemessen, 2 = Werkzeugfehler
import { execFileSync } from 'node:child_process';

const arg = (n, v) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : v; };
const flag = (n) => process.argv.includes(`--${n}`);
const ZUEGE = Number(arg('zuege', 30));
const REST_MS = Number(arg('rest', 120));
const ZUSTELL_MS = Number(arg('zustellung', 80));
const NUR = arg('nur', '') ? arg('nur', '').split(',') : null;
const DENKEN = (arg('denken', '300..1500')).split('..').map(Number);

const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'zug-ankunft' }, configurable: true });

const { SITZUNG_SCHLUESSEL } = await import('../js/konto.js');
const online = await import('../js/online.js');
let realtime = null;
try { realtime = await import('../js/online-realtime.js'); } catch (e) { realtime = null; }
const { realtimeAttrappe } = await import('../tests/realtime-attrappe.mjs');

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify({ access_token: 'a.' + b64({ sub: 'u1' }) + '.x', refresh_token: 'r', expires_at: 9999999999, user: { id: 'u1', email: 'a@b.de' } }));

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const zufall = (a, b) => a + Math.random() * (b - a);
// gleiche Schreibweise wie PostgREST (Mikrosekunden, +00:00), streng steigend
let letzteZeit = 0;
const zeitstempel = () => { let t = Date.now(); if (t <= letzteZeit) t = letzteZeit + 1; letzteZeit = t; return new Date(t).toISOString().replace('Z', '000+00:00'); };

function server() {
  const ID = '0b1f6a2e-8c3d-4e5f-9a7b-1c2d3e4f5a6b';
  const zeile = { id: ID, code: 'ABC234', weiss: 'u1', schwarz: 'u2', erstellt_von: 'u1', status: 'laeuft', fen: 'x w', zuege: '', am_zug: 'b',
    ergebnis: null, grund: null, remis_angebot: null, bedenkzeit_s: 300, inkrement_s: 3, uhr_weiss_ms: 300000, uhr_schwarz_ms: 300000,
    letzter_zug_am: null, erstellt_am: zeitstempel(), aktualisiert_am: zeitstempel() };
  let abfragen = 0;
  online.setzeOnlineFetch(async (url) => {
    abfragen++;
    await warte(REST_MS / 2);            // Hinweg
    const u = new URL(url);
    const gt = u.searchParams.get('aktualisiert_am');
    const schnapp = { ...zeile };        // Stand beim Lesen auf dem Server
    await warte(REST_MS / 2);            // Rueckweg
    const body = !gt || schnapp.aktualisiert_am > gt.replace(/^gt\./, '') ? [schnapp] : [];
    return { ok: true, status: 200, headers: { get: () => null }, async json() { return body; } };
  });
  return { zeile, abfragen: () => abfragen, ID };
}

async function fall(name, { mitKanal, neuladenSeit, zugScheitert, kanalWeg }) {
  const sv = server();
  let rt = null;
  if (mitKanal) { rt = realtimeAttrappe({ zustellMs: ZUSTELL_MS }); realtime.setzeRealtimeSocket(rt.Socket); }
  else if (realtime) realtime.setzeRealtimeSocket(null, { an: false });
  const zeiten = [];
  let erwartet = null; // { n, t } Zug des Gegners Nummer n, verbucht um t
  let gesehen = 0;
  let aufloesen = null;
  const beiAenderung = (p) => {
    const n = online.zuegeListe(p).length;
    if (erwartet && n >= erwartet.n && gesehen < erwartet.n) { zeiten.push(Date.now() - erwartet.t); gesehen = erwartet.n; aufloesen?.(); }
  };
  const start = Date.now();
  const b = online.beobachte(sv.ID, neuladenSeit ? { seit: sv.zeile.aktualisiert_am, beiAenderung }
    : { seit: sv.zeile.aktualisiert_am, partie: { ...sv.zeile }, beiAenderung });
  await warte(200); // Kanalaufbau wie nach dem Laden
  let zugNr = 0;
  for (let i = 0; i < ZUEGE; i++) {
    // Gegner denkt und verbucht
    await warte(zufall(DENKEN[0], DENKEN[1]));
    zugNr++;
    sv.zeile.zuege = (sv.zeile.zuege + ' g' + zugNr).trim(); sv.zeile.am_zug = 'w'; sv.zeile.aktualisiert_am = zeitstempel();
    erwartet = { n: zugNr, t: Date.now() };
    rt?.aendere({ ...sv.zeile });
    if (kanalWeg && i === Math.floor(ZUEGE / 2)) rt?.kappe();
    await Promise.race([new Promise((r) => { aufloesen = r; }), warte(10000)]);
    if (gesehen < zugNr) { zeiten.push(10000); gesehen = zugNr; }
    // ich antworte (Edge Function verbucht, Antwort geht per kenne() an den Beobachter)
    await warte(400);
    if (zugScheitert) await warte(REST_MS); // erster Versuch scheitert: keine Zeile, kein kenne()
    zugNr++;
    sv.zeile.zuege = (sv.zeile.zuege + ' m' + zugNr).trim(); sv.zeile.am_zug = 'b'; sv.zeile.aktualisiert_am = zeitstempel();
    rt?.aendere({ ...sv.zeile });
    await warte(REST_MS);
    gesehen = zugNr;
    b.kenne({ ...sv.zeile });
  }
  const dauer = (Date.now() - start) / 60000;
  b.stop();
  const s = [...zeiten].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { fall: name, realtime: !!mitKanal, n: s.length, erster: Math.round(zeiten[0]), median: Math.round(q(0.5)), p90: Math.round(q(0.9)), max: Math.round(s.at(-1)), abfragenJeMin: Math.round(sv.abfragen() / dauer) };
}

const FAELLE = [
  ['normal', {}], ['neuladen-seit', { neuladenSeit: true }], ['zug-gescheitert', { zugScheitert: true }],
];
const ergebnisse = [];
try {
  for (const [name, o] of FAELLE) if (!NUR || NUR.includes(name)) ergebnisse.push(await fall(name, o));
  if (realtime && !flag('ohne-realtime')) {
    for (const [name, o] of [...FAELLE, ['kanal-weg', { kanalWeg: true }]]) {
      if (!NUR || NUR.includes(name)) ergebnisse.push(await fall(name, { ...o, mitKanal: true }));
    }
  }
} catch (e) { console.error('Werkzeugfehler:', e); process.exit(2); }

const stand = (() => { const cwd = new URL('..', import.meta.url); try { return execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd, encoding: 'utf8' }).trim() + (execFileSync('git', ['status', '--porcelain', '--', 'js'], { cwd, encoding: 'utf8' }).trim() ? '+lokal' : ''); } catch (e) { return '?'; } })();
console.log(`Zug-Ankunft (Modell: REST ${REST_MS} ms, Zustellung ${ZUSTELL_MS} ms, ${ZUEGE} Gegnerzuege je Fall, Bedenkzeit ${DENKEN.join('..')} ms)`);
console.log('fall              realtime  n    erster  median  p90    max    abfragen/min');
for (const r of ergebnisse) console.log(`${r.fall.padEnd(18)}${String(r.realtime).padEnd(10)}${String(r.n).padEnd(5)}${String(r.erster).padEnd(8)}${String(r.median).padEnd(8)}${String(r.p90).padEnd(7)}${String(r.max).padEnd(7)}${r.abfragenJeMin}`);
console.log('ERGEBNIS ' + JSON.stringify({ stand, rest: REST_MS, zustellung: ZUSTELL_MS, zuege: ZUEGE, ergebnisse }));
process.exitCode = 0;
