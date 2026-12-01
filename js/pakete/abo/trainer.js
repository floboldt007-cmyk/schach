// Blatt "Crownmate Trainer" (Paket abo, Welle B1): was das Abo bringt, was immer gratis bleibt, Preis aus Flos Tabelle
// produkte (sonst "Preis folgt"), Abschliessen bzw. Verwalten. Optik in css/pakete/abo.css (nur Tokens), Form und
// Bewegung wie das Bauteil sheet() aus js/ui/bauteile.js (gleiche Klassen sheet-ort, sheet-karte), aber mit Listen und
// echten Knoepfen: der Kauf-Knopf oeffnet Stripe direkt im Klick (Safari blockiert sonst das Fenster).
//
//   zeigeTrainer({ app }) -> { el, ende(), aktualisiere() } | null   ein offenes Blatt wird vorher geschlossen
//   schliesseTrainer()
//   VORTEILE   [{ id, text }] was der Trainer bringen soll (SPIELKONZEPT 2b.5). Unter "Im Trainer" steht nur, was ein
//              Paket mit registriereVorteil(id) (js/abo.js) als gebaut gemeldet hat; der Rest steht unter "In Arbeit"
//              mit dem Satz "Noch nicht enthalten". Verkauft wird nur, was es gibt (Paragraf 5 UWG).
//   GRATIS     [{ id, gebaut }] was immer gratis bleibt. Unter "Immer gratis" steht nur Gebautes: gebaut: true fuer den
//              Kern, die anderen meldet ihr Paket wie die VORTEILE mit registriereVorteil(id) an (z. B. 'wochen-boss').
//              Bis dahin stehen sie unter "Kommt noch, ebenfalls gratis" (Luecken-Check 2, Paragraf 5 UWG).
//   bereiteGratis(), geplanteGratis()
//   bereiteVorteile(), verkaufbar(produkt)   Kauf nur mit mindestens einem gebauten Vorteil (oder Stripe-Testmodus)
//   ALTER_HINWEIS, ALTER_FRAGE, UNTER_18   Texte zum Alter: Konto ab 13, das Abo im Web ab 18 (SPIELKONZEPT 2b.8
//              Regel 22: Abo fuer Minderjaehrige nur ueber die Familienfreigabe der Stores, die gibt es im Web nicht).
//              Vor jedem Kauf verlangt die Bestellseite das Haekchen "18 Jahre oder älter" (alterAngabe in js/abo.js).
//   Zustaende (data-zustand an .trainer-karte):
//     laedt        Produkt kommt noch
//     vorschau     kein aktives Produkt, kein gebauter Vorteil, oder ohne Konto-Freischaltung (keine Anmeldung moeglich)
//     offline      kein Netz und nichts zwischengespeichert
//     abgemeldet   Produkt kaufbar, aber nicht angemeldet ("Zum Konto")
//     kaufbar      "Trainer abschließen"
//     bestellen    Bestellseite vor Stripe (T-066, § 312j Abs. 2 und 3 BGB, Art. 246a § 1 EGBGB): Leistung, Gesamtpreis,
//                  Laufzeit und Kuendigung, Zahlung, zwei Pflicht-Haekchen (18 oder aelter, sofort beginnen), AGB und
//                  Widerruf, Knopf "zahlungspflichtig bestellen" (oeffnet Stripe im selben Klick). Der Knopf ist aus,
//                  solange AGB oder Widerruf Platzhalter tragen (rechtstexteFertig, ausser im Stripe-Testmodus) oder
//                  der Preistext fehlt bzw. Umsatzsteuer nennt (Kleinunternehmer, § 19 UStG).
//     unter18      fruehere Antwort "jünger" (alte Altersfrage): kein Kauf im Web ("Angabe ändern" fuehrt zur Bestellseite)
//     bestaetigen  nach der Rueckkehr von Stripe: die Nachfrage-Serie laeuft, kein Kauf-Knopf (kein zweites Abo)
//     wartet       Kauf offen, Serie ohne Bestaetigung vorbei: "Zahlung prüfen", daneben "Neu abschließen"
//     premium      "Abo verwalten"
//     store        App-Store-Huelle: kein Kauf ausserhalb des Stores (inStoreHuelle in js/abo.js)
//
// Fairness (SPIELKONZEPT 5, AGENTS.md): kein Countdown, keine Knappheit, kein "nur heute", keine Streichpreise, kein
// Kaufhinweis in der Partie (das Blatt wird nur aus den Einstellungen oder einem ruhigen premiumHinweis geoeffnet).
// Schliessen: Knopf, Escape, Tipp auf den Schleier, jeder Screen-Wechsel (app:screen). Das DOM-Ereignis "abo:stand"
// (Stand oder Kauf-Pruefung geaendert, js/abo.js) zeichnet ein offenes Blatt neu.
import { hoere } from '../../ereignisse.js';
import { t, locale, sprache } from '../../sprache.js';
import './texte.js';
const A = (k, w) => t('p-abo.' + k, w);
import { anim, tempo } from '../../bewegung.js';
import { icon } from '../../ui/icons.js';
// INTENTIONAL-SLOP[D6]: Importpfad, steht in jeder importierenden Datei woertlich
import { schluckeFolgeKlick } from '../../ui/bauteile.js';
import { kontoFreigeschaltet } from '../../konto.js';
import { rechtsLinksHtml, rechtstexteFertig } from '../../rechtslinks.js';
import {
  istPremium, premiumStand, ladeProdukt, kaufen, verwalten, stelleAboCssSicher, inStoreHuelle, kaufStand, bestaetigeKauf,
  alterAngabe, setzeAlterAngabe, vorteilBereit, produktOffline, istTestLink,
} from '../../abo.js';

const vorteil = (id, text) => Object.freeze({ id, get text() { return sprache() === 'de' ? text : A('vorteil.' + id); } });
export const VORTEILE = Object.freeze([
  vorteil('coaches', 'Drei Coaches: Henrike, Mats und Yusuf, mit Mappe, Wochenplan und Sparring'),
  vorteil('coach-erklaerungen', 'Coach-Erklärungen in ganzen Sätzen in der Spielanalyse'),
  // Welle B2 (Pruefer-Befund): eigener Eintrag, ehrlich beschrieben (eine KI schreibt, mit Tagesgrenze; Paragraf 5 UWG,
  // KI-VO Art. 50). Die Zahl ist der Standard von COACH_TAGESLIMIT (supabase/functions/_gemeinsam/coach.js); wer das
  // Secret aendert, passt sie hier an (tests/server-coach.test.mjs vergleicht mit dem Standard).
  vorteil('frag-den-coach', 'Frag den Coach: Eine KI erklärt dir einzelne Züge in der Spielanalyse, bis zu 30 Fragen am Tag'),
  // Meisterschule (07.11.2026, 11.11. 35): 35 = alle Lektionen ohne die leichten und ohne die vier Proben (js/pakete/lernen/zugang.js
  // zahlen().abo, tests/lernen.test.mjs vergleicht)
  vorteil('meisterschule', 'Meisterschule: alle 35 Lektionen der Mittel-, Schwer- und Meisterstufe'),
  vorteil('lernpfad-5-10', 'Lernpfad: Einheiten 5 bis 10'),
  vorteil('raetsel-auswahl', 'Rätsel mit Themen-Wahl, Rätsel-Pakete und Spezial-Training'),
  vorteil('formspiegel', 'Ausführlicher Formspiegel'),
  vorteil('liga-archiv', 'Ältere Liga-Saisons zum Nachspielen'),
  vorteil('foerderer-nadel', 'Förderer-Nadel am Namen, wächst mit der Dauer (abschaltbar)'),
]);
const gratis = (id, gebaut = false) => Object.freeze({ id, gebaut });
export const GRATIS = Object.freeze([
  gratis('bots', true),
  gratis('analyse', true),
  gratis('training', true),
  gratis('meisterschule-leicht', true),
  gratis('fortschritt', true),
  gratis('wochen-boss'),
  gratis('raetsel-ohne-limit'),
  gratis('lernpfad-1-4'),
  gratis('medaillen'),
]);
// Vergleich Kostenlos gegen Premium (T-024, G11 "mit Lektionen"): eine Zeile je Thema. gratis = Id aus GRATIS (muss gebaut
// sein), premium = Id aus VORTEILE oder null ("Genauso", Grundzeile ohne Aufpreis). Eine Zeile mit Premium-Id erscheint
// nur, wenn ihr Paket den Vorteil mit registriereVorteil gemeldet hat; sonst steht er nur unter "In Arbeit" (Paragraf 5 UWG).
// Ohne gebaute Premium-Zeile gibt es keine Tabelle.
const zeile = (id, gratis, premium) => Object.freeze({ id, gratis, premium });
export const VERGLEICH = Object.freeze([
  zeile('spielen', 'bots', null),
  zeile('analyse', 'analyse', 'frag-den-coach'),
  zeile('lektionen', 'meisterschule-leicht', 'meisterschule'),
  zeile('lernpfad', 'lernpfad-1-4', 'lernpfad-5-10'),
  zeile('raetsel', 'training', 'raetsel-auswahl'),
  zeile('fortschritt', 'fortschritt', null),
]);
export function vergleichZeilen() {
  const gratisDa = new Set(bereiteGratis().map((g) => g.id));
  const zeilen = VERGLEICH.filter((z) => gratisDa.has(z.gratis) && (z.premium === null || vorteilBereit(z.premium)));
  return zeilen.some((z) => z.premium !== null) ? zeilen : [];
}
export function bereiteGratis() { return GRATIS.filter((g) => g.gebaut || vorteilBereit(g.id)); }
export function geplanteGratis() { return GRATIS.filter((g) => !g.gebaut && !vorteilBereit(g.id)); }
const ZUSAGEN = Object.freeze([
  'Was du erspielt hast, bleibt dir auch ohne Abo.',
  'Das Abo bringt nie mehr Funken, Punkte oder Wertung.',
  'Bezahlt wird über Stripe. Die App sieht keine Kartendaten.',
]);
export const GEPLANT_HINWEIS = 'Noch nicht enthalten. Es kommt erst zu Premium, wenn es fertig ist.';
// Ein Konto gibt es ab 13, Einwilligungen ab 16 (Flo 18.11.2026). Ein Abo ist ein Vertrag mit laufenden Kosten; Minderjaehrige
// schliessen es nach Regel 22 nur ueber die Familienfreigabe der Stores ab. Im Web gibt es die nicht, also dort ab 18.
// Ob es spaeter einen Weg mit Zustimmung der Eltern gibt, entscheidet Flo mit der Fachperson (ANLEITUNG, Abschnitt Abo).
export const ALTER_HINWEIS = 'Premium gibt es im Web ab 18. Spielen und Lernen in Crownmate bleiben frei.';
export const ALTER_FRAGE = 'Eine Frage vorab: Bist du 18 oder älter? Ein Abo ist ein Vertrag mit laufenden Kosten, deshalb gibt es Premium im Web erst ab 18.';
export const UNTER_18 = 'Premium gibt es im Web erst ab 18. Alles andere in Crownmate bleibt für dich frei.';
const TEST_HINWEIS = 'Stripe-Testmodus: Es fließt kein echtes Geld.';
const TEXTE = Object.freeze({
  laedt: '',
  vorschau: 'Premium ist noch in Vorbereitung. Bis dahin ist alles frei.',
  offline: 'Gerade keine Verbindung. Öffne Premium später noch einmal.',
  abgemeldet: 'Zum Abschließen brauchst du ein Konto (Einstellungen, Konto).',
  store: 'In dieser App ist Premium noch nicht verfügbar. Bis dahin ist alles frei.',
  bestaetigen: 'Stripe bestätigt deine Zahlung. Das dauert meist nur ein paar Sekunden.',
  wartet: 'Noch keine Bestätigung von Stripe. Hast du bezahlt, kommt sie meist in ein paar Minuten. Sonst kannst du neu abschließen.',
  unter18: UNTER_18,
});

const zustandText = (z) => Object.hasOwn(TEXTE, z) ? A('zustand.' + z) : '';

export function bereiteVorteile() { return VORTEILE.filter((v) => vorteilBereit(v.id)); }
export function verkaufbar(p) { return !!(p && p.kaufLink) && (bereiteVorteile().length > 0 || istTestLink(p)); }
// Preis fuer die Bestellseite (Art. 246a § 1 Abs. 1 Nr. 5 und 8 EGBGB): Flos preis_text aus der Tabelle produkte, z. B.
// "<Betrag> pro Monat". Der Anbieter ist Kleinunternehmer (01.12.2026): ein Hinweis auf Umsatzsteuer im Preistext widerspraeche dem
// Satz zu § 19 UStG darunter, dann wird nicht bestellt.
// \b auf beiden Seiten: "ust" allein, nie als Wortende wie in "August" (Kaltreview #347)
const STEUER_IM_PREIS = /mwst|\bust\b|umsatzsteuer|mehrwertsteuer|\bvat\b|\btax\b/i;
export function bestellPreis(p) { return p && typeof p.preisText === 'string' && p.preisText.trim() && !STEUER_IM_PREIS.test(p.preisText) ? p.preisText.trim() : null; }

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const datum = (ms) => new Date(ms).toLocaleDateString(locale());

let offen = null;
export function schliesseTrainer() { if (offen) offen.ende(); }

// Text zum eigenen Stand (auch fuer die Gruppe in den Einstellungen)
export function standText(st = premiumStand()) {
  if (!st.angemeldet) return '';
  if (st.premium && st.status === 'gekuendigt' && st.gueltigBis) return A('gekuendigt', { datum: datum(st.gueltigBis) });
  if (st.premium && st.gueltigBis) return A(st.quelle === 'stripe' ? 'aktivAuto' : 'aktivBis', { datum: datum(st.gueltigBis) });
  if (st.premium) return A('aktiv');
  return st.status ? A('kein') : '';
}

export function zeigeTrainer({ app = null } = {}) {
  if (typeof document === 'undefined') return null;
  schliesseTrainer();
  stelleAboCssSicher();
  const li = (t) => `<li>${esc(t)}</li>`;
  const drin = bereiteVorteile();
  const geplant = VORTEILE.filter((v) => !drin.includes(v));
  const gratisDa = bereiteGratis();
  const gratisKommt = geplanteGratis();
  const vergleich = vergleichZeilen();
  const ort = document.createElement('div');
  ort.className = 'sheet-ort trainer-ort';
  ort.innerHTML = `<div class="sheet-schleier"></div>
    <div class="sheet-karte trainer-karte" role="dialog" aria-modal="true" aria-labelledby="trainer-titel">
      <div class="sheet-griff" aria-hidden="true"></div>
      <div class="trainer-kopf">
        <span class="trainer-marke" aria-hidden="true">${icon('stern')}</span>
        <div class="trainer-kopf-text"><h3 id="trainer-titel">Crownmate Premium</h3>
          <p class="trainer-unter">${esc(A('untertitel'))}</p></div>
      </div>
      <p class="trainer-beschreibung" hidden></p>
      <div class="trainer-preis"><b class="trainer-preis-text">${esc(A('preis'))}</b><span class="trainer-kuendbar">${esc(A('kuendbar'))}</span></div>
      <p class="trainer-stand" aria-live="polite"></p>
      ${vergleich.length ? `<section class="trainer-vergleich" aria-labelledby="trainer-vgl"><h4 id="trainer-vgl">${esc(A('vgl.titel'))}</h4>
        <table><thead><tr><td></td><th scope="col">${esc(A('vgl.kostenlos'))}</th><th scope="col">${esc(A('vgl.premium'))}</th></tr></thead>
          <tbody>${vergleich.map((z) => `<tr data-vgl="${z.id}"><th scope="row">${esc(A('vgl.zeile.' + z.id))}</th><td>${esc(A('vgl.gratis.' + z.id))}</td>`
            + `<td${z.premium ? ' class="vgl-mehr"' : ''}>${esc(z.premium ? A('vgl.premium.' + z.id) : A('vgl.gleich'))}</td></tr>`).join('')}</tbody></table></section>` : ''}
      <div class="trainer-listen" data-anzahl="${(drin.length ? 1 : 0) + (geplant.length ? 1 : 0) + 1}">
        <section class="trainer-liste trainer-im-abo" aria-labelledby="trainer-l1"${drin.length ? '' : ' hidden'}><h4 id="trainer-l1">${esc(A('drin'))}</h4>
          <ul>${drin.map((v) => li(v.text)).join('')}</ul></section>
        <section class="trainer-liste trainer-geplant" aria-labelledby="trainer-l3"${geplant.length ? '' : ' hidden'}><h4 id="trainer-l3">${esc(A('arbeit'))}</h4>
          <ul>${geplant.map((v) => li(v.text)).join('')}</ul><p class="trainer-geplant-hinweis">${esc(A('geplant'))}</p></section>
        <section class="trainer-liste trainer-gratis" aria-labelledby="trainer-l2"><h4 id="trainer-l2">${esc(A('gratisTitel'))}</h4><ul>${gratisDa.map((g) => li(A('gratis.' + g.id))).join('')}</ul>
          <div class="trainer-gratis-kommt"${gratisKommt.length ? '' : ' hidden'}><p class="trainer-gratis-kommt-titel">${esc(A('gratisKommt'))}</p>
            <ul>${gratisKommt.map((g) => li(A('gratis.' + g.id))).join('')}</ul><p class="trainer-geplant-hinweis">${esc(A('gratisKommtHinweis'))}</p></div></section>
      </div>
      <ul class="trainer-zusagen">${ZUSAGEN.map((_, i) => li(A('zusagen.' + i))).join('')}</ul>
      <p class="trainer-alter">${esc(A('alterHinweis'))}</p>
      <p class="trainer-test" hidden>${esc(A('test'))}</p>
      <section class="trainer-bestellung" aria-labelledby="trainer-best" hidden><h4 id="trainer-best">${esc(A('best.titel'))}</h4>
        <dl class="best-angaben">
          <dt>${esc(A('best.produkt'))}</dt><dd>${esc(A('best.produktText'))}</dd>
          <dt>${esc(A('best.leistung'))}</dt><dd class="best-leistung">${drin.length ? `<ul>${drin.map((v) => li(v.text)).join('')}</ul>` : esc(A('best.leistungTest'))}</dd>
          <dt>${esc(A('best.preis'))}</dt><dd><b class="best-preis"></b><span class="best-steuer">${esc(A('best.steuer'))}</span></dd>
          <dt>${esc(A('best.laufzeit'))}</dt><dd>${esc(A('best.laufzeitText'))}</dd>
          <dt>${esc(A('best.zahlung'))}</dt><dd>${esc(A('best.zahlungText'))}</dd>
        </dl>
        <label class="best-haken"><input type="checkbox" data-best="ab18"><span>${esc(A('best.ab18'))}</span></label>
        <label class="best-haken"><input type="checkbox" data-best="sofort"><span>${esc(A('best.sofort'))}</span></label>
      </section>
      ${rechtsLinksHtml('trainer-recht')}
      <p class="trainer-frage" aria-live="polite" hidden></p>
      <div class="trainer-knoepfe"></div>
    </div>`;
  const karte = ort.querySelector('.trainer-karte');
  const schleier = ort.querySelector('.sheet-schleier');
  const leiste = ort.querySelector('.trainer-knoepfe');
  const vorherFokus = document.activeElement;
  let produkt;           // undefined: noch nicht geladen, null: kein aktives Produkt
  let meldung = '';
  let bestellen = false; // Bestellseite offen (nach "Premium abschließen")
  let bestellFehler = '';
  let rechtFertig;       // undefined: wird geprueft, true/false: Ergebnis von rechtstexteFertig()
  const haken = (n) => karte.querySelector(`[data-best="${n}"]`);
  let fertig = false;

  function knopf(textInhalt, art, aktion, { aus = false } = {}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'knopf gross dr' + (art ? ' ' + art : '');
    b.textContent = textInhalt;
    if (aktion) b.dataset.trainer = aktion;
    if (aus) b.disabled = true;
    return b;
  }

  function zustandVon(st, p, huelle) {
    if (st.premium) return 'premium';
    if (huelle) return 'store';
    if (produkt === undefined) return 'laedt';
    if (!p) return produktOffline() ? 'offline' : 'vorschau';
    if (!verkaufbar(p)) return 'vorschau';
    // ohne freigeschaltetes Konto kann man sich nicht anmelden: "Zum Konto" waere eine Sackgasse
    if (!st.angemeldet) return kontoFreigeschaltet() ? 'abgemeldet' : 'vorschau';
    const ks = kaufStand();
    if (ks === 'prueft') return 'bestaetigen';
    if (ks === 'offen') return 'wartet';
    if (alterAngabe() === false) return 'unter18';
    return bestellen ? 'bestellen' : 'kaufbar';
  }

  function aktualisiere() {
    if (fertig) return;
    const st = premiumStand();
    const p = produkt || null;
    ort.querySelector('.trainer-preis-text').textContent = (p && p.preisText) || A('preis');
    const besch = ort.querySelector('.trainer-beschreibung');
    besch.hidden = !(p && p.beschreibung);
    besch.textContent = (p && p.beschreibung) || '';
    const huelle = inStoreHuelle();
    const zustand = zustandVon(st, p, huelle);
    karte.dataset.zustand = zustand;
    ort.querySelector('.trainer-alter').hidden = ['premium', 'store', 'bestellen', 'unter18'].includes(zustand);
    ort.querySelector('.trainer-test').hidden = !(istTestLink(p) && ['kaufbar', 'bestellen', 'wartet', 'bestaetigen'].includes(zustand));
    // AGB und Widerruf nur im echten Kaufweg, direkt ueber dem Kauf-Knopf (js/rechtslinks.js)
    ort.querySelector('.trainer-recht').hidden = !['kaufbar', 'bestellen', 'wartet'].includes(zustand);
    // Bestellseite: Angaben direkt vor dem Knopf (§ 312j Abs. 2 BGB), Hinweis oder Fehler direkt ueber dem Knopf
    ort.querySelector('.trainer-bestellung').hidden = zustand !== 'bestellen';
    const preis = bestellPreis(p);
    ort.querySelector('.best-preis').textContent = preis || A('best.preisFehlt');
    const bereit = zustand === 'bestellen' && !!preis && (rechtFertig === true || istTestLink(p));
    const frageText = ort.querySelector('.trainer-frage');
    frageText.hidden = zustand !== 'bestellen';
    frageText.textContent = zustand !== 'bestellen' ? '' : bestellFehler || (!preis ? A('best.preisFehlt')
      : rechtFertig === undefined && !istTestLink(p) ? A('best.prueft') : !bereit ? A('best.gesperrt') : A('best.weiter'));
    // Zustandstexte, die eine Antwort brauchen, gehen vor; sonst Meldung zum letzten Klick, eigener Stand, Zustand
    const stand = zustand === 'bestellen' ? '' : ['bestaetigen', 'unter18', 'offline'].includes(zustand) ? zustandText(zustand) : (meldung || standText(st) || zustandText(zustand) || '');
    ort.querySelector('.trainer-stand').textContent = stand;
    const knoepfe = [];
    if (zustand === 'premium') {
      if (p && p.portalLink && !huelle) knoepfe.push(knopf(A('verwalten'), 'primaer', 'verwalten'));
      // Pflichtknoepfe (§ 312k, § 356a BGB): immer sichtbar, solange ein Stripe-Abo laeuft. Ob die Widerrufsfrist noch
      // laeuft, entscheidet der Server (abo-beenden, 409 frist_vorbei mit Hinweis aufs Kuendigen).
      if (!huelle && st.quelle === 'stripe') {
        if (st.status !== 'gekuendigt') knoepfe.push(knopf(A('kuendigenKnopf'), '', 'abo-kuendigen'));
        knoepfe.push(knopf(A('widerrufenKnopf'), '', 'abo-widerrufen'));
      }
    } else if (zustand === 'kaufbar') {
      knoepfe.push(knopf(A('kaufen'), 'primaer', 'kaufen'));
    } else if (zustand === 'bestellen') {
      // § 312j Abs. 3 BGB: der Knopf traegt nichts anderes als diese Worte (EuGH C-249/21: allein die Worte zaehlen)
      knoepfe.push(knopf(A('best.knopf'), 'primaer', 'bestellen', { aus: !bereit }), knopf(A('best.zurueck'), '', 'zurueck'));
    } else if (zustand === 'unter18') {
      knoepfe.push(knopf(A('aendern'), '', 'alter-aendern'));
    } else if (zustand === 'wartet') {
      knoepfe.push(knopf(A('pruefen'), 'primaer', 'pruefen'), knopf(A('neu'), '', 'kaufen'));
    } else if (zustand === 'bestaetigen') {
      knoepfe.push(knopf(A('wirdBestaetigt'), '', '', { aus: true }));
    } else if (zustand === 'abgemeldet') {
      if (app && typeof app.gehe === 'function') knoepfe.push(knopf(A('kontoKnopf'), 'primaer', 'konto'));
    } else if (zustand !== 'offline') {
      knoepfe.push(knopf(zustand === 'laedt' ? A('laedt') : A('bald'), '', '', { aus: true }));   // vorschau, store
    }
    knoepfe.push(knopf(A('schliessen'), '', 'schliessen'));
    // Fokus ueberlebt das Neuzeichnen (gleiche Aktion, sonst der erste Knopf)
    const hatteFokus = leiste.contains(document.activeElement) ? (document.activeElement.dataset.trainer || '') : null;
    leiste.replaceChildren(...knoepfe);
    leiste.dataset.anzahl = String(knoepfe.length);
    if (hatteFokus !== null) {
      const ziel = knoepfe.find((b) => !b.disabled && (b.dataset.trainer || '') === hatteFokus) || knoepfe.find((b) => !b.disabled);
      if (ziel) ziel.focus({ preventScroll: true });
    }
  }

  // Kauf: kaufen() oeffnet das Fenster noch im Klick (Nutzergeste), direkt aus "zahlungspflichtig bestellen"
  // Doppelklick: nur ein Kauf zur Zeit (sonst zwei Fenster und eine falsche Fehlermeldung)
  let kaufLaeuft = false;
  function kaufe(bestellung) {
    if (kaufLaeuft) return;
    kaufLaeuft = true;
    kaufen({ produkt: produkt || null, bestellung }).finally(() => { kaufLaeuft = false; }).then((r) => {
      if (r.ok) { bestellen = false; haken('ab18').checked = false; haken('sofort').checked = false; }
      meldung = r.ok ? A('stripe')
        : r.grund === 'abgemeldet' ? zustandText('abgemeldet')
          : r.grund === 'alter' || r.grund === 'bestellung' ? ''
            : r.grund === 'schon_premium' ? A('schonPremium')
              : r.grund === 'kauf_laeuft' ? A('kaufLaeuft')
                : r.grund === 'offline' ? A('kaufOffline')
                  : A('kaufFehler');
      aktualisiere();
      // Der Server kennt ein Abo, das die App noch nicht kannte: Stand sofort neu holen
      if (r.grund === 'schon_premium') istPremium({ neu: true }).then(() => aktualisiere()).catch(() => {});
    });
  }

  leiste.addEventListener('click', (e) => {
    const a = e.target.closest('[data-trainer]')?.dataset.trainer;
    if (!a) return;
    if (a === 'schliessen') { ende(); return; }
    if (a === 'konto') {
      ende();
      // zur Gruppe Konto (dort meldet man sich an); Handy: als eigene Seite (js/ui/einstellungen.js, seite)
      app.gehe('einstellungen', { seite: 'konto' });
      requestAnimationFrame(() => {
        const k = document.querySelector('.konto-gruppe');
        if (k) k.scrollIntoView({ block: 'start', behavior: tempo() === 0 ? 'auto' : 'smooth' });
      });
      return;
    }
    if (a === 'kaufen' || a === 'alter-aendern') {
      // Jede Bestellung startet mit leeren Haekchen (nie vorausgewaehlt); eine fruehere Antwort "jünger" wird vergessen
      meldung = '';
      bestellFehler = '';
      if (a === 'alter-aendern') setzeAlterAngabe(null);
      haken('ab18').checked = false;
      haken('sofort').checked = false;
      bestellen = true;
      aktualisiere();
      if (rechtFertig !== true) rechtstexteFertig().then((f) => { rechtFertig = f; aktualisiere(); }).catch(() => { rechtFertig = false; aktualisiere(); });
      return;
    }
    if (a === 'zurueck') { bestellen = false; bestellFehler = ''; aktualisiere(); return; }
    if (a === 'bestellen') {
      const ab18 = haken('ab18').checked;
      const sofort = haken('sofort').checked;
      if (!ab18 || !sofort) {
        bestellFehler = A('best.fehlt');
        aktualisiere();
        haken(ab18 ? 'sofort' : 'ab18').focus();
        return;
      }
      bestellFehler = '';
      setzeAlterAngabe(true);
      kaufe({ ab18, sofort });
      return;
    }
    if (a === 'pruefen') {
      meldung = '';
      bestaetigeKauf().then(() => aktualisiere()).catch(() => {});
      aktualisiere();
      return;
    }
    if (a === 'abo-kuendigen' || a === 'abo-widerrufen') {
      ende();
      import('./kuendigen.js').then((m) => m.zeigeBeenden({ aktion: a === 'abo-widerrufen' ? 'widerrufen' : 'kuendigen' }))
        .catch((f) => console.error('Kündigen-Blatt nicht geladen', f));
      return;
    }
    if (a === 'verwalten') {
      verwalten({ produkt: produkt || null }).then((r) => {
        if (!r.ok) { meldung = A('verwaltungFehler'); aktualisiere(); }
      });
    }
  });

  const taste = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); ende(); return; }
    if (e.key === 'Tab') {
      const k = [...karte.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href]')].filter((x) => x.getClientRects().length);
      if (!k.length) return;
      const i = k.indexOf(document.activeElement);
      const naechster = e.shiftKey ? (i <= 0 ? k[k.length - 1] : k[i - 1]) : (i < 0 || i === k.length - 1 ? k[0] : k[i + 1]);
      e.preventDefault();
      naechster.focus();
    }
  };
  let abScreen = null;
  // Neuer Stand oder Kauf-Pruefung (js/abo.js, z. B. nach der Rueckkehr von Stripe): Meldung zum Klick weg, neu zeichnen
  const beiStand = () => { meldung = ''; aktualisiere(); };
  function ende() {
    if (fertig) return;
    fertig = true;
    document.removeEventListener('keydown', taste, true);
    document.removeEventListener('abo:stand', beiStand);
    if (abScreen) abScreen();
    if (offen && offen.el === ort) offen = null;
    ort.classList.add('weg');
    if (tempo() === 0) ort.remove();
    else {
      const a = anim(karte, [{ transform: 'none' }, { transform: 'translateY(110%)' }], { d: 260, k: 'raus', fill: 'forwards' });
      anim(schleier, [{ opacity: 1 }, { opacity: 0 }], { d: 220, k: 'sanft', fill: 'forwards' });
      Promise.resolve(a && a.finished).catch(() => {}).then(() => ort.remove());
    }
    if (vorherFokus && vorherFokus.isConnected && typeof vorherFokus.focus === 'function') {
      try { vorherFokus.focus({ preventScroll: true }); } catch (f) { /* egal */ }
    }
  }

  schleier.addEventListener('pointerdown', () => { ende(); schluckeFolgeKlick(); });
  document.addEventListener('keydown', taste, true);
  document.addEventListener('abo:stand', beiStand);
  try { abScreen = hoere('app:screen', () => ende()); } catch (e) { /* egal */ }
  document.body.append(ort);
  offen = { el: ort, ende };
  aktualisiere();
  anim(karte, [{ transform: 'translateY(100%)' }, { transform: 'none' }], { d: 480, k: 'gleiten' });
  anim(schleier, [{ opacity: 0 }, { opacity: 1 }], { d: 260, k: 'sanft' });
  const erster = leiste.querySelector('button:not([disabled])');
  if (erster) erster.focus({ preventScroll: true });

  // Produkt und eigener Stand kommen nach (Zwischenspeicher sofort, Netz danach)
  ladeProdukt().then((p) => { produkt = p; aktualisiere(); }).catch(() => { produkt = null; aktualisiere(); });
  istPremium().then(() => aktualisiere()).catch(() => {});
  return { el: ort, ende, aktualisiere };
}
