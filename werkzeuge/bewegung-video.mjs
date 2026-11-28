// Vorher/Nachher-Aufnahme der Bewegung (R32, T-030/T-032): nimmt dieselben Szenen in einem Stand der App als Video auf.
// Szenen: analyse (Partie abspielen, 6 Zuege), wechsel (Bildschirmwechsel Start -> Arena -> Start), dialog (Rueckfrage
// auf und zu), meldung (Toast kommt und geht), blatt (Blatt von unten auf und zu).
//
//   node werkzeuge/bewegung-video.mjs --wurzel=<Ordner der App> --aus=<Zielordner> [--geraet=iphone|pc] [--bewegung=reduce]
//
// Schreibt <aus>/<szene>-<geraet>.webm. Startet tests/testserver.mjs aus --wurzel auf einem freien Port.
// Playwright: PLAYWRIGHT_PFAD, sonst 'playwright'.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, renameSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const arg = (n, v = '') => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : v; };
const WURZEL = path.resolve(arg('wurzel', '.'));
const AUS = path.resolve(arg('aus', 'bewegung-video'));
const GERAET = arg('geraet', 'iphone');
const BEWEGUNG = arg('bewegung', 'no-preference');
const NUR = arg('nur', '').split(',').filter(Boolean);
const GERAETE = {
  iphone: { viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 },
  pc: { viewport: { width: 1280, height: 800 }, hasTouch: false, deviceScaleFactor: 1 },
};
const g = GERAETE[GERAET];
if (!g) throw new Error('unbekanntes Geraet: ' + GERAET);
mkdirSync(AUS, { recursive: true });

function ladePlaywright() {
  for (const k of [process.env.PLAYWRIGHT_PFAD, 'playwright'].filter(Boolean)) {
    try { return require(k); } catch (e) { /* naechster */ }
  }
  throw new Error('Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen)');
}
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function warteAufServer(url) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(url); await r.arrayBuffer(); if (r.ok) return; } catch (e) { /* noch nicht */ }
    await warte(150);
  }
  throw new Error('Server startet nicht: ' + url);
}

const { freierPort } = await import(path.join(WURZEL, 'tests', 'freier-port.mjs').replace(/\\/g, '/').replace(/^([A-Za-z]):/, 'file:///$1:'));
const PORT = await freierPort();
const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
const BASIS = `http://127.0.0.1:${PORT}`;
const { chromium } = ladePlaywright();
let browser;

async function kontextMit(video) {
  const k = await browser.newContext({
    ...g, isMobile: false, reducedMotion: BEWEGUNG, colorScheme: 'light',
    ...(video ? { recordVideo: { dir: path.join(AUS, '_roh'), size: g.viewport } } : {}),
  });
  await k.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript',
    body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
  return k;
}
async function sichere(kontext, seite, name) {
  const v = seite.video();
  await kontext.close();
  const ziel = path.join(AUS, `${name}-${GERAET}.webm`);
  if (existsSync(ziel)) rmSync(ziel);
  renameSync(await v.path(), ziel);
  console.log('geschrieben: ' + ziel);
}

// ---------- Analyse: Partie abspielen ----------
async function szeneAnalyse() {
  // Testdaten ohne Video anlegen, Speicherstand mitnehmen
  const k0 = await kontextMit(false);
  const s0 = await k0.newPage();
  await s0.goto(`${BASIS}/tests/screens.html?screen=keiner`);
  await s0.waitForFunction(() => window.testseiteBereit === true);
  const id = await s0.evaluate(async () => {
    testseite.leere();
    testseite.app.setzeEinstellungen({ tiefe: 12 });
    const oper = await testseite.opernpartie({ mitReview: true, tiefe: 12 });
    return oper.id;
  });
  const speicher = await k0.storageState();
  await k0.close();
  const k = await browser.newContext({
    ...g, isMobile: false, reducedMotion: BEWEGUNG, colorScheme: 'light', storageState: speicher,
    recordVideo: { dir: path.join(AUS, '_roh'), size: g.viewport },
  });
  const s = await k.newPage();
  await s.goto(`${BASIS}/tests/screens.html?screen=analyse&partieId=${id}`);
  await s.waitForFunction(() => window.testseiteBereit === true);
  await s.evaluate(() => { document.documentElement.dataset.modus = 'system'; });
  await s.waitForSelector('.an-inhalt .an-coach', { timeout: 30000 });
  // zum Anfang, dann abspielen
  const anfang = s.locator('.an-navi [data-aktion="anfang"]');
  if (await anfang.isEnabled()) await anfang.click();
  await warte(1200);
  await s.locator('.an-navi [data-aktion="abspielen"]').click();
  await warte(6 * 1600 + 800);
  await s.locator('.an-navi [data-aktion="abspielen"]').click();
  await warte(800);
  await sichere(k, s, 'analyse');
}

// ---------- App-Szenen (echte index.html im Testmodus) ----------
async function appSeite() {
  const k = await kontextMit(true);
  const s = await k.newPage();
  await s.goto(`${BASIS}/?test#heim`);
  await s.waitForFunction(() => !!window.__app);
  await s.evaluate(() => window.__app.gehe('heim'));
  await warte(1500);
  return { k, s };
}
async function szeneWechsel() {
  const { k, s } = await appSeite();
  await s.evaluate(() => window.__app.gehe('arena'));
  await warte(1400);
  await s.evaluate(() => window.__app.gehe('heim'));
  await warte(1400);
  await s.evaluate(() => window.__app.gehe('arena'));
  await warte(1400);
  await sichere(k, s, 'wechsel');
}
async function szeneDialog() {
  const { k, s } = await appSeite();
  for (let i = 0; i < 2; i++) {
    await s.evaluate(() => { window.__app.frage({ titel: 'Partie aufgeben?', text: 'Die Partie zählt als verloren.', knoepfe: [{ text: 'Weiter', wert: 'n' }, { text: 'Aufgeben', wert: 'j', art: 'primaer' }], abbrechen: 'n' }); });
    await warte(1300);
    await s.locator('.dialog-knoepfe .knopf.primaer').click();
    await warte(1000);
  }
  await sichere(k, s, 'dialog');
}
async function szeneMeldung() {
  const { k, s } = await appSeite();
  for (let i = 0; i < 2; i++) {
    await s.evaluate(() => window.__app.meldung('Gespeichert'));
    await warte(4200);
  }
  await sichere(k, s, 'meldung');
}
async function szeneBlatt() {
  const { k, s } = await appSeite();
  for (let i = 0; i < 2; i++) {
    await s.evaluate(async () => {
      const { sheet } = await import('/js/ui/bauteile.js');
      window.__blatt = sheet({ titel: 'Neue Partie', text: 'Gegen welchen Bot?', knoepfe: [{ text: 'Abbrechen', wert: 0 }, { text: 'Los', wert: 1, art: 'primaer' }], abbrechen: 0 });
    });
    await warte(1300);
    await s.locator('.sheet-knoepfe .knopf.primaer').click();
    await warte(1100);
  }
  await sichere(k, s, 'blatt');
}

const SZENEN = { analyse: szeneAnalyse, wechsel: szeneWechsel, dialog: szeneDialog, meldung: szeneMeldung, blatt: szeneBlatt };
try {
  await warteAufServer(`${BASIS}/index.html`);
  browser = await chromium.launch();
  for (const [name, f] of Object.entries(SZENEN)) {
    if (NUR.length && !NUR.includes(name)) continue;
    try { await f(); } catch (e) { console.error(`FEHLER Szene ${name}: ${e.message}`); process.exitCode = 1; }
  }
} finally {
  if (browser) await browser.close();
  server.kill();
  if (existsSync(path.join(AUS, '_roh'))) rmSync(path.join(AUS, '_roh'), { recursive: true, force: true });
}
