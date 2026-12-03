// Tab-Falle der Blaetter (js/ui/bauteile.js sheet, C33): auch Links, Textfelder, Auswahllisten, Haken und Radios sind per Tab
// erreichbar; ausgeschaltet, unsichtbar, inert und tabindex=-1 nicht; eine Radiogruppe ist ein Halt; Schleife in beide
// Richtungen; der Fokus beim Oeffnen bleibt wie er war. Zwei Blaetter der App und ein Musterblatt, PC 1280 und iPhone 13.
//
//   node tests/r38-tabfalle.test.mjs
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
const UID = '11111111-1111-4111-8111-111111111111';
const SITZUNG = { access_token: 'a.' + Buffer.from(JSON.stringify({ sub: UID })).toString('base64url') + '.x', refresh_token: 'r', expires_at: 9999999999,
  user: { id: UID, email: 'probe@example.invalid' } };
const daten = (u) => (u.includes('/rest/v1/profile') ? [{ user_id: UID, benutzername: 'Probe' }]
  : u.includes('/rpc/freunde_rangliste') ? [{ id: UID, name: 'Probe', punkte: 1, partien: 1, ich: true }]
  : u.includes('/rpc/freunde') ? [{ id: 'c', name: 'Max', status: 'eingehend' }] : []);
const { defaultBrowserType: _x, ...IPHONE } = pw.devices['iPhone 13'];
const GERAETE = [['PC', { viewport: { width: 1280, height: 800 } }], ['iPhone 13', IPHONE]];

const IDS = `window.__wer = () => { const e = document.activeElement; if (!e || !e.closest('.sheet-karte')) return 'draussen';
  return e.id || e.dataset.knopf || (e.matches('.bl-fr-name-ein') ? 'name' : e.matches('.bl-fr-senden') ? 'senden' : e.matches('.bl-fr-link') ? 'link'
    : e.matches('.bericht-text') ? 'text' : e.dataset.aktion || (e.matches('.sheet-knoepfe button') ? 'fertig' : e.tagName)); };`;
const browser = await browserTyp(pw).launch();
const fehler = [];
async function seite(geraet, angemeldet = false) {
  const k = await browser.newContext({ ...geraet, locale: 'de-DE', serviceWorkers: 'block' });
  await k.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === '127.0.0.1') return r.continue();
    return /supabase\.co$/.test(u.hostname) ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(daten(r.request().url())) }) : r.abort();
  });
  await k.addInitScript((sp) => {
    if (sessionStorage.getItem('vorbelegt')) return; sessionStorage.setItem('vorbelegt', '1');
    for (const [s, w] of Object.entries(sp)) localStorage.setItem(s, typeof w === 'string' ? w : JSON.stringify(w));
  }, { [P + 'modul:start']: { v: 1, gesehen: '2026-11-01' }, [P + 'hinweis-installieren']: '1',
    [P + 'einstellungen']: { klang: false, sprache: 'de', spracheGewaehlt: true }, ...(angemeldet ? { 'schach-arena:konto:sitzung': SITZUNG } : {}) });
  await k.addInitScript(IDS);
  const s = await k.newPage();
  s.on('pageerror', (e) => fehler.push(e.message));
  await s.goto(HOST + 'index.html?test');
  await s.waitForFunction(() => !!window.__app, null, { timeout: 30000 });
  await s.waitForTimeout(2500);
  return { k, s };
}

// ---------- Blaetter aus der App ----------
const wer = (s) => s.evaluate(() => window.__wer());
const weiter = async (s, taste, n) => { const l = []; for (let i = 0; i < n; i++) { await s.keyboard.press(taste); l.push(await wer(s)); } return l; };
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const imBlatt = (s) => s.waitForFunction(() => !!document.activeElement?.closest('.sheet-karte'), null, { timeout: 5000 });

for (const [g, geraet] of GERAETE) {
  { // Freund hinzufuegen (Bestenliste, angemeldet): das Namensfeld
    const { k, s } = await seite(geraet, true);
    await s.evaluate(() => window.__app.gehe('bestenliste'));
    await s.locator('.bl-steuer .seg[data-wert="freunde"]').click();
    await s.locator('.bl-fr-plus').click();
    await s.waitForSelector('.bl-fr-anfragen [data-aktion]', { timeout: 10000 });
    await imBlatt(s);
    pruefe(g + ' Freunde-Blatt: Fokus beim Oeffnen auf Fertig wie bisher', await wer(s) === 'fertig', await wer(s));
    const rund = ['name', 'senden', 'link', 'annehmen', 'ablehnen', 'fertig'];
    const vor = await weiter(s, 'Tab', 7);
    pruefe(g + ' Freunde-Blatt: Tab erreicht das Namensfeld, dann rundum', gleich(vor, [...rund, 'name']), vor);
    await s.keyboard.type('lena');
    pruefe(g + ' Freunde-Blatt: das per Tab erreichte Feld nimmt Text', await s.locator('.bl-fr-name-ein').inputValue() === 'lena');
    const zur = await weiter(s, 'Shift+Tab', 6);
    pruefe(g + ' Freunde-Blatt: Shift+Tab rundum zurueck', gleich(zur, ['fertig', 'ablehnen', 'annehmen', 'link', 'senden', 'name']), zur);
    await s.keyboard.press('Escape');
    await s.waitForFunction(() => !document.querySelector('.sheet-karte'), null, { timeout: 5000 });
    await k.close();
  }
  { // Tester-Bericht: kein Feld, Reihenfolge wie bisher
    const { k, s } = await seite(geraet);
    await s.evaluate(async () => { (await import('./js/bericht.js')).zeigeBericht(window.__app); });
    await s.waitForSelector('.bericht-blatt');
    await imBlatt(s);
    pruefe(g + ' Bericht: Fokus beim Oeffnen auf Kopieren wie bisher', await wer(s) === 'kopieren', await wer(s));
    const soll = await s.evaluate(() => ['text', ...[...document.querySelectorAll('.bericht-blatt .sheet-knoepfe button')].filter((b) => !b.disabled).map((b) => b.dataset.knopf)]);
    const rueck = await weiter(s, 'Shift+Tab', soll.length);
    pruefe(g + ' Bericht: Text und freie Knoepfe, der ausgeschaltete nicht', gleich([...rueck].reverse(), [...soll.slice(1), 'text']) || gleich(rueck, ['text', ...soll.slice(1).reverse()]), { soll, rueck });
    await k.close();
  }
  { // Musterblatt mit allem, was ein Blatt haben kann (Radios und Textfeld wie im Melde-Blatt)
    const { k, s } = await seite(geraet);
    const oeffne = async (html) => {
      await s.evaluate(async (h) => {
        const { sheet } = await import('./js/ui/bauteile.js');
        const inhalt = document.createElement('div'); inhalt.innerHTML = h;
        window.__zu = sheet({ titel: 'Probe', inhalt, knoepfe: [{ text: 'Nein', name: 'nein', wert: false }, { text: 'Ja', name: 'ja', wert: true, art: 'primaer' }], abbrechen: false });
      }, html);
      await s.waitForFunction(() => window.__wer() === 'ja', null, { timeout: 5000 }).catch(() => {});
    };
    const zu = async () => { await s.keyboard.press('Escape'); await s.waitForFunction(() => !document.querySelector('.sheet-karte'), null, { timeout: 5000 }); };
    await oeffne(`<a id="link" href="#x">Link</a><a id="ohnehref">ohne</a><input id="feld"><textarea id="lang"></textarea><select id="wahl"><option>1</option></select>
      <label><input type="checkbox" id="haken">h</label><fieldset id="fs" disabled><input id="infs"><button id="kfs">x</button></fieldset>
      <input id="aus" disabled><input type="hidden" id="versteckt"><input id="minus" tabindex="-1"><button id="kminus" tabindex="-1">x</button>
      <div style="display:none"><input id="keinbild"></div><div style="visibility:hidden"><input id="unsichtbar"></div><div hidden><button id="khidden">x</button></div>
      <div inert><input id="stumm"></div><details id="det"><summary id="kopf">mehr</summary><input id="indet"></details>
      <label><input type="radio" name="grund" id="r1">1</label><label><input type="radio" name="grund" id="r2" checked>2</label><label><input type="radio" name="grund" id="r3">3</label>
      <label><input type="radio" name="zwei" id="z1">1</label><label><input type="radio" name="zwei" id="z2">2</label><span id="null" tabindex="0">t</span>`);
    pruefe(g + ' Muster: Fokus beim Oeffnen auf dem primaeren Knopf', await wer(s) === 'ja', await wer(s));
    const reihe = ['link', 'feld', 'lang', 'wahl', 'haken', 'kopf', 'r2', 'z1', 'null', 'nein', 'ja'];
    const vor = await weiter(s, 'Tab', 12);
    pruefe(g + ' Muster: jedes Feld einmal, aus/unsichtbar/-1 nie, Radiogruppe ein Halt, Schleife', gleich(vor, [...reihe, 'link']), vor);
    const zur = await weiter(s, 'Shift+Tab', 11);
    pruefe(g + ' Muster: Shift+Tab dieselbe Reihe rueckwaerts, leere Gruppe von hinten', gleich(zur, ['ja', 'nein', 'null', 'z2', 'r2', 'kopf', 'haken', 'wahl', 'lang', 'feld', 'link']), zur);
    await s.evaluate(() => document.getElementById('r2').focus());
    const pfeil = await weiter(s, 'ArrowDown', 1);
    pruefe(g + ' Muster: Pfeil waehlt in der Gruppe', gleich(pfeil, ['r3']) && await s.locator('#r3').isChecked(), pfeil);
    pruefe(g + ' Muster: von r3 weiter und zurueck auf r3', gleich([...await weiter(s, 'Tab', 1), ...await weiter(s, 'Shift+Tab', 1), ...await weiter(s, 'Shift+Tab', 1)], ['z1', 'r3', 'kopf']));
    await s.evaluate(() => { document.getElementById('r2').checked = true; document.getElementById('r1').focus(); });
    pruefe(g + ' Muster: Fokus auf ungewaehltem Radio verlaesst die Gruppe', gleich(await weiter(s, 'Tab', 1), ['z1']));
    await s.evaluate(() => { document.getElementById('det').open = true; document.getElementById('kopf').focus(); });
    pruefe(g + ' Muster: aufgeklappt ist das Feld darin dabei', gleich(await weiter(s, 'Tab', 1), ['indet']));
    await zu();
    await oeffne('<form><input type="radio" name="n" id="a1" checked></form><form><input type="radio" name="n" id="b1"><input type="radio" name="n" id="b2" checked></form><input type="radio" id="o1"><input type="radio" id="o2">');
    const gr = await weiter(s, 'Tab', 6);
    pruefe(g + ' Gruppen: gleicher Name in zwei Formularen getrennt, ohne Namen einzeln', gleich(gr, ['a1', 'b2', 'o1', 'o2', 'nein', 'ja']), gr);
    await zu();
    await k.close();
  }
}
pruefe('keine Seitenfehler', fehler.length === 0, fehler);
await browser.close(); server.close();
console.log(`${ok}/${gesamt} bestanden`);
process.exitCode = ok === gesamt ? 0 : 1;
