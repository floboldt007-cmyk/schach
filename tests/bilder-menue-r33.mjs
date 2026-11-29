// Bilder R33 Leiste (T-076 Neustart, 29.11.2026): Startseite mit der Leiste und ein Ausschnitt der Leiste mit "Bots" gewaehlt,
// heute und je Richtung des Probe-Schalters ?test&design=n1|n2|n3|n4 auf iPhone 13, iPad quer und PC, hell und dunkel.
// Kein Teil von tests/alle.mjs. Server gesperrt, nichts geht ins Netz.
//
//   node tests/bilder-menue-r33.mjs <zielordner> [--design=n1,n2]     Bilder <heute|n1..n3>-<geraet>-<hell|dunkel>-<start|leiste>.png
// Exit 0, wenn alle Bilder entstanden sind, der Schalter passt und keine Seitenfehler auftraten; sonst 1.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZIEL = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(WURZEL, 'bilder-menue-r33'));
mkdirSync(ZIEL, { recursive: true });
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const pw = require(process.env.PLAYWRIGHT_PFAD || 'playwright');
const WAHL = (process.argv.find((a) => a.startsWith('--design=')) || '').slice(9).split(',').filter(Boolean);
const RICHTUNGEN = ['heute', 'n1', 'n2', 'n3', 'n4'].filter((r) => !WAHL.length || WAHL.includes(r));
const GERAETE = {
  iphone13: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
  'ipad-quer': { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 },
  pc: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
};

const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));
const browser = await pw.chromium.launch();
let n = 0;
const fehler = [];
try {
  for (const r of RICHTUNGEN) {
    for (const [geraet, g] of Object.entries(GERAETE)) {
      for (const modus of ['hell', 'dunkel']) {
        const k = await browser.newContext({ ...g, colorScheme: modus === 'dunkel' ? 'dark' : 'light', serviceWorkers: 'block' });
        await k.route('**/*.supabase.co/**', (x) => x.abort());
        await k.route('https://challenges.cloudflare.com/**', (x) => x.fulfill({ status: 200, contentType: 'text/javascript',
          body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
        await k.addInitScript(({ modus }) => {
          localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus, sprache: 'de', spracheGewaehlt: true, bewegung: 'aus',
            klang: false, duellIntro: 'aus' }));
          localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
        }, { modus });
        const s = await k.newPage();
        s.on('pageerror', (e) => fehler.push(`${r} ${geraet} ${modus}: ${e.message}`));
        await s.goto(`http://127.0.0.1:${PORT}/index.html?test&paket2${r === 'heute' ? '' : '&design=' + r}#heim`);
        await s.waitForSelector('.reiter-leiste:not([hidden]) .reiter.an', { timeout: 30000 });
        if (r !== 'heute') await s.waitForSelector('.reiter-leiste .r33-sy', { timeout: 10000 });
        const stand = await s.evaluate(() => ({ d: document.documentElement.dataset.design || '', css: !!document.getElementById('probe-r33') }));
        if (stand.d !== (r === 'heute' ? '' : r) || stand.css !== (r !== 'heute')) fehler.push(`${r} ${geraet} ${modus}: Schalter ${JSON.stringify(stand)}`);
        await s.waitForTimeout(500);
        const vor = `${r}-${geraet}-${modus}`;
        await s.screenshot({ path: path.join(ZIEL, `${vor}-start.png`) }); n++;
        await s.click('.reiter-leiste .reiter[data-reiter="arena"]');
        await s.waitForFunction(() => document.querySelector('.reiter-leiste .reiter.an')?.dataset.reiter === 'arena', null, { timeout: 10000 });
        await s.waitForTimeout(600);
        await s.locator('.reiter-leiste').screenshot({ path: path.join(ZIEL, `${vor}-leiste.png`) }); n++;
        await k.close();
      }
    }
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(`${n} Bilder in ${ZIEL}`);
if (fehler.length) console.log('FEHLER:\n' + fehler.join('\n'));
process.exit(fehler.length ? 1 : 0);
