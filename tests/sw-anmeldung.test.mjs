// Wann die App den Service Worker anmeldet (js/app.js registriereSWBeiRuhe, R32 29.11.2026):
//   (1) Erstbesuch (noch kein Worker steuert die Seite): erst, wenn die Seite SW_RUHE_MS lang nichts mehr fertig geladen
//       hat, spaetestens SW_DECKEL_MS nach load. Sonst teilt sich die Installation die Leitung mit dem Nachladen der Seite
//       (tests/sw-erstbesuch.test.mjs, WebKit beendet install nach etwa 30 s).
//   (2) Wiederbesuch mit Worker: sofort nach load wie bisher. Der Update-Weg (reg.update, wartende Version) darf sich
//       nie verzoegern.
// Gemessen wird der Aufruf von navigator.serviceWorker.register relativ zum load-Ereignis der Seite.
//   node tests/sw-anmeldung.test.mjs        (PLAYWRIGHT_PFAD; BROWSER=webkit)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
let gut = 0, alle = 0;
function pruefe(name, ok, detail = '') {
  alle++;
  if (ok) gut++;
  console.log(`${ok ? 'ok  ' : 'FEHLER'} ${name}${!ok && detail ? ' (' + detail + ')' : ''}`); // INTENTIONAL-SLOP[T4]: die Konsole ist der Ausgabeweg der Probe
}
function ladePlaywright() {
  for (const k of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try { return require(k); } catch (e) { /* naechster */ } // INTENTIONAL-SLOP[F1]: Fehlschlag heisst naechster Kandidat
  }
  throw new Error('Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen)');
}
const TYPEN = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (q, res) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (!p.startsWith('/schach/')) { res.writeHead(404); return res.end(); }
  p = p.slice('/schach/'.length) || 'index.html';
  try {
    const d = await readFile(path.join(WURZEL, p));
    res.writeHead(200, { 'Content-Type': TYPEN[path.extname(p)] || 'application/octet-stream' });
    res.end(d);
  } catch (e) { res.writeHead(404); res.end(); }
});

// vor jedem Skript der Seite: register umwickeln und den Abstand zu load merken
const MESSER = () => {
  window.__sw = { load: null, register: null };
  window.addEventListener('load', () => { window.__sw.load = performance.now(); });
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const echt = sw.register.bind(sw);
  sw.register = (...a) => { if (window.__sw.register === null) window.__sw.register = performance.now(); return echt(...a); };
};
const abstand = (s) => s.evaluate(() => (window.__sw.load !== null && window.__sw.register !== null ? window.__sw.register - window.__sw.load : null));

async function main() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const pw = ladePlaywright();
  const browser = await browserTyp(pw).launch();
  try {
    const k = await browser.newContext({ locale: 'de-DE' });
    await k.addInitScript(MESSER);
    const s = await k.newPage();
    const fehler = [];
    s.on('pageerror', (e) => fehler.push(e.message.slice(0, 160)));
    const adresse = `http://127.0.0.1:${server.address().port}/schach/index.html?test&sw`;

    // (1) Erstbesuch: kein Controller, also erst nach der Ruhe (1,5 s ohne fertig geladene Datei), hoechstens 10 s nach load
    await s.goto(adresse, { waitUntil: 'load' });
    const ohne = await s.evaluate(() => !navigator.serviceWorker.controller);
    let a1 = null;
    for (let i = 0; i < 60 && a1 === null; i++) { await warte(250); a1 = await abstand(s); }
    pruefe('Erstbesuch: noch kein Worker steuert die Seite', ohne);
    pruefe(`Erstbesuch: Anmeldung erst nach der Ruhe, nicht sofort bei load (${a1 === null ? '?' : Math.round(a1)} ms nach load)`,
      a1 !== null && a1 >= 1400 && a1 <= 10500, String(a1));

    // bis der Worker aktiv ist und die Seite steuert (neu laden, damit er uebernimmt)
    await s.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await s.reload({ waitUntil: 'load' });
    for (let i = 0; i < 40 && !(await s.evaluate(() => !!navigator.serviceWorker.controller)); i++) await warte(250);

    // (2) Wiederbesuch mit Worker: sofort nach load (der Update-Weg darf sich nie verzoegern)
    await s.reload({ waitUntil: 'load' });
    const mit = await s.evaluate(() => !!navigator.serviceWorker.controller);
    let a2 = null;
    for (let i = 0; i < 20 && a2 === null; i++) { await warte(100); a2 = await abstand(s); }
    pruefe('Wiederbesuch: ein Worker steuert die Seite', mit);
    pruefe(`Wiederbesuch: Anmeldung sofort bei load (${a2 === null ? '?' : Math.round(a2)} ms nach load)`, a2 !== null && a2 < 500, String(a2));
    pruefe('keine Seitenfehler', fehler.length === 0, fehler.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${gut}/${alle} bestanden`);
  process.exit(gut === alle ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
