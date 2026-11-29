// T-076 Design-Probe Menue + Liga + Wischen (29.11.2026). Prueft zwei Dinge:
//   1. Ohne Schalter ist die App unveraendert: kein Probe-Stil, kein Probe-Modul, Leisten-Symbole und Wappen wie heute, Blaetter
//      ohne Wischen und mit sichtbarem Schliessen-Knopf. Auch ?design=m1 ohne ?test wirkt nicht.
//   2. Mit ?test&design=m1|m2|m3: Symbole und Wappen der Probe, und ein Blatt schliesst per Wischen nach unten (Finger und Maus),
//      mit dem Rueckgabewert des Schleiers; ein kurzer Zug federt zurueck, ein gerolltes Blatt rollt statt zu schliessen.
//
//   node tests/r32-menue-liga.test.mjs
//   PORT=8974 node tests/r32-menue-liga.test.mjs   eigener Port (Standard: frei)
//
// Playwright: Pfad per Umgebungsvariable PLAYWRIGHT_PFAD, sonst 'playwright' oder /opt/node-tools.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const BASIS = `http://127.0.0.1:${PORT}/index.html`;
const P = 'schach-arena:v1:';
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const LIGEN = ['bauer', 'springer', 'laeufer', 'turm', 'dame', 'koenig'];

let ok = 0, gesamt = 0;
function pruefe(name, gut, detail = '') {
  gesamt++; if (gut) ok++;
  // INTENTIONAL-SLOP[T4]: die Pruefzeile ist die Ausgabe des Tests (wie in tests/r27-gegner-gold.test.mjs)
  console.log(`${gut ? 'ok  ' : 'FEHLER'} ${name}${gut ? '' : ' ' + JSON.stringify(detail)}`);
}

async function seite(browser, suche) {
  const kontext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true,
    serviceWorkers: 'block', reducedMotion: 'reduce' });
  const s = await kontext.newPage();
  const fehler = [], anfragen = [];
  s.on('pageerror', (e) => fehler.push(e.message));
  s.on('request', (r) => anfragen.push(r.url()));
  await s.addInitScript(({ P }) => {
    if (sessionStorage.getItem('r32-probe')) return;
    sessionStorage.setItem('r32-probe', '1');
    localStorage.clear();
    localStorage.setItem(P + 'einstellungen', JSON.stringify({ sprache: 'de', spracheGewaehlt: true, bewegung: 'aus', klang: false }));
    localStorage.setItem(P + 'hinweis-installieren', '1');
  }, { P });
  await s.goto(BASIS + suche + '#heim');
  await s.waitForSelector('.reiter-leiste .reiter[data-reiter="heim"] svg', { timeout: 20000 });
  await warte(500);
  return { s, kontext, fehler, anfragen };
}

// Blatt "Alle Ligen" (zeigt alle Wappen) und ein schlichtes Blatt mit Rueckgabewert, beide ueber dieselben Module wie die App
const oeffneLigen = (s) => s.evaluate(async () => { const m = await import('/js/pakete/liga/saison.js'); m.zeigeLigen(7); });
const oeffneBlatt = (s) => s.evaluate(async () => {
  const b = await import('/js/ui/bauteile.js');
  window.__r32Antwort = 'offen';
  b.sheet({ titel: 'Probe', text: 'Text', knoepfe: [{ text: 'Zu', wert: 'knopf' }], abbrechen: 'weg' }).then((w) => { window.__r32Antwort = w; });
});
const blattOffen = (s) => s.evaluate(() => !!document.querySelector('.sheet-ort:not(.weg) .sheet-karte'));
const warteZu = (s) => s.waitForFunction(() => !document.querySelector('.sheet-ort'), null, { timeout: 5000 }).then(() => true).catch(() => false);

// Finger ueber das Chrome-Protokoll (echte Touch-Ereignisse, wie auf dem Telefon)
async function fingerWisch(s, cdp, x, y, weg, schritte = 10) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= schritte; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (weg * i) / schritte }] });
    await warte(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const titelMitte = async (s, wahl = '.sheet-karte h3') => { const r = await s.locator(wahl).first().boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };

let pw;
try { pw = require(process.env.PLAYWRIGHT_PFAD || 'playwright'); } catch (e) { pw = require('/opt/node-tools/node_modules/playwright'); }
const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
let browser = null;
try {
  let bereit = false, letzter = null;
  for (let i = 0; i < 60 && !bereit; i++) {
    try { const r = await fetch(BASIS); await r.arrayBuffer(); bereit = r.ok; } catch (e) { letzter = e; }
    if (!bereit) await warte(150);
  }
  if (!bereit) throw new Error(`Testserver nicht erreichbar: ${letzter?.message || 'keine 200-Antwort'}`);
  browser = await browserTyp(pw).launch({ headless: true });

  // ---------- die 18 Wappen der Probe: vorhanden, gueltiges SVG, 100 x 120 ----------
  for (const m of ['m1', 'm2', 'm3']) {
    const fehlt = LIGEN.filter((l) => !existsSync(path.join(WURZEL, 'assets/liga/proben', m, l + '.svg')));
    const falsch = LIGEN.filter((l) => !fehlt.includes(l)
      && !/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 120"/.test(readFileSync(path.join(WURZEL, 'assets/liga/proben', m, l + '.svg'), 'utf8')));
    pruefe(`${m}: sechs Wappen mit viewBox 0 0 100 120`, !fehlt.length && !falsch.length, { fehlt, falsch });
  }

  // ---------- ohne Schalter: alles wie heute ----------
  for (const suche of ['?test', '?design=m1', '?test&design=brett-warm']) {
    const { s, kontext, fehler, anfragen } = await seite(browser, suche);
    const n = `ohne Schalter (${suche})`;
    const leiste = await s.evaluate(() => ({
      stil: !!document.getElementById('probe-r32'), modul: !!window.__r32,
      symbole: [...document.querySelectorAll('.reiter-leiste .reiter svg')].map((x) => x.getAttribute('class')),
    }));
    pruefe(`${n}: kein Probe-Stil, kein Probe-Modul`, !leiste.stil && !leiste.modul, leiste);
    pruefe(`${n}: Leisten-Symbole wie heute`, leiste.symbole.join('|') === 'sy sy-heim|sy sy-bots|sy sy-liga|sy sy-ich', leiste.symbole);
    await oeffneLigen(s);
    await s.waitForSelector('.ss-ligen-blatt img', { timeout: 10000 });
    const blatt = await s.evaluate(() => ({
      wappen: [...document.querySelectorAll('.ss-ligen-blatt img')].map((i) => new URL(i.src).pathname),
      wischen: !!document.querySelector('.sheet-karte[data-wischen]'),
      knopf: document.querySelector('.ss-ligen-blatt .sheet-knoepfe .knopf')?.getBoundingClientRect().width || 0,
    }));
    pruefe(`${n}: Wappen aus assets/liga/<liga>.svg`, blatt.wappen.length === 6 && blatt.wappen.every((p) => /^\/assets\/liga\/[a-z]+\.svg$/.test(p)), blatt.wappen);
    pruefe(`${n}: Blatt ohne Wischen, Schliessen-Knopf sichtbar`, !blatt.wischen && blatt.knopf > 40, blatt);
    // ein Zug nach unten tut ohne Schalter nichts
    const cdp = await kontext.newCDPSession(s);
    const [x, y] = await titelMitte(s);
    await fingerWisch(s, cdp, x, y, 300);
    await warte(400);
    pruefe(`${n}: Wischen schliesst nicht`, await blattOffen(s));
    pruefe(`${n}: keine Anfrage an Probe-Dateien`, !anfragen.some((u) => /proben\/|r32-menue-liga/.test(u)), anfragen.filter((u) => /proben/.test(u)));
    pruefe(`${n}: keine Seitenfehler`, fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- mit Schalter ----------
  for (const m of ['m1', 'm2', 'm3']) {
    const { s, kontext, fehler } = await seite(browser, `?test&design=${m}`);
    await s.waitForFunction(() => !!window.__r32 && document.querySelectorAll('.reiter-leiste .r32-sy').length === 4, null, { timeout: 10000 }).catch(() => {});
    const leiste = await s.evaluate(() => ({ stil: !!document.getElementById('probe-r32'), m: window.__r32?.m,
      neu: document.querySelectorAll('.reiter-leiste .reiter .r32-sy').length, alt: document.querySelectorAll('.reiter-leiste .reiter .sy:not(.r32-sy)').length }));
    pruefe(`${m}: Stil und Modul geladen`, leiste.stil && leiste.m === m, leiste);
    pruefe(`${m}: vier Leisten-Symbole der Probe, keins von heute`, leiste.neu === 4 && leiste.alt === 0, leiste);
    const cdp = await kontext.newCDPSession(s);

    // Wappen im Blatt "Alle Ligen"; der Schliessen-Knopf ist nur noch fuer Tastatur und Vorleser da. Geoeffnet nach einem
    // Tipp wie in der App: ohne Tastatur-Fokus (nach einer Taste zeigt der fokussierte Knopf sich mit Absicht)
    await oeffneLigen(s);
    await s.waitForSelector('.ss-ligen-blatt img', { timeout: 10000 });
    await s.waitForFunction(() => [...document.querySelectorAll('.ss-ligen-blatt img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 10000 }).catch(() => {});
    const blatt = await s.evaluate(() => ({
      wappen: [...document.querySelectorAll('.ss-ligen-blatt img')].map((i) => new URL(i.src).pathname),
      geladen: [...document.querySelectorAll('.ss-ligen-blatt img')].every((i) => i.naturalWidth > 0),
      wischen: !!document.querySelector('.sheet-karte[data-wischen]'),
      knopf: (document.activeElement?.blur(), document.querySelector('.ss-ligen-blatt .sheet-knoepfe .knopf')?.getBoundingClientRect().width ?? -1),
    }));
    pruefe(`${m}: Wappen aus assets/liga/proben/${m}/ und geladen`, blatt.wappen.length === 6 && blatt.geladen
      && blatt.wappen.every((p) => p.startsWith(`/assets/liga/proben/${m}/`)), blatt);
    pruefe(`${m}: Blatt wischbar, Schliessen-Knopf ausgeblendet`, blatt.wischen && blatt.knopf >= 0 && blatt.knopf <= 1, blatt);
    let [x, y] = await titelMitte(s);
    await fingerWisch(s, cdp, x, y, 320);
    pruefe(`${m}: Finger-Wisch schliesst "Alle Ligen"`, await warteZu(s));

    // Rueckgabewert: Wischen = Tipp auf den Schleier (abbrechen), nicht der Knopf
    await oeffneBlatt(s);
    await s.waitForSelector('.sheet-karte[data-wischen]', { timeout: 5000 });
    [x, y] = await titelMitte(s);
    await fingerWisch(s, cdp, x, y, 30, 4);
    await warte(400);
    const kurz = await s.evaluate(() => ({ offen: !!document.querySelector('.sheet-ort .sheet-karte'),
      versatz: document.querySelector('.sheet-karte').style.translate, antwort: window.__r32Antwort }));
    pruefe(`${m}: kurzer Zug federt zurueck`, kurz.offen && !kurz.versatz && kurz.antwort === 'offen', kurz);
    await fingerWisch(s, cdp, x, y, 300);
    const zu = await warteZu(s);
    const antwort = await s.evaluate(() => window.__r32Antwort);
    pruefe(`${m}: Wisch schliesst mit dem Wert des Schleiers`, zu && antwort === 'weg', { zu, antwort });

    // Maus: dasselbe ueber Zeiger-Ereignisse
    await oeffneBlatt(s);
    await s.waitForSelector('.sheet-karte[data-wischen]', { timeout: 5000 });
    [x, y] = await titelMitte(s);
    await s.mouse.move(x, y); await s.mouse.down();
    for (let i = 1; i <= 10; i++) { await s.mouse.move(x, y + i * 30); await warte(16); }
    await s.mouse.up();
    pruefe(`${m}: Maus-Zug schliesst`, await warteZu(s) && (await s.evaluate(() => window.__r32Antwort)) === 'weg');

    // gerolltes Blatt ("Alle Ligen" rollt selbst): dieselbe Bewegung rollt zurueck, statt zu schliessen
    await oeffneLigen(s);
    await s.waitForSelector('.ss-ligen-blatt[data-wischen]', { timeout: 5000 });
    const rollt = await s.evaluate(() => { const k = document.querySelector('.ss-ligen-blatt'); k.scrollTop = 300; return k.scrollTop; });
    if (rollt > 0) {
      const r = await s.locator('.ss-ligen-blatt .ss-ligen-liga').nth(2).boundingBox();
      await fingerWisch(s, cdp, r.x + 40, r.y + 20, 200);
      await warte(400);
      pruefe(`${m}: gerolltes Blatt bleibt offen`, await blattOffen(s));
      await s.keyboard.press('Escape');
      pruefe(`${m}: Escape schliesst weiterhin`, await warteZu(s));
    } else {
      pruefe(`${m}: langes Blatt rollt (Voraussetzung)`, false, rollt);
    }
    pruefe(`${m}: keine Seitenfehler`, fehler.length === 0, fehler);
    await kontext.close();
  }
} catch (e) {
  pruefe('Ablauf ohne Abbruch', false, e.message.split('\n')[0]);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}
console.log(`\n${ok}/${gesamt} Pruefungen`);
process.exitCode = ok === gesamt ? 0 : 1;
