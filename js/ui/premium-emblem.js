// Das Premium-Wappen an EINER Stelle (T-023, 28.11.2026): die Premium-Seite (js/ui/premium.js, Flos Massstab "peak", emblem) und
// das Premium-Zeichen an der eigenen Visitenkarte (js/ui/visitenkarte.js, kroneAllein) zeichnen dieselbe Krone. Farben setzt das CSS per Klasse
// (css/premium.css fuer die Seite, css/visitenkarte.css fuer die Karte).
//
//   emblem()      Krone auf einer Scheibe mit Strahlenkranz und drei Funkeln (viewBox 0 0 120 120)
//   kroneAllein() nur die Krone mit Band und Steinen, eng zugeschnitten (fuer die Krone am Profilbild)

// Krone, Band, Steine und Spitzen: dieselben Pfade in beiden Formen
const KRONE = `<path class="pm-krone" d="M37 74 33 47l13.5 11L60 38l13.5 20L87 47l-4 27z"/>
    <path class="pm-krone-band" d="M37.5 74h45v7.5h-45z"/>
    <circle class="pm-stein pm-stein-mitte" cx="60" cy="63" r="4.2"/>
    <circle class="pm-stein" cx="46" cy="66" r="2.6"/><circle class="pm-stein" cx="74" cy="66" r="2.6"/>
    <circle class="pm-spitze" cx="33" cy="46" r="3"/><circle class="pm-spitze" cx="60" cy="37" r="3.4"/><circle class="pm-spitze" cx="87" cy="46" r="3"/>`;

// Eigenes Wappen: Krone auf einer Scheibe mit Strahlenkranz und drei Funkeln (SVG, Farben aus den Tokens per Klasse)
export function emblem() {
  const strahlen = Array.from({ length: 16 }, (_, i) => {
    const w = (i * 22.5) * Math.PI / 180;
    const [x1, y1, x2, y2] = [60 + Math.cos(w) * 44, 60 + Math.sin(w) * 44, 60 + Math.cos(w) * 57, 60 + Math.sin(w) * 57];
    return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}"/>`;
  }).join('');
  const funkel = (x, y, s, k) => `<path class="pm-funkel ${k}" d="M${x} ${y - s}C${x + s * .18} ${y - s * .18} ${x + s * .18} ${y - s * .18} ${x + s} ${y}`
    + `C${x + s * .18} ${y + s * .18} ${x + s * .18} ${y + s * .18} ${x} ${y + s}C${x - s * .18} ${y + s * .18} ${x - s * .18} ${y + s * .18} ${x - s} ${y}`
    + `C${x - s * .18} ${y - s * .18} ${x - s * .18} ${y - s * .18} ${x} ${y - s}z"/>`;
  return `<svg class="pm-emblem" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
    <g class="pm-strahlen">${strahlen}</g>
    <circle class="pm-scheibe" cx="60" cy="60" r="40"/>
    <circle class="pm-scheibe-rand" cx="60" cy="60" r="35"/>
    ${KRONE}
    ${funkel(21, 28, 7, 'f1')}${funkel(100, 22, 5, 'f2')}${funkel(103, 92, 6, 'f3')}
  </svg>`;
}

// Nur die Krone: Rahmen 29..91 x 33..83 (Spitzen und Band mit Strich)
export function kroneAllein() {
  return `<svg class="pm-krone-allein" viewBox="29 33 62 50" aria-hidden="true" focusable="false">${KRONE}</svg>`;
}
