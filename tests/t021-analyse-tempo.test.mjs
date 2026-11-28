// T-021 (28.11.2026, Flo: "alles kann optimiert und schneller sein, auch die Analyse"): Tests fuer den Knoten-Deckel,
// das Wiederverwenden gedeckelter Live-Suchen, die Anzeige Zug fuer Zug und den dauerhaften Vorab-Speicher.
//   node tests/t021-analyse-tempo.test.mjs     (Node, ohne Browser)
import { Chess } from '../vendor/chess/chess.js';
import * as R from '../js/review.js';
import { analysierePartie, bewerteZug, analyseSchluessel, ANALYSE_KNOTEN } from '../js/review.js';
import { leseInfo, suchGrund } from '../js/engine.js';
import { erstelleVorabSpeicher, VORAB_SCHLUESSEL, VORAB_MAX, VORAB_PV } from '../js/vorab-speicher.js';
import { setzeSpeicher, setzeZurueck } from '../js/storage.js';

let ok = 0;
let fehler = 0;
function pruefe(name, bedingung, info) {
  if (bedingung) { ok++; console.log('OK     ' + name); } else { fehler++; console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info) : '')); }
}

function fakeSpeicher(grenze = Infinity) {
  const m = new Map();
  const groesse = () => [...m.values()].reduce((s, v) => s + v.length, 0);
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      const alt = m.get(k);
      if (groesse() - (alt ? alt.length : 0) + String(v).length > grenze) { const e = new Error('voll'); e.name = 'QuotaExceededError'; throw e; }
      m.set(k, String(v));
    },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

// Fake-Engine: cp 20 mit erstem legalem Zug, merkt sich jeden Auftrag
class FakeEngine {
  constructor() { this.aufrufe = []; }
  async analyse(fen, opts = {}) {
    this.aufrufe.push({ fen, ...opts });
    const c = new Chess(fen);
    const z = c.moves({ verbose: true });
    if (!z.length) return { fen, turn: c.turn(), depth: 0, bestmove: null, lines: [{ multipv: 1, depth: 0, eval: { cp: 0, mate: null }, pv: [] }] };
    const n = Math.min(opts.multipv || 1, z.length);
    const lines = [{ eval: { cp: 20, mate: null }, pv: [z[0].lan] }, { eval: { cp: 10, mate: null }, pv: [z[1]?.lan] }]
      .slice(0, n).map((l, i) => ({ multipv: i + 1, depth: opts.depth, ...l }));
    return { fen, turn: c.turn(), depth: opts.depth, bestmove: lines[0].pv[0], lines, grund: opts.nodes ? 'knoten' : 'tiefe', knotenGrenze: opts.nodes || null };
  }
}
const uci = (sans) => { const c = new Chess(); return sans.map((s) => c.move(s).lan); };
const fensVon = (zuege) => { const c = new Chess(); const f = [c.fen()]; for (const z of zuege) { c.move({ from: z.slice(0, 2), to: z.slice(2, 4) }); f.push(c.fen()); } return f; };
const ZUEGE = uci(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);

// ---------- Engine: Knoten lesen, Grund des Suchendes ----------
pruefe('leseInfo liest nodes', leseInfo('info depth 12 seldepth 18 multipv 1 score cp 31 nodes 48211 nps 900000 pv e2e4 e7e5').nodes === 48211);
pruefe('leseInfo ohne nodes: null', leseInfo('info depth 3 multipv 1 score cp 5 pv e2e4').nodes === null);
pruefe('suchGrund: gestoppt', suchGrund({ stopp: true, durch: false, nodes: 50000 }) === 'stopp');
pruefe('suchGrund: Tiefe erreicht', suchGrund({ stopp: false, durch: true, nodes: 50000 }) === 'tiefe');
pruefe('suchGrund: Knoten-Deckel ohne Zeitgrenze', suchGrund({ stopp: false, durch: false, nodes: 50000, knoten: 40000, movetime: null, zeitMs: 900 }) === 'knoten');
pruefe('suchGrund: Knoten erreicht trotz Zeitgrenze', suchGrund({ stopp: false, durch: false, nodes: 50000, knoten: 50100, movetime: 1500, zeitMs: 1490 }) === 'knoten');
pruefe('suchGrund: Zeitgrenze abgelaufen', suchGrund({ stopp: false, durch: false, nodes: 50000, knoten: 21000, movetime: 1500, zeitMs: 1502 }) === 'zeit');
pruefe('suchGrund: ohne Deckel und ohne Tiefe = zeit', suchGrund({ stopp: false, durch: false, nodes: null, movetime: 5000, zeitMs: 5001 }) === 'zeit');

// ---------- review: Knoten-Deckel geht an die Engine ----------
pruefe('ANALYSE_KNOTEN ist gesetzt', Number.isInteger(ANALYSE_KNOTEN) && ANALYSE_KNOTEN > 0, ANALYSE_KNOTEN);
{
  const e = new FakeEngine();
  await analysierePartie(e, ZUEGE, { tiefe: 14 });
  pruefe('analysierePartie: jede Suche mit nodes = ANALYSE_KNOTEN', e.aufrufe.length === ZUEGE.length + 1 && e.aufrufe.every((a) => a.nodes === ANALYSE_KNOTEN && a.depth === 14), e.aufrufe.map((a) => a.nodes));
  const e0 = new FakeEngine();
  await analysierePartie(e0, ZUEGE, { tiefe: 14, knoten: 0 });
  pruefe('analysierePartie: knoten 0 = ohne Deckel', e0.aufrufe.every((a) => a.nodes == null), e0.aufrufe.map((a) => a.nodes));
  const eb = new FakeEngine();
  await bewerteZug(eb, new Chess().fen(), 'e2e4', { tiefe: 14 });
  pruefe('bewerteZug: beide Suchen mit Knoten-Deckel', eb.aufrufe.length === 2 && eb.aufrufe.every((a) => a.nodes === ANALYSE_KNOTEN), eb.aufrufe.map((a) => a.nodes));
}

// ---------- review: gedeckelte Live-Suchen werden wiederverwendet, zeitbegrenzte flache nicht ----------
{
  const fens = fensVon(ZUEGE);
  const lauf = new FakeEngine();
  const vorab = new Map();
  for (const f of fens) {
    const a = await lauf.analyse(f, { depth: 14, multipv: 2, nodes: ANALYSE_KNOTEN });
    a.depth = 9; a.lines.forEach((l) => { l.depth = 9; });  // Deckel griff vor Tiefe 14
    vorab.set(analyseSchluessel(f), a);
  }
  const e = new FakeEngine();
  await analysierePartie(e, ZUEGE, { tiefe: 14, vorab, vorabMinTiefe: 14 });
  pruefe('Vorab mit grund knoten (Tiefe 9) wird genommen: 0 neue Suchen', e.aufrufe.length === 0, e.aufrufe.length);
  const flach = new Map([...vorab].map(([k, a]) => [k, { ...a, grund: 'zeit' }]));
  const e2 = new FakeEngine();
  await analysierePartie(e2, ZUEGE, { tiefe: 14, vorab: flach, vorabMinTiefe: 14 });
  pruefe('Vorab mit grund zeit (Tiefe 9) wird neu gerechnet', e2.aufrufe.length === fens.length, e2.aufrufe.length);
  const kleiner = new Map([...vorab].map(([k, a]) => [k, { ...a, knotenGrenze: Math.floor(ANALYSE_KNOTEN / 2) }]));
  const e3 = new FakeEngine();
  await analysierePartie(e3, ZUEGE, { tiefe: 14, vorab: kleiner, vorabMinTiefe: 14 });
  pruefe('Vorab mit kleinerem Knoten-Deckel wird neu gerechnet', e3.aufrufe.length === fens.length, e3.aufrufe.length);
}

// ---------- review: Zug fuer Zug waehrend des Rechnens ----------
{
  const gemeldet = [];
  let suchenBeiMeldung = [];
  const e = new FakeEngine();
  const mit = await analysierePartie(e, ZUEGE, { tiefe: 14, beiZug: (z, i, n) => { gemeldet.push({ i, n, klasse: z.klasse, uci: z.uci }); suchenBeiMeldung.push(e.aufrufe.length); } });
  const ohne = await analysierePartie(new FakeEngine(), ZUEGE, { tiefe: 14 });
  pruefe('beiZug: je Zug einmal, aufsteigend', gemeldet.length === ZUEGE.length && gemeldet.every((g, k) => g.i === k && g.n === ZUEGE.length), gemeldet);
  pruefe('beiZug: Eintrag gleich dem fertigen Review', gemeldet.every((g) => g.klasse === mit.zuege[g.i].klasse && g.uci === mit.zuege[g.i].uci));
  pruefe('beiZug: Zug i kommt, sobald Stellung i+1 gerechnet ist (vor dem Ende)', suchenBeiMeldung.every((n, k) => n === k + 2), suchenBeiMeldung);
  pruefe('beiZug aendert das Ergebnis nicht', JSON.stringify(mit) === JSON.stringify(ohne));
  const kaputt = await analysierePartie(new FakeEngine(), ZUEGE, { tiefe: 14, beiZug: () => { throw new Error('Anzeige'); } });
  pruefe('beiZug: Fehler der Anzeige stoert die Analyse nicht', kaputt.zuege.length === ZUEGE.length);
}

// ---------- Vorab-Speicher ----------
{
  const s = fakeSpeicher();
  s.setItem('schach-arena:v1:review:x', 'R');
  const v = erstelleVorabSpeicher({ speicher: s, verzoegerungMs: 0 });
  const e = new FakeEngine();
  const fens = fensVon(ZUEGE);
  for (const f of fens) v.set(analyseSchluessel(f), await e.analyse(f, { depth: 14, multipv: 2, nodes: ANALYSE_KNOTEN }));
  const lang = await e.analyse(fens[0], { depth: 14, multipv: 2 });
  lang.lines[0].pv = Array.from({ length: 30 }, () => 'e2e4');
  v.set('lang', lang);
  v.sichere();
  pruefe('Vorab-Speicher: eigener Schluessel ausserhalb der Sicherung (nicht unter schach-arena:v1:)', s.m.has(VORAB_SCHLUESSEL) && !VORAB_SCHLUESSEL.startsWith('schach-arena:v1:'));
  const v2 = erstelleVorabSpeicher({ speicher: s, verzoegerungMs: 0 });
  const a = v2.get(analyseSchluessel(fens[2]));
  pruefe('Vorab-Speicher: Neuladen findet die Stellung wieder', v2.size === fens.length + 1 && a && a.lines.length === 2 && a.grund === 'knoten' && a.knotenGrenze === ANALYSE_KNOTEN, { size: v2.size, a });
  pruefe(`Vorab-Speicher: pv auf ${VORAB_PV} Zuege gekuerzt (Coach braucht hoechstens 9)`, VORAB_PV >= 9 && v2.get('lang').lines[0].pv.length === VORAB_PV);
  pruefe('Vorab-Speicher: im Speicher bleibt die volle pv', v.get('lang').lines[0].pv.length === 30);
  pruefe('Vorab-Speicher: entries liefert [Schluessel, Analyse]', [...v2.entries()].length === v2.size && typeof [...v2.entries()][0][0] === 'string');
  // Deckel: aelteste fliegen raus, ein erneutes set zaehlt als neu
  const v3 = erstelleVorabSpeicher({ speicher: fakeSpeicher(), verzoegerungMs: 0, max: 3 });
  for (const k of ['a', 'b', 'c']) v3.set(k, { lines: [{ eval: { cp: 1, mate: null }, pv: [] }] });
  v3.set('a', { lines: [{ eval: { cp: 2, mate: null }, pv: [] }] });
  v3.set('d', { lines: [{ eval: { cp: 3, mate: null }, pv: [] }] });
  pruefe('Vorab-Speicher: Deckel wirft die aelteste Stellung (b) raus', v3.size === 3 && !v3.get('b') && v3.get('a') && v3.get('d'), [...v3.entries()].map((x) => x[0]));
  pruefe('Vorab-Speicher: Standard-Deckel', Number.isInteger(VORAB_MAX) && VORAB_MAX >= 300 && VORAB_MAX <= 1000, VORAB_MAX);
  // clear loescht auch den Schluessel
  v2.clear();
  pruefe('Vorab-Speicher: clear leert Speicher und Schluessel', v2.size === 0 && !s.m.has(VORAB_SCHLUESSEL));
  pruefe('Vorab-Speicher: fremde Schluessel bleiben', s.m.get('schach-arena:v1:review:x') === 'R');
  // kaputte Daten
  const sk = fakeSpeicher();
  sk.setItem(VORAB_SCHLUESSEL, '{kaputt');
  const vk = erstelleVorabSpeicher({ speicher: sk, verzoegerungMs: 0 });
  pruefe('Vorab-Speicher: kaputte Daten = leer, kein Fehler', vk.size === 0);
  sk.setItem(VORAB_SCHLUESSEL, JSON.stringify({ format: 1, eintraege: [['x', { lines: [] }], ['y', 5], ['z', { lines: [{ eval: { cp: 1, mate: null }, pv: ['e2e4'] }] }]] }));
  const vk2 = erstelleVorabSpeicher({ speicher: sk, verzoegerungMs: 0 });
  pruefe('Vorab-Speicher: unbrauchbare Eintraege fallen weg', vk2.size === 1 && vk2.get('z'));
  // voller Speicher: kein Fehler, Reviews bleiben
  const sv = fakeSpeicher(60);
  sv.setItem('schach-arena:v1:review:alt', 'R'.repeat(40));
  const vv = erstelleVorabSpeicher({ speicher: sv, verzoegerungMs: 0 });
  vv.set('p', await e.analyse(fens[0], { depth: 14, multipv: 2 }));
  let geworfen = false;
  try { vv.sichere(); } catch (err) { geworfen = true; }
  pruefe('Vorab-Speicher: voller Speicher wirft nicht und opfert keine Review', !geworfen && sv.m.has('schach-arena:v1:review:alt') && vv.get('p'));
  // ohne localStorage (privates Fenster): laeuft nur im Speicher
  const vo = erstelleVorabSpeicher({ speicher: null, verzoegerungMs: 0 });
  vo.set('q', { lines: [{ eval: { cp: 1, mate: null }, pv: [] }] });
  vo.sichere();
  pruefe('Vorab-Speicher: ohne Speicher nur im Arbeitsspeicher', vo.size === 1);
}

// ---------- Alles loeschen nimmt den Vorab-Speicher mit ----------
{
  const s = fakeSpeicher();
  setzeSpeicher(s);
  s.setItem(VORAB_SCHLUESSEL, JSON.stringify({ format: 1, eintraege: [] }));
  s.setItem('schach-arena:v1:partien', '[]');
  setzeZurueck();
  pruefe('setzeZurueck entfernt den Vorab-Speicher', !s.m.has(VORAB_SCHLUESSEL) && !s.m.has('schach-arena:v1:partien'));
}

// ---------- nimmVorab: EINE Pruefung fuer Analyse und Live-Bewertung (Kaltreview #312, partie.js analysiere) ----------
{
  const nimm = R.nimmVorab;
  pruefe('nimmVorab ist exportiert', typeof nimm === 'function');
  if (typeof nimm === 'function') {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const k = analyseSchluessel(fen);
    const zwei = [{ multipv: 1, depth: 4, eval: { cp: 20, mate: null }, pv: ['e7e5'] }, { multipv: 2, depth: 4, eval: { cp: 10, mate: null }, pv: ['c7c5'] }];
    const mit = (a) => new Map([[k, { fen, lines: zwei, ...a }]]);
    const o = { multipv: 2, minTiefe: 14, knoten: ANALYSE_KNOTEN };
    pruefe('flache Stau-Suche (grund zeit, Tiefe 4) wird nicht genommen', nimm(mit({ depth: 4, grund: 'zeit' }), fen, o) === null);
    pruefe('Eintrag ohne Grund unter der Tiefe wird nicht genommen', nimm(mit({ depth: 4 }), fen, o) === null);
    pruefe('am Deckel beendete Suche wird genommen', !!nimm(mit({ depth: 12, grund: 'knoten', knotenGrenze: ANALYSE_KNOTEN }), fen, o));
    pruefe('kleinerer Deckel als verlangt wird nicht genommen', nimm(mit({ depth: 12, grund: 'knoten', knotenGrenze: 20000 }), fen, o) === null);
    pruefe('volle Tiefe wird genommen', !!nimm(mit({ depth: 14, grund: 'tiefe' }), fen, o));
    pruefe('nur eine Zeile bei multipv 2 wird nicht genommen', nimm(mit({ depth: 14, lines: zwei.slice(0, 1) }), fen, o) === null);
    const matt = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    const km = analyseSchluessel(matt);
    pruefe('Endstellung (keine Zuege) wird genommen', !!nimm(new Map([[km, { fen: matt, depth: 0, lines: [{ multipv: 1, depth: 0, eval: { cp: null, mate: 0 }, pv: [] }] }]]), matt, o));
    pruefe('leerer Speicher gibt null', nimm(new Map(), fen, o) === null && nimm(null, fen, o) === null);
  }
}

console.log(`\n${ok} OK, ${fehler} FEHLER`);
process.exitCode = fehler ? 1 : 0;
