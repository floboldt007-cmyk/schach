// R27 Tempo-Fix (Flo 22.11.2026: "alles muss smooth auf- und zugehen, nicht zeitverzoegert, nichts buggen"). Gemessen mit
// werkzeuge/tempo-messung.mjs (Repo-Zweig so/R27-tempo-messung, Bericht im Vault R27-Kritik/tempo.md). Dieser Test pinnt die
// Regeln, die aus der Messung folgen, ohne Browser:
//   1. Ergebnisblatt: Knoepfe sofort (keine Verzoegerung), kurze Einblendung; jede Einblendung aus css/ergebnis.css steht
//      nach hoechstens 600 ms. AUSGENOMMEN die Feier-Zeilen (css/app.css .erg-f-zeile, Vorlauf aus js/ui/partie.js
//      zeigeFeier): sie kommen absichtlich spaeter (gewerteter Sieg 1.500 ms, sonst 700 ms, dann 200 ms je Zeile). Der Test
//      pinnt diese Zeiten, damit sie sichtbar bleiben (Codex-Bericht T-016 Befund 2: die alte Aussage "das ganze Blatt"
//      stimmte nicht).
//   2. Seiten-Einblendung (staffel): kurz und knapp gestaffelt, egal was ein Bildschirm verlangt.
//   3. Der Kopf blendet nur beim ersten Bildschirm ein, nicht bei jedem Reiterwechsel.
//   4. Bewegung aus: keine Animation (Dauer 0), auch nicht beim Kopf.
//   5. Vorladen der Eroeffnungen auf Vorrat nur in Ruhezeit und in kurzen Stuecken (js/openings.js leerlauf).
//   node tests/r27-tempo-fix.test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, gesamt = 0;
function pruefe(name, gut, detail = '') {
  gesamt++; if (gut) ok++;
  // INTENTIONAL-SLOP[T4]: die Pruefzeile ist die Ausgabe des Tests
  console.log(`${gut ? 'ok    ' : 'FEHLER'} ${name}${gut ? '' : '  -> ' + detail}`);
}

// ---------- 1. Ergebnisblatt (css/ergebnis.css) ----------
const css = readFileSync(path.join(WURZEL, 'css/ergebnis.css'), 'utf8');
// je animation-Deklaration: Dauer und Verzoegerung in ms bei --tempo 1; var(--i) bis 2 (dritter Stern)
const ms = (s, i) => {
  const t = String(s || '').replace(/var\(--i\)/g, String(i)).replace(/\*\s*var\(--tempo\)/g, '').replace(/calc|ms/g, '');
  // INTENTIONAL-SPECIAL-CASE: nur Zahlen, + und * aus der eigenen CSS-Datei, kein fremder Text
  return /^[\d\s.+*()]+$/.test(t) ? Function(`return (${t})`)() : NaN;
};
const regeln = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const sel = m[1].trim().split('\n').pop().trim();
  const a = /animation:\s*([\w-]+)\s+(calc\([^;]*?\)\)|calc\([^;]*?\)|\d+ms)\s+var\([^)]*\)\s*(calc\([^;]*?\)\)|calc\([^;]*?\)|\d+ms)?\s*(both|forwards|backwards)?/.exec(m[2]);
  if (a) regeln.push({ sel, name: a[1], dauer: ms(a[2], 2), verz: a[3] ? ms(a[3], 2) : 0 });
}
pruefe('Ergebnisblatt: Animationen gefunden (Parser sieht die Datei)', regeln.length >= 10, regeln.length);
const knoepfe = regeln.filter((r) => /erg-knoepfe/.test(r.sel));
pruefe('Knoepfe ohne Verzoegerung (vorher 990 ms unsichtbar)', knoepfe.length >= 2 && knoepfe.every((r) => r.verz === 0), JSON.stringify(knoepfe));
pruefe('Knoepfe blenden in hoechstens 200 ms ein', knoepfe.every((r) => r.dauer <= 200), JSON.stringify(knoepfe));
const spaet = regeln.filter((r) => !(r.verz + r.dauer <= 600));
pruefe('Ergebnisblatt: jede Einblendung aus css/ergebnis.css steht nach hoechstens 600 ms (auch der dritte Stern; Feier-Zeilen ausgenommen, siehe unten)', !spaet.length, JSON.stringify(spaet));

// Feier-Zeilen (Codex-Bericht T-016 Befund 2): liegen NICHT in css/ergebnis.css und kommen absichtlich spaeter. Hier
// gepinnt, damit die Ausnahme belegt ist statt verschwiegen: Animation in css/app.css, Vorlauf in js/ui/partie.js.
{
  const app = readFileSync(path.join(WURZEL, 'css/app.css'), 'utf8');
  const partie = readFileSync(path.join(WURZEL, 'js/ui/partie.js'), 'utf8');
  pruefe('Feier-Zeilen haben keine Animation in css/ergebnis.css (die 600-ms-Pruefung oben deckt sie also nicht)',
    regeln.every((r) => !/erg-f-zeile/.test(r.sel)) && /\.erg-f-zeile\.neu\s*\{\s*animation:/.test(readFileSync(path.join(WURZEL, 'css/app.css'), 'utf8')));
  const ein = /\.erg-f-zeile\.neu\s*\{\s*animation:\s*feier-ein\s+\.(\d+)s[^;]*var\(--t,\s*0ms\)/.exec(app);
  const stempel = /\.erg-f-zeile\.gross\.neu\s*\{\s*animation:\s*feier-stempel\s+\.(\d+)s[^;]*var\(--t,\s*0ms\)/.exec(app);
  const dauer = (m) => (m ? Number('0.' + m[1]) * 1000 : NaN);
  pruefe('Feier-Zeile: Einblendung 400 ms, Stempel 450 ms, beide warten auf --t', dauer(ein) === 400 && dauer(stempel) === 450, [dauer(ein), dauer(stempel)]);
  const vorlauf = /const basis = feierGezeigt\.size \? 0 : \(ergebnis === 'sieg' && wertend \? (\d+) : (\d+)\);/.exec(partie);
  const abstand = /const t = basis \+ nr \* (\d+);/.exec(partie);
  pruefe('Feier-Zeile: Vorlauf gewerteter Sieg 1.500 ms, sonst 700 ms, dann 200 ms je weitere Zeile (absichtlich, nicht in der 600-ms-Regel)',
    vorlauf && vorlauf[1] === '1500' && vorlauf[2] === '700' && abstand && abstand[1] === '200', [vorlauf && vorlauf.slice(1), abstand && abstand[1]]);
  const ersteZeileFertig = Number(vorlauf?.[1]) + Math.max(dauer(ein), dauer(stempel));
  pruefe('Feier-Zeile: die erste neue Zeile nach einem gewerteten Sieg steht erst nach 1.950 ms (ehrliche Zahl statt "600 ms")', ersteZeileFertig === 1950, ersteZeileFertig);
}

// ---------- 2. bis 4. Bewegung im Browser-Code (fake DOM, keine echte Seite) ----------
const animiert = [];
const fakeEl = (name) => ({ name, animate(kf, o) { animiert.push({ name, ...o }); return { startTime: 0, finished: Promise.resolve(), cancel() {} }; } });
globalThis.document = { timeline: { currentTime: 0 }, documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {} } };
const B = await import('../js/bewegung.js');
B.setzeBewegung('normal');
B.staffel([1, 2, 3, 4, 5, 6, 7, 8].map((i) => fakeEl('teil' + i)), { d: 720, v: 180, abstand: 80 });   // wie training.js
const maxEnde = Math.max(...animiert.map((a) => a.delay + a.duration));
pruefe('staffel: Dauer je Teil hoechstens 300 ms (training.js verlangt 720)', animiert.every((a) => a.duration <= 300), JSON.stringify(animiert.map((a) => a.duration)));
pruefe('staffel: alles steht nach hoechstens 500 ms, auch bei 8 Teilen', maxEnde <= 500, maxEnde);
pruefe('staffel: Reihenfolge bleibt (spaetere Teile nicht frueher)', animiert.every((a, i) => i === 0 || a.delay >= animiert[i - 1].delay));

const { kopfEintritt } = await import('../js/ui/seite.js');
const seite = () => {
  const marke = fakeEl('marke'); const chip = fakeEl('chip');
  const kopf = { querySelector: (s) => (s === '.marke' ? marke : null), querySelectorAll: () => [chip] };
  return { querySelector: (s) => (s === '.haupt-kopf' ? kopf : null) };
};
animiert.length = 0;
kopfEintritt(seite());
const ersterKopf = animiert.length;
kopfEintritt(seite());
pruefe('Kopf blendet beim ersten Bildschirm ein', ersterKopf === 2, ersterKopf);
pruefe('Kopf blendet beim naechsten Reiter NICHT neu ein', animiert.length === ersterKopf, animiert.length);

B.setzeBewegung('aus');
animiert.length = 0;
B.staffel([fakeEl('a'), fakeEl('b')], { d: 500, v: 100, abstand: 50 });
pruefe('Bewegung aus: staffel ohne Dauer und ohne Verzoegerung', animiert.every((a) => a.duration === 0 && a.delay === 0), JSON.stringify(animiert));
B.setzeBewegung('normal');

// ---------- 5. Vorladen der Eroeffnungen auf Vorrat (js/openings.js leerlauf, gerufen von der Bots-Seite) ----------
// gemessen 22.11.: ein 31-ms-Stueck lag im Tipp auf "Liga". In Ruhezeit hoechstens LEER_MS je Stueck, Ergebnis wie im Ganzen.
{
  const ref = await import('../js/openings.js?r27ref');
  const linien = ref.EROEFFNUNGEN.map((e) => e.zuege.trim().split(/\s+/));
  const soll = linien.map((l) => ref.eroeffnung(l));
  const sollNamen = ref.EROEFFNUNGEN.slice(0, 40).map((e) => ref.eroeffnungsAnzeige(e.name));
  const warteschlange = [];
  const vorher = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (f) => { warteschlange.push(f); return warteschlange.length; };
  try {
    const m = await import('../js/openings.js?r27leer');
    let fertig = false;
    m.eroeffnungVorbereiten({ leerlauf: true }).then(() => { fertig = true; });
    const dauern = [];
    for (let i = 0; i < 20000 && warteschlange.length; i++) {
      const f = warteschlange.shift();
      const t0 = performance.now();
      f({ timeRemaining: () => 50, didTimeout: false });
      dauern.push(performance.now() - t0);
      await Promise.resolve();
    }
    const laengstes = Math.max(...dauern);
    pruefe('Vorladen in Ruhezeit: Index und Namen fertig, nichts mehr eingeplant', fertig && !warteschlange.length, { fertig, rest: warteschlange.length });
    pruefe(`Vorladen in Ruhezeit: kein Stueck laenger als ${m.LEER_MS} ms (+4 ms Spiel)`, laengstes <= m.LEER_MS + 4, { laengstes, stuecke: dauern.length });
    pruefe('Vorladen in Ruhezeit: mehrere Stuecke (nicht alles in einem)', dauern.length > 3, dauern.length);
    pruefe('Vorladen in Ruhezeit: dieselben Eroeffnungen wie der Aufbau in einem Zug', JSON.stringify(linien.map((l) => m.eroeffnung(l))) === JSON.stringify(soll));
    const istNamen = ref.EROEFFNUNGEN.slice(0, 40).map((e) => m.eroeffnungsAnzeige(e.name));
    pruefe('Vorladen in Ruhezeit: dieselben Namen wie ohne Vorladen', JSON.stringify(istNamen) === JSON.stringify(sollNamen));
  } finally {
    if (vorher) globalThis.requestIdleCallback = vorher; else delete globalThis.requestIdleCallback;
  }
}

// ---------- 6. Vorladen nur, solange wirklich Ruhe ist (Codex-Kaltreview 22.11. B2) ----------
// Partie, Eingabe oder frischer Tipp: kein Stueck Vorladearbeit. Bildschirm verlassen: Vorladen hoert auf, nichts bleibt
// eingeplant. Ohne requestIdleCallback (Safari) gilt dasselbe, auch mit dem Timer-Ersatz.
{
  const vorher = globalThis.requestIdleCallback;
  const warte = (ms) => new Promise((r) => setTimeout(r, ms));
  const warteschlange = [];
  const leeren = async (n, ruheMs = 50) => {
    for (let i = 0; i < n && warteschlange.length; i++) { warteschlange.shift()({ timeRemaining: () => ruheMs, didTimeout: false }); await Promise.resolve(); }
  };
  globalThis.requestIdleCallback = (f) => { warteschlange.push(f); return warteschlange.length; };
  try {
    // a) keine Ruhe (Partie laeuft, Eingabe hat den Fokus): nichts gebaut; danach Ruhe: fertig wie sonst
    const a = await import('../js/openings.js?r27b2a');
    let ruhig = false, stuecke = 0, fertigA = false;
    a.eroeffnungVorbereiten({ leerlauf: true, ruhig: () => ruhig, beiStueck: () => { stuecke++; } }).then(() => { fertigA = true; });
    await leeren(30);
    pruefe('B2: ohne Ruhe (Partie oder Eingabe) kein Stueck Vorladearbeit', stuecke === 0 && !a.eroeffnungBereit(), { stuecke, bereit: a.eroeffnungBereit() });
    pruefe('B2: ohne Ruhe bleibt das Vorladen eingeplant (es wartet, statt aufzugeben)', warteschlange.length === 1, warteschlange.length);
    ruhig = true;
    await leeren(20000);
    pruefe('B2: sobald Ruhe ist, wird fertig vorgeladen', fertigA && a.eroeffnungBereit() && !warteschlange.length, { fertigA, rest: warteschlange.length });

    // b) Bildschirm verlassen: aufhoeren, nichts mehr einplanen, auch mitten im Bau
    warteschlange.length = 0;
    const b = await import('../js/openings.js?r27b2b');
    let weg = false, stueckeB = 0;
    b.eroeffnungVorbereiten({ leerlauf: true, abbrechen: () => weg, beiStueck: () => { stueckeB++; } });
    await leeren(2);
    const vorWeg = stueckeB;
    weg = true;
    await leeren(50);
    pruefe('B2: nach dem Verlassen der Seite kein weiteres Stueck', stueckeB === vorWeg && !b.eroeffnungBereit(), { vorWeg, nachher: stueckeB });
    pruefe('B2: nach dem Verlassen ist nichts mehr eingeplant', !warteschlange.length, warteschlange.length);
  } finally {
    if (vorher) globalThis.requestIdleCallback = vorher; else delete globalThis.requestIdleCallback;
  }

  // c) ohne requestIdleCallback (Safari): der Timer-Ersatz fragt dieselbe Ruhe, ohne Ruhe kein Stueck
  {
    const c = await import('../js/openings.js?r27b2c');
    let stueckeC = 0, weg = false;
    c.eroeffnungVorbereiten({ leerlauf: true, ruhig: () => false, abbrechen: () => weg, beiStueck: () => { stueckeC++; } });
    await warte(400);
    weg = true;
    await warte(300);
    pruefe('B2: ohne requestIdleCallback und ohne Ruhe kein Stueck (kein 30-ms-Timer mehr)', stueckeC === 0 && !c.eroeffnungBereit(), stueckeC);
  }

  // d) Wer ist "Ruhe"? Bots-Seite sichtbar, keine Partie, kein Eingabefeld mit Fokus, letzte Eingabe laenger her
  const o = await import('../js/openings.js?r27b2d');
  const basis = { seiteDa: true, partieOffen: false, eingabeAktiv: false, seitEingabeMs: 5000 };
  pruefe('B2: Ruhe auf der ruhigen Bots-Seite', o.ruheFuerVorrat(basis) === true);
  pruefe('B2: keine Ruhe, solange eine Partie offen ist', o.ruheFuerVorrat({ ...basis, partieOffen: true }) === false);
  pruefe('B2: keine Ruhe, solange ein Eingabefeld den Fokus hat', o.ruheFuerVorrat({ ...basis, eingabeAktiv: true }) === false);
  pruefe(`B2: keine Ruhe kurz nach einem Tipp oder einer Taste (unter ${o.RUHE_NACH_EINGABE_MS} ms)`, o.ruheFuerVorrat({ ...basis, seitEingabeMs: 100 }) === false);
  pruefe('B2: keine Ruhe, wenn die Seite weg ist', o.ruheFuerVorrat({ ...basis, seiteDa: false }) === false);
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exitCode = ok === gesamt ? 0 : 1;
