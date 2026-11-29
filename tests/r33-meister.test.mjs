// T-056 Probe b2 Meisterstuecke (29.11.2026), nur mit ?test&design=b2.
// Prueft im Browser (Chromium, echte App ?test&paket2, Server gesperrt):
//   1. ohne Schalter und mit fremdem Schalter (n1, brett-warm, b20): keine Probe-Stile, kein Probe-Modul, keine Wand,
//      kein Vorschlag, kein Chip
//   2. mit b2, Handy 390 px und PC 1280 px: Ich zeigt die Wand mit 16 Stuecken (je ein Mosaik aus 64 Zellen, "n von m"),
//      genau zwei fertig und golden umrandet, Mattbilder 41 von 64 mit 41 vollen Zellen; Wand liegt ganz im Bild (kein
//      waagrechter Ueberlauf); der Profilkopf traegt den Titel-Chip auf dunklem Grund; die Arena zeigt GENAU EINEN Vorschlag
//   3. keine Seitenfehler
// Die Zeile nach der Partie bildet tests/bilder-meister-r33.mjs ab (Schaefermatt), sie ist hier nicht Teil.
//
//   node tests/r33-meister.test.mjs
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
  const oeffne = async (design, breite, ziel) => {
    const k = await browser.newContext({ viewport: { width: breite, height: breite < 700 ? 844 : 800 }, colorScheme: 'light', serviceWorkers: 'block' });
    await k.route('**/*.supabase.co/**', (r) => r.abort());
    await k.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript',
      body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
    await k.addInitScript(() => {
      localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus: 'hell', sprache: 'de', spracheGewaehlt: true, bewegung: 'aus',
        klang: false, duellIntro: 'aus' }));
      localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
    });
    const s = await k.newPage();
    const fehler = [];
    s.on('pageerror', (e) => fehler.push(e.message));
    await s.goto(`http://127.0.0.1:${PORT}/index.html?test&paket2${design ? '&design=' + design : ''}#${ziel}`);
    await s.waitForSelector(ziel === 'ich' ? '.sa-screen .sa-plaetze' : '.screen.arena .inhalt', { timeout: 30000 });
    if (design === 'b2') await s.waitForSelector(ziel === 'ich' ? '.ms-wand' : '.ms-vorschlag', { timeout: 10000 }).catch(() => {});
    await s.waitForTimeout(500);
    return { k, s, fehler };
  };
  const miss = (s) => s.evaluate(() => {
    const st = [...document.querySelectorAll('.ms-wand .ms-stueck')].map((x) => ({ text: x.textContent, fertig: x.hasAttribute('data-fertig'),
      motiv: (x.querySelector('.ms-abz .ms-motiv') || {}).childElementCount || 0, ring: (x.querySelector('.ms-abz .ms-lauf') || { getAttribute: () => '' }).getAttribute('stroke-dasharray'),
      ist: (x.querySelector('.ms-abz') || { dataset: {} }).dataset.ist, gold: !!x.querySelector('.ms-abz[data-fertig] .ms-glanz'),
      rahmen: getComputedStyle(x).boxShadow }));
    const wand = document.querySelector('.ms-wand');
    const chip = document.querySelector('.pr-karte .ms-chip');
    return { css: !!document.getElementById('probe-r33-meister'), modul: !!window.__r33meister, stuecke: st,
      wandRechts: wand ? wand.getBoundingClientRect().right : 0, vw: innerWidth, ueber: document.documentElement.scrollWidth - innerWidth,
      vorschlaege: document.querySelectorAll('.ms-vorschlag').length, chip: chip ? { text: chip.textContent, hg: getComputedStyle(chip).backgroundColor } : null };
  });

  // 1. ohne Schalter und mit fremdem Schalter
  for (const design of ['', 'n1', 'brett-warm', 'b20']) {
    for (const ziel of ['ich', 'arena']) {
      const { k, s, fehler } = await oeffne(design, 390, ziel);
      const m = await miss(s);
      pruefe(`Schalter ${design || 'aus'} ${ziel}: nichts von der Probe`, !m.css && !m.modul && !m.stuecke.length && !m.vorschlaege && !m.chip,
        JSON.stringify({ css: m.css, modul: m.modul, n: m.stuecke.length, v: m.vorschlaege }));
      pruefe(`Schalter ${design || 'aus'} ${ziel}: keine Seitenfehler`, !fehler.length, fehler.join(' | '));
      await k.close();
    }
  }

  // 2. mit b2
  for (const breite of [390, 1280]) {
    let { k, s, fehler } = await oeffne('b2', breite, 'ich');
    let m = await miss(s);
    const wo = `b2 ${breite}px`;
    pruefe(`${wo}: Probe-Stile und Modul geladen`, m.css && m.modul, JSON.stringify({ css: m.css, modul: m.modul }));
    pruefe(`${wo}: 16 Stuecke, je ein Abzeichen mit Motiv und Ring, offene mit "von"`, m.stuecke.length === 16 && m.stuecke.every((x) => x.motiv > 0 && /^[0-9]+ 100$/.test(x.ring))
      && m.stuecke.filter((x) => !x.fertig).every((x) => / von /.test(x.text)), JSON.stringify(m.stuecke.map((x) => [x.motiv, x.ring])));
    pruefe(`${wo}: genau zwei fertig, golden umrandet`, m.stuecke.filter((x) => x.fertig).length === 2 && m.stuecke.filter((x) => x.fertig).every((x) => x.gold)
      && m.stuecke.filter((x) => x.fertig).every((x) => x.rahmen !== m.stuecke.find((y) => !y.fertig).rahmen), JSON.stringify(m.stuecke.map((x) => x.rahmen)));
    const matt = m.stuecke[0] || { text: "" };
    pruefe(`${wo}: Mattbilder 41 von 64, Ring bei 64 Prozent`, /Mattbilder/.test(matt.text) && /41 von 64/.test(matt.text) && matt.ist === '41' && matt.ring === '64 100',
      JSON.stringify(matt));
    pruefe(`${wo}: Wand ganz im Bild, kein waagrechter Ueberlauf`, m.wandRechts <= m.vw + 0.5 && m.ueber <= 0, JSON.stringify({ r: m.wandRechts, vw: m.vw, ueber: m.ueber }));
    pruefe(`${wo}: Titel-Chip im Profilkopf auf dunklem Grund`, !!m.chip && /Friedensstifter/.test(m.chip.text) && m.chip.hg === 'rgb(28, 27, 25)', JSON.stringify(m.chip));
    pruefe(`${wo} Ich: keine Seitenfehler`, !fehler.length, fehler.join(' | '));
    await k.close();
    ({ k, s, fehler } = await oeffne('b2', breite, 'arena'));
    m = await miss(s);
    pruefe(`${wo}: Arena zeigt genau einen Vorschlag`, m.vorschlaege === 1, String(m.vorschlaege));
    pruefe(`${wo} Arena: keine Seitenfehler`, !fehler.length, fehler.join(' | '));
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
