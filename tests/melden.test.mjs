// Spieler melden (js/melden.js, T-012 Teil B): Anfragen an melde_stand und melde_spieler (supabase/melden-schema.sql) mit
// abgefangenem fetch. Kern ist der Schalter: ohne eingespieltes SQL (404 / PGRST202), ohne Anmeldung oder offline liefert
// meldenBereit() null, und die App zeigt keinen Knopf. Den Server selbst prueft tests/server-melden.test.mjs (PGlite).
//   node tests/melden.test.mjs             Node-Teil und Browser (Profil-Blatt mit und ohne SQL, Supabase abgefangen)
//   node tests/melden.test.mjs --nur-node
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { browserTyp } from './browser.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setzeSpeicher } from '../js/storage.js';
import { GRUENDE, NOTIZ_MAX, meldenBereit, meldeSpieler, setzeMeldenFetch, vergissMeldenStand } from '../js/melden.js';
import { SUPABASE_URL } from '../js/konto-config.js';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, gesamt = 0;
function pruefe(name, wert, extra = '') { gesamt++; if (wert) { ok++; console.log('ok     ' + name); } else console.error('FEHLER ' + name, extra); }
const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
  key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear() { m.clear(); } };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Test' }, configurable: true });
setzeSpeicher(globalThis.localStorage);

const antworten = []; const calls = [];
setzeMeldenFetch(async (url, opt) => {
  calls.push({ url, ...opt, daten: opt?.body ? JSON.parse(opt.body) : null });
  const x = antworten.shift();
  if (x === 'offline') throw new TypeError('Failed to fetch');
  const a = x || { status: 200, body: {} };
  return { ok: a.status < 400, status: a.status, async json() { if (a.body === undefined) throw new SyntaxError('leer'); return a.body; } };
});
const PARTIE = '0f8fad5b-d9cb-469f-a165-70867728950e';

// ---------- ohne Anmeldung ----------
pruefe('ohne Anmeldung: meldenBereit null, keine Anfrage', await meldenBereit() === null && calls.length === 0);
pruefe('ohne Anmeldung: meldeSpieler abgemeldet, keine Anfrage',
  await meldeSpieler({ name: 'bert_b', grund: 'name' }) === 'abgemeldet' && calls.length === 0);

const sitzung = { access_token: 'a.' + Buffer.from(JSON.stringify({ sub: 'u1' })).toString('base64url') + '.x', refresh_token: 'r',
  expires_at: 9999999999, user: { id: 'u1', email: 'probe@example.invalid' } };
localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(sitzung));

// ---------- Schalter an: SQL da ----------
antworten.push({ status: 200, body: { max: 5, rest: 3, notiz_max: 300 } });
let s = await meldenBereit();
pruefe('mit SQL: meldenBereit liefert den Stand', s && s.max === 5 && s.rest === 3 && s.notizMax === 300, JSON.stringify(s));
pruefe('fragt melde_stand per POST mit Token', calls.at(-1)?.url === `${SUPABASE_URL}/rest/v1/rpc/melde_stand` && calls.at(-1).method === 'POST'
  && /^Bearer /.test(calls.at(-1).headers.Authorization), JSON.stringify(calls.at(-1)?.url));

// ---------- Melden ----------
antworten.push({ status: 200, body: { ok: true, rest: 2 } });
pruefe('Melden per Name: ok', await meldeSpieler({ name: ' Bert_B ', grund: 'verhalten', notiz: '  boese  ' }) === 'ok');
let d = calls.at(-1).daten;
pruefe('schickt Name, Grund, gekuerzten Text, keine Partie', d.name === 'Bert_B' && d.grund === 'verhalten' && d.notiz === 'boese' && d.partie === null,
  JSON.stringify(d));
antworten.push({ status: 200, body: { ok: true, rest: 1 } });
await meldeSpieler({ name: 'Anzeigename mit Leerzeichen', partie: PARTIE, grund: 'name', notiz: '   ' });
d = calls.at(-1).daten;
pruefe('aus der Partie: Partie geht vor, kein Name, leerer Text = null', d.partie === PARTIE && d.name === null && d.notiz === null, JSON.stringify(d));
antworten.push({ status: 200, body: { ok: true, schon: true } });
pruefe('schon gemeldet', await meldeSpieler({ name: 'bert_b', grund: 'name' }) === 'schon');
for (const [code, erwartet] of [['MELDEN_GRENZE', 'grenze'], ['MELDEN_UNBEKANNT', 'unbekannt'], ['MELDEN_SELBST', 'selbst'],
  ['MELDEN_UNGUELTIG', 'ungueltig'], ['MELDEN_ANMELDEN', 'abgemeldet'], ['MELDEN_NEU_UNBEKANNT', 'server']]) {
  antworten.push({ status: 200, body: { fehler: code } });
  pruefe(`Serverantwort ${code} -> ${erwartet}`, await meldeSpieler({ name: 'bert_b', grund: 'name' }) === erwartet);
}
antworten.push('offline');
pruefe('offline', await meldeSpieler({ name: 'bert_b', grund: 'name' }) === 'offline');
antworten.push({ status: 500, body: { message: 'x' } });
pruefe('Serverfehler 500', await meldeSpieler({ name: 'bert_b', grund: 'name' }) === 'server');
antworten.push({ status: 401, body: { message: 'JWT expired' } });
pruefe('401 abgemeldet', await meldeSpieler({ name: 'bert_b', grund: 'name' }) === 'abgemeldet');

// ---------- ungueltig ohne Serveranfrage ----------
const vorher = calls.length;
pruefe('falscher Grund: ungueltig', await meldeSpieler({ name: 'bert_b', grund: 'spam' }) === 'ungueltig');
pruefe('Text zu lang: ungueltig', await meldeSpieler({ name: 'bert_b', grund: 'name', notiz: 'x'.repeat(NOTIZ_MAX + 1) }) === 'ungueltig');
pruefe('Name ausserhalb des Formats ohne Partie: ungueltig', await meldeSpieler({ name: 'a b', grund: 'name' }) === 'ungueltig');
pruefe('kaputte Partie-Kennung ohne Namen: ungueltig', await meldeSpieler({ partie: 'x', grund: 'name' }) === 'ungueltig');
pruefe('ungueltige Eingaben fragen den Server nicht', calls.length === vorher);

// ---------- Schalter aus: SQL fehlt ----------
antworten.push({ status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.melde_stand' } });
pruefe('ohne SQL (404 PGRST202): meldenBereit null', await meldenBereit() === null);
const nach404 = calls.length;
pruefe('danach keine weitere Anfrage bis zum Neuladen', await meldenBereit() === null
  && await meldeSpieler({ name: 'bert_b', grund: 'name' }) === 'fehlt' && calls.length === nach404);
vergissMeldenStand();
antworten.push({ status: 300, body: { code: 'PGRST202' } });
pruefe('PGRST202 auch ohne 404 zaehlt als fehlt', await meldenBereit() === null);
vergissMeldenStand();
antworten.push('offline');
pruefe('offline: meldenBereit null', await meldenBereit() === null);
antworten.push({ status: 200, body: { fehler: 'MELDEN_ANMELDEN' } });
pruefe('Server sagt abgemeldet: meldenBereit null', await meldenBereit() === null);
antworten.push({ status: 200, body: { max: 'x' } });
pruefe('kaputte Antwort: meldenBereit null', await meldenBereit() === null);

// ---------- Vertrag mit dem Server und der Oberflaeche ----------
const sql = readFileSync(path.join(WURZEL, 'supabase/melden-schema.sql'), 'utf8');
pruefe('Gruende wie im Server', sql.includes(`jsonb_build_array(${GRUENDE.map((g) => `'${g}'`).join(', ')})`));
pruefe('Textgrenze wie im Server', sql.includes(`'notiz_max', ${NOTIZ_MAX}`));
const ui = readFileSync(path.join(WURZEL, 'js/ui/melden.js'), 'utf8');
const ergebnisse = ['ok', 'schon', 'grenze', 'unbekannt', 'selbst', 'ungueltig', 'abgemeldet', 'offline', 'fehlt', 'server'];
for (const sp of ['de', 'en']) {
  const block = ui.slice(ui.indexOf(`  ${sp}: {`));
  const fehlend = ergebnisse.filter((e) => !block.includes(`'ergebnis.${e}'`));
  pruefe(`jedes Ergebnis hat einen Text (${sp})`, fehlend.length === 0, fehlend.join(','));
  pruefe(`jeder Grund hat einen Text (${sp})`, GRUENDE.every((g) => block.includes(`'grund.${g}'`)));
}
// Rechtstexte (Rechtspruefung 03.12.2026: M2, M4, M5, M11, Verschweigen nicht absolut, Link je E-Mail)
for (const [sp, datei, soll, nie] of [
  ['de', 'datenschutz.html', [/Kurz gesagt:.{0,60}Du kannst Spieler melden\. Nur der Betreiber liest das\. Nach 6 Monaten ist es weg\. Du darfst widersprechen: Schreib uns einfach\./,
    /Wir nennen dem gemeldeten Spieler nicht, wer ihn gemeldet hat, außer wir sind rechtlich dazu verpflichtet\./,
    /Meldungen anderer über dich stehen dort nicht, weil sie den meldenden Spieler verraten können\. Die Angaben darin stammen von anderen Spielern\. Auf Anfrage per E-Mail geben wir dir Auskunft darüber und eine Kopie/,
    /lassen wir nur weg, soweit seine Interessen nach Prüfung des Einzelfalls überwiegen\. Dann nennen wir dir den Grund und deine Möglichkeiten, dich zu beschweren oder zu klagen\./],
  [/erfährt nicht, wer ihn gemeldet/, /ob und weshalb über dein Konto/, /weil sie verraten würden/, /Art\. 15 Abs\. 4/, /Kontaktstelle/, /Wir bestätigen den Eingang/]],
  ['en', 'datenschutz-en.html', [/In short:.{0,60}You can report players\. Only the operator reads this\. After 6 months it is gone\. You may object: just write to us\./,
    /We do not tell the reported player who reported them unless we are legally required to\./,
    /Reports by others about you are not included there because they could reveal the reporting player\. The information in them comes from other players\. On request by email we give you access to it and a copy/,
    /only where their interests prevail after examining the individual case\. In that case we tell you the reason and how you can complain or go to court\./],
  [/does not learn who reported/, /whether and why there/, /Art\. 15\(4\)/, /point of contact/i, /confirm receipt/]]]) {
  const roh = readFileSync(path.join(WURZEL, datei), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const html = roh.slice(roh.indexOf('id="melden"'), roh.indexOf('<h3', roh.indexOf('id="melden"')));
  const text = html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  for (const x of soll) pruefe(`Datenschutz ${sp}: ${x.source.slice(0, 50)}`, x.test(text));
  for (const x of nie) pruefe(`Datenschutz ${sp} ohne: ${x.source}`, !x.test(text));
  // M5: Widerspruch als eigener, hervorgehobener Absatz im Abschnitt und in Abschnitt 13
  const kasten = [...html.matchAll(/<div class="kasten">([\s\S]*?)<\/div>/g)].map((x) => x[1]);
  pruefe(`Datenschutz ${sp}: Kurzfassung oben, Widerspruch allein in einem Kasten, mit E-Mail`, kasten.length === 2 && /Kurz gesagt|In short/.test(kasten[0])
    && /<b>(Dein Widerspruchsrecht|Your right to object)/.test(kasten[1]) && kasten[1].includes('mailto:kontakt@crownmate.de') && !/Monat|month|Auskunft|access/.test(kasten[1]));
  const ab13 = roh.slice(roh.indexOf('<h2>13.'), roh.indexOf('<h2>14.'));
  pruefe(`Datenschutz ${sp}: Abschnitt 13 nennt den Widerspruch abgesetzt`, /<div class="kasten">\s*<p><b>(Dein Widerspruchsrecht|Your right to object)/.test(ab13));
}
pruefe('Melde-Blatt: Hinweis nicht absolut (de, en)', ui.includes('Wir nennen dem anderen Spieler nicht, wer gemeldet hat, außer wir sind rechtlich dazu verpflichtet.')
  && ui.includes('We do not tell the other player who reported them unless we are legally required to.') && !/erfährt nicht|does not learn/.test(ui));
pruefe('Melde-Blatt: Link je Sprache', ui.includes("rechtswidrig: 'Rechtswidrigen Inhalt melden'") && ui.includes("rechtswidrig: 'Report illegal content'"));
const profil = readFileSync(path.join(WURZEL, 'js/ui/gegner-profil.js'), 'utf8');
pruefe('Gegner-Profil ohne melden: Inhalt wie bisher (nur ort)', /let inhalt = ort;\n  if \(melden && \(melden\.name \|\| melden\.partie\)\)/.test(profil));
const online = readFileSync(path.join(WURZEL, 'js/ui/online.js'), 'utf8');
pruefe('Weltrangliste: eigene Zeile ohne Melden', online.includes('melden: z.ich ? null : { name: z.name }'));
pruefe('laufende Partie: Melden ueber die Partie-Kennung', online.includes('melden: { partie: id, name: echt ? name : \'\' }'));

// ---------------------------------------------------------------------------
// Browser: Gegner-Profil mit Melde-Wunsch, Supabase abgefangen (wie tests/freunde.test.mjs)
// ---------------------------------------------------------------------------
const require = createRequire(import.meta.url);
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const BASIS = `http://127.0.0.1:${PORT}/index.html?test`;
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
function ladePlaywright() {
  for (const k of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try { return require(k); } catch (e) { /* naechster */ } // INTENTIONAL-SLOP[F1]: Fehlschlag heisst naechster Kandidat
  }
  throw new Error('Playwright nicht gefunden');
}

// Oeffnet das Profil-Blatt (mit oder ohne melden) und liefert den Blatt-Inhalt ohne die zufaellige Kennung
async function seite(browser, { sitzung: mit = true, sql = true } = {}) {
  const k = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', timezoneId: 'Europe/Berlin' });
  const s = await k.newPage();
  const anfragen = [];
  const fehlerListe = [];
  s.on('pageerror', (e) => fehlerListe.push(e.message));
  await s.route(SUPABASE_URL + '/**', async (r) => {
    const u = r.request().url();
    anfragen.push({ url: u, body: r.request().postData() });
    if (u.includes('/rpc/melde_')) {
      if (!sql) return r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'x' }) });
      const antwort = u.includes('/rpc/melde_stand') ? { max: 5, rest: 5, notiz_max: 300 } : { ok: true, rest: 4 };
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(antwort) });
    }
    return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await s.addInitScript(({ sitzung }) => {
    try {
      if (sessionStorage.getItem('probe-start')) return;
      sessionStorage.setItem('probe-start', '1');
      localStorage.clear();
      if (sitzung) localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(sitzung));
    } catch (e) { /* egal */ }
  }, { sitzung: mit ? sitzung : null });
  await s.goto(BASIS + '#heim');
  await warte(1500);
  return { k, s, anfragen, fehlerListe };
}
const KARTE = { name: 'Bert_B', banner: null, titel: null, ki: false, kronenStufe: null, orden: [] };
async function profilHtml(s, melden) {
  return s.evaluate(async ({ karte, melden }) => {
    const m = await import('./js/ui/gegner-profil.js');
    m.zeigeGegnerProfil({ karte, melden });
    await new Promise((r) => setTimeout(r, 900));
    const el = document.querySelector('.sheet-karte.gegner-profil');
    const html = el ? el.innerHTML.replace(/ id="[^"]*"| aria-labelledby="[^"]*"/g, '') : null;
    document.querySelector('.sheet-karte.gegner-profil [data-knopf="zurueck"]')?.click();
    await new Promise((r) => setTimeout(r, 500));
    return html;
  }, { karte: KARTE, melden });
}

async function browserTeil() {
  const pw = ladePlaywright();
  const server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); await r.arrayBuffer(); if (r.ok) break; } catch (e) { /* noch nicht */ } await warte(150); }
    browser = await browserTyp(pw).launch();

    // ohne SQL: das Blatt ist Zeichen fuer Zeichen das alte
    let p = await seite(browser, { sql: false });
    const ohne = await profilHtml(p.s, null);
    const mitWunsch = await profilHtml(p.s, { name: 'Bert_B' });
    pruefe('Browser ohne SQL: Profil-Blatt mit Melde-Wunsch gleich dem ohne', !!ohne && ohne === mitWunsch.replace('<div class="melden-ort"></div>', ''),
      { ohne, mitWunsch });
    pruefe('Browser ohne SQL: kein Melde-Knopf, leerer Platz verborgen', !mitWunsch.includes('melden-knopf')
      && await p.s.evaluate(() => { const d = document.createElement('div'); d.className = 'melden-ort'; document.body.append(d);
        const h = getComputedStyle(d).display; d.remove(); return h; }) === 'none');
    pruefe('Browser ohne SQL: keine Seitenfehler', p.fehlerListe.length === 0, p.fehlerListe.join(' | '));
    await p.k.close();

    // abgemeldet: keine Anfrage, kein Knopf
    p = await seite(browser, { sitzung: false });
    const ab = await profilHtml(p.s, { name: 'Bert_B' });
    pruefe('Browser abgemeldet: kein Knopf, keine Melde-Anfrage', !ab.includes('melden-knopf') && !p.anfragen.some((a) => a.url.includes('/rpc/melde_')));
    await p.k.close();

    // mit SQL: Knopf, Blatt, Grund noetig, Meldung geht raus, Dank
    p = await seite(browser);
    await p.s.evaluate(async (karte) => {
      const m = await import('./js/ui/gegner-profil.js');
      m.zeigeGegnerProfil({ karte, melden: { name: 'Bert_B' } });
    }, KARTE);
    await p.s.waitForSelector('.gegner-profil .melden-knopf', { timeout: 5000 }).catch(() => {});
    pruefe('Browser mit SQL: Knopf „Spieler melden“ im Profil', (await p.s.locator('.gegner-profil .melden-knopf').innerText().catch(() => '')) === 'Spieler melden');
    const ziel = await p.s.locator('.gegner-profil .melden-knopf').boundingBox().catch(() => null);
    pruefe('Browser mit SQL: Knopf mindestens 44 px hoch', !!ziel && ziel.height >= 44, ziel);
    await p.s.locator('.gegner-profil .melden-knopf').click();
    await p.s.waitForSelector('.melden-blatt .melden-gruende', { timeout: 5000 }).catch(() => {});
    const senden = p.s.locator('.melden-blatt [data-knopf="melden"]');
    pruefe('Browser: Melde-Blatt mit Titel und drei Gruenden', (await p.s.locator('.melden-blatt h3').innerText()) === 'Bert_B melden'
      && await p.s.locator('.melden-blatt input[type="radio"]').count() === 3);
    const mail = p.s.locator('.melden-blatt a.melden-mail');
    const mb = await mail.boundingBox().catch(() => null);
    pruefe('Browser: Link „Rechtswidrigen Inhalt melden“ nur per E-Mail, 44 px, Adresse sichtbar', await mail.count() === 1 && (await mail.innerText()) === 'Rechtswidrigen Inhalt melden (kontakt@crownmate.de)'
      && (await mail.getAttribute('href')) === 'mailto:kontakt@crownmate.de' && !!mb && mb.height >= 44 && mb.x >= 0 && mb.x + mb.width <= 390, mb);
    pruefe('Browser: „Melden“ erst mit Grund', await senden.isDisabled());
    await p.s.locator('.melden-blatt .melden-grund').nth(1).click();
    await p.s.locator('.melden-blatt textarea').fill('  Hat mich beleidigt  ');
    pruefe('Browser: mit Grund ist „Melden“ frei', await senden.isEnabled());
    await senden.click();
    await p.s.waitForFunction(() => /Danke/.test(document.querySelector('.melden-blatt')?.innerText || ''), null, { timeout: 5000 }).catch(() => {});
    const gesendet = p.anfragen.find((a) => a.url.includes('/rpc/melde_spieler'));
    const body = gesendet && JSON.parse(gesendet.body);
    pruefe('Browser: Meldung mit Name, Grund verhalten und Text', !!body && body.name === 'Bert_B' && body.grund === 'verhalten'
      && body.notiz === 'Hat mich beleidigt' && body.partie === null, body);
    pruefe('Browser: Dank angezeigt', /Danke, wir schauen es uns an\./.test(await p.s.locator('.melden-blatt').innerText().catch(() => '')));
    pruefe('Browser mit SQL: keine Seitenfehler', p.fehlerListe.length === 0, p.fehlerListe.join(' | '));
    await p.k.close();
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
}
if (!process.argv.includes('--nur-node')) {
  try { await browserTeil(); } catch (e) { pruefe('Browser-Teil lief', false, e.message); }
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
