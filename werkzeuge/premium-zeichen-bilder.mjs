// T-023: Bilder fuer Flos Auswahlseite R19-Auswahl/premium-zeichen-r32. Je Geraet (iPhone 13, iPad quer, PC) und Modus (hell,
// dunkel) und Richtung (heute, p1 bis p5): der Profilkopf "Ich" mit laufendem Abo und darunter die eigene Visitenkarte
// "mittel" (Lobby, Liga). Echte App, angemeldet mit erfundenem Konto, Server gesperrt; nichts geht ins Netz.
//
//   node werkzeuge/premium-zeichen-bilder.mjs <zielordner> [--nur=p4]   (--nur: nur diese Richtungen, die anderen Bilder bleiben)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZIEL = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(WURZEL, 'premium-zeichen-bilder'));
mkdirSync(ZIEL, { recursive: true });
const PORT = Number(process.env.PORT) || 8822;
const pw = require(process.env.PLAYWRIGHT_PFAD || 'playwright');

const GERAETE = {
  iphone13: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 },
  'ipad-quer': { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 },
  pc: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
};
const NUR = (process.argv.find((a) => a.startsWith('--nur=')) || '').slice(6).split(',').filter(Boolean);
const RICHTUNGEN = ['heute', 'p1', 'p2', 'p3', 'p4', 'p5'].filter((r) => !NUR.length || NUR.includes(r));

const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));
const browser = await pw.chromium.launch();
let n = 0;
try {
  for (const [geraet, g] of Object.entries(GERAETE)) {
    for (const modus of ['hell', 'dunkel']) {
      for (const r of RICHTUNGEN) {
        const k = await browser.newContext({ ...g, colorScheme: modus === 'dunkel' ? 'dark' : 'light', serviceWorkers: 'block', reducedMotion: 'reduce' });
        await k.route('**/*.supabase.co/**', (x) => x.abort());
        await k.route('https://challenges.cloudflare.com/**', (x) => x.fulfill({ status: 200, contentType: 'text/javascript',
          body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
        await k.addInitScript(({ modus }) => {
          if (sessionStorage.getItem('t023')) return;
          sessionStorage.setItem('t023', '1');
          const jetzt = Date.now();
          const sub = 'flo-1';
          localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ access_token: 'a.' + btoa(JSON.stringify({ sub })).replace(/=+$/, '') + '.x',
            refresh_token: 'r1', expires_at: Math.floor(jetzt / 1000) + 3600, user: { id: sub } }));
          localStorage.setItem('schach-arena:konto:name', JSON.stringify({ konto: sub, name: 'Flo' }));
          localStorage.setItem('schach-arena:abo:stand', JSON.stringify({ uid: sub, premium: true, plan: 'monat', gueltigBis: jetzt + 86400e3, geprueftAm: jetzt }));
          localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus, sprache: 'de', spracheGewaehlt: true, bewegung: 'aus',
            klang: false, duellIntro: 'aus' }));
          localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
        }, { modus });
        const s = await k.newPage();
        await s.goto(`http://127.0.0.1:${PORT}/index.html?test${r === 'heute' ? '' : '&design=' + r}#ich`);
        await s.waitForSelector('.pr-karte', { timeout: 30000 });
        await s.waitForFunction(() => [...document.querySelectorAll('img')].every((i) => i.complete), null, { timeout: 10000 }).catch(() => {});
        await s.waitForTimeout(500);
        // 1. der echte Profilkopf "Ich" an seiner Stelle
        await s.locator('.pr-karte').first().screenshot({ path: path.join(ZIEL, `${r}-${geraet}-${modus}-ich.png`) });
        // 2. die eigene Visitenkarte "mittel" (Lobby, Liga) in einem eigenen Rahmen ueber allem (die Seitenleiste am PC ist
        //    fixiert und laege sonst darueber); Breite wie eine Karte in der Lobby
        await s.evaluate(async () => {
          const vk = await import('/js/ui/visitenkarte.js');
          const ort = document.createElement('div');
          ort.className = 't023-ort';
          ort.style.cssText = 'position:fixed;inset:0 auto auto 0;z-index:2147483647;padding:14px;background:var(--grund, var(--bg, #111));'
            + 'width:min(100vw, 400px)';
          ort.append(vk.visitenkarte({ ...vk.eigeneKarte(), name: 'Flo' }, { groesse: 'mittel' }));
          document.body.prepend(ort);
        });
        await s.waitForFunction(() => [...document.querySelectorAll('.t023-ort img')].every((i) => i.complete), null, { timeout: 10000 }).catch(() => {});
        await s.waitForTimeout(300);
        await s.locator('.t023-ort').screenshot({ path: path.join(ZIEL, `${r}-${geraet}-${modus}-karte.png`) });
        n += 2;
        await k.close();
      }
    }
  }
  console.log(`${n} Bilder in ${ZIEL}`);
} finally {
  await browser.close();
  server.kill();
}
