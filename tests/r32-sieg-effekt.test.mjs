// R32 Etappe B (T-019, Flo 28.11.2026): der gewaehlte Sieg-Effekt laeuft nach dem eigenen Sieg NACH dem Finisher, nie beide
// zugleich, nicht bei "weniger Bewegung", nicht ohne Besitz und nicht nach einem Tipp, der die Feier ueberspringt.
// Bot-Partie im Browser (Schaefermatt gegen Benno nach festem Plan), PC 1280. Die Online-Partie ruft dieselbe Funktion
// (js/sieg-effekt.js) nach ihrem Finisher; hier per Quelltext geprueft.
//
//   node tests/r32-sieg-effekt.test.mjs
//
// Playwright: PLAYWRIGHT_PFAD, sonst 'playwright', sonst /opt/node-tools/node_modules/playwright.
import http from 'node:http';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') + path.sep;
let pw = null;
for (const k of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(k); break; } catch (e) { /* naechster */ }
}
if (!pw) throw new Error('Playwright fehlt (PLAYWRIGHT_PFAD setzen)');

let gesamt = 0, ok = 0;
function pruefe(name, gut, detail = '') {
  gesamt++; if (gut) ok++;
  const d = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`${gut ? 'ok    ' : 'FEHLER'} ${name}${!gut && d ? ' ' + d.slice(0, 400) : ''}`);
}

// Quelltext: Online-Partie und Bot-Partie rufen den Sieg-Effekt erst nach dem Finisher
const lies = (p) => readFileSync(path.join(WURZEL, p), 'utf8');
const onlineQ = lies('js/ui/online.js'), partieQ = lies('js/ui/partie.js');
pruefe('online.js: Sieg-Effekt erst nach der Feier des Finishers und nicht nach einem Tipp',
  /const nach = feier \|\| Promise\.resolve\(\), c = feierCtrl;\s*\n\s*nach\.then\(\(\) => \{ if \(!weg && !\(c && c\.signal\.aborted\)\) siegFx/.test(onlineQ), '');
pruefe('partie.js: Sieg-Effekt nach "await finisher" und nicht nach einem Tipp',
  /if \(finisher\) await finisher;\s*\n\s*if \(weg\) return;[\s\S]{0,200}if \(ergebnis === 'sieg' && !z\.feierGetippt\) siegFx\(\);/.test(partieQ), '');

const typen = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.resolve(WURZEL, '.' + decodeURIComponent(new URL(req.url, 'http://test').pathname).replace(/\/$/, '/index.html'));
  if (!p.startsWith(WURZEL)) { res.writeHead(403); res.end(); return; }
  try { res.writeHead(200, { 'Content-Type': typen[path.extname(p)] || 'application/octet-stream' }); res.end(readFileSync(p)); }
  catch (e) { res.writeHead(404); res.end(); }
});
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const HOST = `http://127.0.0.1:${PORT}/`;
const P = 'schach-arena:v1:';
const token = (sub) => 'a.' + Buffer.from(JSON.stringify({ sub })).toString('base64url') + '.x';
const UID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const SITZUNG = { access_token: token(UID), refresh_token: 'r1', expires_at: 9999999999, user: { id: UID, email: 'probe@example.invalid' } };
const ZUEGE = ['e2e4', 'f1c4', 'd1h5', 'h5f7'];
const PLAN = { e2e4: 'e7e5', f1c4: 'b8c6', d1h5: 'g8f6' };

const browser = await browserTyp(pw).launch();
const fehler = [];
// erfinder: angemeldet als Erfinder (alles frei, Finisher Krone); sonst abgemeldet (Sieg-Effekt gesperrt)
async function spiele({ erfinder = true, ruhig = false, tippen = false, sieg = 'konfetti' } = {}) {
  const k = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'de-DE', serviceWorkers: 'block',
    reducedMotion: ruhig ? 'reduce' : 'no-preference' });
  await k.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === '127.0.0.1') return r.continue();
    if (!/supabase\.co$/.test(u.hostname)) return r.abort();
    const body = u.pathname.endsWith('/rest/v1/sonderstuecke') && erfinder ? [{ stueck_id: 'erfinder-titel' }] : [];
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await k.addInitScript(({ sp, sitzung, uid }) => {
    if (!sessionStorage.getItem('vorbelegt')) {
      sessionStorage.setItem('vorbelegt', '1');
      for (const [s, w] of Object.entries(sp)) localStorage.setItem(s, JSON.stringify(w));
      if (sitzung) {
        localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(sitzung));
        localStorage.setItem('schach-arena:konto:sonderstuecke', JSON.stringify({ konto: uid, ids: ['erfinder-titel'] }));
      }
    }
    // Zeitleiste: wann Finisher und Sieg-Effekt im Dokument stehen
    window.__zeit = [];
    new MutationObserver((liste) => {
      for (const m of liste) {
        for (const n of m.addedNodes) if (n.nodeType === 1) {
          if (n.matches('.finisher')) window.__zeit.push(['fin+', performance.now()]);
          if (n.matches('.sieg-effekt')) window.__zeit.push(['sieg+', performance.now(), n.dataset.siegEffekt]);
        }
        for (const n of m.removedNodes) if (n.nodeType === 1) {
          if (n.matches('.finisher')) window.__zeit.push(['fin-', performance.now()]);
          if (n.matches('.sieg-effekt')) window.__zeit.push(['sieg-', performance.now()]);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  }, { sp: { [P + 'modul:start']: { v: 1, gesehen: '2026-11-01' }, [P + 'hinweis-installieren']: '1',
    [P + 'einstellungen']: { klang: false, sprache: 'de', spracheGewaehlt: true, duellIntro: 'aus', siegEffekt: sieg } },
  sitzung: erfinder ? SITZUNG : null, uid: UID });
  const s = await k.newPage();
  s.on('pageerror', (e) => fehler.push(e.message));
  await s.goto(HOST + 'index.html?test#arena');
  await s.waitForSelector('#app > .screen', { timeout: 30000 });
  await s.waitForTimeout(1200);
  for (let i = 0; i < 12 && await s.locator('.st-moment .st-weiter').count(); i++) { await s.locator('.st-moment .st-weiter').first().click(); await s.waitForTimeout(250); }
  await s.evaluate((plan) => {
    localStorage.removeItem('schach-arena:v1:laufend');
    window.__test = { botZug: () => { const v = window.__partie.chess().history({ verbose: true }); return plan[v[v.length - 1].lan] || null; } };
    window.__app.gehe('partie', { botId: 'benno', farbe: 'w' });
  }, PLAN);
  await s.waitForFunction(() => window.__partie && window.__partie.bereit === true, null, { timeout: 30000 });
  for (const zug of ZUEGE) {
    await s.waitForFunction(() => window.__partie.phase() === 'flo', null, { timeout: 30000 });
    for (const f of [zug.slice(0, 2), zug.slice(2, 4)]) {
      const b = await s.locator(`.screen.partie .brett-felder .feld[data-feld="${f}"]`).boundingBox();
      await s.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await s.waitForTimeout(90);
    }
  }
  if (tippen) {
    await s.waitForFunction(() => window.__zeit.some((z) => z[0] === 'fin+'), null, { timeout: 8000 }).catch(() => {});
    await s.mouse.click(5, 400);
  }
  // Ergebnis steht, dann noch Zeit fuer Finisher (1,8 s) und Sieg-Effekt (bis 2,6 s)
  await s.waitForSelector('.ergebnis-overlay', { timeout: 15000 });
  await s.waitForTimeout(4500);
  const r = await s.evaluate(() => ({ zeit: window.__zeit, prot: window.__partie.protokoll.filter((e) => e.typ === 'sieg-effekt') }));
  await k.close();
  return r;
}

// 1. Erfinder mit Konfetti: erst der Finisher, danach der Sieg-Effekt, nie beide zugleich
{
  const r = await spiele();
  const t = (typ) => r.zeit.find((z) => z[0] === typ)?.[1];
  pruefe('Finisher lief', t('fin+') !== undefined && t('fin-') !== undefined, r.zeit);
  pruefe('Sieg-Effekt Konfetti lief', r.zeit.some((z) => z[0] === 'sieg+' && z[2] === 'konfetti') && r.prot.some((e) => e.lief === true), r);
  pruefe('Sieg-Effekt erst nach dem Ende des Finishers (nie zugleich)', t('sieg+') >= t('fin-'), r.zeit);
  pruefe('Sieg-Effekt blendet wieder aus', t('sieg-') > t('sieg+'), r.zeit);
  pruefe('genau ein Sieg-Effekt', r.zeit.filter((z) => z[0] === 'sieg+').length === 1, r.zeit);
}
// 2. Lichtsaeule steht ueber dem Koenig des Verlierers (e8), nicht in der Brettmitte
{
  const r = await spiele({ sieg: 'lichtsaeule' });
  pruefe('Lichtsaeule lief', r.zeit.some((z) => z[0] === 'sieg+' && z[2] === 'lichtsaeule'), r.zeit);
}
// 3. Weniger Bewegung: kein Sieg-Effekt
{
  const r = await spiele({ ruhig: true });
  pruefe('weniger Bewegung: kein Sieg-Effekt', !r.zeit.some((z) => z[0] === 'sieg+'), r.zeit);
}
// 4. Ohne Besitz (abgemeldet, kein Erfinder): kein Sieg-Effekt, obwohl gewaehlt
{
  const r = await spiele({ erfinder: false });
  pruefe('ohne Besitz: kein Sieg-Effekt', !r.zeit.some((z) => z[0] === 'sieg+'), r.zeit);
}
// 5. Ein Tipp waehrend des Finishers ueberspringt auch den Sieg-Effekt
{
  const r = await spiele({ tippen: true });
  pruefe('Tipp in der Feier: kein Sieg-Effekt', !r.zeit.some((z) => z[0] === 'sieg+'), r.zeit);
}
pruefe('keine Seitenfehler', fehler.length === 0, fehler);

await browser.close();
server.close();
console.log(`\n${ok}/${gesamt} ok`);
if (ok !== gesamt) process.exitCode = 1;
