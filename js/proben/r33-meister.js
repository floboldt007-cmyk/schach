// T-056 Probe b2 Meisterstuecke (Flo 29.11.2026 waehlt b2, Auswahl R19-Auswahl/belohnung-r32): NUR Bilder, kein Einbau.
// Nur mit ?test&design=b2; js/app.js laedt dieses Modul und css/proben/r33-meister.css allein dann (tests/r33-meister.test.mjs).
// Die Zahlen sind BEISPIELWERTE fuer die Bilder (BEISPIEL unten), nicht der Spielstand. Kein Server, nichts kaufbar,
// keine Uhr, nichts verfaellt.
//
// Vier Stellen:
//   Ich (Sammlung)   Wand "Meisterstuecke" ueber den Plaetzen: 16 Stuecke, jedes ein 8x8-Mosaik, das sich mit dem
//                    Fortschritt fuellt (fertig: in Gold)
//   Ergebnis         eine Zeile "Meisterstueck Mattbilder: 42 von 64, f7 ist neu" in der Ergebnis-Karte
//   Arena (Bots)     genau EIN Vorschlag: das Stueck, das am naechsten am Ziel ist
//   Spielerkarte     der Titel eines fertigen Stuecks als Chip im Profilkopf
const AN = /(^| )b2( |$)/.test(document.documentElement.dataset.design || '');
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 8x8-Motive ('#' = Motiv), Zeile 1 oben
const MOTIV = {
  koenig: ['...##...', '..####..', '...##...', '..####..', '...##...', '..####..', '.######.', '.######.'],
  dame: ['.#.##.#.', '.######.', '..####..', '...##...', '..####..', '..####..', '.######.', '.######.'],
  turm: ['.#.##.#.', '.######.', '..####..', '..####..', '..####..', '..####..', '.######.', '.######.'],
  laeufer: ['...##...', '..#.##..', '..##.#..', '..####..', '...##...', '..####..', '.######.', '.######.'],
  springer: ['..###...', '.#####..', '##.###..', '...###..', '..####..', '.#####..', '.######.', '.######.'],
  bauer: ['........', '...##...', '..####..', '...##...', '..####..', '..####..', '.######.', '.######.'],
  krone: ['........', '#..##..#', '##.##.##', '########', '########', '.######.', '.######.', '........'],
  stern: ['...##...', '...##...', '########', '.######.', '..####..', '.##..##.', '##....##', '........'],
  bot: ['...##...', '...##...', '.######.', '#.#..#.#', '#.#..#.#', '########', '.######.', '........'],
  waage: ['...##...', '########', '#..##..#', '#..##..#', '##.##.##', '...##...', '..####..', '.######.'],
};

// Ziele. quelle: 'heute' = die App zaehlt es schon (Erfolge/Taten, Feld in Klammern), 'neu' = neu, aus den gespeicherten
// Partien ableitbar. ist/ziel = BEISPIEL fuer die Bilder.
export const STUECKE = [
  { id: 'mattbilder', name: 'Mattbilder', satz: 'Setze auf jedem der 64 Felder einmal Matt', quelle: 'neu', ist: 41, ziel: 64, motiv: 'atlas' },
  { id: 'lehrmeister', name: 'Lehrmeister-Siegel', satz: 'Besiege jeden Bot einmal ohne Hilfe', quelle: 'neu', ist: 14, ziel: 16, motiv: 'bot', titel: 'Lehrmeister' },
  { id: 'figurenmatt', name: 'Figurenmatt', satz: 'Setze Matt mit Bauer, Springer, Läufer, Turm und Dame', quelle: 'neu', ist: 3, ziel: 5, motiv: 'springer' },
  { id: 'saubere-hand', name: 'Saubere Hand', satz: 'Spiele 25 Partien ohne groben Fehler', quelle: 'neu', ist: 7, ziel: 25, motiv: 'laeufer' },
  { id: 'friedensstifter', name: 'Friedensstifter', satz: 'Spiele 30 Partien remis', quelle: 'heute', feld: 'remis', ist: 30, ziel: 30, motiv: 'waage', titel: 'Friedensstifter' },
  { id: 'bot-leiter', name: 'Bot-Leiter', satz: 'Besiege jeden Bot einmal', quelle: 'heute', feld: 'besiegt', ist: 11, ziel: 16, motiv: 'turm' },
  { id: 'ohne-netz', name: 'Ohne Netz', satz: 'Gewinne 100 Partien ohne Hinweis und Rücknahme', quelle: 'heute', feld: 'ohneNetz', ist: 37, ziel: 100, motiv: 'bauer' },
  { id: 'sternenhimmel', name: 'Sternenhimmel', satz: 'Sammle alle Sterne der Bot-Leiter', quelle: 'heute', feld: 'sterne', ist: 48, ziel: 48, motiv: 'stern', titel: 'Sternenkenner' },
  { id: 'weltenreise', name: 'Weltenreise', satz: 'Schließe alle Welten ab', quelle: 'heute', feld: 'welten', ist: 2, ziel: 4, motiv: 'krone' },
  { id: 'endgegner', name: 'Endgegner', satz: 'Besiege jeden Endgegner', quelle: 'heute', feld: 'endgegner', ist: 1, ziel: 4, motiv: 'koenig' },
  { id: 'schattenseite', name: 'Schattenseite', satz: 'Gewinne 50 Partien mit Schwarz', quelle: 'heute', feld: 'schwarzSiege', ist: 12, ziel: 50, motiv: 'dame' },
  { id: 'eroeffnungsbuch', name: 'Eröffnungsbuch', satz: 'Spiele 30 verschiedene Eröffnungen', quelle: 'heute', feld: 'eroeffnungen', ist: 9, ziel: 30, motiv: 'laeufer' },
  { id: 'raetselmeister', name: 'Rätselmeister', satz: 'Löse 200 Rätsel', quelle: 'heute', feld: 'raetsel', ist: 88, ziel: 200, motiv: 'springer' },
  { id: 'kartei', name: 'Kartei', satz: 'Löse 200 Rätsel aus deiner Kartei', quelle: 'heute', feld: 'kartei', ist: 140, ziel: 200, motiv: 'turm' },
  { id: 'siegesfolge', name: 'Siegesfolge', satz: 'Gewinne 10 Partien nacheinander', quelle: 'heute', feld: 'siegesfolge', ist: 6, ziel: 10, motiv: 'krone' },
  { id: 'hundert', name: 'Hundert Siege', satz: 'Gewinne 100 Partien', quelle: 'heute', feld: 'siege', ist: 64, ziel: 100, motiv: 'koenig' },
];
// Beispiel: Felder, auf denen schon Matt gesetzt wurde (41), f7 kommt nach der Partie dazu
const MATTFELDER = new Set(('a1 b1 c1 d1 e1 f1 g1 h1 a2 b2 g2 h2 a3 h3 a4 d4 e4 h4 a5 d5 e5 h5 a6 c6 f6 h6 a7 b7 g7 h7 a8 b8 c8 d8 e8 '
  + 'f8 g8 h8 c3 f3 e6').split(' '));

// Mosaik: 64 Zellen, die sich von unten links zeilenweise fuellen; ein fertiges Stueck ist golden
export function mosaik(st, { neu = '', groesse = 'gross' } = {}) {
  const fertig = st.ist >= st.ziel;
  const zellen = [];
  if (st.motiv === 'atlas') {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const feld = 'abcdefgh'[c] + (8 - r);
      const voll = MATTFELDER.has(feld) || feld === neu;
      zellen.push(`<rect x="${c + .07}" y="${r + .07}" width=".86" height=".86" rx=".14" class="${voll ? (feld === neu ? 'ms-neu' : 'ms-m') : 'ms-l'}"/>`);
    }
  } else {
    const n = Math.round(64 * Math.min(1, st.ist / st.ziel));
    const m = MOTIV[st.motiv];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const reihe = 7 - r;   // von unten
      const offen = reihe * 8 + c < n;
      const motiv = m[r][c] === '#';
      zellen.push(`<rect x="${c + .07}" y="${r + .07}" width=".86" height=".86" rx=".14" class="${offen ? (motiv ? 'ms-m' : 'ms-h') : 'ms-l'}"/>`);
    }
  }
  return `<svg class="ms-mosaik" data-groesse="${groesse}"${fertig ? ' data-fertig' : ''} viewBox="0 0 8 8" aria-hidden="true" focusable="false">`
    + `<g>${zellen.join('')}</g></svg>`;
}

function wand() {
  const fertig = STUECKE.filter((s) => s.ist >= s.ziel).length;
  const el = document.createElement('section');
  el.className = 'ms-wand';
  el.setAttribute('aria-label', 'Meisterstücke');
  el.innerHTML = `<h3 class="ms-titel"><span>Meisterstücke</span><small>${fertig} von ${STUECKE.length} fertig</small></h3>`
    + `<div class="ms-raster" role="list">${STUECKE.map((s) => {
      const f = s.ist >= s.ziel;
      return `<div class="ms-stueck" role="listitem"${f ? ' data-fertig' : ''} aria-label="${esc(s.name)}: ${s.ist} von ${s.ziel}${f ? ', fertig' : ''}">${mosaik(s)}`
        + `<b>${esc(s.name)}</b><span class="ms-stand">${f ? (s.titel ? 'Titel ' + esc(s.titel) : 'Fertig') : `${s.ist} von ${s.ziel}`}</span>`
        + `<span class="ms-satz">${esc(s.satz)}</span></div>`;
    }).join('')}</div>`;
  return el;
}

function vorschlag() {
  // genau EIN Vorschlag: das offene Stueck mit dem groessten Anteil
  const s = STUECKE.filter((x) => x.ist < x.ziel).sort((a, b) => b.ist / b.ziel - a.ist / a.ziel)[0];
  const el = document.createElement('div');
  el.className = 'ms-vorschlag';
  el.innerHTML = `${mosaik(s, { groesse: 'klein' })}<span class="ms-v-text"><small>Fast geschafft</small>`
    + `<b>Noch ${s.ziel - s.ist} Bots ohne Hilfe besiegen</b><span>${esc(s.name)} · ${s.ist} von ${s.ziel}</span></span>`;
  return el;
}

function zeile() {
  const s = { ...STUECKE[0], ist: STUECKE[0].ist + 1 };
  const el = document.createElement('div');
  el.className = 'ms-zeile';
  el.innerHTML = `${mosaik(s, { neu: 'f7', groesse: 'klein' })}<span><small>Meisterstück</small><b>${esc(s.name)}: ${s.ist} von ${s.ziel}</b>`
    + `<span>f7 ist neu</span></span>`;
  return el;
}

function chip() {
  const s = STUECKE.find((x) => x.titel && x.ist >= x.ziel);
  const el = document.createElement('span');
  el.className = 'pr-chip ms-chip';
  el.innerHTML = `${mosaik(s, { groesse: 'mini' })}<span>${esc(s.titel)}</span>`;
  return el;
}

function pruefe() {
  const sa = document.querySelector('.sa-screen .sa-plaetze');
  if (sa && !document.querySelector('.ms-wand')) sa.before(wand());
  const ar = document.querySelector('.screen.arena .inhalt');
  if (ar && !ar.querySelector('.ms-vorschlag')) ar.prepend(vorschlag());
  const erg = document.querySelector('.ergebnis-overlay.gefuellt .erg-feier');
  if (erg && !document.querySelector('.ms-zeile')) erg.after(zeile());
  const chips = document.querySelector('.pr-karte .pr-chips');
  if (chips && !chips.querySelector('.ms-chip')) chips.prepend(chip());
}

if (AN) {
  pruefe();
  new MutationObserver(pruefe).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  window.__r33meister = { an: true };
}
