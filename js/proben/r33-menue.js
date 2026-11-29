// T-076 Neustart (29.11.2026, Flo zu m1 bis m3: "sah nicht so clean aus ... ueberdenke das noch mal ganz neu"): drei neue
// Richtungen NUR fuer die Leiste (Start, Bots, Liga, Ich). Nur mit ?test&design=n1|n2|n3; js/app.js laedt dieses Modul und
// css/proben/r33-menue.css allein dann. Ohne Schalter laeuft hiervon nichts (tests/r33-menue.test.mjs).
//
//   n1 Glyphe   flache Leiste bis an den Rand, volle Symbole in einer Farbe, der gewaehlte Reiter wird hell und traegt
//               oben eine kurze Goldkante
//   n2 Faecher  Leiste in vier Faechern, der gewaehlte wird breiter, heller und zeigt als einziger sein Wort;
//               Symbole zweifarbig (eine Farbe in zwei Helligkeiten)
//   n3 Insel    schwebende Kapsel wie heute, Symbole als feine Linie, der gewaehlte Reiter ist ein umgekehrter Knopf
//               (hell auf dunkel, dunkel auf hell)
// Gemeinsam (Massstab "clean"): ein Raster (48), eine Formsprache je Richtung, nur currentColor (die Farbe kommt aus dem
// Modus), kein Gold im Symbol, kein Glanz, kein Funkeln. Gold hoechstens als eine kleine Markierung (n1).
// n4 (29.11. abends, Flos Vorbild Spiele-Bilder 2026-11-29/3 Menue-Leiste Symbole.png): "clean" heisst bei Flo sauber
// verarbeitet, nicht flach. Gleich breite Felder mit feinen Trennlinien und leichtem Verlauf, grosse plastische vollfarbige
// Symbole mit dunkler Kontur, das gewaehlte Feld breiter und heller, Symbol angehoben, nur dort das Wort (dick, mit Kontur);
// das Spiel-Feld (Bots) traegt eine Goldflaeche; ein rotes Zahl-Abzeichen oben rechts am Symbol (Beispiel "2" an Ich).
// Eigene Symbole, nur die Bauart des Vorbilds, keine fremde Grafik.
const N = ((document.documentElement.dataset.design || '').match(/(^| )(n[1-4])( |$)/) || [])[2] || null;

// Umrisse im 48er Raster; "aus" sind Aussparungen (evenodd), "teil" die zweite Ebene fuer n2
const FORM = {
  heim: { haus: 'M8 22.5 24 9l16 13.5V38a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3z', tuer: 'M20 41V31a4 4 0 0 1 8 0v10z',
    dach: 'M5 23.5 24 7.5l19 16-2.6 3L24 12.7 7.6 26.5z' },
  bots: { kopf: 'M9 22a7 7 0 0 1 7-7h16a7 7 0 0 1 7 7v11a7 7 0 0 1-7 7H16a7 7 0 0 1-7-7z', fuehler: 'M22.5 15V9h3v6z',
    kugel: 'M24 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z', augen: 'M18.5 23a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zm11 0a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z' },
  liga: { schild: 'M24 5 40 10.5V22c0 10.5-6.8 17.3-16 21-9.2-3.7-16-10.5-16-21V10.5z', krone: 'M16.5 30 15 18.5l5.5 4.5L24 16l3.5 7 5.5-4.5L31.5 30z' },
  ich: { kopf: 'M24 6a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z', koerper: 'M7 41c0-8.5 7.6-14 17-14s17 5.5 17 14a1.5 1.5 0 0 1-1.5 1.5h-31A1.5 1.5 0 0 1 7 41z' },
};

// n1: volle Glyphen, Details ausgespart
function glyphe(n) {
  const f = FORM[n];
  const d = { heim: f.haus + f.tuer, bots: f.kopf + f.augen + f.fuehler + f.kugel, liga: f.schild + f.krone, ich: f.kopf + f.koerper }[n];
  return `<path fill="currentColor" fill-rule="evenodd" d="${d}"/>`;
}
// n2: eine Farbe in zwei Helligkeiten, die tragende Form voll, der Koerper zurueckgenommen
function zweiton(n) {
  const f = FORM[n];
  const leise = (d) => `<path fill="currentColor" fill-opacity=".45" fill-rule="evenodd" d="${d}"/>`;
  const voll = (d) => `<path fill="currentColor" fill-rule="evenodd" d="${d}"/>`;
  return {
    heim: leise(f.haus + f.tuer) + voll(f.dach),
    bots: leise(f.kopf + f.augen) + voll(f.augen + f.fuehler + f.kugel),
    liga: leise(f.schild + f.krone) + voll(f.krone),
    ich: leise(f.koerper) + voll(f.kopf),
  }[n];
}
// n3: feine Linie, gleiche Strichstaerke ueberall, runde Enden
function linie(n) {
  const s = 'fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"';
  return {
    heim: `<path ${s} d="M9 22.5 24 10l15 12.5V38a2.5 2.5 0 0 1-2.5 2.5h-25A2.5 2.5 0 0 1 9 38z"/><path ${s} d="M20 40.5V32a4 4 0 0 1 8 0v8.5"/>`,
    bots: `<rect ${s} x="9.5" y="15.5" width="29" height="24" rx="7"/><path ${s} d="M24 15.5V9"/><circle fill="currentColor" cx="24" cy="7" r="3"/>`
      + `<circle fill="currentColor" cx="18.5" cy="26.5" r="3"/><circle fill="currentColor" cx="29.5" cy="26.5" r="3"/>`,
    liga: `<path ${s} d="M24 6 39 11.2V22c0 9.8-6.3 16.2-15 19.8C15.3 38.2 9 31.8 9 22V11.2z"/><path ${s} d="M17.5 29 16.5 20l5 4L24 18.5l2.5 5.5 5-4-1 9z"/>`,
    ich: `<circle ${s} cx="24" cy="15" r="7.5"/><path ${s} d="M9 40.5c0-7.8 6.7-12.5 15-12.5s15 4.7 15 12.5"/>`,
  }[n];
}

// n4: plastisch, vollfarbig, dunkle Kontur; je Symbol eigene Verlaeufe (ids einmalig, jedes Symbol steht einmal im Dokument)
const KONTUR = 'stroke="#1B1A26" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"';
const verlauf = (id, a, b) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const glanz = (d) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.6" stroke-linecap="round"/>`;
function plastisch(n) {
  return {
    heim: `<defs>${verlauf('r33p-dach', '#FF7A55', '#D8391F')}${verlauf('r33p-wand', '#FFF6E2', '#EFCF97')}${verlauf('r33p-tuer', '#B8733F', '#7A4321')}</defs>`
      + `<rect x="30.5" y="9.5" width="6" height="10" rx="1" fill="url(#r33p-dach)" ${KONTUR}/>`
      + `<path d="M11 24v15a2.5 2.5 0 0 0 2.5 2.5h21A2.5 2.5 0 0 0 37 39V24z" fill="url(#r33p-wand)" ${KONTUR}/>`
      + `<path d="M5.5 25.5 24 9l18.5 16.5-3.4 3.2L24 15.6 8.9 28.7z" fill="url(#r33p-dach)" ${KONTUR}/>`
      + `<path d="M19.8 41.5V32.5a4.2 4.2 0 0 1 8.4 0v9z" fill="url(#r33p-tuer)" ${KONTUR}/>` + glanz('M10.5 24.6 24 12.6'),
    bots: `<defs>${verlauf('r33p-bot', '#C3A8FF', '#7553DF')}${verlauf('r33p-kugel', '#FF8A73', '#D93A28')}</defs>`
      + `<path d="M24 16V9" ${KONTUR} fill="none"/><circle cx="24" cy="6.8" r="3.6" fill="url(#r33p-kugel)" ${KONTUR}/>`
      + `<rect x="4.5" y="23" width="5" height="10" rx="2.2" fill="url(#r33p-bot)" ${KONTUR}/><rect x="38.5" y="23" width="5" height="10" rx="2.2" fill="url(#r33p-bot)" ${KONTUR}/>`
      + `<rect x="8.5" y="15.5" width="31" height="26" rx="8.5" fill="url(#r33p-bot)" ${KONTUR}/>`
      + `<rect x="13" y="21.5" width="22" height="12.5" rx="6.2" fill="#2A2350" ${KONTUR}/>`
      + `<circle cx="19" cy="27.7" r="3" fill="#7CF5FF"/><circle cx="29" cy="27.7" r="3" fill="#7CF5FF"/>` + glanz('M13 18.8h17'),
    liga: `<defs>${verlauf('r33p-rand', '#FFE38F', '#D4931A')}${verlauf('r33p-feld', '#74B9FF', '#2C68D2')}${verlauf('r33p-krone', '#FFFFFF', '#C9D4E5')}</defs>`
      + `<path d="M24 3.8 41.5 9.8V22c0 11.2-7.2 18.2-17.5 22.4C13.7 40.2 6.5 33.2 6.5 22V9.8z" fill="url(#r33p-rand)" ${KONTUR}/>`
      + `<path d="M24 8.6 37 13v9c0 8.6-5.3 14.2-13 17.6C16.3 36.2 11 30.6 11 22v-9z" fill="url(#r33p-feld)" stroke="#1B1A26" stroke-width="2" stroke-linejoin="round"/>`
      + `<path d="M16.6 29.5 15.4 19l5.2 4.2L24 16.6l3.4 6.6 5.2-4.2-1.2 10.5z" fill="url(#r33p-krone)" ${KONTUR}/>` + glanz('M12.6 14.6 23 11'),
    ich: `<defs>${verlauf('r33p-kopf', '#A8E4FF', '#4BA3F0')}${verlauf('r33p-koerper', '#62C4FF', '#2873E0')}</defs>`
      + `<path d="M7.5 41.2c0-8.8 7.4-14.2 16.5-14.2s16.5 5.4 16.5 14.2a2.3 2.3 0 0 1-2.3 2.3H9.8a2.3 2.3 0 0 1-2.3-2.3z" fill="url(#r33p-koerper)" ${KONTUR}/>`
      + `<circle cx="24" cy="15" r="8.6" fill="url(#r33p-kopf)" ${KONTUR}/>` + glanz('M18.6 12.2a6 6 0 0 1 4.6-3.6'),
  }[n];
}

const ZEICHNE = { n1: glyphe, n2: zweiton, n3: linie, n4: plastisch };
const REITER_SYMBOL = { heim: 'heim', arena: 'bots', bestenliste: 'liga', ich: 'ich' };
export function symbol(name, n = N) {
  return `<svg class="sy r33-sy" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${ZEICHNE[n](name)}</svg>`;
}

function tauscheLeiste() {
  for (const k of document.querySelectorAll('.reiter-leiste .reiter[data-reiter]')) {
    if (k.querySelector('.r33-sy')) continue;
    const name = REITER_SYMBOL[k.dataset.reiter];
    const alt = k.querySelector('svg');
    if (!name || !alt) continue;
    alt.insertAdjacentHTML('beforebegin', symbol(name));
    alt.remove();
    // n4: Zahl-Abzeichen als Beispiel an Ich (z. B. zwei neue Erfolge); nur Bild, Vorleser hoeren es nicht
    if (N === 'n4' && name === 'ich' && !k.querySelector('.r33-abz')) k.insertAdjacentHTML('beforeend', '<i class="r33-abz" aria-hidden="true">2</i>');
  }
}

if (N) {
  tauscheLeiste();
  // die Leiste entsteht erst mit dem ersten Reiter-Screen (js/app.js baueReiter): auf sie warten, danach ruhig bleiben
  const mo = new MutationObserver(() => {
    tauscheLeiste();
    if (document.querySelector('.reiter-leiste .r33-sy')) mo.disconnect();
  });
  if (!document.querySelector('.reiter-leiste .r33-sy')) mo.observe(document.body, { childList: true, subtree: true });
  window.__r33 = { n: N };
}
