// T-076 Probe "Wischen zum Schliessen" (29.11.2026), ALLEIN, ohne Aenderung am Menue. Nur mit ?test&design=wisch; js/app.js
// laedt dieses Modul und css/proben/r33-wischen.css allein dann (tests/r33-wischen.test.mjs). Ausgangspunkt: die Wisch-Logik
// aus der Probe m1 bis m3 (PR #322), hier an die Bewegungsregel aus #313 (js/bewegung.js BEW, KURVEN, anim) gebunden.
//
// Jedes Blatt der App ist .sheet-ort > .sheet-schleier + .sheet-karte und schliesst beim pointerdown auf den Schleier
// (js/ui/bauteile.js sheet() und die Blaetter der Pakete funken, serie, teilen, abo). Wischen nutzt genau diesen Weg:
// Ausloeser, Fokus, Rueckgabewert und die Schliess-Bewegung (BEW.geht, Kurve raus) bleiben die des Blatts.
//
//   folgt dem Finger    1:1 nach unten, nach oben nicht ueber die Ruhelage hinaus; der Schleier wird mit dem Weg heller
//   schliesst           beim Loslassen ab SCHWELLE der Blatthoehe oder ab SCHWUNG px/ms nach unten (kurzer schneller Wisch)
//   federt zurueck      sonst, in BEW.karte mit der Kurve feder (Tempo der Einstellung; bei weniger Bewegung sofort)
//   Rollen zuerst       ist im Blatt zwischen Finger und Karte etwas schon gerollt, gehoert die Geste dem Rollen; erst
//                       oben angekommen zieht ein neuer Wisch das Blatt (wie bei iOS). Geht der Finger zuerst nach oben
//                       oder zur Seite, gehoert die Geste ebenfalls dem Blatt-Inhalt.
//   nie gezogen         Eingabefelder, Regler und alles mit [data-wisch-aus]
// Weniger Bewegung (System oder Einstellung): das Blatt folgt dem Finger trotzdem (direkte Bedienung), nur das Zurueckfedern
// und Schliessen laufen ohne Bewegung ab.
import { BEW, anim } from '../bewegung.js';

const AN = /(^| )wisch( |$)/.test(document.documentElement.dataset.design || '');
export const SCHWELLE = 0.22;   // Anteil der Blatthoehe
export const SCHWUNG = 0.6;     // px je ms nach unten
const START = 8;                // px, bevor eine Richtung feststeht
const NICHT_ZIEHEN = 'input, select, textarea, [contenteditable], .regler, [data-wisch-aus]';

function bereiteBlatt(ort) {
  const karte = ort.querySelector(':scope > .sheet-karte');
  if (!karte || karte.dataset.wischen) return;
  karte.dataset.wischen = '1';
  if (!karte.querySelector(':scope > .sheet-griff')) karte.insertAdjacentHTML('afterbegin', '<div class="sheet-griff r33-griff" aria-hidden="true"></div>');
}
function gerollt(ziel, karte) {
  for (let el = ziel; el && el !== karte.parentNode; el = el.parentElement) if (el.scrollTop > 0) return true;
  return false;
}

function wischen() {
  let zug = null;
  const beginne = (ziel, x, y, t, art) => {
    if (zug) return;
    const karte = ziel.closest?.('.sheet-ort:not(.weg) > .sheet-karte[data-wischen]');
    if (!karte || ziel.closest(NICHT_ZIEHEN) || gerollt(ziel, karte)) return;
    zug = { karte, schleier: karte.parentNode.querySelector(':scope > .sheet-schleier'), x0: x, y0: y, dy: 0, an: false, art, zeiten: [[t, y]] };
  };
  // true, solange die Geste dem Blatt gehoert (dann haelt der Aufrufer das Rollen an)
  const bewege = (x, y, t) => {
    if (!zug) return false;
    const dy = y - zug.y0, dx = x - zug.x0;
    if (!zug.an) {
      if (Math.abs(dy) < START && Math.abs(dx) < START) return false;
      if (dy <= 0 || Math.abs(dx) > dy) { zug = null; return false; }
      zug.an = true;
      zug.y0 = y;   // ab hier folgt das Blatt dem Finger ohne Sprung
      zug.karte.getAnimations().forEach((a) => a.finish());
      zug.karte.classList.add('r33-zieht');
    }
    zug.dy = Math.max(0, y - zug.y0);
    zug.zeiten.push([t, y]); if (zug.zeiten.length > 5) zug.zeiten.shift();
    zug.karte.style.translate = `0 ${zug.dy}px`;
    if (zug.schleier) zug.schleier.style.opacity = String(Math.max(0, 1 - zug.dy / (zug.karte.offsetHeight * 1.4)));
    return true;
  };
  const beende = (abgebrochen) => {
    const z = zug; zug = null;
    if (!z || !z.an) return;
    z.karte.classList.remove('r33-zieht');
    const [[t0, y0]] = z.zeiten, [t1, y1] = z.zeiten[z.zeiten.length - 1];
    const tempo = t1 > t0 ? (y1 - y0) / (t1 - t0) : 0;
    if (!abgebrochen && (z.dy > z.karte.offsetHeight * SCHWELLE || tempo > SCHWUNG)) {
      z.karte.dataset.gewischt = '1';
      z.schleier?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return;
    }
    const von = z.dy;
    z.karte.style.translate = '';
    anim(z.karte, [{ translate: `0 ${von}px` }, { translate: '0 0' }], { d: BEW.karte, k: 'feder' });
    if (z.schleier) {
      const o = z.schleier.style.opacity || '1';
      z.schleier.style.opacity = '';
      anim(z.schleier, [{ opacity: o }, { opacity: 1 }], { d: BEW.zustand, k: 'sanft' });
    }
  };
  // Finger: Touch-Ereignisse, weil nur touchmove das Rollen anhalten kann (Pointer-Ereignisse brechen dann mit pointercancel ab)
  document.addEventListener('touchstart', (e) => { if (e.touches.length === 1) beginne(e.target, e.touches[0].clientX, e.touches[0].clientY, e.timeStamp, 'touch'); else zug = null; },
    { capture: true, passive: true });
  document.addEventListener('touchmove', (e) => {
    if (zug?.art !== 'touch') return;
    if (bewege(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp) && e.cancelable) e.preventDefault();
  }, { capture: true, passive: false });
  document.addEventListener('touchend', () => { if (zug?.art === 'touch') beende(false); }, true);
  document.addEventListener('touchcancel', () => { if (zug?.art === 'touch') beende(true); }, true);
  // Maus und Stift
  document.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' && e.button === 0) beginne(e.target, e.clientX, e.clientY, e.timeStamp, 'zeiger'); }, true);
  document.addEventListener('pointermove', (e) => { if (zug?.art === 'zeiger' && bewege(e.clientX, e.clientY, e.timeStamp)) e.preventDefault(); }, true);
  document.addEventListener('pointerup', () => { if (zug?.art === 'zeiger') beende(false); }, true);
  document.addEventListener('pointercancel', () => { if (zug?.art === 'zeiger') beende(true); }, true);
}

function pruefe(wurzel) {
  if (wurzel.matches?.('.sheet-ort')) bereiteBlatt(wurzel);
  for (const o of wurzel.querySelectorAll?.('.sheet-ort') || []) bereiteBlatt(o);
}

if (AN) {
  pruefe(document.body);
  wischen();
  new MutationObserver((liste) => { for (const m of liste) for (const n of m.addedNodes) if (n.nodeType === 1) pruefe(n); })
    .observe(document.body, { childList: true, subtree: true });
  window.__r33wischen = { an: true, SCHWELLE, SCHWUNG };
}
