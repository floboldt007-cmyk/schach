// Analyse-Tempo (T-021, 28.11.2026, Flo: "alles kann optimiert und schneller sein, auch die Analyse"):
// misst die Spielanalyse KALT (ohne Vorab) mit dem echten Stockfish-Worker im Browser, so wie js/ui/analyse.js sie
// ruft (analysierePartie, tiefe 14, multipv 2), und haelt die Zug-Klassen fest, damit ein zweiter Stand dagegen
// verglichen werden kann.
//
//   Partien erzeugen (einmal, App-Bots gegeneinander, fester Zufall):
//     node werkzeuge/analyse-tempo.mjs --erzeuge=<partien.json> [--anzahl=8] [--zuglimit=80]
//   Messen (Standard des Baums unter --wurzel; das ist der Vorher/Nachher-Vergleich):
//     node werkzeuge/analyse-tempo.mjs --wurzel=<app-ordner> --partien=<partien.json> --aus=<ergebnis.json>
//       [--vergleich=<anderes-ergebnis.json>]
//   Messreihe Knoten-Deckel (haengt nodes an jede Suche, geht in jedem Baum, 0 = ohne Deckel):
//       ... --knoten=0,20000,40000,80000
//   Zusatz-Optionen fuer analysierePartie (T-021b, z. B. zweiter Durchgang): --optionen='{"nachKnoten":180000}'
//   Ausgabe: <aus> (JSON je Lauf: Partien, Zeit, teuerste Stellung, Klassen) und eine Tabelle auf der Konsole.
//   Kipper = ein Zug wechselt zwischen gut-oder-besser (brillant..buch, erzwungen) und fehler/patzer/verpasst.
//   Grenze: misst am PC. Die CDP-Drosselung erreicht den Stockfish-Worker nicht (T-021, Lehre 27.11.), ein Handywert
//   ist daher nur hochgerechnet.
// Playwright: Pfad per PLAYWRIGHT_PFAD, sonst 'playwright'.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const HIER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function argument(name, standard) {
  const a = process.argv.find((x) => x.startsWith('--' + name + '='));
  return a ? a.slice(name.length + 3) : standard;
}

function ladePlaywright() {
  for (const k of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try { return require(k); } catch (e) { /* naechster */ }
  }
  throw new Error('Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen)');
}

async function warteAufServer(url, ms = 15000) {
  const ende = Date.now() + ms;
  while (Date.now() < ende) {
    try {
      const r = await fetch(url);
      await r.arrayBuffer();
      if (r.ok) return;
    } catch (e) { /* noch nicht da */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server startet nicht: ' + url);
}

async function mitSeite(wurzel, arbeit) {
  const pw = ladePlaywright();
  const port = await (await import(pathToFileURL(path.join(HIER, 'tests', 'freier-port.mjs')).href)).freierPort();
  const server = spawn(process.execPath, [path.join(wurzel, 'tests', 'testserver.mjs'), String(port), '--bind', '127.0.0.1'], { cwd: wurzel, stdio: 'ignore' });
  let browser;
  try {
    await warteAufServer(`http://127.0.0.1:${port}/js/review.js`);
    browser = await pw.chromium.launch();
    const seite = await browser.newPage();
    seite.on('pageerror', (e) => console.log('Seitenfehler: ' + e.message));
    await seite.goto(`http://127.0.0.1:${port}/`);
    return await arbeit(seite);
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
}

// ---------- im Browser: Partien erzeugen (keine Closures) ----------
async function erzeugeImBrowser({ anzahl, zuglimit }) {
  const { Engine } = await import('/js/engine.js');
  const { BOTS, botZug } = await import('/js/bots.js');
  const { Chess } = await import('/vendor/chess/chess.js');
  const e = new Engine();
  await e.init();
  // fester Zufall (mulberry32), damit dieselben Partien entstehen
  const zufallAus = (seed) => () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bot = (id) => BOTS.find((b) => b.id === id);
  // Paare ueber die Leiter: Anfaenger, Mitte, stark (wie die Gegner der Spieler)
  const paare = [['benno', 'paula'], ['hilde', 'bodo'], ['kalle', 'lisa'], ['edda', 'luke'], ['turm', 'delia'],
    ['koenig', 'lasse'], ['greta', 'henning'], ['keetan', 'silas'], ['paula', 'leo'], ['moritz', 'wiebke']].slice(0, anzahl);
  const partien = [];
  for (let n = 0; n < paare.length; n++) {
    const [w, b] = paare[n];
    const c = new Chess();
    const zuege = [];
    const zufall = zufallAus(1000 + n);
    while (!c.isGameOver() && zuege.length < zuglimit) {
      const r = await botZug(e, c.fen(), bot(c.turn() === 'w' ? w : b), { ohnePause: true, zufall });
      if (!r) break;
      const m = c.move(r.uci.length > 4 ? { from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), promotion: r.uci[4] } : { from: r.uci.slice(0, 2), to: r.uci.slice(2, 4) });
      zuege.push(m.lan);
    }
    partien.push({ name: `${w}-${b}`, weiss: w, schwarz: b, zuege });
  }
  e.terminate();
  return partien;
}

// ---------- im Browser: Analyse kalt messen (keine Closures) ----------
async function messeImBrowser({ partien, knoten, tiefe, optionen }) {
  const { Engine } = await import('/js/engine.js');
  const R = await import('/js/review.js');
  const laeufe = [];
  for (const k of knoten) {
    const engine = new Engine();
    await engine.init();
    // Huelle: misst jede Suche und haengt bei k > 0 den Knoten-Deckel an
    const stellungen = [];
    const huelle = {
      analyse(fen, o = {}) {
        const t0 = performance.now();
        const opt = k > 0 ? { ...o, nodes: k } : { ...o };
        return engine.analyse(fen, opt).then((a) => {
          stellungen.push({ fen, ms: Math.round(performance.now() - t0), tiefe: a.depth, grund: a.grund ?? null });
          return a;
        });
      },
      stop() { return engine.stop(); },
    };
    const je = [];
    const tAlle = performance.now();
    for (const p of partien) {
      stellungen.length = 0;
      const t0 = performance.now();
      const review = await R.analysierePartie(huelle, p.zuege, { tiefe, multipv: 2, spielerFarbe: 'w', ...optionen });
      const ms = Math.round(performance.now() - t0);
      const teuer = stellungen.reduce((m, s) => (s.ms > m.ms ? s : m), { ms: 0 });
      je.push({
        name: p.name, plies: p.zuege.length, ms, teuersteMs: teuer.ms, teuersteFen: teuer.fen || null,
        tiefeMin: Math.min(...stellungen.map((s) => s.tiefe)), tiefeMittel: Math.round(stellungen.reduce((s, x) => s + x.tiefe, 0) / Math.max(1, stellungen.length) * 10) / 10,
        klassen: review.zuege.map((z) => z.klasse), genauigkeit: review.genauigkeit,
      });
    }
    laeufe.push({ knoten: k, gesamtMs: Math.round(performance.now() - tAlle), partien: je });
    engine.terminate();
  }
  return laeufe;
}

const GUT = new Set(['brillant', 'stark', 'bester', 'exzellent', 'gut', 'buch', 'erzwungen']);
const SCHLECHT = new Set(['fehler', 'patzer', 'verpasst']);

function vergleiche(a, b) {
  // a, b: Laeufe (gleiche Partien); zaehlt abweichende Klassen und Kipper
  let zuege = 0, anders = 0, kipper = 0;
  const liste = [];
  for (const pa of a.partien) {
    const pb = b.partien.find((x) => x.name === pa.name);
    if (!pb) continue;
    for (let i = 0; i < Math.min(pa.klassen.length, pb.klassen.length); i++) {
      zuege++;
      const x = pa.klassen[i], y = pb.klassen[i];
      if (x === y) continue;
      anders++;
      const kipp = (GUT.has(x) && SCHLECHT.has(y)) || (SCHLECHT.has(x) && GUT.has(y));
      if (kipp) kipper++;
      liste.push(`${pa.name} ply ${i}: ${x} -> ${y}${kipp ? ' KIPPER' : ''}`);
    }
  }
  return { zuege, anders, anteil: zuege ? Math.round((anders / zuege) * 1000) / 10 : 0, kipper, liste };
}

function tabelle(laeufe, bezug) {
  const zeilen = ['knoten | gesamt s | je Partie s (max) | teuerste Stellung ms | Tiefe min/mittel | Klassen anders | Kipper'];
  for (const l of laeufe) {
    const maxP = Math.max(...l.partien.map((p) => p.ms));
    const teuer = Math.max(...l.partien.map((p) => p.teuersteMs));
    const tmin = Math.min(...l.partien.map((p) => p.tiefeMin));
    const tmit = Math.round(l.partien.reduce((s, p) => s + p.tiefeMittel, 0) / l.partien.length * 10) / 10;
    const v = bezug ? vergleiche(bezug, l) : null;
    zeilen.push(`${l.knoten || 'ohne'} | ${(l.gesamtMs / 1000).toFixed(1)} | ${(maxP / 1000).toFixed(1)} | ${teuer} | ${tmin}/${tmit} | ${v ? `${v.anders}/${v.zuege} (${v.anteil} %)` : '-'} | ${v ? v.kipper : '-'}`);
  }
  return zeilen.join('\n');
}

async function main() {
  const erzeuge = argument('erzeuge', null);
  if (erzeuge) {
    const partien = await mitSeite(HIER, (s) => s.evaluate(erzeugeImBrowser, { anzahl: Number(argument('anzahl', 8)), zuglimit: Number(argument('zuglimit', 80)) }));
    writeFileSync(erzeuge, JSON.stringify({ erzeugt: new Date().toISOString(), partien }, null, 1));
    console.log(`${partien.length} Partien -> ${erzeuge} (${partien.map((p) => p.name + ':' + p.zuege.length).join(', ')})`);
    return;
  }
  // Nur vergleichen, ohne zu messen: --bezug=<json> (erster Lauf = Referenz) --gegen=<json> (alle Laeufe)
  const bezugDatei = argument('bezug', null);
  const gegen = argument('gegen', null);
  if (bezugDatei && gegen) {
    const ref = JSON.parse(readFileSync(bezugDatei, 'utf8')).laeufe[0];
    const g = JSON.parse(readFileSync(gegen, 'utf8'));
    console.log(`Bezug ${bezugDatei} (Tiefe ${JSON.parse(readFileSync(bezugDatei, 'utf8')).tiefe}), gegen ${gegen} (Tiefe ${g.tiefe})`);
    console.log(tabelle(g.laeufe, ref));
    return;
  }
  const wurzel = path.resolve(argument('wurzel', HIER));
  const datei = argument('partien', null);
  const aus = argument('aus', null);
  if (!datei || !aus) throw new Error('--partien=<json> und --aus=<json> angeben (oder --erzeuge=<json>)');
  const { partien } = JSON.parse(readFileSync(datei, 'utf8'));
  const knoten = argument('knoten', '0').split(',').map(Number);
  const tiefe = Number(argument('tiefe', 14));
  const optionen = JSON.parse(argument('optionen', '{}'));
  const laeufe = await mitSeite(wurzel, (s) => s.evaluate(messeImBrowser, { partien, knoten, tiefe, optionen }));
  const ergebnis = { wurzel, gemessen: new Date().toISOString(), tiefe, optionen, laeufe };
  writeFileSync(aus, JSON.stringify(ergebnis, null, 1));
  const vgl = argument('vergleich', null);
  const bezug = vgl ? JSON.parse(readFileSync(vgl, 'utf8')).laeufe[0] : laeufe[0];
  console.log(`Wurzel ${wurzel}, ${partien.length} Partien, Bezug ${vgl ? vgl : 'erster Lauf'}`);
  console.log(tabelle(laeufe, bezug));
  for (const l of laeufe) {
    const v = vergleiche(bezug, l);
    if (v.kipper) console.log(`Kipper bei ${l.knoten || 'ohne'}:\n  ` + v.liste.filter((x) => x.endsWith('KIPPER')).join('\n  '));
  }
}

main().catch((e) => { console.error('Werkzeugfehler: ' + (e && e.stack || e)); process.exitCode = 2; });
