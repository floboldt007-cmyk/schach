// AGB und Widerrufsbelehrung direkt vor dem Kauf-Knopf (Rechtstexte-Check 29.11.2026). Die beiden Seiten sind noch
// Entwuerfe mit Platzhaltern: verlinkt wird NUR im echten Kaufweg (Abo-Blatt in kaufbar / Altersfrage / wartet,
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
