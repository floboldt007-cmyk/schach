// Flo 02.12.2026 ("zu viele ungenau, nur wirklich schlechte Zuege zeigen"): war die Lage schon entschieden und kostet der Zug
// hoechstens 5 % Gewinnchance, ist er nur durch die Untergrenze "ungenau" (js/review.js BODEN_CP). Live wird das nicht gemeldet;
// die Klasse bleibt (kein Zug wird dadurch "gut"). Messung 81 Bot-Partien: 17,7 % -> 7,0 % der Zuege.
//   node tests/r37-ungenau-still.test.mjs
import { readFileSync } from 'node:fs';
import * as R from '../js/review.js';
let ok = 0; let fehler = 0;
const pruefe = (n, w, i = '') => { if (w) { ok++; console.log('ok   ' + n); } else { fehler++; console.log('FEHLER ' + n + ' ' + i); } };
const ev = (cp) => ({ cp, mate: null });
const MITTE = 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8';
const MITTE_S = MITTE.replace(' w ', ' b ');
const zug = (v, n, s = false) => {
  const r = R.klassifiziere({ fenVorher: s ? MITTE_S : MITTE, uci: s ? 'h7h6' : 'h2h3', besterZug: s ? 'c5d4' : 'd4c5', pvVorher: [], pvNachher: [], evalVorher: v, evalNachher: n });
  return { klasse: r.klasse, farbe: s ? 'b' : 'w', evalVorher: v, evalNachher: n, gewinnVorher: r.details.wv, gewinnNachher: r.details.wn };
};
const still = (e) => typeof R.ungenauStill === 'function' && R.ungenauStill(e);
for (const [n, v, x, s] of [['verloren -8 -> -17', -800, -1700], ['gewonnen +15 -> +8', 1500, 800], ['Schwarz verloren', 800, 1700, true], ['Schwarz gewonnen', -1500, -800, true]]) {
  const e = zug(ev(v), ev(x), s);
  pruefe(`${n}: Klasse bleibt ungenau`, e.klasse === 'ungenau', e.klasse);
  pruefe(`${n}: live still`, still(e) === true);
}
const offen = zug(ev(0), ev(-80));
pruefe('offen 0 -> -0,8: ungenau wird weiter gemeldet', offen.klasse === 'ungenau' && still(offen) === false, offen.klasse);
const echt = { klasse: 'ungenau', farbe: 'w', evalVorher: ev(-520), evalNachher: ev(-900), gewinnVorher: 0.14, gewinnNachher: 0.08 };
pruefe('entschieden, aber 6 % Verlust: wird gemeldet', still(echt) === false);
// Codex #362 (CONFIRMED): 13,26 % - 8,26 % sieht gerundet wie 5 % aus, echt sind es 5,0076 % -> melden
const knapp = zug(ev(-510), ev(-654));
for (const f of ['gewinnVorher', 'gewinnNachher']) knapp[f] = Math.round(knapp[f] * 1e4) / 1e4; // wie baueEintrag
pruefe('-5,10 -> -6,54 (5,0076 %): wird gemeldet, obwohl gerundet 5 %', knapp.klasse === 'ungenau' && still(knapp) === false, JSON.stringify(knapp));
for (const k of ['fehler', 'patzer', 'verpasst', 'gut']) pruefe(`${k} in verlorener Lage: nie still`, still({ ...zug(ev(-800), ev(-1700)), klasse: k }) === false);
pruefe('Matt gegen sich nach langer Verlustlage: still', still({ ...echt, evalVorher: ev(-1200), evalNachher: { cp: null, mate: -6 }, gewinnVorher: 0.012, gewinnNachher: 0 }) === true);
pruefe('ohne Bewertung: nie still', still({ klasse: 'ungenau', farbe: 'w' }) === false && still(null) === false);
const p = readFileSync(new URL('../js/ui/partie.js', import.meta.url), 'utf8');
pruefe('Partie: Merker entsteht bei der Bewertung, wird gespeichert, geladen und beim Zuruecknehmen entfernt', /z\.liveStumm\[ply\] = ungenauStill\(erg\)/.test(p)
  && /liveStumm: z\.zuege\.map/.test(p) && /laufend\.liveStumm/.test(p) && /z\.liveStumm\.pop\(\)/.test(p));
pruefe('Partie: Zugliste, Coach und Brett fragen den Merker', (p.match(/!z\.liveStumm\[/g) || []).length >= 3 && /if \(z\.liveStumm\[ply\]\) \{/.test(p));
console.log(`\n${ok} ok, ${fehler} Fehler`);
process.exitCode = fehler ? 1 : 0;
