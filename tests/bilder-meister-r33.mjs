// Bilder T-056 Probe b2 Meisterstuecke (29.11.2026): Wand in der Sammlung (Ich), Zeile nach der Partie (Schaefermatt gegen
// Benno), der eine Vorschlag in der Arena und der Titel im Profilkopf, mit ?test&paket2&design=b2 auf iPhone 13, iPad quer
// und PC, hell und dunkel. Kein Teil von tests/alle.mjs. Server gesperrt, nichts geht ins Netz.
//
//   node tests/bilder-meister-r33.mjs <zielordner>      Bilder b2-<geraet>-<hell|dunkel>-<wand|ich|arena|ergebnis|karte>.png
// Exit 0, wenn alle Bilder entstanden sind und keine Seitenfehler auftraten; sonst 1.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZIEL = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(WURZEL, 'bilder-meister-r33'));
mkdirSync(ZIEL, { recursive: true });
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const pw = require(process.env.PLAYWRIGHT_PFAD || 'playwright');
const GERAETE = {
  iphone13: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
  'ipad-quer': { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 },
  pc: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
};
const SCHAEFER_ZUEGE = ['e2e4', 'f1c4', 'd1h5', 'h5f7'];
const SCHAEFER_PLAN = { e2e4: 'e7e5', f1c4: 'b8c6', d1h5: 'g8f6' };

const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));
const browser = await pw.chromium.launch();
let n = 0;
const fehler = [];
const basis = `http://127.0.0.1:${PORT}/index.html?test&paket2&design=b2`;
try {
  for (const [geraet, g] of Object.entries(GERAETE)) {
    for (const modus of ['hell', 'dunkel']) {
      const k = await browser.newContext({ ...g, colorScheme: modus === 'dunkel' ? 'dark' : 'light', serviceWorkers: 'block', reducedMotion: 'reduce' });
      await k.route('**/*.supabase.co/**', (x) => x.abort());
      await k.route('https://challenges.cloudflare.com/**', (x) => x.fulfill({ status: 200, contentType: 'text/javascript',
        body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
      await k.addInitScript(({ modus }) => {
        if (sessionStorage.getItem('ms-bild')) return;
        sessionStorage.setItem('ms-bild', '1');
        localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus, sprache: 'de', spracheGewaehlt: true, bewegung: 'aus',
          klang: false, duellIntro: 'aus', zugBestaetigen: 'aus' }));
        localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
      }, { modus });
      const s = await k.newPage();
      const wo = `${geraet} ${modus}`;
      s.on('pageerror', (e) => fehler.push(`${wo}: ${e.message}`));
      const vor = path.join(ZIEL, `b2-${geraet}-${modus}-`);
      const schritt = async (name, f) => { try { await f(); } catch (e) { fehler.push(`${wo} ${name}: ${e.message.split('\n')[0]}`); } };
      await schritt('ich', async () => {
        await s.goto(basis + '#ich');
        await s.waitForSelector('.ms-wand', { timeout: 30000 });
        await s.waitForTimeout(500);
        await s.locator('.ms-wand').screenshot({ path: vor + 'wand.png' }); n++;
        await s.locator('.ms-wand').scrollIntoViewIfNeeded();
        await s.evaluate(() => document.querySelector('.ms-wand').scrollIntoView({ block: 'start' }));
        await s.waitForTimeout(300);
        await s.screenshot({ path: vor + 'ich.png' }); n++;
        const karte = s.locator('.pr-karte');
        if (await karte.count()) {
          await s.evaluate(() => document.querySelector('.pr-karte').scrollIntoView({ block: 'start' }));
          await s.waitForSelector('.ms-chip', { timeout: 5000 });
          await karte.first().screenshot({ path: vor + 'karte.png' }); n++;
        } else fehler.push(`${wo}: kein Profilkopf .pr-karte`);
      });
      await schritt('arena', async () => {
        await s.goto(basis + '#arena');
        await s.waitForSelector('.screen.arena .ms-vorschlag', { timeout: 30000 });
        await s.waitForTimeout(500);
        await s.screenshot({ path: vor + 'arena.png' }); n++;
      });
      await schritt('ergebnis', async () => {
        await s.evaluate((plan) => {
          localStorage.removeItem('schach-arena:v1:laufend');
          window.__test = { botZug: () => { const v = window.__partie.chess().history({ verbose: true }); return plan[v[v.length - 1].lan] || null; } };
        }, SCHAEFER_PLAN);
        await s.evaluate(() => window.__app.gehe('partie', { botId: 'benno', farbe: 'w' }));
        await s.waitForFunction(() => window.__partie && window.__partie.bereit === true, null, { timeout: 30000 });
        for (const zug of SCHAEFER_ZUEGE) {
          await s.waitForFunction(() => window.__partie && window.__partie.phase() === 'flo', null, { timeout: 30000 });
          for (const feld of [zug.slice(0, 2), zug.slice(2, 4)]) {
            const b = await s.locator(`.screen.partie .brett-felder .feld[data-feld="${feld}"]`).boundingBox();
            await s.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
            await s.waitForTimeout(120);
          }
        }
        await s.waitForSelector('.ergebnis-overlay.gefuellt .ms-zeile', { timeout: 30000 });
        await s.waitForTimeout(2600);
        await s.screenshot({ path: vor + 'ergebnis.png' }); n++;
      });
      await k.close();
    }
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(`${n} Bilder in ${ZIEL}`);
if (fehler.length) console.log('FEHLER:\n' + fehler.join('\n'));
process.exit(fehler.length ? 1 : 0);
