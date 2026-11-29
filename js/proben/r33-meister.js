// T-056 Probe b2 Meisterstuecke (Flo 29.11.2026 waehlt b2, Auswahl R19-Auswahl/belohnung-r32): NUR Bilder, kein Einbau.
// Nur mit ?test&design=b2; js/app.js laedt dieses Modul und css/proben/r33-meister.css allein dann (tests/r33-meister.test.mjs).
// Die Zahlen sind BEISPIELWERTE fuer die Bilder (STUECKE unten), nicht der Spielstand. Kein Server, nichts kaufbar,
// keine Uhr, nichts verfaellt.
//
// Fassung "hochwertig" (Flo 29.11. zur ersten Fassung mit 8x8-Mosaik: "sehen billig aus"; Vorbilder
// Design-Buch Vorbilder/Spiele-Bilder 2026-11-29): jedes Stueck ist ein plastisches Abzeichen, eine Medaille mit
// Metallrahmen, dunklem Spiegel und einem eigenen Motiv mit dunkler Kontur. Der Fortschritt laeuft als Ring um die
// Medaille und als Balken darunter. Offen: Stahlrahmen, Motiv gedimmt. Fertig: Goldrahmen, Motiv in voller Farbe, ein
// Lichtstreifen zieht einmal darueber (bei "Bewegung aus" ein ruhiger Glanz).
//
// Vier Stellen:
//   Ich (Sammlung)   Wand "Meisterstuecke" ueber den Plaetzen: 16 Abzeichen-Karten
//   Ergebnis         eine Zeile "Mattbilder: 42 von 64, f7 ist neu" in der Ergebnis-Karte
//   Arena (Bots)     genau EIN Vorschlag: das Stueck, das am naechsten am Ziel ist
//   Spielerkarte     der Titel eines fertigen Stuecks als Chip im Profilkopf
const AN = /(^| )b2( |$)/.test(document.documentElement.dataset.design || '');
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Motive im Raster 64 x 64. Jede Form traegt die dunkle Kontur (CSS .ms-motiv), die Farben stehen hier, damit jedes
// Stueck auf einen Blick unterscheidbar ist (Design-Buch, Lehre VALORANT).
const stern = (cx, cy, r, f) => {
  const p = [];
  for (let i = 0; i < 10; i++) {
    const w = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    p.push(`${(cx + rr * Math.cos(w)).toFixed(1)} ${(cy + rr * Math.sin(w)).toFixed(1)}`);
  }
  return `<path d="M${p.join(' L')} Z" fill="${f}"/>`;
};
const rosette = (cx, cy, ra, ri, n, f) => {
  const p = [];
  for (let i = 0; i < n * 2; i++) {
    const w = (i * Math.PI) / n, rr = i % 2 ? ri : ra;
    p.push(`${(cx + rr * Math.cos(w)).toFixed(1)} ${(cy + rr * Math.sin(w)).toFixed(1)}`);
  }
  return `<path d="M${p.join(' L')} Z" fill="${f}"/>`;
};
const schwert = (drehung) => `<g transform="rotate(${drehung} 32 32)"><path d="M30 6 L34 6 L35.5 38 L28.5 38 Z" fill="#E3E8EF"/>`
  + '<rect x="21" y="38" width="22" height="5" rx="2" fill="#C9A14A"/><rect x="29.5" y="43" width="5" height="10" rx="1.5" fill="#6B4423"/>'
  + '<circle cx="32" cy="56" r="3.5" fill="#C9A14A"/></g>';
const MOTIV = {
  brett: '<rect x="10" y="22" width="44" height="32" rx="3" fill="#6E4B2E"/>'
    + [0, 1, 2, 3].map((r) => [0, 1, 2, 3].filter((c) => (r + c) % 2 === 0)
      .map((c) => `<rect x="${12 + c * 10}" y="${24 + r * 7}" width="10" height="7" fill="#EADCBF" stroke="none"/>`).join('')).join('')
    + '<path d="M20 20 L18 8 L25 13 L32 5 L39 13 L46 8 L44 20 Z" fill="#E9C46A"/>',
  siegel: '<path d="M24 42 L20 58 L27 54 L30 60 L32 44 Z" fill="#8E2A37"/><path d="M40 42 L44 58 L37 54 L34 60 L32 44 Z" fill="#8E2A37"/>'
    + rosette(32, 28, 21, 17, 14, '#B23A48') + '<circle cx="32" cy="28" r="12" fill="#D95562"/>' + stern(32, 28, 7, '#F6E3B4'),
  springer: '<path d="M18 56 L46 56 L45 48 L41 47 C43 37 45 25 39 16 C35 9 26 9 21 14 L12 25 L15 31 L23 29 L21 35 C17 39 18 44 21 47 L19 48 Z" fill="#EFE4CC"/>'
    + '<circle cx="27" cy="20" r="2.2" fill="#1B1A26"/>',
  schild: '<path d="M32 6 L53 13 L51 34 C49 46 41 53 32 58 C23 53 15 46 13 34 L11 13 Z" fill="#3F6FB5"/>'
    + '<path d="M32 12 L47 17 L45.5 34 C44 43 38 48 32 52 Z" fill="#5A8BD0" stroke="none"/>'
    + '<path d="M22 32 L29 40 L43 23" fill="none" stroke="#FFFFFF" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  waage: '<path d="M22 56 L42 56 L38 48 L26 48 Z" fill="#C9A14A"/><rect x="30" y="12" width="4" height="38" rx="1.5" fill="#D9DEE6"/>'
    + '<rect x="9" y="15" width="46" height="4.5" rx="2" fill="#D9DEE6"/><circle cx="32" cy="11" r="4" fill="#C9A14A"/>'
    + '<path d="M13 19.5 L7 35 M13 19.5 L19 35 M51 19.5 L45 35 M51 19.5 L57 35" fill="none" stroke="#8C95A3" stroke-width="1.5"/>'
    + '<path d="M5 35 Q13 44 21 35 Z" fill="#C9A14A"/><path d="M43 35 Q51 44 59 35 Z" fill="#C9A14A"/>',
  turm: '<path d="M18 56 L46 56 L44 47 L41 47 L39 27 L44 27 L44 13 L38.5 13 L38.5 18 L34.5 18 L34.5 13 L29.5 13 L29.5 18 L25.5 18 L25.5 13 L20 13 L20 27 L25 27 L23 47 L20 47 Z" fill="#9AA8BC"/>'
    + '<path d="M29 40 L29 33 Q32 29 35 33 L35 40 Z" fill="#2A2F3A"/>',
  bauer: '<circle cx="32" cy="17" r="8.5" fill="#EFE4CC"/><path d="M23 30 Q32 25 41 30 L43 45 L47 47 L47 56 L17 56 L17 47 L21 45 Z" fill="#EFE4CC"/>',
  sterne: stern(32, 33, 20, '#F2C14E') + stern(13, 14, 8, '#F6D77E') + stern(52, 13, 7, '#F6D77E'),
  welt: '<circle cx="32" cy="32" r="23" fill="#2F7F95"/>'
    + '<path d="M18 20 C24 16 30 18 30 24 C30 30 22 30 22 36 C22 42 16 40 13 34 C12 28 14 23 18 20 Z" fill="#6CC08A"/>'
    + '<path d="M38 14 C46 16 52 22 54 30 C50 32 46 28 42 30 C38 32 40 38 44 42 C40 48 34 46 34 40 C34 34 30 30 34 24 C36 20 34 16 38 14 Z" fill="#6CC08A"/>'
    + '<ellipse cx="32" cy="32" rx="23" ry="9" fill="none" stroke="#FFFFFF" stroke-opacity=".35" stroke-width="1.5"/>',
  schwerter: schwert(-38) + schwert(38),
  mond: '<path d="M40 7 A25 25 0 1 0 57 45 A19 19 0 1 1 40 7 Z" fill="#C3D1EA"/>' + stern(48, 20, 6, '#F6E3B4'),
  buch: '<path d="M5 18 L5 54 Q19 48 32 54 Q45 48 59 54 L59 18 Q45 12 32 18 Q19 12 5 18 Z" fill="#7A2E3A"/>'
    + '<path d="M9 16 Q21 11 32 17 L32 50 Q21 44 9 49 Z" fill="#F4EBD8"/><path d="M55 16 Q43 11 32 17 L32 50 Q43 44 55 49 Z" fill="#E8DCC2"/>'
    + '<path d="M14 24 Q21 21 28 24 M14 31 Q21 28 28 31 M14 38 Q21 35 28 38 M36 24 Q43 21 50 24 M36 31 Q43 28 50 31" fill="none" stroke="#B9A88A" stroke-width="1.6"/>',
  puzzle: '<path d="M12 18 H25 C22 9 38 9 35 18 H48 V30 C57 27 57 43 48 40 V52 H35 C38 61 22 61 25 52 H12 V40 C21 43 21 27 12 30 Z" fill="#7DBE6A"/>',
  lupe: '<rect x="38" y="36" width="8" height="24" rx="3" transform="rotate(-45 42 48)" fill="#6B4423"/>'
    + '<circle cx="27" cy="27" r="17" fill="#C9CED6"/><circle cx="27" cy="27" r="11.5" fill="#8FC7E0"/>'
    + '<path d="M20 22 Q23 18 28 18" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>',
  flamme: '<path d="M32 4 C40 16 51 23 49 38 C48 51 39 58 32 58 C23 58 15 51 15 40 C15 30 23 26 25 15 C29 21 30 25 32 28 C35 21 35 13 32 4 Z" fill="#E8743B"/>'
    + '<path d="M32 30 C37 37 41 41 40 48 C39 54 35 56 32 56 C28 56 24 53 24 48 C24 42 29 40 30 34 C31 37 32 37 32 30 Z" fill="#F7C653"/>',
  krone: '<path d="M10 46 L7 18 L21 30 L32 11 L43 30 L57 18 L54 46 Z" fill="#E9C46A"/>'
    + '<rect x="9" y="44" width="46" height="10" rx="2.5" fill="#C9A14A"/><circle cx="32" cy="49" r="3.4" fill="#C0392B"/>'
    + '<circle cx="19" cy="49" r="2.4" fill="#2E86AB"/><circle cx="45" cy="49" r="2.4" fill="#2E86AB"/>',
};

// Farbschimmer im Spiegel je Motiv (unter dem Motiv, damit jedes Stueck eine eigene Farbe hat wie die Ligen der Vorbilder)
const TON = { brett: '#8A5A34', siegel: '#9E2B3B', springer: '#3D5A80', schild: '#2B5BA8', waage: '#1F7A72', turm: '#4A5A78',
  bauer: '#3F7A4E', sterne: '#3B3A8C', welt: '#1D6E86', schwerter: '#8C2F2F', mond: '#283E78', buch: '#7A2E3A', puzzle: '#2F7A3A',
  lupe: '#2A7091', flamme: '#A8461F', krone: '#5B3B8C' };

// Ziele. quelle: 'heute' = die App zaehlt es schon (Erfolge/Taten, Feld in Klammern), 'neu' = neu, aus den gespeicherten
// Partien ableitbar. ist/ziel = BEISPIEL fuer die Bilder.
export const STUECKE = [
  { id: 'mattbilder', name: 'Mattbilder', satz: 'Setze auf jedem der 64 Felder einmal Matt', quelle: 'neu', ist: 41, ziel: 64, motiv: 'brett' },
  { id: 'lehrmeister', name: 'Lehrmeister-Siegel', satz: 'Besiege jeden Bot einmal ohne Hilfe', quelle: 'neu', ist: 14, ziel: 16, motiv: 'siegel', titel: 'Lehrmeister' },
  { id: 'figurenmatt', name: 'Figurenmatt', satz: 'Setze Matt mit Bauer, Springer, Läufer, Turm und Dame', quelle: 'neu', ist: 3, ziel: 5, motiv: 'springer' },
  { id: 'saubere-hand', name: 'Saubere Hand', satz: 'Spiele 25 Partien ohne groben Fehler', quelle: 'neu', ist: 7, ziel: 25, motiv: 'schild' },
  { id: 'friedensstifter', name: 'Friedensstifter', satz: 'Spiele 30 Partien remis', quelle: 'heute', feld: 'remis', ist: 30, ziel: 30, motiv: 'waage', titel: 'Friedensstifter' },
  { id: 'bot-leiter', name: 'Bot-Leiter', satz: 'Besiege jeden Bot einmal', quelle: 'heute', feld: 'besiegt', ist: 11, ziel: 16, motiv: 'turm' },
  { id: 'ohne-netz', name: 'Ohne Netz', satz: 'Gewinne 100 Partien ohne Hinweis und Rücknahme', quelle: 'heute', feld: 'ohneNetz', ist: 37, ziel: 100, motiv: 'bauer' },
  { id: 'sternenhimmel', name: 'Sternenhimmel', satz: 'Sammle alle Sterne der Bot-Leiter', quelle: 'heute', feld: 'sterne', ist: 48, ziel: 48, motiv: 'sterne', titel: 'Sternenkenner' },
  { id: 'weltenreise', name: 'Weltenreise', satz: 'Schließe alle Welten ab', quelle: 'heute', feld: 'welten', ist: 2, ziel: 4, motiv: 'welt' },
  { id: 'endgegner', name: 'Endgegner', satz: 'Besiege jeden Endgegner', quelle: 'heute', feld: 'endgegner', ist: 1, ziel: 4, motiv: 'schwerter' },
  { id: 'schattenseite', name: 'Schattenseite', satz: 'Gewinne 50 Partien mit Schwarz', quelle: 'heute', feld: 'schwarzSiege', ist: 12, ziel: 50, motiv: 'mond' },
  { id: 'eroeffnungsbuch', name: 'Eröffnungsbuch', satz: 'Spiele 30 verschiedene Eröffnungen', quelle: 'heute', feld: 'eroeffnungen', ist: 9, ziel: 30, motiv: 'buch' },
  { id: 'raetselmeister', name: 'Rätselmeister', satz: 'Löse 200 Rätsel', quelle: 'heute', feld: 'raetsel', ist: 88, ziel: 200, motiv: 'puzzle' },
  { id: 'kartei', name: 'Kartei', satz: 'Löse 200 Rätsel aus deiner Kartei', quelle: 'heute', feld: 'kartei', ist: 140, ziel: 200, motiv: 'lupe' },
  { id: 'siegesfolge', name: 'Siegesfolge', satz: 'Gewinne 10 Partien nacheinander', quelle: 'heute', feld: 'siegesfolge', ist: 6, ziel: 10, motiv: 'flamme' },
  { id: 'hundert', name: 'Hundert Siege', satz: 'Gewinne 100 Partien', quelle: 'heute', feld: 'siege', ist: 64, ziel: 100, motiv: 'krone' },
];

// Verlaeufe einmal je Seite (url(#...) gilt im ganzen Dokument)
function vorrat() {
  if (document.getElementById('ms-vorrat')) return;
  const d = document.createElement('div');
  d.innerHTML = '<svg id="ms-vorrat" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute"><defs>'
    + '<linearGradient id="ms-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F3DEA2"/><stop offset=".5" stop-color="#C9A14A"/><stop offset="1" stop-color="#8A6A26"/></linearGradient>'
    + '<linearGradient id="ms-stahl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E6EAF0"/><stop offset=".55" stop-color="#8C95A3"/><stop offset="1" stop-color="#4A515C"/></linearGradient>'
    + '<radialGradient id="ms-spiegel" cx=".5" cy=".38" r=".7"><stop offset="0" stop-color="#343A48"/><stop offset="1" stop-color="#11131A"/></radialGradient>'
    + '<radialGradient id="ms-spiegel-gold" cx=".5" cy=".38" r=".7"><stop offset="0" stop-color="#4A3B1C"/><stop offset="1" stop-color="#16120A"/></radialGradient>'
    + '<clipPath id="ms-rund"><circle cx="50" cy="50" r="38"/></clipPath>'
    + '</defs></svg>';
  document.body.append(d.firstChild);
}

// Abzeichen: Ring (Fortschritt), Metallrahmen, Spiegel, Motiv, Lichtkante; fertig mit Lichtstreifen
export function abzeichen(st, { groesse = 'gross', ist = st.ist } = {}) {
  const fertig = ist >= st.ziel;
  const anteil = Math.max(0, Math.min(100, Math.round((100 * ist) / st.ziel)));
  return `<svg class="ms-abz" data-groesse="${groesse}"${fertig ? ' data-fertig' : ''} data-motiv="${st.motiv}" data-ist="${ist}" data-ziel="${st.ziel}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">`
    + '<circle class="ms-spur" cx="50" cy="50" r="46"/>'
    + `<circle class="ms-lauf" cx="50" cy="50" r="46" pathLength="100" stroke-dasharray="${anteil} 100" transform="rotate(-90 50 50)"/>`
    + `<circle class="ms-rahmen" cx="50" cy="50" r="39.5" fill="url(#${fertig ? 'ms-gold' : 'ms-stahl'})"/>`
    + `<circle class="ms-spiegel" cx="50" cy="50" r="32" fill="url(#${fertig ? 'ms-spiegel-gold' : 'ms-spiegel'})"/>`
    + `<circle class="ms-ton" cx="50" cy="50" r="31" fill="${TON[st.motiv] || '#3A4256'}"/>`
    + `<g class="ms-motiv" transform="translate(23 23) scale(.844)">${MOTIV[st.motiv]}</g>`
    + '<path class="ms-licht" d="M22 44 A28 28 0 0 1 78 44 Q50 32 22 44 Z"/>'
    + (fertig ? '<g clip-path="url(#ms-rund)"><rect class="ms-glanz" x="-30" y="-10" width="16" height="120" transform="skewX(-18)"/></g>' : '')
    + '</svg>';
}

const balken = (ist, ziel, neu = 0) => `<span class="ms-balken" aria-hidden="true"><span class="ms-fuell" style="width:${((100 * Math.min(ist, ziel)) / ziel).toFixed(1)}%">`
  + `${neu ? `<span class="ms-neu" style="width:${((100 * neu) / Math.max(1, ist)).toFixed(1)}%"></span>` : ''}</span></span>`;

function wand() {
  vorrat();
  const fertig = STUECKE.filter((s) => s.ist >= s.ziel).length;
  const el = document.createElement('section');
  el.className = 'ms-wand';
  el.setAttribute('aria-label', 'Meisterstücke');
  el.innerHTML = `<h3 class="ms-titel"><span>Meisterstücke</span><small><b>${fertig}</b> von ${STUECKE.length} fertig</small></h3>`
    + `<div class="ms-raster" role="list">${STUECKE.map((s) => {
      const f = s.ist >= s.ziel;
      return `<div class="ms-stueck" role="listitem"${f ? ' data-fertig' : ''} aria-label="${esc(s.name)}: ${s.ist} von ${s.ziel}${f ? ', fertig' : ''}">`
        + abzeichen(s) + `<b class="ms-name">${esc(s.name)}</b>`
        + (f ? `<span class="ms-lohn">${s.titel ? 'Titel ' + esc(s.titel) : 'Geschafft'}</span>`
          : `${balken(s.ist, s.ziel)}<span class="ms-stand">${s.ist} von ${s.ziel}</span>`)
        + `<span class="ms-satz">${esc(s.satz)}</span></div>`;
    }).join('')}</div>`;
  return el;
}

function vorschlag() {
  vorrat();
  // genau EIN Vorschlag: das offene Stueck mit dem groessten Anteil
  const s = STUECKE.filter((x) => x.ist < x.ziel).sort((a, b) => b.ist / b.ziel - a.ist / a.ziel)[0];
  const el = document.createElement('div');
  el.className = 'ms-vorschlag';
  el.innerHTML = `${abzeichen(s, { groesse: 'mittel' })}<span class="ms-v-text"><small>Fast geschafft</small>`
    + `<b>Noch ${s.ziel - s.ist} Bots ohne Hilfe besiegen</b>${balken(s.ist, s.ziel)}<span>${esc(s.name)} · ${s.ist} von ${s.ziel}</span></span>`;
  return el;
}

function zeile() {
  vorrat();
  const s = STUECKE[0], ist = s.ist + 1;
  const el = document.createElement('div');
  el.className = 'ms-zeile';
  el.innerHTML = `${abzeichen(s, { groesse: 'klein', ist })}<span class="ms-z-text"><small>Meisterstück</small><b>${esc(s.name)}: ${ist} von ${s.ziel}</b>`
    + `${balken(ist, s.ziel, 1)}<span>f7 ist neu</span></span>`;
  return el;
}

function chip() {
  vorrat();
  const s = STUECKE.find((x) => x.titel && x.ist >= x.ziel);
  const el = document.createElement('span');
  el.className = 'pr-chip ms-chip';
  el.innerHTML = `${abzeichen(s, { groesse: 'mini' })}<span>${esc(s.titel)}</span>`;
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
