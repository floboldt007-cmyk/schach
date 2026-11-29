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
const N = ((document.documentElement.dataset.design || '').match(/(^| )(n[1-3])( |$)/) || [])[2] || null;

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

const ZEICHNE = { n1: glyphe, n2: zweiton, n3: linie };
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
