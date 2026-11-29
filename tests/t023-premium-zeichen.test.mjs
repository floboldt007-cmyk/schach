// T-023 (Flo 24.11.2026, G2/G5): Premium-Zeichen an der EIGENEN Visitenkarte und im Profilkopf "Ich", "Krone am Namen" der
// Premium-Seite. Flo 29.11.2026 waehlt Richtung p5 (Auswahl R19-Auswahl/premium-zeichen-r32): Krone mit Goldring auf dem
// Profilbild, dazu das Wort PREMIUM hinter dem Namen. Fest eingebaut, ohne Design-Schalter.
// Flo 24.11. 14:18: ohne laufendes Abo ist das Zeichen weg; die Dauerlizenz (gueltig_bis weit hinten) behaelt es.
//
// Prueft im Browser (Chromium, tests/screens.html):
//   1. ohne premium: kein Zeichen (auch nicht mit einem fremden Design-Schalter)
//   2. premium: genau ein sichtbares Zeichen je Karte, Name "Premium" fuer Vorleser, gross und mittel, auch mit fremdem
//      Design-Schalter; Krone mittig auf dem Profilbild, kein Siegel, das Wort auch neben dem laengsten Namen (20 Zeichen)
//      einzeilig und ganz sichtbar (Karte 360 px, Ich 1280 und 390 px)
//   3. Streifen der Partie und fremde Karte (karteVomServer mit premium: true vom Server) zeigen nie ein Zeichen
//   4. eigeneKarte() uebernimmt premiumStand(): laufendes Abo ja, abgelaufen nein, anderes Konto nein, Dauerlizenz ja
//   5. keine Seitenfehler
//
//   node tests/t023-premium-zeichen.test.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
const BASIS = `http://127.0.0.1:${PORT}/tests/screens.html`;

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
  await warteAufServer(BASIS);
  browser = await browserTyp(ladePlaywright()).launch();
  const kontext = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  await kontext.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript',
    body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
  const seite = await kontext.newPage();
  const fehler = [];
  seite.on('pageerror', (e) => fehler.push('pageerror: ' + e.message));
  await seite.goto(`${BASIS}?screen=keiner`);
  await seite.waitForFunction(() => window.testseiteBereit === true);

  // Karte rendern und messen: sichtbare Zeichen (display, Groesse, Deckkraft) und ihr Name fuer Vorleser
  const miss = (opt) => seite.evaluate(async ({ design, premium, groesse, fremd, name }) => {
    const vk = await import('/js/ui/visitenkarte.js');
    if (design) document.documentElement.dataset.design = design; else delete document.documentElement.dataset.design;
    const daten = { name: name || 'Flo', banner: 'saison-gold', kronenStufe: 6, elo: 1450, orden: [], avatar: '', premium };
    const karte = fremd ? vk.karteVomServer({ ...daten, name: 'Gegnerin', premium: true }) : daten;
    const el = vk.visitenkarte(karte, { groesse });
    el.style.width = '360px';
    document.body.appendChild(el);
    const zeichen = [...el.querySelectorAll('.vk-premium')];
    const sichtbar = zeichen.filter((z) => {
      const s = getComputedStyle(z); const r = z.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.5 && r.width > 4 && r.height > 4;
    });
    const teil = (sel) => { const t = el.querySelector(sel); if (!t || getComputedStyle(t).display === 'none') return null;
      const r = t.getBoundingClientRect(); return r.width > 4 && r.height > 4 ? { x: r.x + r.width / 2, oben: r.y, unten: r.y + r.height, rechts: r.right } : null; };
    const kr = el.getBoundingClientRect(); const av = el.querySelector('.vk-av'); const ar = av ? av.getBoundingClientRect() : null;
    const aus = { dom: zeichen.length, sichtbar: sichtbar.length, name: sichtbar[0] ? sichtbar[0].getAttribute('aria-label') : null,
      rolle: sichtbar[0] ? sichtbar[0].getAttribute('role') : null, attr: el.hasAttribute('data-premium'),
      siegel: teil('.vk-pz-siegel'), krone: teil('.vk-pz-krone'), karte: { oben: kr.y, rechts: kr.right, x: kr.x + kr.width / 2 },
      av: ar ? { x: ar.x + ar.width / 2, oben: ar.y } : null, kRechts: kr.right, ring: av ? getComputedStyle(av).boxShadow : "",
      wort: (() => { const w = el.querySelector('.vk-pz-wort'); if (!w || getComputedStyle(w).display === 'none') return null;
        const q = w.getBoundingClientRect(); return q.width > 4 ? { rechts: q.right, hoehe: q.height } : null; })() };
    el.remove();
    return aus;
  }, { design: '', premium: false, groesse: 'gross', fremd: false, name: '', ...opt });

  // 1. ohne premium
  for (const design of ['', 'brett-warm']) {
    const m = await miss({ design, premium: false });
    pruefe(`ohne Premium${design ? ' (' + design + ')' : ''}: kein Zeichen`, m.dom === 0 && !m.attr, JSON.stringify(m));
  }
  // 2. premium: das Zeichen ohne Schalter, auch neben einem fremden Design-Schalter
  for (const design of ['', 'brett-warm']) {
    for (const groesse of ['gross', 'mittel']) {
      const m = await miss({ design, premium: true, groesse });
      const wo = `${groesse}${design ? ' (' + design + ')' : ''}`;
      pruefe(`Premium ${wo}: genau ein sichtbares Zeichen, Vorleser hoeren "Premium"`,
        m.sichtbar === 1 && m.name === 'Premium' && m.rolle === 'img' && m.attr, JSON.stringify(m));
      pruefe(`Premium ${wo}: Krone mittig oben auf dem Profilbild`, !!m.krone && !!m.av && Math.abs(m.krone.x - m.av.x) <= 8
        && m.krone.unten >= m.av.oben - 2 && m.krone.unten <= m.av.oben + 22, JSON.stringify(m));
      pruefe(`Premium ${wo}: kein Siegel`, !m.siegel, JSON.stringify(m));
      pruefe(`Premium ${wo}: Goldring um das Profilbild`, (m.ring || "").includes("201, 161, 74"), JSON.stringify(m));
      if (design) continue;
      for (const name of ['Flo', 'WWWWWWWWWWWWWWWWWWWW']) {
        const w = name === 'Flo' ? m : await miss({ premium: true, groesse, name });
        pruefe(`Premium ${groesse} Name ${name.length} Zeichen: Wort PREMIUM einzeilig und ganz in der Karte`, !!w.wort && w.wort.hoehe <= 22
          && w.wort.rechts <= w.kRechts - 4, JSON.stringify(w));
      }
    }
  }
  // 3. Streifen und fremde Karte
  const streifen = await miss({ premium: true, groesse: 'streifen' });
  pruefe('Premium streifen (Partie): kein Zeichen, die Partie zeigt den Namen selbst', streifen.sichtbar === 0 && streifen.dom === 0, JSON.stringify(streifen));
  const fremd = await miss({ fremd: true });
  pruefe('fremde Karte vom Server zeigt nie ein Zeichen', fremd.dom === 0, JSON.stringify(fremd));

  // 4. eigeneKarte() liest premiumStand()
  const stand = (s) => seite.evaluate(async (s) => {
    const jetzt = Date.now();
    localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ access_token: 'x.e30.y', expires_at: Math.floor(jetzt / 1000) + 3600,
      user: { id: 'flo-1' } }));
    localStorage.setItem('schach-arena:abo:stand', JSON.stringify({ uid: s.uid, premium: s.premium, plan: s.plan, gueltigBis: jetzt + s.rest,
      geprueftAm: jetzt }));
    const vk = await import('/js/ui/visitenkarte.js');
    const k = vk.eigeneKarte();
    localStorage.removeItem('schach-arena:konto:sitzung');
    localStorage.removeItem('schach-arena:abo:stand');
    return k.premium;
  }, s);
  pruefe('eigeneKarte: laufendes Abo traegt das Zeichen', await stand({ uid: 'flo-1', premium: true, plan: 'monat', rest: 86400e3 }) === true);
  pruefe('eigeneKarte: abgelaufenes Abo traegt es nicht', await stand({ uid: 'flo-1', premium: true, plan: 'monat', rest: -1000 }) === false);
  pruefe('eigeneKarte: Stand eines anderen Kontos zaehlt nicht', await stand({ uid: 'jemand', premium: true, plan: 'monat', rest: 86400e3 }) === false);
  pruefe('eigeneKarte: Dauerlizenz (gueltig weit hinten) traegt es immer', await stand({ uid: 'flo-1', premium: true, plan: 'immer', rest: 50 * 365 * 86400e3 }) === true);
  pruefe('eigeneKarte: ohne Anmeldung kein Zeichen', await seite.evaluate(async () => (await import('/js/ui/visitenkarte.js')).eigeneKarte().premium) === false);

  pruefe('keine Seitenfehler', !fehler.length, fehler.join(' | '));

  // 5. Profilkopf "Ich" (G5): echte App, angemeldet mit laufendem Abo; Server gesperrt (kein Netz noetig, Stand aus dem Speicher)
  const ich = async ({ design, premium, breite, name = '' }) => {
    const k = await browser.newContext({ viewport: { width: breite, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    await k.route('**/*.supabase.co/**', (r) => r.abort());
    await k.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript',
      body: 'window.turnstile = { render() { return "w1"; }, reset() {}, remove() {} };' }));
    await k.addInitScript(({ premium, name }) => {
      if (sessionStorage.getItem('t023')) return;
      sessionStorage.setItem('t023', '1');
      const jetzt = Date.now();
      const sub = 'flo-1';
      localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify({ access_token: 'a.' + btoa(JSON.stringify({ sub })).replace(/=+$/, '') + '.x',
        refresh_token: 'r1', expires_at: Math.floor(jetzt / 1000) + 3600, user: { id: sub } }));
      localStorage.setItem('schach-arena:abo:stand', JSON.stringify({ uid: sub, premium, plan: 'monat', gueltigBis: jetzt + 86400e3, geprueftAm: jetzt }));
      if (name) localStorage.setItem('schach-arena:konto:name', JSON.stringify({ konto: sub, name }));
      localStorage.setItem('schach-arena:v1:einstellungen', JSON.stringify({ modus: 'dunkel', sprache: 'de', spracheGewaehlt: true, bewegung: 'aus',
        klang: false, duellIntro: 'aus' }));
      localStorage.setItem('schach-arena:v1:hinweis-installieren', '1');
    }, { premium, name });
    const s = await k.newPage();
    const fe = [];
    s.on('pageerror', (e) => fe.push(e.message));
    await s.goto(`http://127.0.0.1:${PORT}/index.html?test${design ? '&design=' + design : ''}#ich`);
    await s.waitForSelector('.pr-karte', { timeout: 30000 });
    await s.waitForTimeout(400);
    const m = await s.evaluate(() => {
      const kopf = document.querySelector('.pr-karte');
      const z = [...kopf.querySelectorAll('.vk-premium')].filter((x) => { const st = getComputedStyle(x); const r = x.getBoundingClientRect();
        return st.display !== 'none' && r.width > 4 && r.height > 4; });
      const av = kopf.querySelector('.pr-av').getBoundingClientRect();
      const r = z[0] ? z[0].getBoundingClientRect() : null;
      const teil = (sel) => { const t = kopf.querySelector(sel); if (!t || getComputedStyle(t).display === 'none') return null;
        const q = t.getBoundingClientRect(); return q.width > 4 && q.height > 4 ? { x: q.x + q.width / 2, unten: q.y + q.height, oben: q.y } : null; };
      return { attr: kopf.hasAttribute('data-premium'), sichtbar: z.length, name: z[0] ? z[0].getAttribute('aria-label') : null,
        av: { x: av.x + av.width / 2, oben: av.y }, z: r ? { x: r.x + r.width / 2, unten: r.y + r.height, oben: r.y } : null,
        kopfOben: kopf.querySelector('.pr-kopf').getBoundingClientRect().y, siegel: teil('.vk-pz-siegel'), krone: teil('.vk-pz-krone'),
        wort: (() => { const w = kopf.querySelector('.vk-pz-wort'); if (!w || getComputedStyle(w).display === 'none') return null; const q = w.getBoundingClientRect();
          return q.width > 4 ? { rechts: q.right, hoehe: q.height } : null; })(), kopfRechts: kopf.querySelector('.pr-kopf').getBoundingClientRect().right,
        anzeige: kopf.querySelector('.pr-name-zeile b').textContent, ring: getComputedStyle(kopf.querySelector('.pr-av')).boxShadow };
    });
    await k.close();
    return { ...m, fehler: fe };
  };
  for (const breite of [1280, 390]) {
    const keinAbo = await ich({ design: '', premium: false, breite });
    pruefe(`Ich ${breite}px: ohne Abo kein Zeichen`, !keinAbo.attr && keinAbo.sichtbar === 0 && !keinAbo.ring.includes("201, 161, 74") && !keinAbo.fehler.length, JSON.stringify(keinAbo));
    for (const design of ['', 'brett-warm']) {
      const m = await ich({ design, premium: true, breite });
      const wo = `Ich ${breite}px${design ? ' (' + design + ')' : ''}`;
      pruefe(`${wo}: genau ein Zeichen "Premium", keine Seitenfehler`, m.attr && m.sichtbar === 1 && m.name === 'Premium' && !m.fehler.length, JSON.stringify(m));
      pruefe(`${wo}: Krone mittig oben auf dem Profilbild`, !!m.krone && Math.abs(m.krone.x - m.av.x) <= 8
        && m.krone.unten >= m.av.oben - 2 && m.krone.unten <= m.av.oben + 22, JSON.stringify(m));
      pruefe(`${wo}: Krone ganz im Kopf, oben nicht abgeschnitten`, !!m.krone && m.krone.oben >= m.kopfOben, JSON.stringify(m));
      pruefe(`${wo}: kein Siegel`, !m.siegel, JSON.stringify(m));
      pruefe(`${wo}: Goldring um das Profilbild`, (m.ring || "").includes("201, 161, 74"), JSON.stringify(m));
      if (design) continue;
      for (const name of ['', 'WWWWWWWWWWWWWWWWWWWW']) {
        const w = name ? await ich({ design, premium: true, breite, name }) : m;
        pruefe(`Ich ${breite}px Name ${w.anzeige.length} Zeichen: Wort PREMIUM einzeilig und ganz im Kopf`, !!w.wort && w.wort.hoehe <= 22
          && w.wort.rechts <= w.kopfRechts - 4 && (!name || w.anzeige === name) && !w.fehler.length, JSON.stringify(w));
      }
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
