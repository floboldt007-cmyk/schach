// Postfach-Oberflaeche (T-029, Richtung p2 Umschlag, Flo 28.11.2026): Kernprobe im Browser mit nachgestelltem Server.
// Neuer Spieler sieht den Umschlag, oeffnet ihn, holt den Sandstein-Brief ab und hat das Brett danach in der Ausruestung.
// Ohne SQL (404) bleibt alles unsichtbar und der uebrige Besitz heil.
//
//   node tests/postfach-app.test.mjs
//   BILDER=<ordner> node tests/postfach-app.test.mjs    legt dazu Bilder ab
//
// Playwright: PLAYWRIGHT_PFAD, sonst 'playwright', sonst /opt/node-tools/node_modules/playwright.
import http from 'node:http';
import path from 'node:path';
import { readFileSync, mkdirSync } from 'node:fs';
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
  console.log(`${gut ? 'ok    ' : 'FEHLER'} ${name}${!gut && d ? ' ' + d.slice(0, 500) : ''}`);
}
const typen = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const p = path.resolve(WURZEL, '.' + decodeURIComponent(new URL(req.url, 'http://test').pathname).replace(/\/$/, '/index.html'));
  if (!p.startsWith(WURZEL)) { res.writeHead(403); res.end(); return; }
  try { const b = readFileSync(p); res.writeHead(200, { 'Content-Type': typen[path.extname(p)] || 'application/octet-stream' }); res.end(b); }
  catch (e) { res.writeHead(404); res.end(); }
});
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const HOST = `http://127.0.0.1:${PORT}/`;
const P = 'schach-arena:v1:';
const { defaultBrowserType: _x, ...IPHONE } = pw.devices['iPhone 13'];
const PC = { viewport: { width: 1280, height: 800 } };
const token = (sub) => 'a.' + Buffer.from(JSON.stringify({ sub })).toString('base64url') + '.x';
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const SITZUNG = { access_token: token(UID), refresh_token: 'r1', expires_at: 9999999999, user: { id: UID, email: 'probe@example.invalid' } };
const brief = (nr, o) => ({ id: `00000000-0000-4000-8000-00000000000${nr}`, art: 'begruessung', schluessel: 'x' + nr, inhalt: {}, stueck_id: null,
  stueck_art: null, premium: false, erstellt_am: `2026-12-0${nr}T10:00:00Z`, abgeholt_am: null, ...o });
const GRUSS = brief(1, { schluessel: 'begruessung', stueck_id: 'sandstein', stueck_art: 'brett' });
const AUFSTIEG = brief(2, { art: 'aufstieg', schluessel: 'aufstieg:kronen:5', inhalt: { liga: 'kronen', stufe: 5, woche: '2026-11-23' }, stueck_art: 'banner' });
const PREMIUM = brief(3, { schluessel: 'probe-premium', premium: true, stueck_id: 'lagune', stueck_art: 'brett' });

const browser = await browserTyp(pw).launch();
const fehler = [];
// welt: der nachgestellte Server; welt.da = false: SQL fehlt (404), welt.netz = false: offline
async function seite({ geraet = PC, welt, angemeldet = true, einst = {}, hash = '#heim' } = {}) {
  const k = await browser.newContext({ ...geraet, locale: 'de-DE', serviceWorkers: 'block' });
  await k.route('**/*', (r) => {
    const q = r.request();
    const u = new URL(q.url());
    if (u.hostname === '127.0.0.1') return r.continue();
    if (!/supabase\.co$/.test(u.hostname) || welt.netz === false) return r.abort();
    const antwort = (status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.pathname.endsWith('/rest/v1/besitz')) return antwort(200, welt.besitz || []);
    if (u.pathname.endsWith('/rest/v1/postfach_briefe')) {
      welt.gelesen = (welt.gelesen || 0) + 1;
      if (welt.status) return antwort(welt.status, { message: 'kaputt' });
      return welt.da === false ? antwort(404, { code: 'PGRST205', message: 'not found' }) : antwort(200, welt.briefe);
    }
    if (u.pathname.endsWith('/rest/v1/rpc/postfach_abholen')) {
      welt.geholt = (welt.geholt || 0) + 1;
      const b = welt.briefe.find((x) => x.id === JSON.parse(q.postData() || '{}').brief);
      if (!b) return antwort(200, { ok: false, grund: 'nicht_gefunden' });
      if (b.premium) return antwort(200, { ok: false, grund: 'premium' });
      if (b.abgeholt_am) return antwort(200, { ok: false, grund: 'schon_abgeholt' });
      b.abgeholt_am = '2026-12-02T18:00:00Z';
      return antwort(200, { ok: true, brief: b.id, stueck_id: b.stueck_id, stueck_art: b.stueck_art });
    }
    return antwort(200, []);
  });
  await k.addInitScript(({ sp, sitzung }) => {
    if (sessionStorage.getItem('vorbelegt')) return; sessionStorage.setItem('vorbelegt', '1');
    for (const [s, w] of Object.entries(sp)) localStorage.setItem(s, typeof w === 'string' ? w : JSON.stringify(w));
    if (sitzung) localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(sitzung));
  }, { sp: { [P + 'modul:start']: { v: 1, gesehen: '2026-11-01' }, [P + 'hinweis-installieren']: '1',
    [P + 'einstellungen']: { klang: false, sprache: 'de', spracheGewaehlt: true, ...einst } }, sitzung: angemeldet ? SITZUNG : null });
  const s = await k.newPage();
  // WebKit meldet jede hier absichtlich abgebrochene Serveranfrage (offline, Neuladen) als Seitenfehler
  s.on('pageerror', (e) => { if (!/supabase\.co\/.* due to access control checks\.$/.test(e.message)) fehler.push(e.message); });
  await s.goto(HOST + 'index.html?test' + hash);
  await s.waitForSelector('.screen', { timeout: 30000 });
  await s.waitForTimeout(1500);
  return { k, s };
}
const eingang = (s) => s.locator('.heim-screen .pf-eingang:visible');
const merker = (s) => s.evaluate(() => JSON.parse(localStorage.getItem('schach-arena:konto:kaufbesitz') || 'null'));
const frei = (s, id) => s.evaluate(async (x) => { const a = await import('./js/ausruestung.js'); return a.frei(a.stueck(x, 'brett')); }, id);
const breit = (s) => s.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
const bild = async (s, name) => { if (process.env.BILDER) { mkdirSync(process.env.BILDER, { recursive: true }); await s.screenshot({ path: path.join(process.env.BILDER, name + '.png') }); } };
const kopie = (x) => JSON.parse(JSON.stringify(x));

// ---------- 1) Kernprobe: Umschlag sehen, oeffnen, abholen, besitzen, tragen ----------
for (const [g, geraet] of [['PC', PC], ['iPhone 13', IPHONE]]) {
  const welt = { briefe: kopie([GRUSS]), besitz: [] };
  const { k, s } = await seite({ geraet, welt });
  pruefe(`${g}: Umschlag steht im Kopf der Startseite`, await eingang(s).count() === 1);
  if (!await eingang(s).count()) { await k.close(); continue; }
  pruefe(`${g}: er zeigt die Zahl neuer Briefe`, (await eingang(s).locator('.pf-zahl').textContent()).trim() === '1');
  pruefe(`${g}: er nennt sie auch Vorleseprogrammen`, /Postfach.*1/.test(await eingang(s).getAttribute('aria-label')), await eingang(s).getAttribute('aria-label'));
  pruefe(`${g}: Sandstein gehoert dem Spieler vorher nicht`, await frei(s, 'sandstein') === false);
  await bild(s, `${g}-start`);
  await eingang(s).click();
  await s.waitForSelector('.postfach-screen .pf-buehne', { timeout: 8000 });
  pruefe(`${g}: der Brief nennt Sandstein`, /Sandstein/.test(await s.locator('.pf-buehne').innerText()));
  await s.locator('.pf-abholen').click();
  await s.waitForSelector('.pf-tragen', { timeout: 8000 });
  await s.waitForFunction(() => JSON.parse(localStorage.getItem('schach-arena:konto:kaufbesitz') || '{"ids":[]}').ids.includes('sandstein'), null, { timeout: 8000 }).catch(() => {});
  pruefe(`${g}: danach gehoert ihm Sandstein`, await frei(s, 'sandstein') === true, await merker(s));
  pruefe(`${g}: genau einmal abgeholt`, welt.geholt === 1, welt.geholt);
  pruefe(`${g}: nichts ragt heraus`, (([a, b]) => a <= b + 1)(await breit(s)), await breit(s));
  await s.locator('.pf-tragen').click();
  pruefe(`${g}: "Jetzt tragen" setzt das Brett`, await s.evaluate(() => JSON.parse(localStorage.getItem('schach-arena:v1:einstellungen')).brett) === 'sandstein');
  await s.evaluate(() => { location.hash = '#heim'; });
  await s.waitForSelector('.heim-screen', { timeout: 8000 });
  pruefe(`${g}: danach keine Zahl mehr am Umschlag`, await eingang(s).count() === 1 && await eingang(s).locator('.pf-zahl:visible').count() === 0);
  await s.evaluate(() => { location.hash = '#ich'; });
  await s.waitForSelector('.sa-screen .pf-zeile', { timeout: 8000 });
  await s.locator('.pf-zeile').click();
  await s.waitForSelector('.postfach-screen', { timeout: 8000 });
  pruefe(`${g}: auch die Zeile unter Ich oeffnet das Postfach`, true);
  await k.close();
}

// ---------- 2) Ohne SQL (404): alles unsichtbar, uebriger Besitz heil ----------
{
  const welt = { da: false, besitz: [{ produkt_id: 'lagune', status: 'aktiv', erworben_am: '2026-11-30T10:00:00Z' }] };
  const { k, s } = await seite({ welt });
  pruefe('404: kein Umschlag', await s.locator('.pf-eingang:visible').count() === 0);
  pruefe('404: gekauftes Brett bleibt', await frei(s, 'lagune') === true, await merker(s));
  await s.evaluate(() => { location.hash = '#ich'; });
  await s.waitForSelector('.sa-screen', { timeout: 8000 });
  await s.waitForTimeout(600);
  pruefe('404: keine Zeile unter Ich', await s.locator('.pf-zeile:visible').count() === 0);
  await s.evaluate(() => { location.hash = '#postfach'; });
  await s.waitForTimeout(1500);
  pruefe('404: direkter Aufruf zeigt keine Briefe und keinen Abholen-Knopf', await s.locator('.pf-abholen').count() === 0 && await s.locator('.pf-buehne').count() === 0);
  await k.close();
}
// Serverfehler (500): der bekannte Besitz wird nicht ueberschrieben
{
  const welt = { briefe: kopie([GRUSS]), besitz: [{ produkt_id: 'lagune', status: 'aktiv' }] };
  const { k, s } = await seite({ welt });
  welt.status = 500; welt.besitz = [];
  await s.reload(); await s.waitForSelector('.screen'); await s.waitForTimeout(1500);
  pruefe('500 im Postfach: der gemerkte Besitz bleibt', await frei(s, 'lagune') === true, await merker(s));
  await k.close();
}

// ---------- 3) Abgemeldet ----------
{
  const welt = { briefe: kopie([GRUSS]) };
  const { k, s } = await seite({ welt, angemeldet: false });
  pruefe('abgemeldet: kein Umschlag, keine Anfrage', await s.locator('.pf-eingang:visible').count() === 0 && !welt.gelesen, welt.gelesen);
  await k.close();
}

// ---------- 3b) Premium aktiv: eigener Brief nur zum Lesen, Premium-Geschenk abholbar ----------
{
  const welt = { briefe: kopie([PREMIUM]) };
  const { k, s } = await seite({ welt });
  await s.evaluate((uid) => localStorage.setItem('schach-arena:abo:stand', JSON.stringify({ uid, premium: true, gueltigBis: Date.now() + 9e8, geprueftAm: Date.now() })), UID);
  await s.reload();
  await s.waitForSelector('.pf-eingang:visible', { timeout: 8000 });
  await eingang(s).click();
  await s.waitForSelector('.pf-stapel button[data-art="abo"]', { timeout: 8000 });
  pruefe('mit Premium ist das Premium-Geschenk abholbar', await s.locator('.pf-abholen').count() === 1);
  await s.locator('.pf-stapel button[data-art="abo"]').click();
  pruefe('Abo-Brief: nur lesend', await s.locator('.pf-abholen, .pf-tragen').count() === 0 && /Premium ist aktiv/.test(await s.locator('.pf-buehne').innerText()));
  pruefe('Abo-Brief liegt nicht im Speicher', !(await s.evaluate(() => localStorage.getItem('schach-arena:konto:postfach'))).includes('"abo"'));
  await k.close();
}

// ---------- 4) Alle Briefarten, Stapel, Kauf nur lesend, Premium verschlossen ohne Druck ----------
{
  const welt = { briefe: kopie([PREMIUM, AUFSTIEG, GRUSS]), besitz: [{ produkt_id: 'brett-mitternacht', status: 'aktiv', erworben_am: '2026-11-20T10:00:00Z' },
    { produkt_id: 'lagune', status: 'erstattet', erworben_am: '2026-11-21T10:00:00Z' }] };
  const { k, s } = await seite({ welt });
  pruefe('Zahl zaehlt nur abholbare Briefe (2 von 4)', (await eingang(s).locator('.pf-zahl').textContent()).trim() === '2');
  await eingang(s).click();
  await s.waitForSelector('.pf-stapel button', { timeout: 8000 });
  const arten = await s.evaluate(() => [...document.querySelectorAll('.pf-stapel button')].map((b) => b.dataset.art));
  const namen = await s.evaluate(() => [...document.querySelectorAll('.pf-stapel button')].map((b) => [b.innerText.replace(/\s+/g, ' ').trim(), b.getAttribute('aria-label')]));
  pruefe('jeder Umschlag hat sichtbaren Namen und Vorlesenamen, "neu" steht als Wort da', namen.every(([a, l]) => a && l.startsWith(a.replace(/ neu$/, ''))) && namen.filter(([a]) => / neu$/.test(a)).length === 2, namen);
  pruefe('vier Umschlaege, erstattete Kaeufe fehlen', arten.slice().sort().join() === 'aufstieg,begruessung,kauf,premium', arten);
  const waehle = async (a) => { await s.locator(`.pf-stapel button[data-art="${a}"]`).click(); await s.waitForTimeout(150); return s.locator('.pf-buehne').innerText(); };
  const kauf = await waehle('kauf');
  pruefe('Kauf: nur lesend, mit Namen', /Mitternacht/.test(kauf) && await s.locator('.pf-abholen').count() === 0, kauf);
  const pr = await waehle('premium');
  pruefe('Premium: verschlossen, kein Abholen, kein Preis, keine Uhr', await s.locator('.pf-abholen').count() === 0 && /Premium/.test(pr) && !/€|Euro|Tage|Stunden|nur noch|jetzt kaufen/i.test(pr), pr);
  const auf = await waehle('aufstieg');
  pruefe('Aufstieg: nennt die Stufe, schenkt kein Brett', /Aufstieg/.test(auf) && /Banner/.test(auf), auf);
  await s.locator('.pf-abholen').click();
  await s.waitForSelector('.pf-abholen', { state: 'detached', timeout: 8000 });
  pruefe('Aufstieg abgelegt, kein "Jetzt tragen"', await s.locator('.pf-tragen').count() === 0 && welt.briefe[1].abgeholt_am !== null);
  const nachAuf = await s.evaluate(() => document.activeElement?.closest('.postfach-screen') !== null);
  pruefe('Fokus bleibt im Postfach', nachAuf);
  const klein = await s.evaluate(() => [...document.querySelectorAll('.postfach-screen button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < 44 || r.height < 44); }).map((b) => b.className));
  pruefe('jeder Knopf mindestens 44 px', klein.length === 0, klein);
  await k.close();
}

// ---------- 5) Anderes Geraet war schneller; Netz weg beim Abholen; offline lesen ----------
{
  const welt = { briefe: kopie([GRUSS]), besitz: [] };
  const { k, s } = await seite({ welt });
  await eingang(s).click();
  await s.waitForSelector('.pf-abholen', { timeout: 8000 });
  welt.netz = false;
  await s.locator('.pf-abholen').click();
  await s.waitForTimeout(700);
  pruefe('Netz weg: Brief bleibt abholbar, klare Meldung', await s.locator('.pf-abholen').count() === 1 && /Verbindung/.test(await s.locator('.pf-hinweis').innerText()) && !welt.geholt);
  welt.netz = true;
  welt.briefe[0].abgeholt_am = '2026-12-02T17:00:00Z';
  await s.locator('.pf-abholen').click();
  await s.waitForSelector('.pf-tragen', { timeout: 8000 });
  pruefe('schon auf anderem Geraet abgeholt: das Brett kommt trotzdem an', await frei(s, 'sandstein') === true, await merker(s));
  welt.netz = false;
  await s.reload(); await s.waitForSelector('.screen'); await s.waitForTimeout(1200);
  pruefe('offline: gemerkte Briefe bleiben lesbar', await s.locator('.pf-buehne').count() === 1 && /Sandstein/.test(await s.locator('.pf-buehne').innerText()));
  await k.close();
}
// Doppeltipp holt nur einmal
{
  const welt = { briefe: kopie([GRUSS]), besitz: [] };
  const { k, s } = await seite({ welt });
  await eingang(s).click();
  await s.waitForSelector('.pf-abholen', { timeout: 8000 });
  await s.evaluate(() => { const b = document.querySelector('.pf-abholen'); b.click(); b.click(); });
  await s.waitForSelector('.pf-tragen', { timeout: 8000 });
  pruefe('Doppeltipp: eine Anfrage', welt.geholt === 1, welt.geholt);
  await k.close();
}
// Server hat abgeholt, aber der Besitz kam nie an: beim Oeffnen holt die App ihn nach
{
  const welt = { briefe: kopie([{ ...GRUSS, abgeholt_am: '2026-12-02T17:00:00Z' }]), besitz: [] };
  const { k, s } = await seite({ welt, hash: '#postfach' });
  await s.waitForSelector('.pf-tragen', { timeout: 8000 });
  pruefe('abgeholtes Geschenk vom anderen Geraet ist beim Oeffnen da', await frei(s, 'sandstein') === true);
  await k.close();
}

// ---------- 6) leer, 320 px, englisch ----------
{
  const { k, s } = await seite({ welt: { briefe: [], besitz: [] }, geraet: { viewport: { width: 320, height: 568 } } });
  pruefe('320 px: Umschlag ohne Zahl, Kopf passt', await eingang(s).count() === 1 && (([a, b]) => a <= b + 1)(await breit(s)) && await eingang(s).evaluate((e) => e.getBoundingClientRect().right <= innerWidth), await breit(s));
  await eingang(s).click();
  await s.waitForSelector('.pf-leer', { timeout: 8000 });
  pruefe('leeres Postfach sagt das', /keine Briefe|leer/i.test(await s.locator('.pf-leer').innerText()));
  await k.close();
}
{
  const { k, s } = await seite({ welt: { briefe: kopie([GRUSS, AUFSTIEG, PREMIUM]), besitz: [] }, geraet: { viewport: { width: 320, height: 568 } }, einst: { sprache: 'en' }, hash: '#postfach' });
  await s.waitForSelector('.pf-buehne', { timeout: 8000 });
  const text = await s.locator('.postfach-screen').innerText();
  pruefe('320 px englisch: nichts ragt heraus, keine deutschen Reste', (([a, b]) => a <= b + 1)(await breit(s)) && !/Brief|Abholen|Postfach|p-postfach/.test(text) && /Mailbox/.test(text), text);
  await k.close();
}

// ---------- 7) Nachbesserungen Kaltreview (E7) ----------
// W1: laeuft noch eine Ladung des alten Kontos, bekommt das neue Konto seine eigene; W2: aeltere Besitz-Antwort; W4: unbekannter Kauf
{
  const welt = { briefe: kopie([GRUSS]), besitz: [{ produkt_id: 'gibt-es-nicht', status: 'aktiv' }, { produkt_id: 'lagune', status: 'aktiv' }] };
  const { k, s } = await seite({ welt });
  const e = await s.evaluate(async (zweitSitzung) => {
    const p = await import('./js/postfach.js'), a = await import('./js/ausruestung.js');
    const json = (d) => ({ ok: true, status: 200, json: async () => d });
    const briefe = JSON.parse(localStorage.getItem(p.POSTFACH_SCHLUESSEL)).briefe.map((b) => b.stueckId);
    const lager = [];
    a.setzeBesitzFetch((u) => (/postfach_briefe/.test(u) ? Promise.resolve(json([])) : new Promise((r) => lager.push(r))));
    const bis = async (n) => { while (lager.length < n) await new Promise((r) => setTimeout(r, 10)); };
    const alt = a.ladeBesitz(); await bis(1);
    const neu = a.ladeBesitz(); await bis(2);
    lager[1]({ ok: false, status: 500, json: async () => ({}) }); await neu;
    lager[0](json([{ produkt_id: 'lagune', status: 'aktiv' }, { produkt_id: 'sandstein', status: 'aktiv' }])); await alt;
    const nachAusfall = a.besitzt('sandstein');
    const alt2 = a.ladeBesitz(); await bis(3);
    const neu2 = a.ladeBesitz(); await bis(4);
    lager[3](json([{ produkt_id: 'lagune', status: 'aktiv' }])); await neu2;
    lager[2](json([{ produkt_id: 'sandstein', status: 'aktiv' }])); await alt2;
    const nachNeuerer = [a.besitzt('lagune'), a.besitzt('sandstein')];
    a.setzeBesitzFetch(null);
    let n = 0; const tor = [];
    p.setzePostfachFetch((u) => { if (!/postfach_briefe/.test(u)) return Promise.resolve(json([])); n++; return new Promise((r) => tor.push(() => r(json([])))); });
    const l1 = p.ladePostfach(); while (n < 1) await new Promise((r) => setTimeout(r, 10));
    const gleich = p.ladePostfach() === l1;
    localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(zweitSitzung));
    const l2 = p.ladePostfach(); await new Promise((r) => setTimeout(r, 300));
    const anfragen = n; tor.forEach((f) => f()); await Promise.all([l1, l2]);
    const konto = JSON.parse(localStorage.getItem(p.POSTFACH_SCHLUESSEL)).konto;
    p.setzePostfachFetch(null);
    return { briefe, nachAusfall, nachNeuerer, gleich, anfragen, konto };
  }, { ...SITZUNG, access_token: token(UID.replace(/^0/, '1')), user: { id: UID.replace(/^0/, '1') } });
  pruefe('unbekannter Kauf wird kein Brief, bekannter schon', e.briefe.includes('lagune') && !e.briefe.includes('gibt-es-nicht'), e.briefe);
  pruefe('Besitz: faellt die neuere Ladung aus, gilt die aeltere', e.nachAusfall === true, e);
  pruefe('Besitz: hat die neuere geschrieben, gilt die aeltere nicht mehr', e.nachNeuerer.join() === 'true,false', e.nachNeuerer);
  pruefe('Kontowechsel: das neue Konto laedt selbst', e.gleich && e.anfragen === 2 && e.konto === UID.replace(/^0/, '1'), e);
  await k.close();
}
{
  const welt = { status: 500, briefe: kopie([GRUSS]), besitz: [] };
  const { k, s } = await seite({ welt });
  const vorher = welt.gelesen; welt.status = 0;
  await s.evaluate(() => { location.hash = '#ich'; });
  await s.waitForTimeout(800);
  pruefe('nach einem Fehler wird beim naechsten Seitenwechsel neu gefragt', welt.gelesen > vorher, [vorher, welt.gelesen]);
  const jetzt = welt.gelesen;
  await s.evaluate(() => { location.hash = '#heim'; });
  await s.waitForTimeout(800);
  pruefe('nach Erfolg hoechstens eine Anfrage je Minute', await eingang(s).count() === 1 && welt.gelesen - jetzt <= 1, [jetzt, welt.gelesen]);
  await k.close();
}
for (const sprache of ['de', 'en']) for (const [width, height] of [[320, 568], [320, 800], [375, 667], [390, 800], [1280, 800]]) {
  const welt = { briefe: kopie([GRUSS, AUFSTIEG, PREMIUM]), besitz: [] };
  const { k, s } = await seite({ welt, geraet: { viewport: { width, height } }, einst: { sprache }, hash: '#postfach' });
  await s.waitForSelector('.pf-stapel button', { timeout: 8000 });
  await s.locator('.pf-stapel button[data-art="begruessung"]').click();
  await s.evaluate(() => document.fonts.ready);
  const lage = () => s.evaluate(() => { const r = document.querySelector('.pf-rumpf'); const leiste = document.querySelector('.reiter-leiste, .reiterleiste, nav.reiter-nav');
    return { stapel: Math.round(document.querySelector('.pf-stapel').getBoundingClientRect().top + r.scrollTop), zuHoch: r.scrollHeight - r.clientHeight,
      unten: Math.round(Math.max(...[...document.querySelectorAll('.pf-kurz')].map((x) => x.getBoundingClientRect().bottom))), eng: [...document.querySelectorAll('.pf-kurz')].filter((x) => x.scrollWidth > x.clientWidth + 1).length }; });
  const a = await lage();
  await s.locator('.pf-abholen').click();
  await s.waitForFunction(() => document.querySelector('.pf-hinweis').textContent, null, { timeout: 8000 });
  await s.waitForTimeout(700);
  const b = await lage();
  pruefe(`${sprache} ${width}x${height}: Meldung nach dem Abholen verschiebt nichts`, a.stapel === b.stapel, [a, b]);
  if (height >= 800) pruefe(`${sprache} ${width}x${height}: Beschriftung im Stapel ohne Scrollen ganz zu sehen`, a.zuHoch <= 0 && b.zuHoch <= 0 && !a.eng, [a, b]);
  pruefe(`${sprache} ${width}x${height}: Meldung passt in ihren Platz`, await s.evaluate(() => { const h = document.querySelector('.pf-hinweis'); return h.scrollHeight <= h.clientHeight + 1; }));
  await bild(s, `e7-${sprache}-${width}x${height}`);
  await k.close();
}
// "schon abgeholt" behauptet kein anderes Geraet (dasselbe Geraet mit verlorener Antwort sieht genauso aus)
{
  const welt = { briefe: kopie([GRUSS]), besitz: [] };
  const { k, s } = await seite({ welt, hash: '#postfach' });
  await s.waitForSelector('.pf-abholen', { timeout: 8000 });
  welt.briefe[0].abgeholt_am = '2026-12-02T17:00:00Z';
  await s.locator('.pf-abholen').click();
  await s.waitForSelector('.pf-tragen', { timeout: 8000 });
  await s.waitForTimeout(300);
  const text = await s.locator('.pf-hinweis').innerText();
  pruefe('schon abgeholt: neutral', text === 'Schon abgeholt. Es gehört dir.', text);
  await k.close();
}

pruefe('keine Skriptfehler', fehler.length === 0, fehler);
await browser.close();
server.close();
console.log(`\n${ok}/${gesamt} bestanden`);
process.exitCode = ok === gesamt ? 0 : 1;
