// Screen "postfach" (T-029, Richtung p2 Umschlag, Flo 28.11.2026): EIN Brief gross auf dunkler Buehne, das Geschenk in der
// Mitte, darunter alle Briefe als Stapel. Kaeufe nur zum Lesen, Premium-Briefe sichtbar verschlossen, ohne Uhr und ohne
// Kaufknopf. Stand und Server: js/postfach.js. Optik: css/pakete/postfach.css.
//
//   zeige(root, params, app) -> { verlasse() }
// DOM: section.screen.postfach-screen > header.haupt-kopf, .pf-rumpf > .pf-kopf, .pf-buehne[data-art] (.pf-siegel, .pf-bild,
//   .pf-abholen | .pf-tragen | .pf-stand), .pf-hinweis (aria-live), nav.pf-stapel > button[data-id][data-art] | .pf-leer
import { hauptKopf, verbindeKopf } from './seite.js';
import { icon } from './icons.js';
import { ladePaketCss } from '../paket-css.js';
import { anim, tempo } from '../bewegung.js';
import { klang } from '../sounds.js';
import { ladeEinstellungen } from '../storage.js';
import { sitzung } from '../konto.js';
import { stueck, vorratName, frei } from '../ausruestung.js';
import { postfachStand, ladePostfach, holeAb, pruefeGeschenke, istOffen } from '../postfach.js';
import { istPremium } from '../abo.js';
import { brettSvg } from '../pakete/sammlung/shop.js';
import { stufeInfo } from '../pakete/liga/kronen.js';
import { stufenName } from '../pakete/liga/texte.js';
import { neuText } from '../pakete/postfach/index.js';
import { t } from '../sprache.js';
import '../pakete/postfach/texte.js';

await ladePaketCss('postfach', { screens: ['postfach'] });

const T = (k, w) => t('p-postfach.' + k, w);
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const stueckVon = (b) => (b.stueckId ? stueck(b.stueckId) || stueck(b.stueckId, b.stueckArt || 'brett') : null);
const nameVon = (b) => vorratName(stueckVon(b)) || T('stueck');
const zu = (b) => b.premium && !b.geholt && !istOffen(b);

const kurzVon = (b) => T('kurz.' + (zu(b) ? 'premium' : b.art));

function bildVon(b) {
  if (b.art === 'aufstieg') {
    return b.stufe == null ? icon('pokal') : `<img src="assets/liga/${stufeInfo(b.stufe).liga}.svg" alt="">`;
  }
  if (b.art === 'abo') return icon('krone');
  const s = stueckVon(b);
  if (!s) return icon('umschlag');
  if (s.datei) return `<img src="${esc(s.datei)}" alt="">`;
  if (s.ordner) return `<img src="${esc(s.ordner)}/wK.svg" alt="">`;
  return s.hell ? brettSvg(s, 'pf-brett') : icon('umschlag');
}
function inhaltVon(b) {
  const name = nameVon(b);
  if (zu(b)) return { von: T('vonCrownmate'), titel: T('premium.titel'), satz: T('premium.satz') };
  if (b.art === 'aufstieg') {
    return { von: T('vonLiga'), titel: b.stufe == null ? T('aufstieg.titelOhne') : T('aufstieg.titel', { stufe: stufenName(b.stufe) }), satz: T('aufstieg.satz') };
  }
  if (b.art === 'abo') return { von: T('vonCrownmate'), titel: T('abo.titel'), satz: T('abo.satz') };
  if (b.art === 'kauf') return { von: T('vonShop'), titel: T('kauf.titel', { name }), satz: T('kauf.satz') };
  return { von: T('vonCrownmate'), titel: T('begruessung.titel'),
    satz: T(!b.stueckId ? 'begruessung.ohne' : b.geholt ? 'begruessung.geholt' : 'begruessung.satz', { name }) };
}
function aktionVon(b) {
  if (zu(b)) return `<span class="pf-stand">${icon('schloss')}${esc(T('verschlossen'))}</span>`;
  if (istOffen(b)) return `<button class="pf-gold pf-abholen dr" type="button">${esc(T(b.stueckId ? 'abholen' : 'ablegen'))}</button>`;
  const s = stueckVon(b);
  if (s && frei(s)) {
    if (ladeEinstellungen()[s.art] === s.id) return `<span class="pf-stand">${icon('haken')}${esc(T('getragen'))}</span>`;
    return `<button class="pf-still pf-tragen dr" type="button">${esc(T('tragen'))}</button>`;
  }
  return `<span class="pf-stand">${icon('haken')}${esc(T(b.stueckId ? 'gehoert' : 'gelesen'))}</span>`;
}

export function zeige(root, params, app) {
  const s = document.createElement('section');
  s.className = 'screen postfach-screen';
  s.setAttribute('aria-label', T('titel'));
  s.innerHTML = `${hauptKopf({ zurueck: true, titelElement: 'div', seite: T('titel') })}
    <div class="pf-rumpf">
      <div class="pf-kopf"><h1>${esc(T('titel'))}</h1><span class="pf-neu"></span></div>
      <div class="pf-ort"></div>
      <p class="pf-hinweis" role="status" aria-live="polite"></p>
      <nav class="pf-stapel" aria-label="${esc(T('briefe'))}" hidden></nav>
    </div>`;
  root.append(s);
  const kopf = verbindeKopf(s, app, { beiZurueck: () => app.zurueck(), beiEinstellungen: () => app.gehe('einstellungen') });
  const ort = s.querySelector('.pf-ort');
  const stapel = s.querySelector('.pf-stapel');
  const hinweis = (text) => { s.querySelector('.pf-hinweis').textContent = text || ''; };
  let weg = false;
  let gewaehlt = null;
  let holt = false;
  let lage = 'laedt';

  function zeichne() {
    if (weg) return;
    const stand = sitzung() ? postfachStand() : null;
    const briefe = stand ? stand.briefe : [];
    s.querySelector('.pf-neu').textContent = stand && stand.neu ? neuText(stand.neu) : '';
    const b = briefe.find((x) => x.id === gewaehlt) || briefe.find(istOffen) || briefe[0] || null;
    if (!b) {
      const text = !sitzung() ? 'anmelden' : stand ? 'leer' : lage === 'laedt' ? 'laedt' : 'fehlt';
      ort.innerHTML = `<div class="pf-leer">${icon('umschlag')}<p>${esc(T(text))}</p></div>`;
      stapel.hidden = true;
      return;
    }
    gewaehlt = b.id;
    const i = inhaltVon(b);
    const fokusOrt = ort.contains(document.activeElement);
    const fokusStapel = stapel.contains(document.activeElement);
    ort.innerHTML = `<article class="pf-buehne${zu(b) ? ' zu' : ''}" data-art="${b.art}">
      <div class="pf-siegel" aria-hidden="true"><img src="assets/icons/favicon.svg" alt=""></div>
      <div class="pf-von">${esc(i.von)}</div><h2 tabindex="-1">${esc(i.titel)}</h2>
      <div class="pf-bild" aria-hidden="true">${bildVon(b)}${zu(b) ? `<span class="pf-schloss">${icon('schloss')}</span>` : ''}</div>
      <p class="pf-satz">${esc(i.satz)}</p>${aktionVon(b)}</article>`;
    stapel.hidden = briefe.length < 2;
    stapel.innerHTML = briefe.map((x) => {
      const zusatz = istOffen(x) ? T('neuMarke') : zu(x) ? T('verschlossen') : '';
      return `<button class="dr${istOffen(x) ? ' neu' : ''}${zu(x) ? ' zu' : ''}" type="button" data-id="${esc(x.id)}" data-art="${zu(x) ? 'premium' : x.art}"
        aria-label="${esc(`${kurzVon(x)}: ${inhaltVon(x).titel}${zusatz ? ', ' + zusatz : ''}`)}"${x.id === b.id ? ' aria-current="true"' : ''}>
        <span class="pf-kachel">${bildVon(x)}</span><span class="pf-kurz">${esc(kurzVon(x))}</span>${istOffen(x) ? `<span class="pf-marke">${esc(T('neuMarke'))}</span>` : ''}</button>`;
    }).join('');
    if (fokusStapel) [...stapel.children].find((x) => x.dataset.id === b.id)?.focus({ preventScroll: true });
    else if (fokusOrt) (ort.querySelector('button') || ort.querySelector('h2')).focus();
  }

  async function hole(b) {
    if (holt) return;
    holt = true;
    ort.querySelector('.pf-abholen')?.setAttribute('aria-busy', 'true');
    hinweis('');
    const e = await holeAb(b.id).catch(() => 'server');
    if (e === 'weg') await ladePostfach().catch(() => {});
    holt = false;
    if (weg) return;
    zeichne();
    if (e !== 'ok' && e !== 'schon') { hinweis(T('h.' + e)); return; }
    const st = stueckVon(b);
    hinweis(!b.stueckId ? T('h.abgelegt') : st && !frei(st) ? T('h.besitz') : e === 'schon' ? T('h.schon') : T('h.geholt', { name: nameVon(b) }));
    if (e !== 'ok') return;
    try { klang.spiele('schalter'); } catch (f) { /* still */ }
    if (tempo() > 0 && gewaehlt === b.id) anim(ort.querySelector('.pf-bild'), [{ transform: 'scale(.86)' }, { transform: 'none' }], { d: 520, k: 'hupf' });
  }

  s.addEventListener('click', (ev) => {
    const k = ev.target.closest('.pf-stapel button');
    if (k) { gewaehlt = k.dataset.id; hinweis(''); zeichne(); s.querySelector('.pf-rumpf').scrollTop = 0; return; }
    const b = (postfachStand()?.briefe || []).find((x) => x.id === gewaehlt);
    if (!b) return;
    if (ev.target.closest('.pf-abholen')) hole(b);
    else if (ev.target.closest('.pf-tragen')) {
      const st = stueckVon(b);
      if (st && frei(st)) { app.setzeEinstellungen({ [st.art]: st.id }); zeichne(); hinweis(T('h.getragen')); }
    }
  });
  const neu = () => { if (!holt) zeichne(); };
  window.addEventListener('schach:postfach', neu);
  window.addEventListener('schach:besitz', neu);
  zeichne();
  if (tempo() > 0 && ort.querySelector('.pf-buehne')) anim(ort.querySelector('.pf-buehne'), [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { d: 520 });
  if (sitzung()) {
    ladePostfach().then(async (e) => {
      lage = e;
      neu();
      await pruefeGeschenke();
      if (await istPremium()) neu();
    }).catch(() => { lage = 'server'; neu(); });
  }
  return {
    verlasse() {
      weg = true;
      window.removeEventListener('schach:postfach', neu);
      window.removeEventListener('schach:besitz', neu);
      kopf.verlasse();
    },
  };
}
