// Visitenkarte (Etappe 4b, Konzept 06.11.2026 Abschnitt 5b): Banner, Profilbild, Name, Titel, Kronen-Stufe und bis zu
// drei ausgestellte Erfolge mit ihrer Stufe. Eine Komponente in drei Groessen: gross (Profil "Ich"), mittel ("Gegner
// gefunden" in der Lobby), streifen (Spielerleiste der Partie: nur Banner, Name und KI-Zeichen). Optik: css/visitenkarte.css.
// Die Daten bringt der Aufrufer: die eigene Karte das Paket sammlung (Wahl-Ort karte:eigene?), die des Gegners der Server
// (js/karte.js karteDerPartie, dann karteVomServer) oder der Bot (botKarte, festes Banner mit Zeichen KI).
//
//   visitenkarte(karte, { groesse }) -> div.vk[data-groesse][data-banner][data-ki?]
//     karte { name, titel: { name, bild? } | null, banner, avatar (SVG), kronenStufe (0..17 | null), elo (100..4000 | null), ki,
//             orden: [{ name, bild, stufe 1..3 }], saison: { saison, stufe } | null, saisonTitel: 'crownmaster-s1' | null,
//             premium: true | fehlt (nur eigeneKarte setzt es, T-023) }
//   saisonText(abzeichen) -> 'S1 · Crownmate I' | '',  saisonTitelText(id) -> 'Crownmaster Season 1' | ''
//   bannerUrl(id) -> URL des Banners (unbekannte Ids: das Start-Banner)
//   BOT_BANNER, botBanner(bot) -> 'bot-…'   fest je Bot-Id, nie fuer Menschen
//   botKarte(bot) -> karte          KI-Gegner: Name des Bots, Bot-Banner, sein Bild, Zeichen KI
//   karteVomServer(d, { orden }) -> karte   Server-Karte (karte_von) geprueft; Name ohne Wert "Gegner"
//   eigeneKarte() -> karte          ueber den Ort karte:eigene?, sonst ein Rueckfall aus dem Profil
//   fremdeKarte(daten) -> karte     ueber den Ort karte:fremde? (Namen und Abzeichen der Familien), sonst karteVomServer
//   kronenText(index) -> 'Läufer II' | ''   Liga-Namen ueber LIGA_NAMEN (eine Stelle)
import { waehle } from '../orte.js';
import { t } from '../sprache.js';
import { floAvatar, profilAvatar, avatarVon } from '../thema.js';
import { profilWahl } from '../profil.js';
import { KARTE_MOTIVE, KARTE_RAHMEN } from '../karte.js';
import { stufeInfo, saisonAbzeichen, saisonTitel } from '../pakete/liga/kronen.js';
import '../pakete/sammlung/karte-texte.js';
import { kroneAllein } from './premium-emblem.js';
import { premiumStand, istPremium } from '../abo.js';

const K = (k, w) => t('p-karte.' + k, w);

// index.html verlinkt die CSS; nachladen nur auf Seiten ohne diesen Link (Testseiten)
if (typeof document !== 'undefined' && !document.querySelector('link[data-css="visitenkarte"]')) {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.dataset.css = 'visitenkarte';
  css.href = new URL('../../css/visitenkarte.css', import.meta.url).href;
  document.head.appendChild(css);
}
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Sonder-Banner (T-054): nur mit Sonderstueck, Beleg in banner_besitz mit quelle 'sonder' (supabase/erfinder-banner-schema.sql
// karte_sonder_banner); nie vergebbar, in der Sammlung nur sichtbar, wenn es dem Konto gehoert
export const SONDER_BANNER = Object.freeze(['erfinder-blatt-0']);
// Banner, die Menschen tragen koennen (Vorrat assets/banner/vorrat.json ohne Shop: kaufen kommt spaeter, Konzept 5c)
export const MENSCHEN_BANNER = Object.freeze(['start', 'saison-holz', 'saison-bronze', 'saison-silber', 'saison-gold', 'saison-diamant',
  'saison-krone', 'erfolg-raetselmeister', 'erfolg-seriensieger', 'erfolg-turmbezwinger', ...SONDER_BANNER]);
export const BOT_BANNER = Object.freeze(['bot-schaltkreis', 'bot-zahnwerk', 'bot-datenstrom']);
const BEKANNT = new Set([...MENSCHEN_BANNER, ...BOT_BANNER]);

export function bannerUrl(id) {
  const b = BEKANNT.has(id) ? id : 'start';
  return new URL(`../../assets/banner/${b}.svg`, import.meta.url).href;
}

// fest je Bot: dieselbe Id bekommt immer dasselbe Banner
export function botBanner(bot) {
  const id = String((bot && bot.id) || '');
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return BOT_BANNER[h % BOT_BANNER.length];
}

// EINZIGE Zuordnung Liga-Farbe -> angezeigter Liga-Name (Konzept 5a: Bauer bis Koenig, je Stufe I-III; Farben Holz bis
// Krone wie die Banner). Die Stufe ist kronen_stand.stufe (0 = Bauer III); die Texte stehen in karte-texte.js unter liga.*.
export const LIGA_NAMEN = Object.freeze({ holz: 'bauer', bronze: 'springer', silber: 'laeufer', gold: 'turm', diamant: 'dame', krone: 'koenig' });
const ROEMISCH = ['', 'I', 'II', 'III'];
export function kronenText(index) {
  if (!Number.isInteger(index) || index < 0) return '';
  const s = stufeInfo(index);
  return `${K('liga.' + (LIGA_NAMEN[s.farbe] || s.liga))} ${ROEMISCH[s.rang]}`;
}

// Rang-Symbol der Liga (assets/liga/<liga>.svg, wie js/pakete/liga/gruppe.js)
export function ligaSymbolUrl(index) {
  return new URL(`../../assets/liga/${stufeInfo(index).liga}.svg`, import.meta.url).href;
}

// R19 Season: "S1 · Crownmate I" und "Crownmaster Season 1"; unpassende Werte ergeben ''
export function saisonText(abzeichen) {
  const a = saisonAbzeichen(abzeichen);
  return a ? K('saison.abzeichen', { n: a.saison, stufe: kronenText(a.stufe) }) : '';
}
export function saisonTitelText(id) {
  const x = saisonTitel(id);
  return x ? K('saison.titel.' + x.art, { n: x.saison }) : '';
}

export function botKarte(bot) {
  return { name: (bot && bot.name) || K('karte.kiGegner'), titel: null, banner: botBanner(bot), ki: true, kronenStufe: null, orden: [],
    avatar: bot ? `<img src="${esc(avatarVon(bot))}" alt="">` : '' };
}

// Server-Karte (supabase/karte-schema.sql karte_von): jeder Wert wird geprueft, bevor er ins Bild kommt.
// orden(familie, stufe) -> { name, bild } liefert das Paket sammlung (Name und Abzeichen der Familie).
// Profilbild eines FREMDEN Spielers aus Server-Werten (Karte, Liga, Weltrangliste): nur Motive und Rahmen, die die Server-Karte
// kennen darf (js/karte.js, wie karte_konstanten), alles andere wird zum Standard (Review 6e zu #271, Befund 3: der Client
// verlaesst sich nicht allein auf den Server). Koenig, Kronli und Erfinder-Rahmen gibt der Server seit R30 nur mit Stueck
// heraus (karte_bild, supabase/karte-besitz-sicht-schema.sql); Labor-Rahmen gibt es nur im eigenen Bild
export function fremderAvatar(o = {}) {
  return profilAvatar({ figur: KARTE_MOTIVE.includes(o.motiv) ? o.motiv : 'P', grund: o.grund,
    rahmen: KARTE_RAHMEN.includes(o.rahmen) ? o.rahmen : 'ohne' }, 'w');
}

export function karteVomServer(d, { orden = () => null, titel = () => null } = {}) {
  const o = d && typeof d === 'object' ? d : {};
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 40) : K('karte.gegner');
  const vitrine = Array.isArray(o.vitrine) ? o.vitrine.slice(0, 3) : [];
  return {
    name, ki: false,
    banner: MENSCHEN_BANNER.includes(o.banner) ? o.banner : 'start',
    titel: typeof o.titel === 'string' && /^[a-z0-9-]{2,60}$/.test(o.titel) ? titel(o.titel) : null,
    kronenStufe: Number.isInteger(o.kronen_stufe) && o.kronen_stufe >= 0 && o.kronen_stufe < 18 ? o.kronen_stufe : null,
    // Online-Elo nur, wenn der Server sie mitschickt (supabase/karte-elo-schema.sql), Grenzen wie js/ui/online.js
    elo: Number.isInteger(o.elo) && o.elo >= 100 && o.elo <= 4000 ? o.elo : null,
    // R19 Season (saison_karte_der_partie ueber karteDerPartie): nur das beste Abzeichen und ein selbst gewaehlter Titel
    saison: saisonAbzeichen(o.saison && o.saison.abzeichen),
    saisonTitel: (saisonTitel(o.saison && o.saison.titel) || {}).id || null,
    avatar: fremderAvatar(o),
    orden: vitrine.map((v) => {
      if (!v || typeof v.familie !== 'string' || !Number.isInteger(v.stufe) || v.stufe < 1 || v.stufe > 3) return null;
      const x = orden(v.familie, v.stufe);
      return x ? { ...x, stufe: v.stufe } : null;
    }).filter(Boolean),
  };
}

export function fremdeKarte(daten) {
  let k = null;
  try { k = waehle('karte:fremde?', { daten }); } catch (e) { k = null; }
  return k || karteVomServer(daten);
}

// T-023: das Premium-Zeichen als HTML, fuer die Visitenkarte und den Profilkopf "Ich" (js/pakete/sammlung/profil.js). Flo
// 29.11.2026 (Richtung p5): die Krone sitzt auf dem Profilbild, hinter dem Namen steht das Wort Premium. Ein Element (role img,
// Name "Premium"), das Wort selbst stumm; Lage und Aussehen in css/visitenkarte.css.
export function premiumZeichen() {
  return `<span class="vk-premium" role="img" aria-label="${esc(K('karte.premium'))}"><span class="vk-pz-krone">${kroneAllein()}</span>`
    + `<span class="vk-pz-wort" aria-hidden="true">${esc(K('karte.premium'))}</span></span>`;
}
// T-023: laufendes Abo oder Dauerlizenz des angemeldeten Kontos (js/abo.js premiumStand, ohne Netz aus dem Zwischenspeicher
// bis gueltigBis); ohne Abo ist das Zeichen weg (Flo 24.11.2026 14:18)
export function eigenesPremium() {
  try { return premiumStand().premium === true; } catch (e) { return false; }
}
// T-023 (Kaltreview #350): das Zeichen folgt dem Abo-Stand auch nach dem ersten Zeichnen. Eigene Karte und Profilkopf tragen
// data-eigen-premium; premiumBeobachten() stoesst den Abgleich mit dem Server an (istPremium, auf einem neuen Geraet ist der
// Zwischenspeicher leer) und setzt danach Zeichen und data-premium gemeinsam neu: bei "abo:stand", bei der Rueckkehr zur App
// (visibilitychange) und zum Ablauf (gueltigBis).
const NAMENSZEILE = '.vk-namenszeile, .pr-name-zeile';
const LAENGSTE_PAUSE = 2147483647;   // setTimeout kann nicht weiter warten (rund 24 Tage); Dauerlizenz: kein Wecker noetig
let wecker = null;
let wach = false;
export function setzePremium(el, an) {
  if (!el) return;
  const zeile = el.querySelector(NAMENSZEILE);
  const da = el.querySelectorAll('.vk-premium');
  if (an) {
    el.dataset.premium = '';
    if (zeile && !da.length) zeile.insertAdjacentHTML('beforeend', premiumZeichen());
  } else {
    delete el.dataset.premium;
    da.forEach((z) => z.remove());
  }
}
export function premiumAuffrischen() {
  if (typeof document === 'undefined') return;
  const an = eigenesPremium();
  document.querySelectorAll('[data-eigen-premium]').forEach((el) => setzePremium(el, an));
  clearTimeout(wecker);
  wecker = null;
  let st = null;
  try { st = premiumStand(); } catch (e) { st = null; }
  const rest = st && st.premium && Number.isFinite(st.gueltigBis) ? st.gueltigBis - Date.now() : NaN;
  if (rest > 0 && rest < LAENGSTE_PAUSE) wecker = setTimeout(premiumAuffrischen, rest + 50);
}
const premiumNachfragen = () => { istPremium().then(premiumAuffrischen, premiumAuffrischen); };
export function premiumBeobachten(el) {
  if (typeof document === 'undefined' || !el) return;
  el.dataset.eigenPremium = '';
  if (!wach) {
    wach = true;
    document.addEventListener('abo:stand', premiumAuffrischen);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'hidden') { premiumAuffrischen(); premiumNachfragen(); } });
  }
  // istPremium fragt den Server nur, wenn der Stand fehlt oder aelter als PRUEF_MS ist (js/abo.js)
  premiumNachfragen();
  premiumAuffrischen();
}
export function eigeneKarte() {
  let k = null;
  try { k = waehle('karte:eigene?', {}); } catch (e) { k = null; }
  // eigen: nur die eigene Karte zeigt die leere Vitrine als Einladung, fremde Karten lassen sie weg (Flo 15.11.2026)
  const premium = eigenesPremium();
  if (k) return { ...k, eigen: true, premium };
  // ohne Paket sammlung: Profilbild und Banner aus der eigenen Wahl, sonst nichts
  const w = profilWahl();
  return { name: K('karte.du'), titel: null, banner: MENSCHEN_BANNER.includes(w.banner) ? w.banner : 'start', ki: false, kronenStufe: null,
    orden: [], avatar: floAvatar('w'), eigen: true, premium };
}

export function visitenkarte(karte = {}, { groesse = 'mittel' } = {}) {
  const k = karte || {};
  const el = document.createElement('div');
  el.className = 'vk';
  el.dataset.groesse = groesse;
  const banner = BEKANNT.has(k.banner) ? k.banner : 'start';
  el.dataset.banner = banner;
  if (k.ki) el.dataset.ki = '';
  const ki = k.ki ? `<span class="vk-ki" title="${esc(K('karte.kiGegner'))}">${esc(K('karte.ki'))}</span>` : '';
  const name = `<b class="vk-name">${esc(k.name)}</b>`;
  const bild = `<span class="vk-banner" aria-hidden="true" style="background-image:url('${bannerUrl(banner)}')"></span>`;
  // T-023 Premium-Zeichen ("Krone am Namen"): nur wenn der Aufrufer premium: true setzt, das tut nur eigeneKarte(), und nie
  // im Streifen der Partie. Krone auf dem Profilbild plus das Wort hinter dem Namen (Flo 29.11.2026, Auswahl p5).
  const premium = k.premium === true && groesse !== 'streifen';
  if (premium) el.dataset.premium = '';
  const zeichen = premium ? premiumZeichen() : '';
  // Streifen: nur Banner (und das Zeichen KI) neben dem Namen, den die Partie selbst zeigt; Vorleser hoeren den Namen
  // und "KI-Gegner" dort schon, deshalb hier stumm
  if (groesse === 'streifen') {
    el.innerHTML = `${bild}${ki}`;
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  // eigene Karte: Zeichen folgt dem Abo-Stand (premiumBeobachten); gezeichnet wird sofort aus dem Zwischenspeicher
  if (k.eigen === true) premiumBeobachten(el);
  const krone = kronenText(k.kronenStufe);
  const elo = Number.isInteger(k.elo) ? ` · ${K('karte.elo', { elo: k.elo })}` : '';
  const titel = k.titel ? `<span class="vk-titel">${k.titel.bild || ''}<span>${esc(k.titel.name)}</span></span>` : '';
  const symbol = krone ? `<img class="vk-liga-symbol" src="${esc(ligaSymbolUrl(k.kronenStufe))}" alt="" width="14" height="16">` : '';
  const sz = saisonText(k.saison);
  const stt = saisonTitelText(k.saisonTitel);
  const saison = sz || stt ? `<span class="vk-season">${sz ? `<span class="vk-season-abz" aria-label="${esc(K('saison.abzeichenLang', { n: k.saison.saison, stufe: kronenText(k.saison.stufe) }))}"><img class="vk-season-symbol" src="${esc(ligaSymbolUrl(k.saison.stufe))}" alt="" width="18" height="22">${esc(sz)}</span>` : ''}${stt ? `<span class="vk-season-titel">${esc(stt)}</span>` : ''}</span>` : '';
  const orden = (k.orden || []).slice(0, 3);
  el.innerHTML = `${bild}
    <div class="vk-kopf">
      <span class="vk-av">${k.avatar || ''}</span>
      <div class="vk-text">
        <span class="vk-namenszeile">${name}${ki}${zeichen}</span>
        ${titel}
        <span class="vk-krone${krone ? '' : ' leer'}">${symbol}${esc((krone || (k.ki ? K('karte.kiGegner') : K('karte.ohneLiga'))) + elo)}</span>
        ${saison}
      </div>
    </div>
    ${k.ki || (!orden.length && !k.eigen) ? '' : `<ul class="vk-orden" aria-label="${esc(K('karte.orden'))}">${orden.length ? orden.map((o) => {
    const st = [1, 2, 3].includes(o.stufe) ? o.stufe : 0;
    return `<li${st ? ` data-stufe="${st}"` : ''}><span class="vk-orden-bild" aria-hidden="true">${o.bild || ''}</span>
      <span class="vk-orden-name">${esc(o.name)}</span>${st ? `<small class="vk-orden-stufe">${esc(K('stufe.' + st))}</small>` : ''}</li>`;
  }).join('')
    : `<li class="leer">${esc(K('karte.keineErfolge'))}</li>`}</ul>`}`;
  return el;
}
