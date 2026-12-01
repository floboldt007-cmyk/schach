// Analyse am Handy (Erstnutzer-Check 29.11.2026): unter dem Brett lugte eine "dunkle Lasche" hinter "Nochmal / Naechster
// Gegner" hervor. Das war die Zug-Leiste unter dem Brett (der dunkle Chip = gewaehlter Zug), die im durchsichtigen oberen
// Teil des Verlaufs der festen Knopfleiste (.an-aktionsleiste) durchschien. Geprueft wird das GEMALTE Bild: im Streifen
// zwischen Oberkante der Leiste und Oberkante der Knoepfe ist jeder Bildpunkt Hintergrund (--grund), hell und dunkel.
//   node tests/r33-analyse-leiste.test.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
let pw;
for (const p of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(p); break; } catch (e) { /* naechster */ }
}
if (!pw) throw new Error('Playwright fehlt');
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const BASIS = `http://127.0.0.1:${PORT}/index.html?test`;
const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
for (let i = 0; i < 100; i++) { try { await fetch(BASIS); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }

let ok = 0, gesamt = 0;
function pruefe(name, gut, detail = '') { gesamt++; if (gut) ok++; console.log(`${gut ? 'OK' : 'FEHLER'} ${name}${gut ? '' : ' ' + JSON.stringify(detail)}`); }

const browser = await browserTyp(pw).launch({ headless: true });
try {
  for (const schema of ['light', 'dark']) {
    const k = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      serviceWorkers: 'block', locale: 'de-DE', colorScheme: schema });
    const s = await k.newPage();
    const fehler = []; s.on('pageerror', (e) => fehler.push(e.message));
    await s.goto(BASIS + '#arena');
    await s.waitForFunction(() => window.__app && typeof window.__app.engine === 'function', null, { timeout: 30000 });
    const id = await s.evaluate(async () => {
      const { Chess } = await import('./vendor/chess/chess.js');
      const { analysierePartie } = await import('./js/review.js');
      const { botNachId } = await import('./js/bots.js');
      const c = new Chess(); const zuege = []; const san = [];
      for (const z of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6']) { const m = c.move(z); zuege.push(m.lan); san.push(m.san); }
      const bot = botNachId('benno');
      const review = await analysierePartie(await window.__app.engine('bewertung'), zuege, { tiefe: 8, multipv: 1, spielerFarbe: 'w', elo: { b: bot.elo } });
      const partie = { id: 'pr33leiste', datum: new Date(Date.now() - 3600e3).toISOString(), botId: 'benno', botStufe: bot.stufe, spielerFarbe: 'w',
        startFen: new Chess().fen(), zuege, san, ergebnis: 'remis', grund: 'einigung', hinweise: 0, zuruecknahmen: 0,
        liveKlassen: review.zuege.map((z) => (z.farbe === 'w' ? z.klasse : null)), genauigkeit: review.genauigkeit.w,
        genauigkeitBot: review.genauigkeit.b, spielstaerke: review.spielstaerke.w, eroeffnung: review.eroeffnung };
      await (await import('./js/storage.js')).speicherePartie(partie, review);
      return partie.id;
    });
    await s.evaluate((pid) => window.__app.gehe('analyse', { partieId: pid }), id);
    await s.waitForSelector('.an-screen .an-aktionsleiste .knopf', { timeout: 30000 });
    await s.waitForTimeout(1500);
    const lage = await s.evaluate(() => {
      const l = document.querySelector('.an-aktionsleiste').getBoundingClientRect();
      const k = Math.min(...[...document.querySelectorAll('.an-aktionsleiste .knopf')].map((x) => x.getBoundingClientRect().top));
      const grund = getComputedStyle(document.querySelector('.an-screen')).getPropertyValue('--grund').trim()
        || getComputedStyle(document.documentElement).getPropertyValue('--grund').trim();
      // liegt unter dem Streifen ueberhaupt Inhalt? (sonst prueft der Test nichts)
      const y = l.top + 3; let inhalt = false;
      for (let x = 10; x < innerWidth; x += 20) for (const e of document.elementsFromPoint(x, y)) if (!e.closest('.an-aktionsleiste') && e.closest('.an-screen') && e !== document.querySelector('.an-screen') && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)') inhalt = true;
      return { oben: l.top, knopf: k, grund, inhalt };
    });
    pruefe(`${schema}: unter dem oberen Rand der Knopfleiste liegt Inhalt (sonst waere der Test leer)`, lage.inhalt, lage);
    const bild = await s.screenshot({ clip: { x: 0, y: lage.oben, width: 390, height: Math.max(2, lage.knopf - lage.oben - 1) } });
    const r = await s.evaluate(async ({ b64, grund }) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const p = document.createElement('i'); p.style.color = grund; document.body.append(p);
      const [gr, gg, gb] = getComputedStyle(p).color.match(/\d+/g).map(Number); p.remove();
      let anders = 0, max = 0; const jeZeile = [];
      for (let i = 0; i < d.length; i += 4) { const a = Math.abs(d[i] - gr) + Math.abs(d[i + 1] - gg) + Math.abs(d[i + 2] - gb); if (a > 24) { anders++; const z = Math.floor(i / 4 / c.width); jeZeile[z] = (jeZeile[z] || 0) + 1; } if (a > max) max = a; }
      return { punkte: d.length / 4, anders, max, grund: [gr, gg, gb], jeZeile: [...jeZeile].map((x) => x || 0) };
    }, { b64: bild.toString('base64'), grund: lage.grund });
    pruefe(`${schema}: der Streifen ueber den Knoepfen zeigt nur Hintergrund, nichts von der Zug-Leiste dahinter`, r.anders === 0, r);
    pruefe(`${schema}: keine Seitenfehler`, fehler.length === 0, fehler);
    if (process.env.BILDER) await s.screenshot({ path: path.join(process.env.BILDER, `analyse-${schema}.png`) });
    await k.close();
  }
} finally { await browser.close(); server.kill(); }
console.log(`${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
