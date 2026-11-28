// R32 (T-030/T-032, Flo 26./28.11.2026: "clean wie Apple, nicht zu schnell, nicht ruckartig"): EINE Bewegungsregel fuer
// Bedienteile. Vorbild ist das Blatt von unten (js/ui/bauteile.js sheet): kommt mit gleiten, geht kuerzer, kein
// Ueberschwingen, alles mal --tempo (Einstellung "Bewegung" und "weniger Bewegung" des Geraets = 0).
//
// Prueft ohne Browser:
//   1. css/tokens.css traegt die Regel als Tokens (--bew-*, --kurve-*), jede Dauer mal --tempo
//   2. js/bewegung.js BEW nennt dieselben Zahlen wie die Tokens
//   3. die Stellen der Inventur (Dialog, Meldung, Update-Hinweis, Coach-Zusatz, Analyse, Brett-Striche) haben keine feste
//      Dauer mehr und keine Kurve, die ueberschwingt
//   4. die JS-Zeitgeber, die auf diese Animationen warten, rechnen mit BEW und tempo() statt fester Zahlen
//   5. Bildschirmwechsel blendet ein (js/app.js zeigeScreen), Analyse-Abspielen gleitet ruhig (js/ui/analyse.js)
//
//   node tests/r32-bewegung-regel.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEW } from '../js/bewegung.js';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
const ergebnisse = [];
function pruefe(name, ok, detail = '') {
  ergebnisse.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FEHLER'} ${name}${!ok && detail ? ' (' + detail + ')' : ''}`);
}

// ---------- 1. Tokens ----------
const tokens = lies('css/tokens.css');
const TOKEN = { kommt: 'bew-kommt', karte: 'bew-karte', geht: 'bew-geht', zustand: 'bew-zustand' };
const tokenMs = {};
for (const [k, name] of Object.entries(TOKEN)) {
  const m = tokens.match(new RegExp(`--${name}:\\s*calc\\((\\d+)ms \\* var\\(--tempo\\)\\)`));
  tokenMs[k] = m ? Number(m[1]) : null;
  pruefe(`Token --${name} ist eine Dauer mal --tempo`, m, 'nicht gefunden');
}
for (const name of ['kurve-kommt', 'kurve-geht', 'kurve-zustand']) {
  pruefe(`Token --${name} verweist auf eine Theme-Kurve`, new RegExp(`--${name}:\\s*var\\(--(gleiten|sanft)\\)`).test(tokens));
}
pruefe('kommen dauert laenger als gehen', tokenMs.kommt > tokenMs.geht && tokenMs.karte > tokenMs.geht, JSON.stringify(tokenMs));

// ---------- 2. JS spricht dieselben Zahlen ----------
pruefe('BEW ist eingefroren', Object.isFrozen(BEW));
for (const k of Object.keys(TOKEN)) pruefe(`BEW.${k} = Token (${tokenMs[k]} ms)`, BEW[k] === tokenMs[k], `BEW.${k}=${BEW[k]}`);

// ---------- 3. CSS-Stellen der Inventur ----------
// Regel finden: genau dieser Selektor (Selektorliste darf mehr enthalten), Deklarationsblock zurueck
function block(datei, selektor) {
  // ohne Kommentare und ohne den Notfall-Block "weniger Bewegung" (dort steht absichtlich 1ms !important)
  const css = lies(datei).replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@media \(prefers-reduced-motion: reduce\) \{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const re = /([^{}@]+)\{([^{}]*)\}/g;
  const treffer = [];
  let m;
  while ((m = re.exec(css))) {
    const sels = m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (sels.includes(selektor)) treffer.push(m[2]);
  }
  return treffer;
}
// feste Zeitangabe ausserhalb von var(...): "0.3s", ".2s", "350ms"
function festeZeit(wert) {
  let ohneVar = wert;
  for (let i = 0; i < 4; i++) ohneVar = ohneVar.replace(/var\([^()]*\)/g, '');
  ohneVar = ohneVar.replace(/calc\([^()]*\)/g, (c) => (/var\(/.test(c) ? '' : c));
  return /(^|[\s,(])(\d*\.?\d+)m?s\b/.test(ohneVar);
}
function ueberschwingt(wert) {
  for (const m of wert.matchAll(/cubic-bezier\(([^)]*)\)/g)) {
    const [, y1, , y2] = m[1].split(',').map(Number);
    if (y1 > 1 || y2 > 1 || y1 < 0 || y2 < 0) return true;
  }
  return /var\(--(b-)?(feder|feder-weich|feder-hupf|hupf)\)/.test(wert);
}
const STELLEN = [
  ['css/app.css', '.dialog-ort'], ['css/app.css', '.dialog-ort.weg'], ['css/app.css', '.dialog'],
  ['css/app.css', '.toast'], ['css/app.css', '.toast.weg'], ['css/app.css', '.update-hinweis'], ['css/app.css', '.c-zusatz'],
  ['css/analyse.css', '.an-brett-rahmen'], ['css/analyse.css', '.an-eb-unten'], ['css/analyse.css', '.an-coach.ein'],
  ['css/analyse.css', '.an-coach.ein .an-c-symbol'], ['css/analyse.css', '.an-c-zuege span'], ['css/analyse.css', '.an-k-marke'],
  ['css/analyse.css', '.an-kl-auf svg'], ['css/analyse.css', '.an-fortschritt i'],
  ['css/board.css', '.brett-striche .strich'], ['css/board.css', '.brett-striche .strich-zug'], ['css/board.css', '.brett-striche .strich-marke'],
];
for (const [datei, sel] of STELLEN) {
  const bloecke = block(datei, sel);
  const bewegt = bloecke.flatMap((b) => [...b.matchAll(/(?:^|;)\s*(transition|animation)(?:-duration|-timing-function)?\s*:([^;]*)/g)].map((m) => m[2]));
  pruefe(`${datei} ${sel}: hat eine Bewegung`, bewegt.length > 0, 'Regel oder Bewegung nicht gefunden');
  const fest = bewegt.filter(festeZeit);
  pruefe(`${datei} ${sel}: keine feste Dauer`, fest.length === 0, fest.join(' | '));
  const schwingt = bewegt.filter(ueberschwingt);
  pruefe(`${datei} ${sel}: kein Ueberschwingen`, schwingt.length === 0, schwingt.join(' | '));
}
// Abzeichen beim Abspielen: ohne Hupf, erst wenn die Figur steht
const auto = block('css/analyse.css', '.an-auto .brett > .abzeichen-ort.plopp').join(' ');
pruefe('Abzeichen beim Abspielen: eigene ruhige Regel', /animation\s*:/.test(auto) && !ueberschwingt(auto) && !festeZeit(auto), auto || 'fehlt');
pruefe('Abzeichen beim Abspielen: wartet auf die Figur (--brett-dauer)', /var\(--brett-dauer\)/.test(auto), auto);

// ---------- 4. JS-Zeitgeber ----------
const app = lies('js/app.js');
pruefe('Dialog: Entfernen nach BEW.geht * tempo()', /setTimeout\(\(\) => ort\.remove\(\), Math\.round\(BEW\.geht \* tempo\(\)\)\)/.test(app));
const bauteile = lies('js/ui/bauteile.js');
pruefe('Meldung: Entfernen nach BEW.geht * tempo()', /t\.remove\(\), Math\.round\(BEW\.geht \* tempo\(\)\)/.test(bauteile));
pruefe('Blatt: kommt mit BEW.kommt', /\{ d: BEW\.kommt, k: 'gleiten' \}/.test(bauteile));
pruefe('Blatt: geht mit BEW.geht', /d: BEW\.geht, k: 'raus'/.test(bauteile));
pruefe('Blatt: keine festen Dauern mehr (480/260/220)', !/\bd: (480|260|220)\b/.test(bauteile));

// ---------- 5. Bildschirmwechsel und Analyse ----------
pruefe('Bildschirmwechsel: neuer Inhalt blendet ein (BEW.kommt, gleiten)', /anim\(root, \[[^\]]*opacity: 0[^\]]*\], \{ d: BEW\.kommt, k: 'gleiten' \}\)/.test(app));
const analyse = lies('js/ui/analyse.js');
pruefe('Analyse-Abspielen: Figur gleitet BEW.kommt', /setzeDauer\(BEW\.kommt\)/.test(analyse));
pruefe('Analyse-Abspielen: Handschritt wieder kurz', /setzeDauer\(HAND_DAUER\)/.test(analyse));
pruefe('Analyse-Abspielen: Klasse an-auto je Schritt (springe), nicht am Zustand laeuft', /classList\.toggle\('an-auto', auto\)/.test(analyse)
  && !/classList\.toggle\('an-auto', laeuft\)/.test(analyse));
// Das zeitliche Verhalten (Abzeichen erst nach der Figur, auch am Halt) prueft tests/r32-abspielen-takt.test.mjs im Browser

const fehler = ergebnisse.filter((e) => !e.ok);
console.log(`\n${ergebnisse.length - fehler.length}/${ergebnisse.length} ok`);
process.exitCode = fehler.length ? 1 : 0;
