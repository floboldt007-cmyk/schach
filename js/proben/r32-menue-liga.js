// T-076 Design-Probe (29.11.2026, Flo: "kreativ, muss clean sein"): Menue-Symbole, Liga-Wappen, Liga-Ansicht und Blaetter
// per Wischen nach unten schliessen. Nur mit ?test&design=m1|m2|m3; js/app.js laedt dieses Modul und
// css/proben/r32-menue-liga.css allein dann. Ohne Schalter laeuft hiervon nichts (tests/r32-menue-liga.test.mjs).
//
//   m1 Plastik   Leiste in Faechern, der gewaehlte Reiter ist ein goldener Block, das Symbol ragt heraus (Vorbild Bild 3)
//   m2 Emaille   jede Seite hat ihre eigene Emaille-Farbe als Anstecknadel; der gewaehlte Reiter traegt sie in Farbe
//   m3 Juwel     geschliffene Steine in Fassungen auf einer goldenen Schiene; der gewaehlte Stein hebt sich heraus
// Wischen ist in allen drei Richtungen gleich: Flo hat es so bestellt, es ist keine Geschmacksfrage.
const M = ((document.documentElement.dataset.design || '').match(/(^| )(m[1-3])( |$)/) || [])[2] || null;
const KONTUR = '#1C1B19';
let nr = 0;

// ---------- Symbole der Leiste (48er Raster) ----------
const GLYPH = {
  heim: '<path d="M12 24 24 13l12 11h-4v11h-5v-7h-6v7h-5V24z"/>',
  bots: '<path d="M24 10.5v6" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="24" cy="10" r="2.4"/><rect x="11" y="17" width="26" height="19" rx="6"/>',
  liga: '<path d="M13 32 11 17l7.5 6L24 13l5.5 10 7.5-6-2 15z"/><rect x="13" y="33.5" width="22" height="3.5" rx="1.5"/>',
  ich: '<circle cx="24" cy="18" r="6.5"/><path d="M11.5 37c0-7.5 5.6-11.5 12.5-11.5S36.5 29.5 36.5 37z"/>',
};
const AUGEN = (farbe) => `<circle cx="19" cy="26.5" r="2.6" fill="${farbe}"/><circle cx="29" cy="26.5" r="2.6" fill="${farbe}"/>`;
const EMAILLE = { heim: ['#3FAE7C', '#1F7A54', '#0E4A31'], bots: ['#6FA0F0', '#2F5FB7', '#173B7A'], liga: ['#E06A5C', '#A92D25', '#5E1410'],
  ich: ['#A783D8', '#6B3FA0', '#3B1F63'] };
const GOLD = ['#F3DEA2', '#C9A14A', '#7E5F20'];
const STAHL = ['#F2F5FA', '#AEB8C7', '#5E6878'];
const verlauf = (id, [h, m, t]) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${h}"/><stop offset=".55" stop-color="${m}"/><stop offset="1" stop-color="${t}"/></linearGradient>`;

function plastik(name) {
  const g = 'g' + (++nr), s = 's' + nr, e = 'e' + nr;
  const defs = `<defs>${verlauf(g, GOLD)}${verlauf(s, STAHL)}${verlauf(e, EMAILLE.bots)}</defs>`;
  const k = `stroke="${KONTUR}" stroke-width="2.4" stroke-linejoin="round"`;
  const teile = {
    // Brett-Platte mit Karo, darueber die Krone: Crownmate selbst
    heim: `<path d="M4 27v5l20 10 20-10v-5L24 37z" fill="#6A3E1C" ${k}/><path d="M24 17 44 27 24 37 4 27z" fill="#F3E6C8" ${k}/>`
      + `<path d="M14 22l5 2.5-5 2.5-5-2.5zM24 27l5 2.5-5 2.5-5-2.5zM34 22l5 2.5-5 2.5-5-2.5zM24 17.5l5 2.5-5 2.5-5-2.5z" fill="#9A6532"/>`
      + `<path d="M14 15 12 4l6.5 5L24 1.5 29.5 9 36 4l-2 11z" fill="url(#${g})" ${k}/><circle cx="24" cy="10.5" r="2" fill="#C22F4C"/>`,
    bots: `<rect x="2.5" y="19" width="5" height="11" rx="2.2" fill="url(#${s})" ${k}/><rect x="40.5" y="19" width="5" height="11" rx="2.2" fill="url(#${s})" ${k}/>`
      + `<path d="M24 5v7" stroke="${KONTUR}" stroke-width="2.4"/><circle cx="24" cy="5" r="3.4" fill="url(#${g})" ${k}/>`
      + `<rect x="6.5" y="11" width="35" height="31" rx="10" fill="url(#${s})" ${k}/><rect x="11" y="19" width="26" height="13" rx="6.5" fill="#1C2433"/>`
      + `<circle cx="18.5" cy="25.5" r="3.2" fill="#6FE3F2"/><circle cx="29.5" cy="25.5" r="3.2" fill="#6FE3F2"/><path d="M11 15.5h12" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7"/>`,
    liga: `<path d="M24 2.5 43 9v13c0 12-8 19.5-19 23.5C13 41.5 5 34 5 22V9z" fill="url(#${g})" ${k}/>`
      + `<path d="M24 8 37.5 12.5v9.5c0 8.5-5.5 14-13.5 17-8-3-13.5-8.5-13.5-17v-9.5z" fill="url(#${e})"/>`
      + `<path d="M16.5 29 15.5 19l5 4L24 16.5l3.5 6.5 5-4-1 10z" fill="#FBF3DF" stroke="${KONTUR}" stroke-width="1.6" stroke-linejoin="round"/>`
      + `<path d="M9.5 12v9c0 4 1 6.5 2.5 9" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".6" fill="none"/>`,
    ich: `<circle cx="24" cy="24" r="20.5" fill="url(#${g})" ${k}/><circle cx="24" cy="24" r="15.5" fill="#24304A"/>`
      + `<clipPath id="c${nr}"><circle cx="24" cy="24" r="15.5"/></clipPath><g clip-path="url(#c${nr})" fill="#FBF3DF">`
      + `<circle cx="24" cy="20" r="6"/><path d="M11 40c0-8 5.8-12.5 13-12.5S37 32 37 40z"/></g>`
      + `<path d="M10.5 16c2-4 5-6.5 9-7.5" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7" fill="none"/>`,
  };
  return defs + teile[name];
}
function emaille(name) {
  const r = 'r' + (++nr), f = EMAILLE[name];
  return `<defs>${verlauf(r, GOLD)}</defs><circle cx="24" cy="24" r="22" fill="url(#${r})"/><circle cx="24" cy="24" r="18.5" fill="${f[1]}"/>`
    + `<circle cx="24" cy="24" r="18.5" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="1.6"/>`
    + `<g transform="translate(24 24.5) scale(.78) translate(-24 -24)" fill="#FBF6EA">${GLYPH[name]}${name === 'bots' ? AUGEN(f[1]) : ''}</g>`;
}
function juwel(name) {
  const f = EMAILLE[name];
  const p = [];
  for (let k = 0; k < 6; k++) { const w = (k * 60 - 90) * Math.PI / 180; p.push([24 + Math.cos(w) * 21, 24 + Math.sin(w) * 21]); }
  const t = p.map(([x, y]) => [24 + (x - 24) * .58, 24 + (y - 24) * .58]);
  const z = (q) => q.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L');
  const farben = [f[0], f[0], f[1], f[2], f[2], f[1]];
  let facetten = '';
  for (let k = 0; k < 6; k++) facetten += `<path d="M${z([p[k], p[(k + 1) % 6], t[(k + 1) % 6], t[k]])} Z" fill="${farben[k]}"/>`;
  return `<path d="M${z(p)} Z" fill="${f[2]}"/>${facetten}<path d="M${z(t)} Z" fill="${f[1]}"/>`
    + `<g transform="translate(24 24.5) scale(.5) translate(-24 -24)" fill="#FBF6EA">${GLYPH[name]}${name === 'bots' ? AUGEN(f[1]) : ''}</g>`
    + `<path d="M${z(p)} Z" fill="none" stroke="${KONTUR}" stroke-width="2.2" stroke-linejoin="round"/>`;
}
const ZEICHNE = { m1: plastik, m2: emaille, m3: juwel };
const REITER_SYMBOL = { heim: 'heim', arena: 'bots', bestenliste: 'liga', ich: 'ich' };
export function symbol(name, m = M) {
  return `<svg class="sy r32-sy" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${ZEICHNE[m](name)}</svg>`;
}

function tauscheLeiste() {
  for (const k of document.querySelectorAll('.reiter-leiste .reiter[data-reiter]')) {
    if (k.querySelector('.r32-sy')) continue;
    const name = REITER_SYMBOL[k.dataset.reiter];
    const alt = k.querySelector('svg');
    if (!name || !alt) continue;
    alt.insertAdjacentHTML('beforebegin', symbol(name));
    alt.remove();
  }
}

// ---------- Wappen: jede Bildquelle assets/liga/<liga>.svg zeigt auf assets/liga/proben/<m>/<liga>.svg ----------
const WAPPEN_RE = /\/assets\/liga\/(bauer|springer|laeufer|turm|dame|koenig)\.svg/;
function tauscheWappen(wurzel) {
  const bilder = wurzel.matches?.('img') ? [wurzel] : wurzel.querySelectorAll?.('img') || [];
  for (const b of bilder) {
    const src = b.getAttribute('src') || '';
    if (WAPPEN_RE.test(src)) b.setAttribute('src', src.replace(WAPPEN_RE, `/assets/liga/proben/${M}/$1.svg`));
  }
  const mitStil = wurzel.querySelectorAll ? [wurzel, ...wurzel.querySelectorAll('[style*="assets/liga/"]')] : [];
  for (const el of mitStil) {
    const st = el.getAttribute?.('style') || '';
    if (WAPPEN_RE.test(st)) el.setAttribute('style', st.replace(new RegExp(WAPPEN_RE.source, 'g'), `/assets/liga/proben/${M}/$1.svg`));
  }
}

// ---------- Blaetter per Wischen nach unten schliessen ----------
// Jedes Blatt der App ist .sheet-ort > .sheet-schleier + .sheet-karte, und jedes schliesst beim pointerdown auf den Schleier
// (js/ui/bauteile.js sheet(), die Blaetter der Pakete). Wischen nutzt genau diesen Weg: Ausloeser, Fokus, Rueckgabewert und
// Schliess-Bewegung bleiben die des Blatts. Gezogen wird ueber die CSS-Eigenschaft translate, die Schliess-Bewegung des Blatts
// laeuft ueber transform; beide addieren sich, darum faehrt das Blatt aus der gezogenen Lage weiter statt zu springen.
const SCHWELLE = 0.22;      // Anteil der Blatthoehe, ab dem Loslassen schliesst
const TEMPO = 0.6;          // px je ms nach unten: ein schneller Wisch schliesst auch kurz
const NICHT_ZIEHEN = 'input, select, textarea, [contenteditable], .regler, [data-wisch-aus]';
function bereiteBlatt(ort) {
  const karte = ort.querySelector(':scope > .sheet-karte');
  if (!karte || karte.dataset.wischen) return;
  karte.dataset.wischen = '1';
  if (!karte.querySelector('.sheet-griff')) karte.insertAdjacentHTML('afterbegin', '<div class="sheet-griff r32-griff" aria-hidden="true"></div>');
}
// liegt zwischen Ziel und Blatt etwas, das schon gerollt ist, gehoert die Geste dem Rollen (wie bei iOS: erst oben angekommen
// zieht dieselbe Bewegung das Blatt)
function gerollt(ziel, karte) {
  for (let el = ziel; el && el !== karte.parentNode; el = el.parentElement) if (el.scrollTop > 0) return true;
  return false;
}
function wischen() {
  let zug = null;
  const beginne = (ziel, x, y, t, art) => {
    if (zug) return;
    const karte = ziel.closest?.('.sheet-ort:not(.weg) > .sheet-karte[data-wischen]');
    if (!karte || ziel.closest(NICHT_ZIEHEN) || gerollt(ziel, karte)) return;
    zug = { karte, schleier: karte.parentNode.querySelector(':scope > .sheet-schleier'), x0: x, y0: y, dy: 0, an: false, art, zeiten: [[t, y]] };
  };
  // gibt true zurueck, solange die Geste dem Blatt gehoert (dann haelt der Aufrufer das Rollen der Seite an)
  const bewege = (x, y, t) => {
    if (!zug) return false;
    const dy = y - zug.y0, dx = x - zug.x0;
    if (!zug.an) {
      if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return false;
      if (dy <= 0 || Math.abs(dx) > dy) { zug = null; return false; }
      zug.an = true;
      zug.karte.classList.add('r32-zieht');
    }
    zug.dy = Math.max(0, dy);
    zug.zeiten.push([t, y]); if (zug.zeiten.length > 5) zug.zeiten.shift();
    zug.karte.style.translate = `0 ${zug.dy}px`;
    if (zug.schleier) zug.schleier.style.opacity = String(Math.max(0, 1 - zug.dy / (zug.karte.offsetHeight * 1.4)));
    return true;
  };
  const beende = (abgebrochen) => {
    const z = zug; zug = null;
    if (!z || !z.an) return;
    z.karte.classList.remove('r32-zieht');
    const [[t0, y0]] = z.zeiten, [t1, y1] = z.zeiten[z.zeiten.length - 1];
    const tempo = t1 > t0 ? (y1 - y0) / (t1 - t0) : 0;
    if (!abgebrochen && (z.dy > z.karte.offsetHeight * SCHWELLE || tempo > TEMPO)) {
      // derselbe Weg wie ein Tipp auf den Schleier: Rueckgabewert, Fokus und Schliess-Bewegung bleiben die des Blatts, und der
      // Klick nach dem Loslassen wird dort geschluckt
      z.schleier?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return;
    }
    z.karte.animate([{ translate: `0 ${z.dy}px` }, { translate: '0 0' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
    z.karte.style.translate = '';
    if (z.schleier) { z.schleier.animate([{ opacity: z.schleier.style.opacity || 1 }, { opacity: 1 }], { duration: 200 }); z.schleier.style.opacity = ''; }
  };
  // Finger: Touch-Ereignisse, weil nur touchmove das Rollen anhalten kann (Pointer-Ereignisse brechen dann mit pointercancel ab)
  document.addEventListener('touchstart', (e) => { if (e.touches.length === 1) beginne(e.target, e.touches[0].clientX, e.touches[0].clientY, e.timeStamp, 'touch'); },
    { capture: true, passive: true });
  document.addEventListener('touchmove', (e) => {
    if (zug?.art !== 'touch') return;
    if (bewege(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp) && e.cancelable) e.preventDefault();
  }, { capture: true, passive: false });
  document.addEventListener('touchend', () => { if (zug?.art === 'touch') beende(false); }, true);
  document.addEventListener('touchcancel', () => { if (zug?.art === 'touch') beende(true); }, true);
  // Maus und Stift
  document.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' && e.button === 0) beginne(e.target, e.clientX, e.clientY, e.timeStamp, 'zeiger'); }, true);
  document.addEventListener('pointermove', (e) => { if (zug?.art === 'zeiger' && bewege(e.clientX, e.clientY, e.timeStamp)) e.preventDefault(); }, true);
  document.addEventListener('pointerup', () => { if (zug?.art === 'zeiger') beende(false); }, true);
  document.addEventListener('pointercancel', () => { if (zug?.art === 'zeiger') beende(true); }, true);
}

function pruefe(wurzel) {
  tauscheWappen(wurzel);
  if (wurzel.matches?.('.sheet-ort')) bereiteBlatt(wurzel);
  for (const o of wurzel.querySelectorAll?.('.sheet-ort') || []) bereiteBlatt(o);
}

if (M) {
  tauscheLeiste();
  pruefe(document.body);
  wischen();
  new MutationObserver((liste) => {
    for (const m of liste) {
      if (m.type === 'attributes') { tauscheWappen(m.target); continue; }
      for (const n of m.addedNodes) if (n.nodeType === 1) pruefe(n);
    }
    tauscheLeiste();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style'] });
  window.__r32 = { m: M };
}
