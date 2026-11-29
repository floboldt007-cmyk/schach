// T-076 (29.11.2026, Flo: "kreativ, muss clean sein"): Liga-Wappen der Design-Probe m1 bis m3, je Liga ein SVG unter
// assets/liga/proben/<m>/<liga>.svg. Nur fuer ?test&design=m1|m2|m3 (js/proben/r32-menue-liga.js tauscht die Bildquellen).
// Pracht steigt mit der Liga (Design-Buch, Lehre LoL), jede Liga hat ihr eigenes Material (Lehre VALORANT). Die Figuren
// sind dieselben Pfade wie in assets/liga/*.svg, damit die Wappen zur App gehoeren.
//
//   m1 Plastik   dicke dunkle Kontur, Wulst-Licht oben, Schatten unten, Figur in Elfenbein; ab Silber Fluegel, ab Gold ein Stein,
//                Krone mit goldener Krone obenauf
//   m2 Emaille   flache Emaille in einer Metallfassung, weisse Figur; jede Liga hat ihre eigene Umrissform
//   m3 Juwel     geschliffener Stein mit Facetten, je Liga ein feinerer Schliff; Krone in goldener Fassung mit Krone
//
//   node werkzeuge/r32-wappen.mjs        schreibt 18 Dateien
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KONTUR = '#1C1B19';

// Figuren aus assets/liga/*.svg (Raum 35..65 x 36..92)
const FIGUR = {
  bauer: '<circle cx="50" cy="52" r="7.5"/><path d="M44 60h12c0 6 3 12 7 18l2 6H35l2-6c4-6 7-12 7-18z"/><rect x="35" y="86" width="30" height="6" rx="3"/>',
  springer: '<path d="M38 84l3-10c2-6 6-10 11-13l-6 1-6 4-4-3 3-6c3-6 7-10 13-12l2-6 4 5c9 2 15 9 16 18 1 8-1 15-6 22z"/><rect x="35" y="86" width="30" height="6" rx="3"/>',
  laeufer: '<circle cx="50" cy="43" r="3.4"/><path d="M50 47c-8 6-12 13-12 20 0 6 3 10 7 12l-3 5h16l-3-5c4-2 7-6 7-12 0-7-4-14-12-20z"/><rect x="35" y="86" width="30" height="6" rx="3"/>',
  turm: '<path d="M36 46h6v6h5v-6h6v6h5v-6h6v12l-4 3v15l4 8H36l4-8V61l-4-3z"/><rect x="35" y="86" width="30" height="6" rx="3"/>',
  dame: '<circle cx="35" cy="47" r="3.6"/><circle cx="50" cy="41" r="3.6"/><circle cx="65" cy="47" r="3.6"/><path d="M36 51l7 9 7-14 7 14 7-9-4 25-1 8H41l-1-8z"/><rect x="35" y="86" width="30" height="6" rx="3"/>',
  koenig: '<path d="M47.5 36h5v5h5v5h-5v5h-5v-5h-5v-5h5z"/><path d="M38 84l2-14c-5-4-6-9-3-13 4-5 9-5 13 0 4-5 9-5 13 0 3 4 2 9-3 13l2 14z"/><rect x="35" y="86" width="30" height="6" rx="3"/>',
};
const LIGEN = Object.keys(FIGUR);
// Material je Liga: hell, mitte, tief
const STOFF = {
  bauer: ['#D6A46E', '#9A6532', '#5A3618'],     // Holz
  springer: ['#EDB27A', '#B8733A', '#6A3B19'],  // Bronze
  laeufer: ['#F2F5FA', '#AEB8C7', '#5E6878'],   // Silber
  turm: ['#F3DEA2', '#C9A14A', '#7E5F20'],      // Gold
  dame: ['#DDF7FF', '#5EBCE0', '#215F86'],      // Diamant
  koenig: ['#F6A0B2', '#C22F4C', '#5E0D22'],    // Krone (Rubin)
};
const GOLD = ['#F3DEA2', '#C9A14A', '#7E5F20'];

const svg = (id, innen, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120" aria-hidden="true">
<defs>${defs}</defs>
${innen}
</svg>
`;
const verlauf = (id, [h, m, t], x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${h}"/><stop offset=".55" stop-color="${m}"/><stop offset="1" stop-color="${t}"/></linearGradient>`;

// ---------- m1 Plastik ----------
const SCHILD = 'M50 14 L84 24 V60 C84 86 68 102 50 110 C32 102 16 86 16 60 V24 Z';
const SCHILD_INNEN = 'M50 21 L77 29 V60 C77 81 64 94 50 101 C36 94 23 81 23 60 V29 Z';
function fluegel(farbe, gross) {
  const s = gross ? 1.25 : 1;
  const links = `M18 ${40} C${18 - 12 * s} ${36} ${18 - 16 * s} ${48} ${18 - 14 * s} ${62} C${18 - 8 * s} ${58} ${18 - 6 * s} ${66} 18 ${72} Z`;
  const rechts = `M82 40 C${82 + 12 * s} 36 ${82 + 16 * s} 48 ${82 + 14 * s} 62 C${82 + 8 * s} 58 ${82 + 6 * s} 66 82 72 Z`;
  return `<g fill="url(#${farbe})" stroke="${KONTUR}" stroke-width="3" stroke-linejoin="round"><path d="${links}"/><path d="${rechts}"/></g>`;
}
function krone(y = 4) {
  return `<g stroke="${KONTUR}" stroke-width="3" stroke-linejoin="round"><path d="M31 ${y + 22} L28 ${y + 4} L40 ${y + 13} L50 ${y} L60 ${y + 13} L72 ${y + 4} L69 ${y + 22} Z" fill="url(#gold)"/></g>
<path d="M33 ${y + 18} L32 ${y + 10} L40 ${y + 16} L50 ${y + 6}" fill="none" stroke="#FFF6CF" stroke-width="1.8" stroke-linecap="round" opacity=".8"/>
<circle cx="50" cy="${y + 15}" r="3" fill="#C22F4C" stroke="${KONTUR}" stroke-width="1.6"/>`;
}
function m1(liga) {
  const i = LIGEN.indexOf(liga);
  const defs = verlauf('stoff', STOFF[liga]) + verlauf('gold', GOLD)
    + `<linearGradient id="glanz" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`;
  const holz = liga === 'bauer'
    ? '<path d="M26 44c10 3 38 3 48 0M24 62c12 4 40 4 52 0M28 80c10 3 34 3 44 0" fill="none" stroke="#5A3618" stroke-width="1.6" opacity=".45" stroke-linecap="round"/>' : '';
  const kerben = i === 1 ? `<path d="M16 34 L10 30 L12 44 L16 46 Z M84 34 L90 30 L88 44 L84 46 Z" fill="url(#stoff)" stroke="${KONTUR}" stroke-width="3" stroke-linejoin="round"/>` : '';
  const fl = i >= 2 ? fluegel(i >= 4 ? 'gold' : 'stoff', i >= 3) : '';
  const stein = i === 3 ? `<path d="M50 5 L57 13 L50 21 L43 13 Z" fill="#5EBCE0" stroke="${KONTUR}" stroke-width="2.6" stroke-linejoin="round"/>` : '';
  const steine = i === 4 ? [36, 50, 64].map((x, k) => `<path d="M${x} ${k === 1 ? 3 : 8} l6 7 -6 7 -6 -7 z" fill="#DDF7FF" stroke="${KONTUR}" stroke-width="2.4" stroke-linejoin="round"/>`).join('') : '';
  const kr = i === 5 ? krone(0) : '';
  return svg(liga, `${fl}${kerben}
<path d="${SCHILD}" fill="url(#stoff)" stroke="${KONTUR}" stroke-width="5" stroke-linejoin="round"/>
<path d="${SCHILD_INNEN}" fill="none" stroke="${STOFF[liga][2]}" stroke-width="2" opacity=".55"/>
${holz}
<path d="M50 18 L80 27 V44 C66 40 34 40 20 44 V27 Z" fill="url(#glanz)"/>
<g transform="translate(0 4)"><g fill="${KONTUR}" transform="translate(1.5 2.5)" opacity=".45">${FIGUR[liga]}</g>
<g fill="#FBF3DF" stroke="${KONTUR}" stroke-width="2.4" stroke-linejoin="round">${FIGUR[liga]}</g></g>
${stein}${steine}${kr}`, defs);
}

// ---------- m2 Emaille ----------
const UMRISS = {
  bauer: (r) => `M50 ${60 - r} A${r} ${r} 0 1 1 49.9 ${60 - r} Z`,
  springer: (r) => `M50 ${60 - r} L${50 + r} 60 L50 ${60 + r} L${50 - r} 60 Z`,
  laeufer: (r) => { const p = []; for (let k = 0; k < 6; k++) { const w = (k * 60 - 90) * Math.PI / 180; p.push(`${(50 + Math.cos(w) * r).toFixed(1)} ${(60 + Math.sin(w) * r).toFixed(1)}`); } return `M${p.join(' L')} Z`; },
  turm: (r) => `M50 ${60 - r} L${50 + r * .86} ${60 - r * .72} V${60 + r * .05} C${50 + r * .86} ${60 + r * .6} ${50 + r * .4} ${60 + r * .88} 50 ${60 + r} C${50 - r * .4} ${60 + r * .88} ${50 - r * .86} ${60 + r * .6} ${50 - r * .86} ${60 + r * .05} V${60 - r * .72} Z`,
  dame: (r) => { const p = []; for (let k = 0; k < 16; k++) { const w = (k * 22.5 - 90) * Math.PI / 180; const rr = k % 2 ? r * .84 : r; p.push(`${(50 + Math.cos(w) * rr).toFixed(1)} ${(60 + Math.sin(w) * rr).toFixed(1)}`); } return `M${p.join(' L')} Z`; },
  koenig: (r) => UMRISS.turm(r),
};
const EMAILLE = { bauer: '#7A4E2A', springer: '#9C4A23', laeufer: '#3E5878', turm: '#1F5F4A', dame: '#1F4E8C', koenig: '#7C1530' };
const FASSUNG = { bauer: STOFF.bauer, springer: STOFF.springer, laeufer: STOFF.laeufer, turm: GOLD, dame: STOFF.laeufer, koenig: GOLD };
function m2(liga) {
  const i = LIGEN.indexOf(liga);
  const u = UMRISS[liga];
  const defs = verlauf('fassung', FASSUNG[liga], 1, 1);
  const zweiterRing = i >= 3 ? `<path d="${u(38)}" fill="none" stroke="url(#fassung)" stroke-width="1.6" opacity=".9"/>` : '';
  const kr = i === 5 ? `<path d="M34 22 L31 6 L42 14 L50 2 L58 14 L69 6 L66 22 Z" fill="url(#fassung)" stroke="#5C4415" stroke-width="2" stroke-linejoin="round"/>` : '';
  const punkte = i >= 4 ? [0, 90, 180, 270].map((g) => { const w = (g - 90) * Math.PI / 180; return `<circle cx="${(50 + Math.cos(w) * 43).toFixed(1)}" cy="${(60 + Math.sin(w) * 43).toFixed(1)}" r="2.4" fill="#F3DEA2"/>`; }).join('') : '';
  return svg(liga, `<path d="${u(48)}" fill="url(#fassung)" stroke="${FASSUNG[liga][2]}" stroke-width="1.5" stroke-linejoin="round"/>
<path d="${u(41)}" fill="${EMAILLE[liga]}"/>
<path d="${u(41)}" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="2"/>
${zweiterRing}${punkte}
<g transform="translate(50 62) scale(.72) translate(-50 -64)" fill="#FBF6EA">${FIGUR[liga]}</g>
${kr}`, defs);
}

// ---------- m3 Juwel ----------
// Steinumriss als Punkte um (50,62), Tafel innen; die Facetten zwischen Tafel und Umriss wechseln hell und dunkel
function polygon(n, rx, ry, dreh = -90, cy = 62) {
  const p = [];
  for (let k = 0; k < n; k++) { const w = (k * 360 / n + dreh) * Math.PI / 180; p.push([50 + Math.cos(w) * rx, cy + Math.sin(w) * ry]); }
  return p;
}
const pfad = (p) => 'M' + p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L') + ' Z';
const SCHLIFF = { bauer: [5, 38, 36, .62], springer: [6, 40, 40, .58], laeufer: [6, 42, 45, .56], turm: [8, 44, 46, .54], dame: [10, 46, 48, .52], koenig: [8, 44, 44, .54] };
function m3(liga) {
  const [n, rx, ry, t] = SCHLIFF[liga];
  const [h, m, d] = STOFF[liga];
  const aussen = polygon(n, rx, ry, liga === 'springer' || liga === 'turm' ? -90 + 180 / n : -90);
  const tafel = aussen.map(([x, y]) => [50 + (x - 50) * t, 62 + (y - 62) * t]);
  let facetten = '';
  for (let k = 0; k < n; k++) {
    const a = aussen[k], b = aussen[(k + 1) % n], c = tafel[(k + 1) % n], e = tafel[k];
    // Licht von oben links: Facetten oben links hell, unten rechts dunkel
    const mitteY = (a[1] + b[1]) / 2, mitteX = (a[0] + b[0]) / 2;
    const licht = (62 - mitteY) / ry * .6 + (50 - mitteX) / rx * .4;
    const farbe = licht > .25 ? h : licht < -.25 ? d : m;
    facetten += `<path d="${pfad([a, b, c, e])}" fill="${farbe}"/>`;
  }
  const rau = liga === 'bauer' ? '<path d="M34 50c4-2 8 0 9 3M60 78c3 1 6-1 7-4" fill="none" stroke="#3B2410" stroke-width="1.6" opacity=".5" stroke-linecap="round"/>' : '';
  const fassung = liga === 'koenig'
    ? `<path d="M30 30 L26 10 L40 20 L50 6 L60 20 L74 10 L70 30 Z" fill="url(#gold)" stroke="${KONTUR}" stroke-width="2.6" stroke-linejoin="round"/>
<circle cx="50" cy="20" r="2.6" fill="#DDF7FF"/>` : '';
  const zacken = liga === 'koenig' || liga === 'dame' ? aussen.filter((_, k) => k % 2 === 0).map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="url(#gold)" stroke="${KONTUR}" stroke-width="1.6"/>`).join('') : '';
  const glanz = liga === 'bauer' ? '' : `<path d="M${(tafel[n - 1][0] + 2).toFixed(1)} ${(tafel[n - 1][1] + 2).toFixed(1)} L${(tafel[0][0]).toFixed(1)} ${(tafel[0][1] + 3).toFixed(1)}" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".75"/>`;
  const defs = verlauf('gold', GOLD) + `<radialGradient id="tafel" cx=".4" cy=".35" r=".8"><stop offset="0" stop-color="${h}"/><stop offset="1" stop-color="${m}"/></radialGradient>`;
  return svg(liga, `<path d="${pfad(aussen)}" fill="${d}" stroke="${KONTUR}" stroke-width="4" stroke-linejoin="round" transform="translate(0 0)"/>
${facetten}
<path d="${pfad(tafel)}" fill="url(#tafel)" stroke="${d}" stroke-width="1" stroke-opacity=".5"/>
${rau}
<g transform="translate(50 62) scale(${(t * .78).toFixed(2)}) translate(-50 -64)" fill="${d}" opacity=".9">${FIGUR[liga]}</g>
${glanz}
<path d="${pfad(aussen)}" fill="none" stroke="${KONTUR}" stroke-width="4" stroke-linejoin="round"/>
${zacken}${fassung}`, defs);
}

for (const [m, f] of [['m1', m1], ['m2', m2], ['m3', m3]]) {
  const ordner = path.join(WURZEL, 'assets', 'liga', 'proben', m);
  mkdirSync(ordner, { recursive: true });
  for (const liga of LIGEN) writeFileSync(path.join(ordner, liga + '.svg'), f(liga));
}
console.log('18 Wappen in assets/liga/proben/m1..m3');
