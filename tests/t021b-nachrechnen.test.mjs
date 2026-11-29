// T-021b (29.11.2026, Flo: "ich moechte bessere und genauere Analysen und schneller"): zweiter Durchgang der
// Spielanalyse. Erst alle Stellungen mit dem Knoten-Deckel, dann nur die Zuege, die danach als Fehler, Patzer oder
// verpasst dastehen, mit NACH_KNOTEN nachrechnen (beide Stellungen des Zugs) und neu einordnen.
//   node tests/t021b-nachrechnen.test.mjs     (Node, ohne Browser)
import { Chess } from '../vendor/chess/chess.js';
import { analysierePartie, analyseSchluessel, ANALYSE_KNOTEN, NACH_KNOTEN } from '../js/review.js';

let ok = 0;
let fehler = 0;
function pruefe(name, bedingung, info) {
  if (bedingung) { ok++; console.log('OK     ' + name); } else { fehler++; console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info) : '')); }
}

const SCHLECHT = new Set(['fehler', 'patzer', 'verpasst']);
const uci = (sans) => { const c = new Chess(); return sans.map((s) => c.move(s).lan); };
const fensVon = (zuege) => { const c = new Chess(); const f = [c.fen()]; for (const z of zuege) { c.move({ from: z.slice(0, 2), to: z.slice(2, 4) }); f.push(c.fen()); } return f; };
const ZUEGE = uci(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
const FENS = fensVon(ZUEGE);
const s = (f) => analyseSchluessel(f);

// Engine, die eine Stellung flach falsch sieht: FENS[3] (nach 2.Sf3) bekommt mit weniger als NACH_KNOTEN Knoten
// -7 (Weiss steht verloren), tief +0,2 wie alle anderen. Flach ist 2.Sf3 damit ein Patzer.
class FlachFalsch {
  constructor(falsch = [FENS[3]]) { this.aufrufe = []; this.falsch = new Set(falsch.map(s)); }
  async analyse(fen, opts = {}) {
    this.aufrufe.push({ fen, ...opts });
    const c = new Chess(fen);
    const z = c.moves({ verbose: true });
    const tief = (opts.nodes || 0) >= NACH_KNOTEN;
    const cp = this.falsch.has(s(fen)) && !tief ? -700 : 20;
    const n = Math.min(opts.multipv || 1, z.length);
    const lines = [{ eval: { cp, mate: null }, pv: [z[0].lan] }, { eval: { cp: cp - 10, mate: null }, pv: [z[1]?.lan] }]
      .slice(0, n).map((l, i) => ({ multipv: i + 1, depth: tief ? 18 : 12, ...l }));
    return { fen, turn: c.turn(), depth: tief ? 18 : 12, bestmove: lines[0].pv[0], lines, grund: opts.nodes ? 'knoten' : 'tiefe', knotenGrenze: opts.nodes || null };
  }
  stop() {}
}

pruefe('NACH_KNOTEN liegt ueber ANALYSE_KNOTEN', Number.isInteger(NACH_KNOTEN) && NACH_KNOTEN > ANALYSE_KNOTEN, { NACH_KNOTEN, ANALYSE_KNOTEN });

// ---------- ohne zweiten Durchgang (nachKnoten 0): der flache Patzer bleibt ----------
{
  const e = new FlachFalsch();
  const r = await analysierePartie(e, ZUEGE, { tiefe: 14, multipv: 2, nachKnoten: 0 });
  pruefe('nachKnoten 0: nur der erste Durchgang', e.aufrufe.length === FENS.length && e.aufrufe.every((a) => a.nodes === ANALYSE_KNOTEN), e.aufrufe.map((a) => a.nodes));
  pruefe('nachKnoten 0: 2.Sf3 bleibt ein schlechter Zug (Voraussetzung des Tests)', SCHLECHT.has(r.zuege[2].klasse), r.zuege[2].klasse);
}

// ---------- mit zweitem Durchgang ----------
{
  const e = new FlachFalsch();
  const erst = [];
  const korr = [];
  const fortschritt = [];
  const r = await analysierePartie(e, ZUEGE, {
    tiefe: 14, multipv: 2,
    beiZug: (z, i) => erst.push({ i, klasse: z.klasse }),
    beiKorrektur: (z, i) => korr.push({ i, klasse: z.klasse }),
    beiFortschritt: (f, g, info) => fortschritt.push([f, g, info]),
  });
  const schlechtErst = erst.filter((x) => SCHLECHT.has(x.klasse)).map((x) => x.i);
  const erwartet = new Set(schlechtErst.flatMap((i) => [i, i + 1]));
  const tief = e.aufrufe.filter((a) => a.nodes === NACH_KNOTEN);
  pruefe('erster Durchgang: jede Stellung einmal mit ANALYSE_KNOTEN', e.aufrufe.slice(0, FENS.length).every((a, k) => a.nodes === ANALYSE_KNOTEN && s(a.fen) === s(FENS[k])));
  pruefe('erster Durchgang meldet 2.Sf3 zuerst als schlechten Zug (Zug fuer Zug wie bisher)', schlechtErst.includes(2), erst);
  pruefe('zweiter Durchgang: genau die Stellungen der schlechten Zuege, je einmal, mit NACH_KNOTEN',
    tief.length === erwartet.size && tief.every((a) => [...erwartet].some((k) => s(FENS[k]) === s(a.fen))) && new Set(tief.map((a) => s(a.fen))).size === tief.length,
    { tief: tief.map((a) => FENS.findIndex((f) => s(f) === s(a.fen))), erwartet: [...erwartet] });
  pruefe('zweiter Durchgang: keine Suche ausser den beiden Durchgaengen', e.aufrufe.length === FENS.length + erwartet.size, e.aufrufe.length);
  pruefe('nach dem Nachrechnen ist 2.Sf3 kein schlechter Zug mehr', !SCHLECHT.has(r.zuege[2].klasse), r.zuege[2].klasse);
  pruefe('kein Zug bleibt schlecht (tief steht alles bei +0,2)', r.zuege.every((z) => !SCHLECHT.has(z.klasse)), r.zuege.map((z) => z.klasse));
  pruefe('beiKorrektur meldet jeden geaenderten Zug mit der neuen Klasse', korr.length > 0 && korr.every((k) => r.zuege[k.i].klasse === k.klasse && erst[k.i].klasse !== k.klasse) && korr.some((k) => k.i === 2), korr);
  pruefe('beiKorrektur nur fuer wirklich geaenderte Zuege', erst.filter((x, i) => x.klasse !== r.zuege[i].klasse).length === korr.length);
  pruefe('Bewertungskurve nimmt die tiefe Suche', r.bewertungen[3].cp === 20, r.bewertungen[3]);
  const letzte = fortschritt[fortschritt.length - 1];
  // Kaltreview #335 (3d): der Balken sprang nach dem ersten Durchgang von 100 % zurueck (7/7 -> 7/9). Geprueft wird der
  // ANTEIL, den die Anzeigen zeigen (info.anteil), nicht nur die Zaehler.
  const anteile = fortschritt.map((x) => x[2] && x[2].anteil);
  pruefe('Fortschritt: jede Meldung traegt einen Anteil 0..1', anteile.every((a) => typeof a === 'number' && a >= 0 && a <= 1), fortschritt);
  pruefe('Fortschritt: der Anteil laeuft nie rueckwaerts (auch nicht beim Wechsel in den zweiten Durchgang)', anteile.every((a, i) => i === 0 || a >= anteile[i - 1]), anteile);
  pruefe('Fortschritt: der Anteil endet bei 1', anteile[anteile.length - 1] === 1, anteile);
  pruefe('Fortschritt: der erste Durchgang bleibt unter 100 %, solange nachgerechnet wird', fortschritt.filter((x) => x[2].phase === 'erst').every((x) => x[2].anteil < 1), fortschritt);
  pruefe('Fortschritt: der zweite Durchgang meldet phase "nach" und zaehlt die Nachrechnungen (fertig = gesamt = Zahl am Ende)',
    letzte[2].phase === 'nach' && letzte[0] === letzte[1] && letzte[1] === erwartet.size, letzte);
  pruefe('Fortschritt: die Zaehler laufen innerhalb einer Phase nie rueckwaerts', fortschritt.every((x, i) => i === 0 || x[2].phase !== fortschritt[i - 1][2].phase || x[0] >= fortschritt[i - 1][0]), fortschritt);
}

// ---------- Vorab: tiefe Suchen werden gemerkt und wiederverwendet ----------
{
  const vorab = new Map();
  const e = new FlachFalsch();
  const r1 = await analysierePartie(e, ZUEGE, { tiefe: 14, multipv: 2, vorab, vorabMinTiefe: 14, vorabMerken: true });
  pruefe('vorabMerken: die tiefe Suche ersetzt die flache im Vorab', vorab.get(s(FENS[3])).knotenGrenze === NACH_KNOTEN);
  const e2 = new FlachFalsch();
  const r2 = await analysierePartie(e2, ZUEGE, { tiefe: 14, multipv: 2, vorab, vorabMinTiefe: 14, vorabMerken: true });
  pruefe('zweite Analyse aus dem Vorab: keine einzige Suche', e2.aufrufe.length === 0, e2.aufrufe.length);
  pruefe('zweite Analyse: gleiche Klassen', r2.zuege.every((z, i) => z.klasse === r1.zuege[i].klasse));
}
{
  // schon tief im Vorab (z. B. frueher nachgerechnet): nicht noch einmal
  const e0 = new FlachFalsch([]);
  const tiefe = await Promise.all(FENS.map((f) => e0.analyse(f, { depth: 30, multipv: 2, nodes: NACH_KNOTEN })));
  const vorab = new Map(tiefe.map((a) => [s(a.fen), a]));
  vorab.delete(s(FENS[0]));
  const e = new FlachFalsch();
  await analysierePartie(e, ZUEGE, { tiefe: 14, multipv: 2, vorab, vorabMinTiefe: 14 });
  pruefe('tiefe Vorab-Eintraege: nur die fehlende Stellung wird gerechnet', e.aufrufe.length === 1 && s(e.aufrufe[0].fen) === s(FENS[0]), e.aufrufe.length);
}

{
  // eine fertige Suche mit Tiefe 20 im Vorab (z. B. Live-Bewertung ohne Deckel) ist gruendlich genug
  const e0 = new FlachFalsch();
  const tief20 = await e0.analyse(FENS[3], { depth: 20, multipv: 2 });
  tief20.depth = 20; tief20.grund = 'tiefe'; tief20.lines.forEach((l) => { l.depth = 20; l.eval = { cp: -700, mate: null }; });
  const vorab = new Map([[s(FENS[3]), tief20]]);
  const e = new FlachFalsch();
  const r = await analysierePartie(e, ZUEGE, { tiefe: 14, multipv: 2, vorab, vorabMinTiefe: 14 });
  pruefe('Vorab mit Tiefe 20: 2.Sf3 ist dort ein schlechter Zug (Voraussetzung)', SCHLECHT.has(r.zuege[2].klasse), r.zuege[2].klasse);
  pruefe('Vorab mit Tiefe 20: diese Stellung wird nicht nachgerechnet', !e.aufrufe.some((a) => s(a.fen) === s(FENS[3])), e.aufrufe.map((a) => a.nodes));
}

// ---------- Abbruch im zweiten Durchgang ----------
{
  const ac = new AbortController();
  const e = new FlachFalsch();
  const roh = e.analyse.bind(e);
  e.analyse = (fen, o) => { if (o.nodes === NACH_KNOTEN) ac.abort(); return roh(fen, o); };
  let abgebrochen = false;
  try { await analysierePartie(e, ZUEGE, { tiefe: 14, multipv: 2, signal: ac.signal }); } catch (x) { abgebrochen = !!x.abgebrochen; }
  pruefe('Abbruch im zweiten Durchgang lehnt mit abgebrochen ab', abgebrochen);
}

// ---------- Partie ohne schlechte Zuege: kein zweiter Durchgang ----------
{
  const e = new FlachFalsch([]);
  const an = []; const phasen = [];
  await analysierePartie(e, ZUEGE, { tiefe: 14, multipv: 2, beiFortschritt: (f, g, i) => { an.push(i && i.anteil); phasen.push([f, g, i && i.phase]); } });
  pruefe('ohne schlechten Zug keine Nachrechnung', e.aufrufe.length === FENS.length, e.aufrufe.length);
  // Kaltreview 3d (2. Runde): sonst stand kurz "Fehler genauer nachrechnen: 0 von 0"
  pruefe('ohne schlechten Zug keine Meldung der Phase "nach" (kein "0 von 0")', phasen.every((x) => x[2] === 'erst'), phasen);
  pruefe('ohne schlechten Zug endet der Anteil trotzdem bei 1, ohne Ruecksprung', an[an.length - 1] === 1 && an.every((a, i) => i === 0 || a >= an[i - 1]), an);
}
{
  const an = [];
  await analysierePartie(new FlachFalsch(), ZUEGE, { tiefe: 14, multipv: 2, nachKnoten: 0, beiFortschritt: (f, g, i) => an.push([f, g, i && i.anteil]) });
  pruefe('nachKnoten 0: der Anteil ist fertig/gesamt (der erste Durchgang fuellt den ganzen Balken)', an.every(([f, g, a]) => a === f / g), an);
}

// ---------- Anzeige: die Analyse-Seite tauscht das Symbol des nachgerechneten Zugs an seiner Stelle ----------
{
  const { readFileSync } = await import('node:fs');
  const quelle = readFileSync(new URL('../js/ui/analyse.js', import.meta.url), 'utf8');
  pruefe('analyse.js gibt beiKorrektur an analysierePartie', /beiKorrektur:\s*zugKorrigiert/.test(quelle));
  pruefe('analyse.js sucht den Zug ueber data-ply und setzt Klasse und Symbol neu',
    /querySelector\(`\.an-lz\[data-ply="\$\{i\}"\]`\)/.test(quelle) && /el\.dataset\.klasse = z\.klasse;\s*el\.innerHTML = symbolDeckend\(z\.klasse\)/.test(quelle));
}

console.log(`\n${ok} OK, ${fehler} FEHLER`);
process.exitCode = fehler ? 1 : 0;
