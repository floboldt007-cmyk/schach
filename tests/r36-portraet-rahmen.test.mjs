// Flo 02.12.2026 ("Gegner-Portraet Bauer Lukas Banner, bisschen zu gross, ueberlappt im Rahmen"), alle Bots, 320/375/iPad/PC:
//   1. Partie-Kopf: die Ecken des Bildes bleiben innerhalb der Rundung des Rahmens (samt Ring von 1,5 px)
//   2. Visitenkarte eines KI-Gegners: das Schild des Banners liegt ganz ausserhalb der Karte
//   3. Gegentest: die Karte eines Menschen bleibt unveraendert (46 px)
//   node tests/r36-portraet-rahmen.test.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const BASIS = `http://127.0.0.1:${PORT}`;
let ok = 0; let fehler = 0;
function pruefe(name, wert, info = '') {
  if (wert) { ok++; console.log('ok   ' + name); } else { fehler++; console.log('FEHLER ' + name + ' ' + JSON.stringify(info)); }
}
const server = spawn(process.execPath, [path.join(WURZEL, 'tests', 'testserver.mjs'), String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASIS + '/index.html')).ok) break; } catch (e) { /* noch nicht da */ } await new Promise((r) => setTimeout(r, 100)); }
  browser = await browserTyp(require('playwright')).launch();
  for (const [name, width, height] of [['320', 320, 640], ['375', 375, 812], ['iPad', 820, 1180], ['iPad quer', 1180, 820], ['PC', 1440, 900]]) {
    const k = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
    await k.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
    const s = await k.newPage();
    await s.goto(`${BASIS}/index.html?test#arena`);
    await s.waitForFunction(() => document.documentElement.dataset.screen);
    const z = await s.evaluate(async () => {
      const [V, B, T] = await Promise.all([import('/js/ui/visitenkarte.js'), import('/js/bots.js'), import('/js/thema.js')]);
      const ort = document.createElement('div'); ort.style.cssText = 'position:fixed;inset:0;overflow:auto;z-index:999';
      document.body.append(ort);
      const eck = []; const schild = []; let ringe = 0;
      for (const bot of B.BOTS) {
        ort.innerHTML = `<div class="partie"><div class="spieler gegner"><span class="av"><img src="${T.avatarVon(bot)}" alt=""></span></div></div>`;
        const av = ort.querySelector('.av'); const img = av.firstChild; await img.decode();
        const a = av.getBoundingClientRect(); const b = img.getBoundingClientRect(); const ca = getComputedStyle(av);
        const px = (c, w) => { const r = c.borderTopLeftRadius; return r.endsWith('%') ? parseFloat(r) / 100 * w : parseFloat(r); };
        const ra = px(ca, a.width); const rb = px(getComputedStyle(img), b.width); if (ca.boxShadow.includes('inset')) ringe++;
        // aeusserster Punkt der Bildecke auf der Diagonale, gegen den Innenrand des Rings
        const w = Math.SQRT1_2; const p = (b.left - a.left) + rb * (1 - w);
        const innen = ra - Math.hypot(ra - p, ra - p) - 1.5;
        if (!(a.width > 0) || innen < 0 || b.left < a.left + 1.5 || b.right > a.right - 1.5) eck.push([bot.id, +innen.toFixed(2)]);
        for (const groesse of ['mittel', 'gross']) {
          const karte = V.visitenkarte(V.botKarte(bot), { groesse }); ort.replaceChildren(karte); karte.style.width = 'min(320px, 92vw)';
          const ban = karte.querySelector('.vk-banner'); const r = ban.getBoundingClientRect(); const cs = getComputedStyle(ban);
          const pos = cs.backgroundPositionX; const kreis = karte.querySelector('.vk-av').getBoundingClientRect();
          const hoehe = Math.max(parseFloat(/max\(([\d.]+)px/.exec(cs.backgroundSize)?.[1]), r.height);
          const f = hoehe / 300; const links = r.left + parseFloat(pos);
          // Schild im Banner: x 201 bis 399, y 86 bis 214 (werkzeuge/banner-vorrat.mjs); Bild: Kreis r 32 plus Ring 2
          const s0 = links + 201 * f; const s1 = links + 399 * f;
          if (!(s1 <= r.left) || !(links + 1200 * f > kreis.right)) schild.push([bot.id, groesse, cs.backgroundSize, pos, +s0.toFixed(1), +s1.toFixed(1), kreis.left, kreis.right]);
        }
      }
      // Gegentest: die Karte eines Menschen (ohne ki) behaelt ihre 46 px
      const mensch = [];
      for (const banner of V.MENSCHEN_BANNER) for (const groesse of ['mittel', 'gross']) {
        const karte = V.visitenkarte({ name: 'Mensch', banner }, { groesse }); ort.replaceChildren(karte);
        const m = getComputedStyle(karte.querySelector('.vk-banner')).getPropertyValue('--banner-motiv').trim();
        if (m !== '46px' || 'ki' in karte.dataset) mensch.push([banner, groesse, m]);
      }
      return { n: B.BOTS.length, ringe, eck, schild, mensch, menschen: V.MENSCHEN_BANNER.length };
    });
    pruefe(`${name}: Partie-Kopf, ${z.n} Bots: Bildecken innerhalb des Rings`, z.n > 20 && z.ringe === z.n && z.eck.length === 0, z.eck.slice(0, 3));
    pruefe(`${name}: KI-Karte, ${z.n} Bots: Schild des Banners nicht zu sehen`, z.schild.length === 0, z.schild.slice(0, 2));
    pruefe(`${name}: Karte eines Menschen, ${z.menschen} Banner: Motiv bleibt bei 46 px`, z.menschen > 0 && z.mensch.length === 0, z.mensch.slice(0, 2));
    await k.close();
  }
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${fehler} Fehler`);
process.exitCode = fehler ? 1 : 0;
