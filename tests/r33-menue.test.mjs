// T-076 Neustart (29.11.2026): Probe Leiste n1 Glyphe, n2 Faecher, n3 Insel, nur mit ?test&design=n1|n2|n3.
// Prueft im Browser (Chromium, echte App ?test&paket2#heim, Server gesperrt):
//   1. ohne Schalter und mit fremdem Schalter (m1, brett-warm): keine Probe-Stile, kein Probe-Modul, Symbole wie heute
//   2. je Richtung, Handy 390 px (Leiste unten) und PC 1280 px (Seitenleiste): vier eigene Symbole, Vorleser hoeren
//      Start, Bots, Liga, Ich, jeder Reiter mindestens 44 x 44 px, die Leiste ganz im Bild und nicht ueber dem Screen,
//      der gewaehlte Reiter sieht anders aus als die anderen; Wechsel auf Bots markiert Bots
//   3. n2: am Handy zeigt nur der gewaehlte Reiter sein Wort und ist breiter; n3: die Kapsel des gewaehlten ist umgekehrt
//   4. keine Seitenfehler
//
//   node tests/r33-menue.test.mjs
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

const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
let browser;
let code = 1;
try {
  await warteAufServer(`http://127.0.0.1:${PORT}/index.html`);
  browser = await browserTyp(ladePlaywright()).launch();
  const oeffne = async (design, breite) => {
    const k = await browser.newContext({ viewport: { width: breite, height: breite < 700 ? 844 : 800 }, colorScheme: 'dark', serviceWorkers: 'block' });
    await k.route('**/*.supabase.co/**', (r) => r.abort());
    await k.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript',
      body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
    await k.addInitScript(() => {
      localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus: 'dunkel', sprache: 'de', spracheGewaehlt: true, bewegung: 'aus',
        klang: false, duellIntro: 'aus' }));
      localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
    });
    const s = await k.newPage();
    const fehler = [];
    s.on('pageerror', (e) => fehler.push(e.message));
    await s.goto(`http://127.0.0.1:${PORT}/index.html?test&paket2${design ? '&design=' + design : ''}#heim`);
    await s.waitForSelector('.reiter-leiste:not([hidden]) .reiter.an', { timeout: 30000 });
    if (/^n[1-4]$/.test(design)) await s.waitForSelector('.reiter-leiste .r33-sy', { timeout: 10000 }).catch(() => {});
    await s.waitForTimeout(400);
    return { k, s, fehler };
  };
  const miss = (s) => s.evaluate(() => {
    const nav = document.querySelector('.reiter-leiste');
    const n = nav.getBoundingClientRect();
    const scr = document.querySelector('#app > .screen.aktiv, #app > .screen:not([hidden])') || document.querySelector('#app > .screen');
    const sr = scr ? scr.getBoundingClientRect() : null;
    const reiter = [...nav.querySelectorAll('.reiter[data-reiter]')].map((b) => {
      const r = b.getBoundingClientRect(); const st = getComputedStyle(b); const sp = b.querySelector('span'); const q = sp.getBoundingClientRect();
      return { id: b.dataset.reiter, an: b.classList.contains('an'), w: r.width, h: r.height, farbe: st.color, hg: st.backgroundColor, bild: st.backgroundImage,
        name: (b.getAttribute('aria-label') || [...b.childNodes].filter((n) => !(n.nodeType === 1 && n.getAttribute('aria-hidden') === 'true')).map((n) => n.textContent).join('')).trim(), eigen: !!b.querySelector('.r33-sy'), wortSichtbar: q.width > 4 && q.height > 4 };
    });
    const pille = nav.querySelector('.reiter-pille');
    return { lage: nav.dataset.lage, nav: { l: n.left, r: n.right, o: n.top, u: n.bottom }, vw: innerWidth, vh: innerHeight,
      screen: sr ? { u: sr.bottom, l: sr.left } : null, reiter, css: !!document.getElementById('probe-r33'), modul: !!window.__r33,
      pilleHg: pille ? getComputedStyle(pille).backgroundColor : '', text: getComputedStyle(document.documentElement).getPropertyValue('--text').trim() };
  });

  // 1. ohne Schalter und mit fremdem Schalter
  for (const design of ['', 'm1', 'brett-warm']) {
    const { k, s, fehler } = await oeffne(design, 390);
    const m = await miss(s);
    pruefe(`Schalter ${design || 'aus'}: keine Probe-Stile, kein Probe-Modul, Symbole wie heute`, !m.css && !m.modul && m.reiter.every((x) => !x.eigen),
      JSON.stringify({ css: m.css, modul: m.modul }));
    pruefe(`Schalter ${design || 'aus'}: keine Seitenfehler`, !fehler.length, fehler.join(' | '));
    await k.close();
  }

  // 2./3. die drei Richtungen
  for (const design of ['n1', 'n2', 'n3', 'n4']) {
    for (const breite of [390, 1280]) {
      const { k, s, fehler } = await oeffne(design, breite);
      const wo = `${design} ${breite}px`;
      let m = await miss(s);
      pruefe(`${wo}: Probe-Stile und Modul geladen, Lage ${breite < 700 ? 'unten' : 'seite'}`, m.css && m.modul && m.lage === (breite < 700 ? 'unten' : 'seite'), JSON.stringify(m));
      pruefe(`${wo}: vier eigene Symbole`, m.reiter.length === 4 && m.reiter.every((x) => x.eigen), JSON.stringify(m.reiter));
      pruefe(`${wo}: Vorleser hoeren Start, Bots, Liga, Ich`, m.reiter.map((x) => x.name).join(',') === 'Start,Bots,Liga,Ich', JSON.stringify(m.reiter.map((x) => x.name)));
      pruefe(`${wo}: jeder Reiter mindestens 44 x 44 px`, m.reiter.every((x) => x.w >= 44 && x.h >= 44), JSON.stringify(m.reiter.map((x) => [x.w, x.h])));
      pruefe(`${wo}: Leiste ganz im Bild`, m.nav.l >= 0 && m.nav.r <= m.vw + 0.5 && m.nav.o >= 0 && m.nav.u <= m.vh + 0.5, JSON.stringify(m.nav));
      pruefe(`${wo}: Leiste liegt nicht ueber dem Screen`, !!m.screen && (m.lage === 'unten' ? m.screen.u <= m.nav.o + 0.5 : m.screen.l >= m.nav.r - 0.5),
        JSON.stringify({ nav: m.nav, screen: m.screen }));
      const an = m.reiter.find((x) => x.an); const aus = m.reiter.filter((x) => !x.an);
      pruefe(`${wo}: Start gewaehlt und anders als die anderen`, an && an.id === 'heim' && aus.every((x) => x.farbe !== an.farbe || x.hg !== an.hg || x.bild !== an.bild), JSON.stringify(m.reiter));
      if ((design === 'n2' || design === 'n4') && breite < 700) {
        pruefe(`${wo}: nur der gewaehlte zeigt sein Wort`, an.wortSichtbar && aus.every((x) => !x.wortSichtbar), JSON.stringify(m.reiter));
        pruefe(`${wo}: der gewaehlte ist breiter`, aus.every((x) => an.w > x.w + 10), JSON.stringify(m.reiter.map((x) => x.w)));
      } else {
        pruefe(`${wo}: alle Woerter sichtbar`, m.reiter.every((x) => x.wortSichtbar), JSON.stringify(m.reiter));
      }
      if (design === 'n3') pruefe(`${wo}: Kapsel des gewaehlten in Textfarbe (umgekehrt)`, !!m.pilleHg && m.pilleHg !== 'rgba(0, 0, 0, 0)'
        && an.farbe !== m.pilleHg, JSON.stringify({ pille: m.pilleHg, an: an.farbe }));
      await s.click('.reiter-leiste .reiter[data-reiter="arena"]');
      await s.waitForFunction(() => document.querySelector('.reiter-leiste .reiter.an')?.dataset.reiter === 'arena', null, { timeout: 10000 }).catch(() => {});
      await s.waitForTimeout(400);
      m = await miss(s);
      const neu = m.reiter.find((x) => x.an);
      pruefe(`${wo}: Tipp auf Bots markiert Bots, Symbole bleiben`, neu && neu.id === 'arena' && m.reiter.every((x) => x.eigen), JSON.stringify(m.reiter));
      pruefe(`${wo}: keine Seitenfehler`, !fehler.length, fehler.join(' | '));
      await k.close();
    }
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
