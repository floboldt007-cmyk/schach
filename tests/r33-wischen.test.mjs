// T-076 Probe "Wischen zum Schliessen" (29.11.2026), nur mit ?test&design=wisch.
// Echte Finger (Chrome DevTools Protocol, Input.dispatchTouchEvent) auf einem iPhone-grossen Fenster mit Touch:
//   1. ohne Schalter und mit fremdem Schalter (n1, wischen, b2): kein Probe-Stil, kein Modul, ein langer Wisch laesst das
//      Blatt offen
//   2. mit wisch: das Blatt folgt dem Finger (Lage = Weg), ein kurzer langsamer Wisch federt zurueck (Blatt bleibt offen,
//      Rueckweg ist eine Web-Animation mit BEW.karte und Kurve feder aus js/bewegung.js), ein langer Wisch schliesst ueber den
//      Weg des Blatts (Rueckgabe = abbrechen), ein kurzer schneller Wisch schliesst auch, ein Wisch zur Seite tut nichts
//   3. Rollen zuerst: ist das Erfolge-Blatt (Ich, rollt selbst) schon gerollt, rollt ein Wisch nach unten den Inhalt zurueck
//      und zieht das Blatt nicht; oben angekommen schliesst derselbe Wisch
//   4. weniger Bewegung (prefers-reduced-motion): folgt dem Finger trotzdem, Zurueckfedern ohne Dauer, langer Wisch schliesst
//   5. keine Seitenfehler
//
//   node tests/r33-wischen.test.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();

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
  ergebnisse.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FEHLER'} ${name}${!ok && detail ? ' (' + detail + ')' : ''}`);
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
let browser;
let code = 1;
try {
  await warteAufServer(`http://127.0.0.1:${PORT}/index.html`);
  browser = await browserTyp(ladePlaywright()).launch();
  const oeffne = async (design, { reduziert = false, ziel = 'heim' } = {}) => {
    const k = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
      colorScheme: 'dark', reducedMotion: reduziert ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
    await k.route('**/*.supabase.co/**', (r) => r.abort());
    await k.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript',
      body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
    await k.addInitScript(() => {
      localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus: 'dunkel', sprache: 'de', spracheGewaehlt: true,
        klang: false, duellIntro: 'aus' }));
      localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
    });
    const s = await k.newPage();
    const fehler = [];
    s.on('pageerror', (e) => fehler.push(e.message));
    await s.goto(`http://127.0.0.1:${PORT}/index.html?test&paket2${design ? '&design=' + design : ''}#${ziel}`);
    await s.waitForSelector(ziel === 'ich' ? '.sa-screen .sa-plaetze' : '.reiter-leiste .reiter.an', { timeout: 30000 });
    if (design === 'wisch') await s.waitForFunction(() => !!window.__r33wischen, null, { timeout: 10000 }).catch(() => {});
    await s.waitForTimeout(300);
    const cdp = await k.newCDPSession(s);
    return { k, s, cdp, fehler };
  };
  // ein einfaches Blatt ueber den Weg der App (js/ui/bauteile.js sheet), Rueckgabe landet in window.__erg
  const blatt = async (s) => {
    await s.evaluate(async () => {
      const { sheet } = await import('./js/ui/bauteile.js');
      window.__erg = 'offen';
      sheet({ titel: 'Probe', text: 'Ein Blatt zum Wegwischen.', knoepfe: [{ text: 'OK', wert: 'ok', art: 'primaer' }, { text: 'Abbrechen', wert: 'zu' }], abbrechen: 'zu' })
        .then((w) => { window.__erg = w; });
    });
    await s.waitForSelector('.sheet-ort:not(.weg) > .sheet-karte', { timeout: 5000 });
    await s.waitForTimeout(700);   // Ankunft (BEW.kommt) vorbei
  };
  const lage = (s) => s.evaluate(() => {
    const ort = document.querySelector('.sheet-ort:not(.weg)');
    const karte = ort?.querySelector(':scope > .sheet-karte');
    if (!karte) return { offen: false, erg: window.__erg };
    const r = karte.getBoundingClientRect();
    return { offen: true, erg: window.__erg, oben: r.top, hoehe: r.height, translate: karte.style.translate, zieht: karte.classList.contains('r33-zieht'),
      scroll: karte.scrollTop, mitte: { x: r.left + r.width / 2, y: r.top + Math.min(60, r.height / 3) } };
  });
  // Finger: von (x, y0) nach (x + dx, y1) in schritte Schritten, je msJe ms; loslassen = false haelt den Finger
  const finger = async (cdp, x, y0, y1, { schritte = 10, msJe = 40, dx = 0, loslassen = true } = {}) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= schritte; i++) {
      await pause(msJe);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / schritte, y: y0 + (y1 - y0) * i / schritte }] });
    }
    if (loslassen) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const loslassen = (cdp) => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  // 1. ohne Schalter und mit fremdem Schalter
  for (const design of ['', 'n1', 'wischen', 'b2']) {
    const { k, s, cdp, fehler } = await oeffne(design);
    await blatt(s);
    const vor = await lage(s);
    await finger(cdp, vor.mitte.x, vor.mitte.y, vor.mitte.y + 300, { schritte: 12, msJe: 40 });
    await s.waitForTimeout(600);
    const nach = await lage(s);
    const probe = await s.evaluate(() => ({ css: !!document.getElementById('probe-r33-wischen'), modul: !!window.__r33wischen }));
    pruefe(`Schalter ${design || 'aus'}: kein Probe-Stil, kein Modul`, !probe.css && !probe.modul, JSON.stringify(probe));
    pruefe(`Schalter ${design || 'aus'}: langer Wisch laesst das Blatt offen`, nach.offen && nach.erg === 'offen', JSON.stringify(nach));
    pruefe(`Schalter ${design || 'aus'}: keine Seitenfehler`, !fehler.length, fehler.join(' | '));
    await k.close();
  }

  // 2. mit wisch
  {
    const { k, s, cdp, fehler } = await oeffne('wisch');
    const probe = await s.evaluate(() => ({ css: !!document.getElementById('probe-r33-wischen'), modul: !!window.__r33wischen }));
    pruefe('wisch: Probe-Stil und Modul geladen', probe.css && probe.modul, JSON.stringify(probe));
    // folgt dem Finger
    await blatt(s);
    let a = await lage(s);
    await finger(cdp, a.mitte.x, a.mitte.y, a.mitte.y + 120, { schritte: 12, msJe: 40, loslassen: false });
    let b = await lage(s);
    pruefe('wisch: Blatt folgt dem Finger (Lage um den Weg verschoben)', b.zieht && Math.abs((b.oben - a.oben) - 112) <= 14, JSON.stringify({ vorher: a.oben, jetzt: b.oben, t: b.translate }));
    // nach oben nicht ueber die Ruhelage
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.mitte.x, y: a.mitte.y - 80 }] });
    await pause(40);
    b = await lage(s);
    pruefe('wisch: nach oben nicht ueber die Ruhelage', Math.abs(b.oben - a.oben) <= 1, JSON.stringify({ vorher: a.oben, jetzt: b.oben }));
    await loslassen(cdp);
    await s.waitForTimeout(500);
    // kurzer langsamer Wisch federt zurueck
    a = await lage(s);
    await finger(cdp, a.mitte.x, a.mitte.y, a.mitte.y + 40, { schritte: 10, msJe: 60 });
    const rueck = await s.evaluate(async () => {
      const { BEW, KURVEN } = await import('./js/bewegung.js');
      const karte = document.querySelector('.sheet-ort:not(.weg) > .sheet-karte');
      const an = karte.getAnimations().map((x) => ({ d: x.effect.getTiming().duration, k: x.effect.getTiming().easing, kf: x.effect.getKeyframes().map((f) => f.translate) }));
      return { an, soll: { d: BEW.karte, k: KURVEN.feder } };
    });
    const federt = rueck.an.find((x) => x.kf.includes('0px') || x.kf.some((t) => /^0px 0px$|^0px$/.test(t || '')));
    pruefe('wisch: kurzer Wisch federt zurueck in BEW.karte mit Kurve feder', !!federt && federt.d === rueck.soll.d && federt.k.replace(/ [\d.]+%/g, '') === rueck.soll.k.replace(/ [\d.]+%/g, ''), JSON.stringify(rueck));
    await s.waitForTimeout(600);
    b = await lage(s);
    pruefe('wisch: nach dem Zurueckfedern offen und in Ruhelage', b.offen && b.erg === 'offen' && b.translate === '' && Math.abs(b.oben - a.oben) <= 1, JSON.stringify({ a: a.oben, b }));
    // zur Seite: nichts
    await finger(cdp, a.mitte.x - 100, a.mitte.y, a.mitte.y + 30, { schritte: 10, msJe: 30, dx: 180 });
    await s.waitForTimeout(400);
    b = await lage(s);
    pruefe('wisch: Wisch zur Seite zieht nicht und schliesst nicht', b.offen && b.translate === '', JSON.stringify(b));
    // langer Wisch schliesst ueber den Weg des Blatts
    await finger(cdp, a.mitte.x, a.mitte.y, a.mitte.y + 260, { schritte: 14, msJe: 45 });
    await s.waitForTimeout(700);
    b = await lage(s);
    pruefe('wisch: langer Wisch schliesst, Rueckgabe wie Schleier (abbrechen)', !b.offen && b.erg === 'zu', JSON.stringify(b));
    // kurzer schneller Wisch schliesst
    await blatt(s);
    a = await lage(s);
    await finger(cdp, a.mitte.x, a.mitte.y, a.mitte.y + 50, { schritte: 2, msJe: 4 });
    await s.waitForTimeout(700);
    b = await lage(s);
    pruefe('wisch: kurzer schneller Wisch schliesst', !b.offen && b.erg === 'zu', JSON.stringify(b));
    pruefe('wisch: keine Seitenfehler', !fehler.length, fehler.join(' | '));
    await k.close();
  }

  // 3. Rollen zuerst (Erfolge-Blatt in Ich rollt selbst)
  {
    const { k, s, cdp, fehler } = await oeffne('wisch', { ziel: 'ich' });
    await s.locator('button.sa-gross[data-bereich="erfolge"]').click();
    await s.waitForSelector('.sheet-ort:not(.weg) > .sheet-karte.sa-blatt', { timeout: 10000 });
    await s.waitForTimeout(700);
    const kannRollen = await s.evaluate(() => { const k = document.querySelector('.sheet-karte.sa-blatt'); return k.scrollHeight > k.clientHeight + 200; });
    pruefe('Rollen: Erfolge-Blatt ist hoeher als sein Fenster', kannRollen);
    await s.evaluate(() => { document.querySelector('.sheet-karte.sa-blatt').scrollTop = 300; });
    await s.waitForTimeout(100);
    let a = await lage(s);
    await finger(cdp, 195, 500, 650, { schritte: 10, msJe: 40 });
    await s.waitForTimeout(600);
    let b = await lage(s);
    pruefe('Rollen: gerolltes Blatt rollt zurueck und wird nicht gezogen', b.offen && b.translate === '' && b.scroll < a.scroll, JSON.stringify({ vorher: a.scroll, b }));
    await s.evaluate(() => { document.querySelector('.sheet-karte.sa-blatt').scrollTop = 0; });
    await s.waitForTimeout(100);
    await finger(cdp, 195, 300, 600, { schritte: 14, msJe: 40 });
    await s.waitForTimeout(800);
    b = await lage(s);
    pruefe('Rollen: oben angekommen schliesst derselbe Wisch', !b.offen, JSON.stringify(b));
    pruefe('Rollen: keine Seitenfehler', !fehler.length, fehler.join(' | '));
    await k.close();
  }

  // 4. weniger Bewegung
  {
    const { k, s, cdp, fehler } = await oeffne('wisch', { reduziert: true });
    await blatt(s);
    const a = await lage(s);
    await finger(cdp, a.mitte.x, a.mitte.y, a.mitte.y + 100, { schritte: 10, msJe: 40, loslassen: false });
    let b = await lage(s);
    pruefe('weniger Bewegung: folgt dem Finger trotzdem', b.zieht && b.oben - a.oben > 70, JSON.stringify({ a: a.oben, b: b.oben }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.mitte.x, y: a.mitte.y + 10 }] });
    await pause(200);
    await loslassen(cdp);
    await s.waitForTimeout(400);
    // zuruecklegen und kurz loslassen: ohne Dauer zurueck
    await finger(cdp, a.mitte.x, a.mitte.y, a.mitte.y + 40, { schritte: 10, msJe: 60 });
    const sofort = await s.evaluate(() => {
      const karte = document.querySelector('.sheet-ort:not(.weg) > .sheet-karte');
      return { offen: !!karte, laufend: karte ? karte.getAnimations().filter((x) => x.playState === 'running' && x.effect.getTiming().duration > 0).length : -1,
        translate: karte?.style.translate };
    });
    pruefe('weniger Bewegung: Zurueckfedern ohne Dauer', sofort.offen && sofort.laufend === 0 && sofort.translate === '', JSON.stringify(sofort));
    await finger(cdp, a.mitte.x, a.mitte.y, a.mitte.y + 260, { schritte: 14, msJe: 45 });
    await s.waitForTimeout(500);
    b = await lage(s);
    pruefe('weniger Bewegung: langer Wisch schliesst', !b.offen && b.erg === 'zu', JSON.stringify(b));
    pruefe('weniger Bewegung: keine Seitenfehler', !fehler.length, fehler.join(' | '));
    await k.close();
  }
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
