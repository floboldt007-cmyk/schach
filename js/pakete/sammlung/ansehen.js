// "Ansehen" auf den Karten der Sammlung (R32, T-019; Flo 24.11.2026: "Testen ohne ganze Partie geht nicht"): spielt ein
// Stueck einmal vor, ohne Partie, ohne Kauf und ohne Server.
//   Zug-Animation und Sieg-Effekt: die Shop-Vorschau (shop-entwurf.js zeigeVorschau, effekt-vorschau.js) auf dem echten Brett.
//   Finisher: der echte Finisher (Paket finisher, Ort partie:matt) auf einem Brett in einer Mattstellung; danach ein Knopf
//   "Nochmal". Bei "weniger Bewegung" (js/bewegung.js) zeigt er wie in der Partie nur sein ruhiges Endbild.
// Nach dem Schliessen bittet der Bereich um sein Blatt zurueck (Ereignis sa:oeffne, js/ui/ich.js), wie das Anprobieren im Shop.
//
//   ansehenEffekt(stueck, bereich)        stueck aus js/ausruestung.js (art zugEffekt | siegEffekt, mit datei)
//   ansehenFinisher(id, name, bereich)    id wie in js/pakete/finisher/index.js FINISHER
import { Brett } from '../../board.js';
import { figurenPfad } from '../../figurensatz.js';
import { sheet } from '../../ui/bauteile.js';
import { reduziert } from '../../bewegung.js';
import { fuelle } from '../../orte.js';
import { t } from '../../sprache.js';
import { vorratName } from '../../ausruestung.js';
import { zeigeVorschau } from './shop-entwurf.js';
import './texte.js';

const S = (k, w) => t('p-sammlung.' + k, w);
// Schaefermatt: Schwarz ist matt, der Koenig steht auf e8, der letzte Zug war Dxf7 (wie effekt-vorschau.js)
const MATT = 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4';
const bitteZurueck = (bereich) => { if (bereich && bereich.isConnected) bereich.dispatchEvent(new CustomEvent('sa:oeffne', { bubbles: true })); };

export function ansehenEffekt(s, bereich = null) {
  if (!s || !s.datei) return Promise.resolve();
  const anlass = s.art === 'siegEffekt' ? 'sieg' : 'zug';
  return zeigeVorschau({ id: s.id, art: 'effekt', name: vorratName(s) || s.id, datei: s.datei, anlass }, { bereich });
}

export async function ansehenFinisher(id, name, bereich = null) {
  const ort = document.createElement('div');
  ort.className = 'shf-vorschau sa-ansehen';
  const buehneEl = document.createElement('div');
  buehneEl.className = 'sa-ansehen-buehne';
  const brettEl = document.createElement('div');
  brettEl.className = 'shf-vorschau-brett';
  const effekte = document.createElement('div');
  effekte.className = 'sa-ansehen-ebene';
  buehneEl.append(brettEl, effekte);
  const nochmal = document.createElement('button');
  nochmal.type = 'button';
  nochmal.className = 'knopf sa-nochmal';
  nochmal.textContent = S('ansehen.nochmal');
  ort.append(buehneEl, nochmal);
  const brett = new Brett(brettEl, { figurenPfad: figurenPfad(), koordinaten: false });
  brett.setzeStellung(MATT, { animieren: false, letzterZug: ['h5', 'f7'], schach: true });
  const buehne = Object.freeze({
    el: ort, effekte, brett, get reduziert() { return reduziert(); },
    feld(f) {
      if (typeof f !== 'string' || !/^[a-h][1-8]$/.test(f)) return null;
      return { x: f.charCodeAt(0) - 97, y: 8 - Number(f[1]) };
    },
  });
  let lauf = null;
  const spiele = () => {
    try { lauf?.verlasse(); } catch (e) { /* schon fertig */ }
    effekte.replaceChildren();
    // nur dieser eine Finisher, ueber denselben Ort wie in der Partie (ctx.fremd waehlt ihn, ohne die eigene Wahl zu aendern)
    lauf = fuelle('partie:matt', null, { buehne, gewinner: 'flo', fremd: id, koenigFeld: 'e8', reduziert: reduziert(),
      letzterZug: Object.freeze({ von: 'h5', nach: 'f7', san: 'Qxf7#', figur: 'wQ' }), fen: MATT });
  };
  nochmal.addEventListener('click', spiele);
  const zu = sheet({ titel: name, text: S('ansehen.finisherText'), inhalt: ort, klasse: 'shf-sheet',
    knoepfe: [{ text: t('allgemein.schliessen'), wert: false }], abbrechen: false }).catch(() => false);
  // erst wenn das Blatt steht (sonst misst der Finisher eine Buehne ohne Groesse)
  requestAnimationFrame(() => requestAnimationFrame(spiele));
  await zu;
  try { lauf?.verlasse(); } catch (e) { /* egal */ }
  try { brett.zerstoere(); } catch (e) { /* egal */ }
  bitteZurueck(bereich);
}
