// Sieg-Effekt (R32, T-019 Etappe B, Flo 28.11.2026: "der Sieg-Effekt laeuft NACH dem Finisher"): nach dem eigenen Sieg in
// der Bot- und der Online-Partie laeuft der gewaehlte Sieg-Effekt einmal ueber dem Brett, in der Effekt-Ebene wie die
// Zug-Animation (js/zug-effekt.js). Die Aufrufer starten ihn erst, wenn der Finisher fertig ist: nie zwei zugleich.
// Kein Effekt bei "weniger Bewegung" (js/bewegung.js), ohne Besitz (js/ausruestung.js wahl) oder nach einem Tipp, der die
// Feier ueberspringt. Die Grafiken sind die Sieg-Effekte aus assets/shop/vorrat.json (anlass sieg).
//   eigenerSiegEffekt(einstellungen) -> Kennung oder 'aus'
//   spieleSiegEffekt({ ebene, feld, id, koenigFeld }) -> Promise<boolean>   true, wenn er lief
//     feld(f) -> { x, y } in Feldern ab links oben, wie das Brett es gerade zeigt (buehne.feld der Partie)
// effekt-vorschau.js liegt im Sammlungs-Paket: erst laden, wenn wirklich ein Effekt laeuft (der Kern laedt ohne Wahl
// keine Paket-Datei, tests/e2e.test.mjs "Ohne Pakete")
import { reduziert } from './bewegung.js';
import { stueck, wahl } from './ausruestung.js';

const WURZEL = new URL('../', import.meta.url);
const HOECHST_MS = 2600, AUSBLENDEN_MS = 260;
// Fuss der Lichtsaeule in ihrer Grafik (viewBox 100), wie in effekt-vorschau.js
const FUSS_Y = 0.92;
const prozent = (n) => Number((n * 12.5).toFixed(3)) + '%';

export const eigenerSiegEffekt = (e) => (e && typeof e.siegEffekt === 'string' ? wahl('siegEffekt', e.siegEffekt) : 'aus');

let laeuft = null;   // hoechstens einer zur Zeit
export async function spieleSiegEffekt({ ebene, feld, id, koenigFeld }) {
  const s = id && id !== 'aus' ? stueck(id, 'siegEffekt') : null;
  if (!ebene || !s || !s.datei || reduziert() || laeuft) return false;
  laeuft = id;
  try {
    const { ladeEffekt, dauerSek } = await import('./pakete/sammlung/effekt-vorschau.js');
    const svg = await ladeEffekt(new URL(s.datei, WURZEL).href);
    if (!svg || !ebene.isConnected || reduziert()) return false;
    const huelle = document.createElement('div');
    huelle.className = 'sieg-effekt';
    huelle.dataset.siegEffekt = id;
    huelle.setAttribute('aria-hidden', 'true');
    huelle.style.cssText = 'position:absolute;inset:0;pointer-events:none;transition:opacity .26s';
    let [x, y] = [4, 4];
    const k = id === 'lichtsaeule' && typeof feld === 'function' ? feld(koenigFeld) : null;
    if (k) [x, y] = [k.x + 0.5, k.y + 0.5 - (FUSS_Y - 0.5) * 8];
    Object.assign(svg.style, { position: 'absolute', left: prozent(x - 4), top: prozent(y - 4), width: prozent(8), height: prozent(8) });
    huelle.append(svg);
    ebene.append(huelle);
    // ein Durchgang (die Grafiken laufen in Schleife), hoechstens 2,6 s, dann ausblenden
    const dauer = Math.min(HOECHST_MS, Math.max(600, dauerSek(svg) * 1000));
    await new Promise((r) => setTimeout(r, dauer));
    huelle.style.opacity = '0';
    await new Promise((r) => setTimeout(r, AUSBLENDEN_MS));
    huelle.remove();
    return true;
  } catch (e) {
    return false;
  } finally {
    laeuft = null;
  }
}
