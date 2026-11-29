// R32 (T-032, Kaltreview #313): beim Abspielen der Analyse erscheint das Abzeichen erst, wenn die Figur steht. Auch an dem
// Zug, an dem das Abspielen anhaelt (Schluesselmoment, letzter Zug): dort fiel .an-auto zuvor im selben Task weg, und das
// Abzeichen hueft ohne Warten hoch, waehrend die Figur noch 480 ms gleitet.
//
// Misst im Browser (Chromium, tests/screens.html, Opernpartie): je Schritt des Abspielens die Deckkraft des neuen Abzeichens
// 120 ms nach seinem Erscheinen, ob die Figur da noch gleitet, und die Deckkraft am Ende. Dazu einmal mit "weniger Bewegung":
// dort steht alles sofort.
//
//   node tests/r32-abspielen-takt.test.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const BASIS = `http://127.0.0.1:${PORT}/tests/screens.html`;

function ladePlaywright() {
  for (const k of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try { return require(k); } catch (e) { /* naechster */ }
  }
  throw new Error('Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen)');
}
async function warteAufServer(url, ms = 10000) {
  const ende = Date.now() + ms;
  while (Date.now() < ende) {
    try { const r = await fetch(url); await r.arrayBuffer(); if (r.ok) return; } catch (e) { /* noch nicht da */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server startet nicht: ' + url);
}
const ergebnisse = [];
function pruefe(name, ok, detail = '') {
  ergebnisse.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'ok  ' : 'FEHLER'} ${name}${!ok && detail ? ' (' + detail + ')' : ''}`);
}

async function neueSeite(browser, { bewegung = 'no-preference', speicher = null } = {}) {
  const kontext = await browser.newContext({
    viewport: { width: 1280, height: 800 }, reducedMotion: bewegung, colorScheme: 'light', deviceScaleFactor: 1,
    ...(speicher ? { storageState: speicher } : {}),
  });
  await kontext.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript',
    body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
  const seite = await kontext.newPage();
  const fehler = [];
  seite.on('pageerror', (e) => fehler.push('pageerror: ' + e.message));
  return { kontext, seite, fehler };
}

async function legeDatenAn(browser) {
  const { kontext, seite } = await neueSeite(browser);
  await seite.goto(`${BASIS}?screen=keiner`);
  await seite.waitForFunction(() => window.testseiteBereit === true);
  const id = await seite.evaluate(async () => {
    testseite.leere();
    testseite.app.setzeEinstellungen({ tiefe: 12 });
    return (await testseite.opernpartie({ mitReview: true, tiefe: 12 })).id;
  });
  const speicher = await kontext.storageState();
  await kontext.close();
  return { id, speicher };
}

// Die letzten zwei Zuege abspielen: das Abspielen haelt spaetestens am letzten Zug an, also misst der letzte Schritt
// genau den Halt-Fall.
async function messeAbspielen(browser, d, bewegung) {
  const { kontext, seite, fehler } = await neueSeite(browser, { bewegung, speicher: d.speicher });
  await seite.goto(`${BASIS}?screen=analyse&partieId=${d.id}`);
  await seite.waitForFunction(() => window.testseiteBereit === true);
  await seite.waitForSelector('.an-inhalt .an-coach', { timeout: 30000 });
  const ende = seite.locator('.an-navi [data-aktion="ende"]');
  if (await ende.isEnabled()) await ende.click();
  for (let i = 0; i < 2; i++) await seite.locator('.an-navi [data-aktion="zurueck-zug"]').click();
  await seite.waitForTimeout(900);
  await seite.evaluate(() => {
    const brett = document.querySelector('.an-brett-rahmen .brett');
    window.__takt = [];
    const figurGleitet = () => document.getAnimations().some((a) => a.playState === 'running'
      && a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('figur'));
    new MutationObserver((liste) => {
      for (const m of liste) for (const el of m.addedNodes) {
        if (!(el instanceof HTMLElement) || !el.classList.contains('abzeichen-ort')) continue;
        const eintrag = { t0: performance.now() };
        window.__takt.push(eintrag);
        setTimeout(() => {
          eintrag.deckkraft120 = Number(getComputedStyle(el).opacity);
          eintrag.figurGleitet120 = figurGleitet();
        }, 120);
        setTimeout(() => { eintrag.deckkraftEnde = Number(getComputedStyle(el).opacity); }, 1400);
      }
    }).observe(brett, { childList: true });
  });
  await seite.locator('.an-navi [data-aktion="abspielen"]').click();
  await seite.waitForFunction(() => document.querySelector('.an-navi [data-aktion="abspielen"]').getAttribute('aria-pressed') === 'false'
    && window.__takt.length >= 1, null, { timeout: 15000 });
  await seite.waitForTimeout(1600);
  const takt = await seite.evaluate(() => window.__takt.map(({ deckkraft120, figurGleitet120, deckkraftEnde }) => ({ deckkraft120, figurGleitet120, deckkraftEnde })));
  await kontext.close();
  return { takt, fehler };
}

const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
let browser;
let code = 1;
try {
  await warteAufServer(BASIS);
  browser = await browserTyp(ladePlaywright()).launch();
  const d = await legeDatenAn(browser);

  const n = await messeAbspielen(browser, d, 'no-preference');
  const halt = n.takt[n.takt.length - 1];
  pruefe('Abspielen: je Schritt ein neues Abzeichen gemessen (2 Schritte)', n.takt.length === 2, JSON.stringify(n.takt));
  pruefe('Abspielen: die Figur gleitet 120 ms nach dem Zug noch (480 ms)', n.takt.length && n.takt.every((x) => x.figurGleitet120), JSON.stringify(n.takt));
  pruefe('Abspielen: kein Abzeichen sichtbar, solange die Figur gleitet', n.takt.length && n.takt.every((x) => x.deckkraft120 < 0.05), JSON.stringify(n.takt));
  pruefe('Halt am letzten Zug: das Abzeichen wartet auch dort auf die Figur', halt && halt.deckkraft120 < 0.05, JSON.stringify(halt));
  pruefe('Abspielen: danach ist jedes Abzeichen ganz da', n.takt.length && n.takt.every((x) => x.deckkraftEnde > 0.95), JSON.stringify(n.takt));
  pruefe('Abspielen: keine Seitenfehler', !n.fehler.length, n.fehler.join(' | '));

  const r = await messeAbspielen(browser, d, 'reduce');
  pruefe('Weniger Bewegung: die Figur gleitet nicht', r.takt.length && r.takt.every((x) => !x.figurGleitet120), JSON.stringify(r.takt));
  pruefe('Weniger Bewegung: das Abzeichen steht sofort', r.takt.length && r.takt.every((x) => x.deckkraft120 > 0.95), JSON.stringify(r.takt));
  pruefe('Weniger Bewegung: keine Seitenfehler', !r.fehler.length, r.fehler.join(' | '));

  const fehlend = ergebnisse.filter((x) => !x.ok);
  console.log(`\n${ergebnisse.length - fehlend.length}/${ergebnisse.length} bestanden`);
  code = fehlend.length ? 1 : 0;
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  if (browser) await browser.close();
  server.kill();
}
process.exit(code);
