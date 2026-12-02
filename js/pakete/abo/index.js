// Paket "abo" (Welle B1): das Abo "Crownmate Trainer". Logik und der Hinweis fuer andere Pakete (premiumHinweis) stehen
// in js/abo.js, das Blatt in ./trainer.js, die Optik in css/pakete/abo.css.
//
// Orte und Ereignisse:
//   einstellungen:gruppen   Gruppe "Crownmate Trainer" unter Konto (5) und Daten (6), reihenfolge 7. Sie
//                           erscheint nur, wenn auch das Konto sichtbar ist (kontoFreigeschaltet, zuerst nur fuer
//                           Flo), weil man ohne Konto nichts abschliessen kann. Knopf oeffnet das Blatt. Sie zeichnet
//                           neu bei "abo:stand" und wenn sich die Anmeldung aendert (Abmelden in der Gruppe Konto,
//                           Anmelden, Abmelden in einem anderen Tab); nach dem Abmelden raeumt sie den Abo-Stand weg.
//                           Zweiter Knopf "Verträge hier kündigen" oeffnet ./kuendigen.js (Pflichtknopf, § 312k BGB).
//   #kuendigen[=Token]      Adresse beim Start (Impressum-Link bzw. Link aus der Kuendigungs-Mail): oeffnet bei
//                           app:bereit das Kuendigen-Blatt, auch ohne Anmeldung.
//   app:bereit, app:sichtbar   nach einem Kauf (Stripe im neuen Fenster) fragt das Paket beim Zurueckkommen und beim
//                           naechsten Start neu nach dem Premium-Stand, und zwar als Serie mit Pausen (bestaetigeKauf in
//                           js/abo.js: sofort, nach 3, 10 und 30 s), solange der Kauf hoechstens NACH_KAUF_MS alt ist.
//                           Der Webhook von Stripe kommt oft erst Sekunden nach der Rueckkehr. Danach gilt der normale
//                           Abgleich aus js/abo.js (alle 10 Minuten). Ohne Anmeldung raeumt app:bereit den Stand weg.
// DOM-Ereignis "abo:stand" auf document (js/abo.js): Stand oder Kauf-Pruefung haben sich geaendert, offene Gruppen und
// das Blatt zeichnen neu; mit detail.bestaetigt sagt das Paket genau einmal Danke (Toast).
// Defensiv: ein Fehler hier haelt die App nie an (das Abo ist nie wichtiger als das Spiel).
import { anbieten } from '../../orte.js';
import { t } from '../../sprache.js';
import './texte.js';
const A = (k, w) => t('p-abo.' + k, w);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
import { hoere } from '../../ereignisse.js';
import { kontoFreigeschaltet } from '../../konto.js';
import { toast } from '../../ui/bauteile.js';
import { istPremium, premiumStand, kaufStand, bestaetigeKauf, aufraeumen, nutzerId, stelleAboCssSicher, NACH_KAUF_MS } from '../../abo.js';
import { zeigeTrainer, standText } from './trainer.js';

export { NACH_KAUF_MS };
export const DANKE = 'Crownmate Premium ist aktiv. Danke für deine Unterstützung!';

// Text der Gruppe: eigener Stand, sonst die laufende Kauf-Pruefung, sonst "kein Abo" bzw. "Konto noetig"
export function gruppenText(st = premiumStand(), ks = kaufStand()) {
  if (st.premium) return standText(st);
  if (st.angemeldet && ks === 'prueft') return A('bestaetigt');
  if (st.angemeldet && ks === 'offen') return A('offen');
  return standText(st) || (st.angemeldet ? A('keinAbo') : A('konto'));
}

export function aboGruppe({ app } = {}) {
  if (typeof document === 'undefined' || !kontoFreigeschaltet()) return null;
  stelleAboCssSicher();
  const el = document.createElement('section');
  el.className = 'es-gruppe flaeche abo-gruppe';
  el.setAttribute('aria-labelledby', 'es-g-abo');
  // Einmal bauen, danach nur Texte aendern: so bleibt der Fokus auf dem Knopf (auch fuer die Rueckkehr aus dem Blatt)
  el.innerHTML = `<h3 class="es-titel" id="es-g-abo">Crownmate Premium</h3>
    <p class="abo-stand" aria-live="polite"></p>
    <p class="es-hilfe">${esc(A('gruppe'))}</p>
    <div class="es-knoepfe"><button class="knopf dr" type="button" data-abo="zeigen"></button>
      <button class="knopf dr" type="button" data-abo="kuendigen">${esc(A('kuendigenKnopf'))}</button></div>`;
  let weg = false;
  const render = () => {
    if (weg) return;
    const st = premiumStand();
    el.dataset.premium = st.premium ? 'ja' : 'nein';
    el.querySelector('[data-abo="zeigen"]').textContent = st.premium ? A('mein') : A('mehr');
    el.querySelector('.abo-stand').textContent = gruppenText(st);
  };
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-abo="zeigen"]')) zeigeTrainer({ app });
    else if (e.target.closest('[data-abo="kuendigen"]')) oeffneBeenden({ aktion: 'kuendigen' });
  });
  const neu = () => render();
  document.addEventListener('abo:stand', neu);
  // Anmeldung geaendert (js/konto.js zeichnet nur die eigene Gruppe neu und meldet nichts): an jeder DOM-Aenderung
  // die Nutzer-ID vergleichen (billig, nur solange die Einstellungen offen sind), dazu "storage" fuer andere Tabs
  let uid = nutzerId();
  const pruefeAnmeldung = () => {
    const jetzt = nutzerId();
    if (jetzt === uid) return;
    uid = jetzt;
    if (!jetzt) aufraeumen();
    render();
    if (jetzt) istPremium({ neu: true }).then(render).catch(() => {});
  };
  let beobachter = null;
  try { beobachter = new MutationObserver(pruefeAnmeldung); beobachter.observe(document.body, { childList: true, subtree: true }); } catch (e) { beobachter = null; }
  globalThis.addEventListener?.('storage', pruefeAnmeldung);
  render();
  istPremium().then(render).catch(() => {});
  return {
    el,
    verlasse() {
      weg = true;
      document.removeEventListener('abo:stand', neu);
      globalThis.removeEventListener?.('storage', pruefeAnmeldung);
      if (beobachter) beobachter.disconnect();
    },
  };
}

// Blatt "Verträge hier kündigen" erst bei Bedarf laden (Pflichtknopf, § 312k BGB)
export function oeffneBeenden(wunsch) {
  return import('./kuendigen.js').then((m) => m.zeigeBeenden(wunsch)).catch((f) => { console.error('Kündigen-Blatt nicht geladen', f); return null; });
}

// Einstieg ueber die Adresse: "#kuendigen" (Impressum, ohne Anmeldung) oder "#kuendigen=<Token>" (Link aus der Mail).
// Beim Laden des Pakets merken, weil das Routing die Adresse danach umschreiben kann; geoeffnet wird bei app:bereit.
// "#kuendigung-zuruecknehmen=<Token>" (Mail nach einer Kuendigung ohne Anmeldung) oeffnet nur die Seite mit dem Knopf.
export function kuendigenAusAdresse(hash) {
  const z = /^#kuendigung-zuruecknehmen=([0-9a-f]{64})$/.exec(String(hash || ''));
  if (z) return { aktion: 'zuruecknehmen', token: z[1] };
  const m = /^#kuendigen(?:=([0-9a-f]{64}))?$/.exec(String(hash || ''));
  return m ? { aktion: 'kuendigen', token: m[1] || '' } : null;
}
let beendenWunsch = null;
try { beendenWunsch = typeof location !== 'undefined' ? kuendigenAusAdresse(location.hash) : null; } catch (e) { beendenWunsch = null; }

// Nach der Rueckkehr von Stripe (und beim naechsten Start): Serie von Nachfragen, siehe bestaetigeKauf in js/abo.js
export function pruefeNachKauf() {
  try { return bestaetigeKauf(); } catch (e) { return Promise.resolve(false); }
}

try {
  anbieten('einstellungen:gruppen', aboGruppe, { reihenfolge: 7, paket: 'abo' });
  if (typeof document !== 'undefined') document.addEventListener('abo:stand', (e) => { if (e.detail && e.detail.bestaetigt) toast(A('danke')); });
  hoere('app:bereit', () => {
    aufraeumen(); pruefeNachKauf();
    if (beendenWunsch) { const w = beendenWunsch; beendenWunsch = null; oeffneBeenden(w); }
  });
  hoere('app:sichtbar', (d) => { if (d && d.sichtbar) pruefeNachKauf(); });
} catch (e) {
  console.error('Paket abo nicht eingehaengt', e);
}
