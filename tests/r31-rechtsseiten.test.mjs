// Rechtsseiten R31 (T-008): agb.html, agb-en.html, widerruf.html und (R33) widerruf-en.html sind Entwuerfe fuer Crownmate Premium.
//   node tests/r31-rechtsseiten.test.mjs
// Prueft ohne Browser:
//   - keine der drei Seiten und keine Datenschutzseite nennt das Abo "Trainer" (es heisst jetzt Premium),
//   - die Seiten sind als Entwurf gekennzeichnet, offene Stellen stehen sichtbar in .platz, kein Preis, keine
//     Anschrift, keine Telefonnummer, keine E-Mail-Adresse (die stehen nur im Impressum bzw. kommen spaeter),
//   - solange Platzhalter drin sind, verlinkt keine andere Datei der App auf diese Seiten (sonst saehe ein Spieler
//     halbfertige Rechtstexte),
//   - widerruf.html enthaelt beide Belehrungen (Monatsabo mit Paragraf 356 Abs. 5, Dauerlizenz mit Abs. 6 Nr. 2) und
//     das Muster-Widerrufsformular; die alte Nummerierung "Abs. 4" kommt nicht mehr vor.
// Jede Pruefung hat eine Positivkontrolle, damit ein blindes Werkzeug nicht als "nichts gefunden" durchgeht.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info) : ''));
}

const SEITEN = ['agb.html', 'agb-en.html', 'widerruf.html', 'widerruf-en.html'];
const lesbar = (d) => { try { return lies(d); } catch (e) { return ''; } };
const html = Object.fromEntries(SEITEN.map((d) => [d, lesbar(d)]));
// Sichtbarer Text ohne Tags, Skripte und Stile
const text = (s) => s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const platz = (s) => [...s.matchAll(/<span class="platz">([\s\S]*?)<\/span>/g)].map((m) => m[1].replace(/\s+/g, ' '));

// 1. Kein "Trainer" als Name des Abos, auch nicht in den Datenschutzseiten (T-069: das Abo heisst Crownmate Premium).
//    "Trainerin" (Schule, eine Person) ist ein anderes Wort und bleibt erlaubt.
const TRAINER = /\bTrainer\b/;
pruefe('Positivkontrolle: das Muster trifft "Trainer-Abo", "Crownmate Trainer" und "Trainer subscription", nicht "Trainerin"',
  TRAINER.test('7. Trainer-Abo und Stripe') && TRAINER.test('„Crownmate Trainer“') && TRAINER.test('Trainer subscription')
  && !TRAINER.test('eine Trainerin im Verein'));
pruefe('Positivkontrolle: datenschutz.html wird gelesen (enthaelt "Trainerin" und "Premium-Abo")',
  /Trainerin/.test(lies('datenschutz.html')) && /Premium-Abo/.test(lies('datenschutz.html')));
for (const d of [...SEITEN, 'datenschutz.html', 'datenschutz-en.html']) {
  const s = d in html ? html[d] : lies(d);
  pruefe(`${d}: nennt das Abo nirgends "Trainer"`, !TRAINER.test(s), (s.match(/.{0,40}\bTrainer\b.{0,40}/) || [])[0]);
}

// 2. Entwurf, Platzhalter, keine Preise und Kontaktdaten
// Postleitzahl (fuenf Ziffern) steht fuer die Anschrift; Beispielwerte unten sind erfunden.
const VERBOTEN = /@|\b\d{5}\b|\+49|\b0\d{3,4}[ /-]?\d{3,}|€|\bEUR\b|\d+[.,]\d{2}\b/;
pruefe('Positivkontrolle: das Verbots-Muster trifft "1,23 €", "12345 Musterstadt" und "info@example.invalid"',
  VERBOTEN.test('1,23 €') && VERBOTEN.test('12345 Musterstadt') && VERBOTEN.test('info@example.invalid')
  && !VERBOTEN.test('§ 356 Abs. 6 Nr. 2 BGB'));
for (const d of SEITEN) {
  const p = platz(html[d]);
  pruefe(`${d}: als Entwurf gekennzeichnet, Platzhalter sichtbar in eckigen Klammern`,
    /class="entwurf"/.test(html[d]) && p.length >= 2 && p.every((x) => /^\[[\s\S]+\]$/.test(x)), p.length);
  pruefe(`${d}: kein Preis, keine Anschrift, keine Telefonnummer, keine E-Mail-Adresse`,
    !VERBOTEN.test(text(html[d])), (text(html[d]).match(new RegExp('.{0,30}(' + VERBOTEN.source + ').{0,30}')) || [])[0]);
}
pruefe('agb.html: beide Preise als Platzhalter [PREIS inkl. MwSt]', platz(html['agb.html']).filter((x) => x === '[PREIS inkl. MwSt]').length === 2);
pruefe('agb-en.html: beide Preise als Platzhalter [PRICE incl. VAT]', platz(html['agb-en.html']).filter((x) => x === '[PRICE incl. VAT]').length === 2);
pruefe('widerruf.html: Telefonnummer nur als Platzhalter verlangt', platz(html['widerruf.html']).some((x) => /Telefonnummer/.test(x)));
pruefe('widerruf-en.html: Telefonnummer nur als Platzhalter verlangt', platz(html['widerruf-en.html']).some((x) => /telephone number/.test(x)));
{
  const h2 = (s) => (s.match(/<h2>/g) || []).length;
  pruefe('agb.html und agb-en.html: gleich viele Abschnitte und Platzhalter',
    h2(html['agb.html']) === h2(html['agb-en.html']) && platz(html['agb.html']).length === platz(html['agb-en.html']).length,
    [h2(html['agb.html']), h2(html['agb-en.html']), platz(html['agb.html']).length, platz(html['agb-en.html']).length]);
  // R33 (Rechtstexte-Check 29.11.2026): englische Widerrufsbelehrung, inhaltlich gleich wie die deutsche
  pruefe('widerruf.html und widerruf-en.html: gleich viele Abschnitte, Unterabschnitte, Kaesten und Platzhalter',
    ['<h2>', '<h3>', 'class="kasten"'].every((m) => html['widerruf.html'].split(m).length === html['widerruf-en.html'].split(m).length)
    && platz(html['widerruf.html']).length === platz(html['widerruf-en.html']).length,
    platz(html['widerruf-en.html']).length);
  pruefe('widerruf-en.html: lang="en", verweist auf die deutsche Fassung, agb-en.html auf die englische',
    /<html lang="en"/.test(html['widerruf-en.html']) && /href="widerruf\.html"/.test(html['widerruf-en.html'])
    && /href="widerruf-en\.html"/.test(html['agb-en.html']) && /href="widerruf-en\.html"/.test(html['widerruf.html']));
}

// 3. Nicht verlinkt (ausser untereinander)
function dateien(ordner, muster, aus = []) {
  for (const n of readdirSync(path.join(WURZEL, ordner))) {
    const rel = ordner === '.' ? n : ordner + '/' + n;
    if (['node_modules', '.git', 'tests', 'design', 'docs'].includes(n)) continue;
    const st = statSync(path.join(WURZEL, rel));
    if (st.isDirectory()) { if (ordner !== '.' || ['js', 'css'].includes(n)) dateien(rel, muster, aus); } else if (muster.test(n)) aus.push(rel);
  }
  return aus;
}
const app = dateien('.', /\.(html|js|css|json|webmanifest)$/).filter((d) => !SEITEN.includes(d) && d !== 'sw.js');
const VERWEIS = /\b(agb(-en)?|widerruf)\.html\b/;
pruefe('Positivkontrolle: das Verweis-Muster findet den Link agb.html -> widerruf.html', VERWEIS.test(html['agb.html']));
pruefe(`Positivkontrolle: die Suche sieht die App-Dateien (${app.length}, darunter index.html und js/app.js)`,
  app.includes('index.html') && app.includes('js/app.js') && app.length > 50);
{
  // R33 (Rechtstexte-Check 29.11.2026, Entscheidung 3d/Orchestrator): verlinkt wird nur ueber js/rechtslinks.js, und
  // das nur im echten Kaufweg. Alle anderen App-Dateien nennen die Seiten weiter nicht.
  const treffer = app.filter((d) => VERWEIS.test(lies(d)));
  pruefe('nur js/rechtslinks.js nennt agb/widerruf-Seiten (sonst saehe ein Spieler halbfertige Rechtstexte)',
    JSON.stringify(treffer) === JSON.stringify(['js/rechtslinks.js']), treffer);
  const nutzer = app.filter((d) => d.endsWith('.js') && /from '[./]+\/?rechtslinks\.js'/.test(lies(d))).sort();
  pruefe('js/rechtslinks.js nutzen nur das Abo-Blatt und die Premium-Seite',
    JSON.stringify(nutzer) === JSON.stringify(['js/pakete/abo/trainer.js', 'js/ui/premium.js']), nutzer);
  const tr = lies('js/pakete/abo/trainer.js');
  pruefe('Abo-Blatt: Links nur in kaufbar, Bestellseite und wartet',
    tr.includes(".querySelector('.trainer-recht').hidden = !['kaufbar', 'bestellen', 'wartet'].includes(zustand);"));
  const pm = lies('js/ui/premium.js');
  pruefe('Premium-Seite: Kauf-Knopf und Links schalten in einer Funktion (setzeKauf) zusammen',
    pm.includes("knopf.disabled = !an;") && pm.includes("s.querySelector('.pm-recht').hidden = !an;"));
  // Sperre: sobald die Premium-Seite einen aktiven Kauf-Knopf hat, muessen AGB und Widerruf fertig sein (keine
  // Platzhalter, kein Entwurf-Kasten). Grenze, offen benannt: das Abo-Blatt schaltet die Tabelle produkte in Supabase
  // frei (kauf_link), das sieht dieser Test nicht; dafuer gilt der Punkt in der Live-Liste vor dem ersten Verkauf.
  // Kaltreview 1e (#341): auch eine Freischaltung im JS zaehlt. Aktiv ist der Kaufweg, wenn das Markup den Knopf nicht
  // fest abschaltet, wenn setzeKauf mit etwas anderem als false gerufen wird, oder wenn pm-kaufen ausserhalb von
  // setzeKauf angefasst wird (disabled, removeAttribute, toggleAttribute) - lieber einmal zu streng als halb.
  const KNOPF_AUS = /class="knopf primaer gross pm-kaufen" disabled/;
  const ohneSetze = (q) => q.replace(/const setzeKauf = \(an\) => \{[\s\S]*?\n  \};/, '');
  const jsAktiv = (q) => [...q.matchAll(/setzeKauf\(([^)]*)\)/g)].some((m) => m[1].trim() !== 'false')
    || /disabled|removeAttribute|toggleAttribute/.test(ohneSetze(q).replace(/class="knopf primaer gross pm-kaufen" disabled aria-disabled="true"/, ''));
  const knopfAktiv = !KNOPF_AUS.test(pm) || jsAktiv(pm);
  const fertig = SEITEN.every((d) => !platz(html[d]).length && !/class="entwurf"/.test(html[d]));
  pruefe('Positivkontrolle: die Sperre erkennt einen festen und einen aktiven Kauf-Knopf und sieht die Platzhalter',
    KNOPF_AUS.test('<button type="button" class="knopf primaer gross pm-kaufen" disabled aria-disabled="true">')
    && !KNOPF_AUS.test('<button type="button" class="knopf primaer gross pm-kaufen">') && platz(html['widerruf.html']).length > 0
    && jsAktiv("x; s.querySelector('.pm-kaufen').disabled = false;") && jsAktiv('setzeKauf(true);') && jsAktiv('setzeKauf(preise.monat);')
    && !jsAktiv('setzeKauf(false);') && ohneSetze(pm) !== pm);
  // Nachpruefung 1e (#341): die Textsuche ist nur die schnelle Vorwarnung, sie laesst sich umgehen (Freischaltung in
  // setzeKauf selbst, ueber forEach, ?.(), ein neuer Knopf, ein anderes Modul). Massgeblich ist der GEMESSENE Zustand im
  // Browser: Premium-Seite mit nachgebauter Anmeldung und Preisen oeffnen, nach dem Zeichnen und nach Klicks auf die
  // Plaene messen, ob .pm-kaufen im DOM aktiv ist und ob .pm-recht sichtbar ist.
  const browser = await messePremium();
  pruefe('Browser: Premium-Seite gezeichnet, Preise aus der nachgebauten Tabelle angekommen', browser.preise === 2, browser);
  pruefe('Browser: AGB/Widerruf-Links sichtbar genau dann, wenn der Kauf-Knopf aktiv ist', browser.messungen.every((m) => m.links === m.aktiv), browser.messungen);
  const aktivImBrowser = browser.messungen.some((m) => m.aktiv);
  pruefe('Sperre: aktiver Kauf-Knopf auf der Premium-Seite nur mit fertigen Rechtstexten (keine Platzhalter, kein Entwurf)',
    !(knopfAktiv || aktivImBrowser) || fertig, { textsuche: knopfAktiv, browser: aktivImBrowser, fertig });
}

async function messePremium() {
  const req = createRequire(import.meta.url);
  let pw;
  for (const p of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try { pw = req(p); break; } catch (e) { /* naechster */ }
  }
  if (!pw) throw new Error('Playwright fehlt (die Sperre misst im Browser)');
  const { browserTyp } = await import('./browser.mjs');
  const port = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
  const basis = `http://127.0.0.1:${port}/index.html?test`;
  const server = spawn(process.execPath, ['tests/testserver.mjs', String(port), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
  const b = await browserTyp(pw).launch({ headless: true });
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(basis); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
    const k = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', locale: 'de-DE' });
    const s = await k.newPage();
    const uid = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
    const sitzung = { access_token: 'a.' + Buffer.from(JSON.stringify({ sub: uid })).toString('base64url') + '.x', refresh_token: 'r1',
      expires_at: 9999999999, user: { id: uid, email: 'probe@example.invalid' } };
    await s.route('https://usaamcqypmvgqmsbfecb.supabase.co/**', (r) => {
      const u = r.request().url();
      const body = u.includes('/rest/v1/produkte?') ? [{ id: 'premium-monat', preis_text: 'Probe Monat' }, { id: 'premium-immer', preis_text: 'Probe Immer' }]
        : u.includes('/rpc/ist_premium') ? false : [];
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await s.addInitScript((z) => { try { localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(z)); } catch (e) { /* egal */ } }, sitzung);
    await s.goto(basis + '#arena');
    await s.waitForFunction(() => window.__app && typeof window.__app.gehe === 'function', null, { timeout: 30000 });
    await s.evaluate(() => window.__app.gehe('premium'));
    await s.waitForSelector('.pm-kaufen', { timeout: 15000 });
    await s.waitForFunction(() => [...document.querySelectorAll('.pm-preis')].filter((x) => /^Probe /.test(x.textContent)).length === 2, null, { timeout: 8000 }).catch(() => {});
    const miss = () => s.evaluate(() => {
      const knopf = document.querySelector('.pm-kaufen'); const r = document.querySelector('.pm-recht');
      return { aktiv: !!knopf && !knopf.disabled, links: !!r && r.getClientRects().length > 0 };
    });
    const messungen = [];
    await s.waitForTimeout(600);
    messungen.push(await miss());
    for (const plan of await s.locator('.pm-plan').all()) { await plan.click(); await s.waitForTimeout(300); messungen.push(await miss()); }
    const preise = await s.evaluate(() => [...document.querySelectorAll('.pm-preis')].filter((x) => /^Probe /.test(x.textContent)).length);
    return { preise, messungen };
  } finally { await b.close(); server.kill(); }
}

// 4. Inhalt der Widerrufsseite
{
  const w = text(html['widerruf.html']);
  const muss = ['Monatsabo Crownmate Premium', 'Dauerlizenz Crownmate Premium', '§ 356 Abs. 5 BGB', '§ 356 Abs. 6 Nr. 2 BGB',
    'Muster-Widerrufsformular', 'Hiermit widerrufe(n) ich/wir (*)', '(*) Unzutreffendes streichen.',
    'Sie können Ihr Widerrufsrecht auch online unter', 'einen angemessenen Betrag zu zahlen'];
  pruefe('widerruf.html: beide Belehrungen, Widerrufsfunktion, anteiliger Betrag und Muster-Formular', muss.every((m) => w.includes(m)),
    muss.filter((m) => !w.includes(m)));
  pruefe('widerruf.html: anteiliger Betrag nur einmal (nur beim Monatsabo, nicht bei der Dauerlizenz)',
    w.split('einen angemessenen Betrag zu zahlen').length === 2);
  // Wortlaut der englischen Muster: Anhang I der Richtlinie 2011/83/EU mit den Aenderungen 2019/2161 und 2023/2673
  const e = text(html['widerruf-en.html']);
  const mussEn = ['Monthly subscription Crownmate Premium', 'Lifetime licence Crownmate Premium', 'Section 356(5)', 'Section 356(6) no. 2',
    'Model withdrawal form', 'You have the right to withdraw from this contract within 14 days without giving any reason.',
    'from the day of the conclusion of the contract.', '(e.g. a letter sent by post or email)',
    'You can also exercise your right of withdrawal online at', 'including its content and the date and time of its submission',
    'I/We (*) hereby give notice that I/We (*) withdraw', '(*) Delete as appropriate.', 'you shall pay us an amount which is in proportion'];
  pruefe('widerruf-en.html: beide Belehrungen im Wortlaut der EU-Muster, Widerrufsfunktion, anteiliger Betrag, Formular',
    mussEn.every((m) => e.includes(m)), mussEn.filter((m) => !e.includes(m)));
  pruefe('widerruf-en.html: anteiliger Betrag nur einmal, kein Fax (seit Richtlinie 2019/2161 gestrichen)',
    e.split('you shall pay us an amount').length === 2 && !/\bfax\b/i.test(e));
  pruefe('keine der Seiten nennt die alte Nummer "§ 356 Abs. 4"', SEITEN.every((d) => !/356 Abs\. 4/.test(html[d])));
}

console.log(`${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
