// Vorab-Speicher (T-021, 28.11.2026): schon gerechnete Stockfish-Analysen je Stellung, dauerhaft im Geraet.
// Vorher war app.vorab eine Map nur im Arbeitsspeicher und wurde bei jeder neuen Partie geleert; Verlauf, Neuladen
// und Nachholen rechneten deshalb immer kalt (Diagnose I 27.11.: kalt 58 s, mit vollem Vorab 0,17 s je Partie).
//
//   const v = erstelleVorabSpeicher({ speicher = localStorage, max = VORAB_MAX, gespeichert = VORAB_GESPEICHERT, verzoegerungMs = 800 })
//   v.get(schluessel) / v.set(schluessel, analyse) / v.clear() / v.size / v.entries() / v.sichere()
//   Schluessel = analyseSchluessel(fen) aus review.js (wie bisher bei der Map).
//
// Regeln:
// - Eigener Schluessel VORAB_SCHLUESSEL bewusst NICHT unter 'schach-arena:v1:' (wie js/protokoll.js): rohSpeicher()
//   sieht ihn so nie, er kommt weder in die Sicherung noch in den Cloud-Spielstand (js/konto.js). Es ist ein Zwischen-
//   speicher, alles darin laesst sich neu rechnen. "Alles loeschen" (storage.js setzeZurueck) nimmt ihn mit.
// - Gedeckelt auf max Stellungen (aelteste zuerst raus, ein erneutes set zaehlt als neu), pv auf VORAB_PV Zuege
//   gekuerzt: der Coach liest hoechstens 9 Halbzuege (review.js materialFolge max 9, besteLinie 8). Im Arbeitsspeicher
//   bleibt die volle Analyse.
// - Schreiben gebuendelt (verzoegerungMs) und beim Verlassen der Seite (pagehide). Ist der Speicher voll, werden nur
//   eigene alte Eintraege geopfert, nie Spielanalysen oder andere Daten; klappt es dann nicht, bleibt es still im
//   Arbeitsspeicher. Ohne localStorage (privates Fenster) arbeitet er nur im Arbeitsspeicher. Umgekehrt weicht er
//   selbst als Erstes, wenn andere Daten keinen Platz finden (storage.js schreibText).
// - Zwei Deckel (Kaltreview 42, 29.11.): im Arbeitsspeicher VORAB_MAX = 500 Stellungen, damit auch eine sehr lange
//   laufende Partie (bis 499 Halbzuege) am Ende ohne Neurechnen analysiert wird. Auf das Geraet kommen nur die
//   neuesten VORAB_GESPEICHERT = 150 (rund 77.700 Zeichen statt 258.200 bei 500): nach dem Neuladen bleibt eine
//   Partie bis 149 Halbzuege ganz warm, eine laengere rechnet nur ihren Anfang nach.
export const VORAB_SCHLUESSEL = 'schach-arena:vorab';
export const VORAB_MAX = 500;
export const VORAB_GESPEICHERT = 150;
export const VORAB_PV = 10;
const FORMAT = 1;

function brauchbar(a) {
  return !!a && typeof a === 'object' && !a.abgebrochen && Array.isArray(a.lines) && a.lines.length > 0
    && !!a.lines[0] && typeof a.lines[0].eval === 'object' && a.lines[0].eval !== null;
}

// Kopie fuer den Speicher: nur die Felder, die review.js und partie.js lesen
function kompakt(a) {
  return {
    fen: a.fen ?? null, turn: a.turn ?? null, depth: a.depth ?? null, bestmove: a.bestmove ?? null,
    ende: a.ende ?? null, gewinner: a.gewinner ?? null, grund: a.grund ?? null, knotenGrenze: a.knotenGrenze ?? null,
    lines: a.lines.map((l) => ({
      multipv: l.multipv, depth: l.depth, eval: { cp: l.eval.cp ?? null, mate: l.eval.mate ?? null },
      pv: Array.isArray(l.pv) ? l.pv.slice(0, VORAB_PV) : [],
    })),
  };
}

function standardSpeicher() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; }
}

export function erstelleVorabSpeicher({ speicher = standardSpeicher(), max = VORAB_MAX, gespeichert = VORAB_GESPEICHERT,
  verzoegerungMs = 800 } = {}) {
  const m = new Map();
  let zeitgeber = null;

  // laden
  try {
    const t = speicher ? speicher.getItem(VORAB_SCHLUESSEL) : null;
    const d = t ? JSON.parse(t) : null;
    if (d && d.format === FORMAT && Array.isArray(d.eintraege)) {
      for (const e of d.eintraege) {
        if (Array.isArray(e) && typeof e[0] === 'string' && brauchbar(e[1])) m.set(e[0], e[1]);
      }
      while (m.size > max) m.delete(m.keys().next().value);
    }
  } catch (e) { m.clear(); }

  function sichere() {
    if (zeitgeber) { clearTimeout(zeitgeber); zeitgeber = null; }
    if (!speicher) return;
    // nur die neuesten "gespeichert" Stellungen (die Map haelt die Reihenfolge: neueste hinten)
    const n = Math.max(0, Math.min(gespeichert, m.size));
    let liste = [...m].slice(m.size - n).map(([k, a]) => [k, kompakt(a)]);
    // voll: nur eigene alte Eintraege opfern (halbieren), hoechstens ein paar Mal
    for (let versuch = 0; versuch < 4; versuch++) {
      try {
        speicher.setItem(VORAB_SCHLUESSEL, JSON.stringify({ format: FORMAT, eintraege: liste }));
        return;
      } catch (e) {
        if (!liste.length) break;
        liste = liste.slice(Math.ceil(liste.length / 2));
      }
    }
    try { speicher.removeItem(VORAB_SCHLUESSEL); } catch (e) { /* egal */ }
  }

  function plane() {
    if (!speicher) return;
    if (verzoegerungMs <= 0) { sichere(); return; }
    if (!zeitgeber) zeitgeber = setTimeout(sichere, verzoegerungMs);
  }

  if (speicher && typeof addEventListener === 'function') {
    try { addEventListener('pagehide', () => { if (zeitgeber) sichere(); }); } catch (e) { /* egal */ }
  }

  return {
    get(k) { return m.get(k); },
    has(k) { return m.has(k); },
    set(k, a) {
      if (typeof k !== 'string' || !brauchbar(a)) return this;
      m.delete(k);
      m.set(k, a);
      while (m.size > max) m.delete(m.keys().next().value);
      plane();
      return this;
    },
    delete(k) { const da = m.delete(k); if (da) plane(); return da; },
    clear() {
      m.clear();
      if (zeitgeber) { clearTimeout(zeitgeber); zeitgeber = null; }
      try { if (speicher) speicher.removeItem(VORAB_SCHLUESSEL); } catch (e) { /* egal */ }
    },
    get size() { return m.size; },
    entries() { return m.entries(); },
    keys() { return m.keys(); },
    values() { return m.values(); },
    [Symbol.iterator]() { return m.entries(); },
    sichere,
  };
}
