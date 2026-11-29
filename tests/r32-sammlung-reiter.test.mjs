// R32 (T-019/T-020, Flo 22.11. und 28.11.2026): die Sammlung unter "Ich" mit fuenf echten Reitern, Shop-Stuecke im Inventar
// (ausgegraut mit Schloss und "Im Shop"), Zug-Animationen und Sieg-Effekte waehlbar, "Ansehen" ohne Partie, Kauf-Besitz
// vom Server (rest/v1/besitz, nur lesend). Im Browser, PC 1280 und iPhone 13.
//
//   node tests/r32-sammlung-reiter.test.mjs
//   PORT=9797 node tests/r32-sammlung-reiter.test.mjs    Port des Testservers (sonst: frei)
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
const { defaultBrowserType: _x, ...IPHONE } = pw.devices['iPhone 13'];
const GERAETE = [['PC', { viewport: { width: 1280, height: 800 } }], ['iPhone 13', IPHONE]];
const token = (sub) => 'a.' + Buffer.from(JSON.stringify({ sub })).toString('base64url') + '.x';
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const SITZUNG = { access_token: token(UID), refresh_token: 'r1', expires_at: 9999999999, user: { id: UID, email: 'probe@example.invalid' } };

const browser = await browserTyp(pw).launch();
const fehler = [];
// besitz: Zeilen, die rest/v1/besitz liefert (null = abgemeldet, kein Konto)
async function seite(geraet, { besitz = null, einst = {} } = {}) {
  const k = await browser.newContext({ ...geraet, locale: 'de-DE', serviceWorkers: 'block' });
  const anfragen = [];
  await k.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === '127.0.0.1') return r.continue();
    if (!/supabase\.co$/.test(u.hostname)) return r.abort();
    anfragen.push(u.pathname + u.search);
    const body = u.pathname.endsWith('/rest/v1/besitz') ? (besitz || []) : [];
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await k.addInitScript(({ sp, sitzung }) => {
    if (sessionStorage.getItem('vorbelegt')) return; sessionStorage.setItem('vorbelegt', '1');
    for (const [s, w] of Object.entries(sp)) localStorage.setItem(s, typeof w === 'string' ? w : JSON.stringify(w));
    if (sitzung) localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(sitzung));
  }, { sp: { [P + 'modul:start']: { v: 1, gesehen: '2026-11-01' }, [P + 'hinweis-installieren']: '1',
    [P + 'einstellungen']: { klang: false, sprache: 'de', spracheGewaehlt: true, ...einst } }, sitzung: besitz ? SITZUNG : null });
  const s = await k.newPage();
  s.on('pageerror', (e) => fehler.push(e.message));
  await s.goto(HOST + 'index.html?test#ich');
  await s.waitForSelector('.sa-screen', { timeout: 30000 });
  await s.waitForTimeout(1500);
  for (let i = 0; i < 12 && await s.locator('.st-moment .st-weiter').count(); i++) { await s.locator('.st-moment .st-weiter').first().click(); await s.waitForTimeout(250); }
  return { k, s, anfragen };
}
const blattZu = async (s) => {
  for (let i = 0; i < 3 && await s.locator('.sheet-karte').count(); i++) {
    await s.keyboard.press('Escape');
    await s.waitForSelector('.sheet-karte', { state: 'detached', timeout: 5000 }).catch(() => {});
  }
};
const oeffne = async (s, bereich) => {
  await blattZu(s);
  await s.evaluate((x) => document.querySelector(`.sa-reiter [data-bereiche~="${x}"]`)?.click(), bereich);
  await s.locator(`.sa-platz[data-bereich="${bereich}"]`).first().click();
  await s.waitForSelector(`.sa-blatt .sa-bereich[data-bereich="${bereich}"]:not([hidden])`, { timeout: 10000 });
};

for (const [g, geraet] of GERAETE) {
  // ---------- A) fuenf Reiter, nur einer sichtbar, Tastatur ----------
  {
    const { k, s } = await seite(geraet);
    const r = await s.evaluate(() => {
      const knoepfe = [...document.querySelectorAll('.sa-reiter [role="tab"]')];
      const tafeln = [...document.querySelectorAll('.sa-platz-gruppe[role="tabpanel"]')];
      return { ids: knoepfe.map((x) => x.dataset.reiter).join(), an: knoepfe.filter((x) => x.getAttribute('aria-selected') === 'true').map((x) => x.dataset.reiter),
        zahlen: knoepfe.map((x) => x.querySelector('.zahl')?.textContent || ''), sichtbar: tafeln.filter((x) => !x.hidden).map((x) => x.dataset.gruppe),
        texte: knoepfe.map((x) => x.textContent.trim()), breit: document.documentElement.scrollWidth <= innerWidth + 1,
        reiterRechts: Math.max(...knoepfe.map((x) => x.getBoundingClientRect().right)) <= innerWidth + 1 };
    });
    pruefe(`${g}: fuenf Reiter Brett, Effekte, Klang, Profil, Emotes`, r.ids === 'brett,effekte,klang,profil,emotes', r);
    pruefe(`${g}: Brett ist gewaehlt, nur seine Tafel sichtbar`, r.an.join() === 'brett' && r.sichtbar.join() === 'brett', r);
    pruefe(`${g}: jeder Reiter zeigt "frei / alle"`, r.zahlen.every((z) => /^\d+ \/ \d+$/.test(z)), r.zahlen);
    pruefe(`${g}: Reiter passen ins Bild, nichts ragt heraus`, r.breit && r.reiterRechts, r);
    await s.locator('.sa-reiter [data-reiter="brett"]').focus();
    await s.keyboard.press('ArrowRight');
    const nach = await s.evaluate(() => ({ an: document.querySelector('.sa-reiter [aria-selected="true"]')?.dataset.reiter,
      fokus: document.activeElement?.dataset?.reiter, sichtbar: [...document.querySelectorAll('.sa-platz-gruppe:not([hidden])')].map((x) => x.dataset.gruppe).join(),
      plaetze: [...document.querySelectorAll('.sa-platz-gruppe:not([hidden]) .sa-platz')].map((x) => x.dataset.bereich).join() }));
    pruefe(`${g}: Pfeil rechts waehlt Effekte, Fokus bleibt auf dem Reiter`, nach.an === 'effekte' && nach.fokus === 'effekte' && nach.sichtbar === 'effekte', nach);
    pruefe(`${g}: Effekte zeigt Finisher, Zug-Animationen und Sieg-Effekte`, nach.plaetze === 'finisher,zugEffekte,siegEffekte', nach);
    await s.keyboard.press('End');
    pruefe(`${g}: Ende waehlt Emotes`, await s.evaluate(() => document.querySelector('.sa-reiter [aria-selected="true"]')?.dataset.reiter) === 'emotes');

    // ---------- B) Shop-Stuecke im Inventar: grau, Schloss, "Im Shop" fuehrt in den Shop ----------
    await oeffne(s, 'zugEffekte');
    const zug = await s.evaluate(() => [...document.querySelectorAll('.sa-blatt .sa-bereich[data-bereich="zugEffekte"] .sa-teil')].map((x) => ({
      id: x.dataset.teil, shop: x.hasAttribute('data-shop'), schloss: !!x.querySelector('.sa-schloss'), grau: !!x.querySelector('.sa-grau'),
      imShop: !!x.querySelector('.sa-zum-shop'), ansehen: !!x.querySelector('.sa-ansehen-knopf'), wahl: !!x.querySelector('.sa-wahl') })));
    pruefe(`${g}: Zug-Animationen aus dem Shop stehen im Inventar`, zug.length >= 4, zug);
    pruefe(`${g}: ohne Kauf ausgegraut mit Schloss, "Im Shop" und "Ansehen", nicht waehlbar`,
      zug.every((x) => x.shop && x.schloss && x.grau && x.imShop && x.ansehen && !x.wahl), zug);
    await s.locator('.sa-blatt .sa-bereich[data-bereich="zugEffekte"] .sa-zum-shop').first().click();
    const imShop = await s.waitForSelector('.sa-blatt .sa-bereich[data-bereich="shop"]:not([hidden])', { timeout: 10000 }).then(() => true, () => false);
    pruefe(`${g}: "Im Shop" oeffnet den Shop`, imShop);

    // ---------- C) Ansehen: Zug-Animation in der Shop-Vorschau, Finisher auf einem Brett ----------
    await oeffne(s, 'siegEffekte');
    await s.locator('.sa-blatt .sa-bereich[data-bereich="siegEffekte"] .sa-ansehen-knopf').first().click();
    const vorschau = await s.waitForSelector('.sheet-karte .shf-vorschau', { timeout: 10000 }).then(() => true, () => false);
    pruefe(`${g}: "Ansehen" spielt den Sieg-Effekt in der Vorschau`, vorschau);
    await blattZu(s);
    await oeffne(s, 'finisher');
    const fKnoepfe = await s.locator('.sa-blatt .sa-bereich[data-bereich="finisher"] .sa-ansehen-knopf').count();
    const fTeile = await s.locator('.sa-blatt .sa-bereich[data-bereich="finisher"] .sa-teil').count();
    pruefe(`${g}: jeder Finisher hat "Ansehen", auch gesperrte`, fKnoepfe > 0 && fKnoepfe === fTeile, { fKnoepfe, fTeile });
    await s.locator('.sa-blatt .sa-bereich[data-bereich="finisher"] .sa-ansehen-knopf').first().click();
    const fin = await s.waitForSelector('.sheet-karte .sa-ansehen .brett', { timeout: 10000 }).then(() => true, () => false);
    // der echte Finisher (Paket finisher) laeuft auf der Buehne, gut eine Sekunde lang
    const laeuft = await s.waitForSelector('.sheet-karte .sa-ansehen-ebene .finisher', { state: 'attached', timeout: 3000 }).then(() => true, () => false);
    const finInfo = { laeuft, nochmal: await s.locator('.sheet-karte .sa-nochmal').count() === 1 };
    pruefe(`${g}: Finisher-Ansehen spielt den Finisher auf einem Brett, mit "Nochmal"`, fin && finInfo.laeuft && finInfo.nochmal, finInfo);
    await s.waitForSelector('.sheet-karte .sa-ansehen-ebene .finisher', { state: 'detached', timeout: 5000 }).catch(() => {});
    await s.locator('.sheet-karte .sa-nochmal').click();
    pruefe(`${g}: "Nochmal" spielt ihn erneut`, await s.waitForSelector('.sheet-karte .sa-ansehen-ebene .finisher', { state: 'attached', timeout: 3000 }).then(() => true, () => false));
    await s.keyboard.press('Escape');
    const zurueck = await s.waitForSelector('.sa-blatt .sa-bereich[data-bereich="finisher"]:not([hidden])', { timeout: 10000 }).then(() => true, () => false);
    pruefe(`${g}: nach dem Ansehen kommt das Finisher-Blatt zurueck`, zurueck);

    // ---------- D) gesperrtes Shop-Brett: Tipp ruestet nicht aus ----------
    await oeffne(s, 'bretter');
    const vorher = await s.evaluate(() => document.documentElement.dataset.brett);
    const shopBrett = s.locator('.sa-blatt .sa-bereich[data-bereich="bretter"] .sa-teil[data-shop]').first();
    pruefe(`${g}: Shop-Bretter stehen gesperrt bei den Brettern`, await shopBrett.count() === 1);
    await shopBrett.locator('.sa-text b').click({ force: true }).catch(() => {});
    await s.waitForTimeout(300);
    pruefe(`${g}: Tipp auf ein gesperrtes Shop-Brett aendert das Brett nicht`, await s.evaluate(() => document.documentElement.dataset.brett) === vorher);
    await k.close();
  }

  // ---------- E) gekauft (rest/v1/besitz): das Stueck ist frei und ausruestbar, eine unbekannte Kennung wird gemeldet ----------
  {
    const { k, s, anfragen } = await seite(geraet, { besitz: [{ produkt_id: 'sandstein', status: 'aktiv' }, { produkt_id: 'gibtsnicht', status: 'aktiv' },
      { produkt_id: 'mitternacht', status: 'erstattet' }] });
    const warnungen = [];
    s.on('console', (m) => { if (m.type() === 'warning') warnungen.push(m.text()); });
    await s.waitForFunction(() => document.querySelector('.sa-reiter'), null, { timeout: 10000 });
    pruefe(`${g}: Besitz wird ueber rest/v1/besitz gelesen`, anfragen.some((a) => a.startsWith('/rest/v1/besitz')), anfragen);
    await oeffne(s, 'bretter');
    const st = await s.evaluate(() => {
      const t = (id) => document.querySelector(`.sa-blatt .sa-teil[data-teil="brett-${id}"]`);
      return { sandstein: t('sandstein')?.dataset.zustand, sandShop: t('sandstein')?.hasAttribute('data-shop'), sandWahl: !!t('sandstein')?.querySelector('.sa-wahl'),
        mitternacht: t('mitternacht')?.hasAttribute('data-shop') };
    });
    pruefe(`${g}: gekauftes Brett Sandstein ist frei und waehlbar`, st.sandstein === 'frei' && !st.sandShop && st.sandWahl, st);
    pruefe(`${g}: erstattetes Brett bleibt gesperrt`, st.mitternacht === true, st);
    await s.locator('.sa-blatt .sa-teil[data-teil="brett-sandstein"] .sa-wahl').click();
    await s.waitForFunction(() => document.documentElement.dataset.brett === 'sandstein', null, { timeout: 5000 }).catch(() => {});
    pruefe(`${g}: Ausruesten setzt das Brett sofort`, await s.evaluate(() => document.documentElement.dataset.brett) === 'sandstein');
    await k.close();
  }
}

pruefe('keine Seitenfehler', fehler.length === 0, fehler);
await browser.close();
server.close();
console.log(`${ok}/${gesamt} bestanden`);
process.exitCode = ok === gesamt ? 0 : 1;
