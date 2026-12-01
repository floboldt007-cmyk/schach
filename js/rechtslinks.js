// AGB und Widerrufsbelehrung direkt vor dem Kauf-Knopf (Rechtstexte-Check 29.11.2026). Die beiden Seiten sind noch
// Entwuerfe mit Platzhaltern: verlinkt wird NUR im echten Kaufweg (Abo-Blatt in kaufbar / Bestellseite / wartet,
// Premium-Seite erst bei aktivem Kauf-Knopf), damit kein Spieler vorher halbfertige Rechtstexte sieht.
// tests/r31-rechtsseiten.test.mjs prueft: nur diese Datei nennt die Seiten, nur trainer.js und premium.js nutzen sie,
// und ein aktiver Kauf-Knopf auf der Premium-Seite verlangt Seiten ohne Platzhalter.
import { t, sprache } from './sprache.js';
import './sprachen/allgemein.js';

const WURZEL = new URL('../', import.meta.url);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function rechtsAdressen() {
  const en = sprache() === 'en';
  return { agb: new URL(en ? 'agb-en.html' : 'agb.html', WURZEL).href, widerruf: new URL(en ? 'widerruf-en.html' : 'widerruf.html', WURZEL).href };
}

// Absatz mit beiden Links; klasse kommt vom Aufrufer (Abo-Blatt oder Premium-Seite), sichtbar steuert er selbst
export function rechtsLinksHtml(klasse) {
  const a = rechtsAdressen();
  const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  return `<p class="recht-links ${esc(klasse)}">${link(a.agb, t('allgemein.agb'))} · ${link(a.widerruf, t('allgemein.widerruf'))}</p>`;
}

// Sperre vor dem Bestellknopf (T-066, Grenze aus #341): Die Bestellseite im Abo-Blatt darf "zahlungspflichtig
// bestellen" nur anbieten, wenn AGB und Widerrufsbelehrung fertig sind. Fertig heisst: beide Seiten laden und tragen
// weder einen Platzhalter (class="platz") noch den Entwurf-Kasten (class="entwurf"). Kein Netz oder ein Fehler zaehlt
// als NICHT fertig (lieber kein Kauf als ein Kauf gegen halbfertige Texte).
const UNFERTIG = /class="(platz|entwurf)"/;
const fertigJe = new Map();
let holer = (...a) => fetch(...a);
export function setzeRechtsFetch(fn) { holer = typeof fn === 'function' ? fn : (...a) => fetch(...a); fertigJe.clear(); }
export function rechtstexteFertig() {
  const a = rechtsAdressen();
  const schluessel = a.agb + '|' + a.widerruf;
  if (!fertigJe.has(schluessel)) {
    const fertig = (url) => Promise.resolve(holer(url, { cache: 'no-cache' }))
      .then((r) => (r && r.ok ? r.text() : null)).then((s) => typeof s === 'string' && s.length > 0 && !UNFERTIG.test(s)).catch(() => false);
    // Nur "fertig" bleibt gemerkt; "nicht fertig" (oder kein Netz) fragt beim naechsten Oeffnen neu
    const p = Promise.all([fertig(a.agb), fertig(a.widerruf)]).then(([x, y]) => {
      if (!(x && y)) fertigJe.delete(schluessel);
      return x && y;
    });
    fertigJe.set(schluessel, p);
  }
  return fertigJe.get(schluessel);
}
