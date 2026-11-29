// Aufnahme der Probe "Wischen zum Schliessen" (T-076, 29.11.2026) auf einem iPhone-grossen Fenster mit echten Fingern
// (Chrome DevTools Protocol). Ein weisser Punkt zeigt den Finger. Szenen:
//   zurueck   kurzer langsamer Wisch: das Blatt folgt und federt zurueck
//   schliesst langer Wisch: das Blatt folgt und geht
//   schwung   kurzer schneller Wisch: geht auch
//   rollen    Erfolge-Blatt (rollt selbst): erst rollt der Inhalt nach oben zurueck, oben angekommen geht das Blatt
//   heute     derselbe lange Wisch ohne Schalter: nichts passiert
//
//   node werkzeuge/wisch-video.mjs --aus=<Zielordner> [--bewegung=reduce] [--nur=zurueck,rollen]
// Schreibt <aus>/<szene>[-reduziert].webm. Playwright: PLAYWRIGHT_PFAD, sonst 'playwright'.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, renameSync, existsSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const arg = (n, v = '') => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : v; };
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUS = path.resolve(arg('aus', 'wisch-video'));
const REDUZIERT = arg('bewegung') === 'reduce';
const NUR = arg('nur', '').split(',').filter(Boolean);
const PORT = Number(process.env.PORT) || await (await import('../tests/freier-port.mjs')).freierPort();
const pw = require(process.env.PLAYWRIGHT_PFAD || 'playwright');
mkdirSync(path.join(AUS, '_roh'), { recursive: true });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
await pause(1200);
const browser = await pw.chromium.launch();
const SZENEN = ['zurueck', 'schliesst', 'schwung', 'rollen', 'heute'].filter((x) => !NUR.length || NUR.includes(x));
try {
  for (const szene of SZENEN) {
    const k = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
      colorScheme: 'dark', reducedMotion: REDUZIERT ? 'reduce' : 'no-preference', serviceWorkers: 'block',
      recordVideo: { dir: path.join(AUS, '_roh'), size: { width: 390, height: 844 } } });
    await k.route('**/*.supabase.co/**', (r) => r.abort());
    await k.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript',
      body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
    await k.addInitScript(() => {
      localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus: 'dunkel', sprache: 'de', spracheGewaehlt: true, klang: false, duellIntro: 'aus' }));
      localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
      // Fingerpunkt fuer das Video
      addEventListener('DOMContentLoaded', () => {
        const p = document.createElement('div');
        p.style.cssText = 'position:fixed;z-index:99999;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(255,255,255,.55);'
          + 'box-shadow:0 0 0 2px rgba(0,0,0,.35);pointer-events:none;display:none';
        document.body.append(p);
        const zeig = (e) => { const t = e.touches[0]; if (!t) { p.style.display = 'none'; return; } p.style.display = 'block'; p.style.left = t.clientX + 'px'; p.style.top = t.clientY + 'px'; };
        for (const n of ['touchstart', 'touchmove', 'touchend']) addEventListener(n, zeig, { capture: true, passive: true });
      });
    });
    const s = await k.newPage();
    const cdp = await k.newCDPSession(s);
    const design = szene === 'heute' ? '' : '&design=wisch';
    const finger = async (x, y0, y1, schritte, msJe) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
      for (let i = 1; i <= schritte; i++) { await pause(msJe); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / schritte }] }); }
      await pause(120);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    if (szene === 'rollen') {
      await s.goto(`http://127.0.0.1:${PORT}/index.html?test&paket2${design}#ich`);
      await s.waitForSelector('.sa-screen .sa-plaetze', { timeout: 30000 });
      await pause(800);
      await s.locator('button.sa-gross[data-bereich="erfolge"]').click();
      await s.waitForSelector('.sheet-karte.sa-blatt', { timeout: 10000 });
      await pause(900);
      await finger(195, 650, 350, 18, 30);   // nach oben rollen
      await pause(900);
      await finger(195, 350, 650, 22, 35);   // nach unten: rollt erst zurueck
      await pause(900);
      await s.evaluate(() => { document.querySelector('.sheet-karte.sa-blatt').scrollTop = 0; });
      await finger(195, 300, 640, 22, 35);   // oben angekommen: das Blatt geht
      await pause(1200);
    } else {
      await s.goto(`http://127.0.0.1:${PORT}/index.html?test&paket2${design}#heim`);
      await s.waitForSelector('.reiter-leiste .reiter.an', { timeout: 30000 });
      await pause(800);
      await s.evaluate(async () => {
        const { sheet } = await import('./js/ui/bauteile.js');
        sheet({ titel: 'Partie aufgeben?', text: 'Wisch das Blatt nach unten weg, um weiterzuspielen.', knoepfe: [{ text: 'Aufgeben', wert: 'ja', art: 'gefahr' }, { text: 'Weiterspielen', wert: 'nein' }], abbrechen: 'nein' });
      });
      await pause(1100);
      const r = await s.locator('.sheet-ort > .sheet-karte').boundingBox();
      const x = r.x + r.width / 2, y = r.y + 40;
      if (szene === 'zurueck') { await finger(x, y, y + 45, 20, 40); await pause(1200); }
      if (szene === 'schliesst' || szene === 'heute') { await finger(x, y, y + 320, 24, 35); await pause(1400); }
      if (szene === 'schwung') { await finger(x, y, y + 60, 3, 10); await pause(1400); }
    }
    const v = s.video();
    await k.close();
    const roh = await v.path();
    const ziel = path.join(AUS, `${szene}${REDUZIERT ? '-reduziert' : ''}.webm`);
    if (existsSync(roh)) renameSync(roh, ziel);
    console.log(ziel);
  }
} finally {
  await browser.close();
  server.kill();
}
