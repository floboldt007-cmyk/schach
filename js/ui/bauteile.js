// Bauteile der Schach-Arena (Premium-Umbau U2, PLAN 2.1 und 4; Optik in css/bauteile.css nach Entwurf A).
// Importiert app.js NICHT (die Testseiten laden Screens ohne App). Jedes Bauteil liefert ein Objekt mit el (fertiges
// Element) und kleinen Steuerfunktionen; Klicks bindet das Bauteil selbst. Klaenge ueber klang.spiele() (Gruppe
// "bedienung": klick, schalter), fehlt ein Klang, bleibt es still.
//
//   segment({ name, optionen: [{ id, text, klein, html, label }], wert, beiWahl(id, { quelle }), klasse, label })
//       -> { el, setze(id), wert() }   div.segment[role=radiogroup] mit button.seg[role=radio]; die .seg-pille gleitet
//       unter die Wahl (gleich breite Spalten, daher ohne Messen). Pfeiltasten, Pos1 und Ende waehlen und fokussieren
//       (nur die Wahl hat tabindex 0). setze() ruft beiWahl nicht.
//   schalter({ name, an, beiWechsel(an), label }) -> { el, setze(an), an() }   button.schalter[role=switch]
//   regler({ name, wert, min = 0, max = 1, schritt = 0.05, beiAenderung(w, { fertig }), label, format(w), links, rechts })
//       -> { el, setze(w), wert() }   div.regler-zeile mit div.regler[role=slider]: Ziehen und Tippen (Pointer), Pfeiltasten
//       (ein Schritt), Bild auf/ab (zehn), Pos1/Ende. fertig ist true beim Loslassen und bei Tasten.
//   sheet({ titel, text, knoepfe: [{ text, wert, art }], abbrechen = null }) -> Promise<wert>   Blatt von unten ueber
//       einem Schleier; Escape und Tipp auf den Schleier liefern abbrechen, der Fokus bleibt im Blatt.
//       Zusaetze (Tester-Bericht): inhalt (Element zwischen Text und Knoepfen), klasse (zusaetzliche Klasse der
//       .sheet-karte); je Knopf name (data-knopf), aus (disabled), beiKlick(knopf) und bleibt (true: der Knopf ruft nur
//       beiKlick, das Blatt bleibt offen). Tab wandert ueber alles Bedienbare im Blatt (tabHalte).
//   schliesseSheet()   offenes Blatt mit abbrechen schliessen (app.js beim Screen-Wechsel)
//   halteKnopf({ text, icon, dauer = 1000, beiAusloesen(), frage: { titel, text, ja, nein }, klasse, label, hinweis })
//       -> { el, verlasse() }   Finger oder Maus halten: ein Ring fuellt sich in dauer ms, dann beiAusloesen(); frueher
//       loslassen bricht ab (mit hinweis als Meldung). Ein Klick ohne Zeiger (Tastatur, VoiceOver) oeffnet stattdessen das
//       Blatt mit der Rueckfrage frage; erst "ja" loest aus. Die Haltezeit haengt nicht am Animationstempo.
//   toast(text, { art: 'info' | 'fehler', dauer = 3200 }) und toastLeeren()   Meldung (div.toast-ort > div.toast),
//       in der Partie oben (CSS). app.meldung() benutzt toast().
//   miniBrett(fen, { zuletzt: ['e4', ...], klasse }) -> HTML   kleines Vorschau-Brett in Flos Brettfarben (--feld-*),
//       Figuren aus assets/pieces/ (cburnett)
//   wischKanten(el) -> aufraeumen()   waagrecht wischbare Leiste (Sammlung, Bestenliste, Einstellungen auf dem Handy):
//       setzt data-wisch="links rechts" nur auf den Seiten, auf denen es weitergeht; css/app.css blendet dort weich
//       aus (Flo 31.10., iPhone: abgeschnittene Reiter sahen kaputt aus). Hoert auf, sobald el nicht mehr im Dokument ist.
import { klang } from '../sounds.js';
import { anim, tempo, BEW } from '../bewegung.js';
import { t } from '../sprache.js';
import '../sprachen/allgemein.js';
import '../sprachen/rahmen.js';

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tonSpielen = (name) => { try { klang.spiele(name); } catch (e) { /* Klang ist nie wichtig genug fuer einen Fehler */ } };
const PIECES = new URL('../../assets/pieces/', import.meta.url).href;

// ---------- Segment ----------
export function segment({ name = '', optionen = [], wert = null, beiWahl = null, klasse = '', label = '' } = {}) {
  const el = document.createElement('div');
  el.className = 'segment' + (klasse ? ' ' + klasse : '');
  el.setAttribute('role', 'radiogroup');
  if (label) el.setAttribute('aria-label', label);
  if (name) el.dataset.seg = name;
  el.style.setProperty('--n', String(Math.max(1, optionen.length)));
  el.innerHTML = '<span class="seg-pille" aria-hidden="true"></span>' + optionen.map((o) =>
    `<button class="seg dr${o.zeile ? ' seg-zeile' : ''}" role="radio" type="button" data-wert="${esc(o.id)}"` +
    `${o.label ? ` aria-label="${esc(o.label)}"` : ''}>${o.html || esc(o.text)}${o.klein ? `<small>${esc(o.klein)}</small>` : ''}</button>`).join('');
  const knoepfe = [...el.querySelectorAll('.seg')];
  const pille = el.querySelector('.seg-pille');
  let aktuell = null;
  function setze(id) {
    let i = knoepfe.findIndex((k) => k.dataset.wert === String(id));
    if (i < 0) i = 0;
    aktuell = knoepfe[i] ? knoepfe[i].dataset.wert : null;
    knoepfe.forEach((k, n) => {
      k.setAttribute('aria-checked', n === i ? 'true' : 'false');
      k.tabIndex = n === i ? 0 : -1;
    });
    pille.style.transform = `translateX(${i * 100}%)`;
    el.dataset.wert = aktuell ?? '';
  }
  function waehle(k, quelle) {
    if (!k || k.disabled) return;
    if (k.dataset.wert === aktuell) return;
    setze(k.dataset.wert);
    tonSpielen('klick');
    if (typeof beiWahl === 'function') beiWahl(aktuell, { quelle });
  }
  el.addEventListener('click', (e) => {
    const k = e.target.closest('.seg');
    if (k && el.contains(k)) waehle(k, 'klick');
  });
  el.addEventListener('keydown', (e) => {
    const i = knoepfe.findIndex((k) => k.dataset.wert === aktuell);
    let n = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % knoepfe.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + knoepfe.length) % knoepfe.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = knoepfe.length - 1;
    if (n == null || !knoepfe[n]) return;
    e.preventDefault();
    waehle(knoepfe[n], 'taste');
    knoepfe[n].focus();
  });
  setze(wert);
  return { el, setze, wert: () => aktuell };
}

// ---------- Schalter ----------
export function schalter({ name = '', an = false, beiWechsel = null, label = '' } = {}) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'schalter dr';
  el.setAttribute('role', 'switch');
  if (label) el.setAttribute('aria-label', label);
  if (name) el.dataset.schalter = name;
  el.innerHTML = '<i aria-hidden="true"></i>';
  let zustand = !!an;
  const setze = (wert) => { zustand = !!wert; el.setAttribute('aria-checked', zustand ? 'true' : 'false'); };
  el.addEventListener('click', () => {
    setze(!zustand);
    tonSpielen('schalter');
    if (typeof beiWechsel === 'function') beiWechsel(zustand);
  });
  setze(zustand);
  return { el, setze, an: () => zustand };
}

// ---------- Regler ----------
const runde = (w, schritt, min) => {
  const s = Number(schritt) > 0 ? Number(schritt) : 0;
  if (!s) return w;
  const n = Math.round((w - min) / s);
  // Kommastellen des Schritts behalten (0.05 * 3 = 0.15000000000000002)
  const stellen = (String(s).split('.')[1] || '').length;
  return Number((min + n * s).toFixed(stellen));
};

export function regler({ name = '', wert = 0, min = 0, max = 1, schritt = 0.05, beiAenderung = null, label = '', format = null,
  links = '', rechts = '' } = {}) {
  const el = document.createElement('div');
  el.className = 'regler-zeile';
  if (name) el.dataset.regler = name;
  const fmt = typeof format === 'function' ? format : (w) => t('rahmen.bauteile.prozent', { wert: Math.round(((w - min) / ((max - min) || 1)) * 100) });
  el.innerHTML = `${links || ''}<div class="regler" role="slider" tabindex="0" aria-valuemin="${min}" aria-valuemax="${max}"` +
    `${label ? ` aria-label="${esc(label)}"` : ''}><span class="regler-innen"><span class="bahn"><span class="fuell"></span></span>` +
    `<span class="knauf" aria-hidden="true"></span></span></div>${rechts || ''}<output class="regler-wert zahl"></output>`;
  const r = el.querySelector('.regler');
  const innen = el.querySelector('.regler-innen');
  const ausgabe = el.querySelector('.regler-wert');
  let w = min;
  function setze(neu) {
    const z = Number(neu);
    w = Math.min(max, Math.max(min, runde(Number.isFinite(z) ? z : min, schritt, min)));
    const anteil = (w - min) / ((max - min) || 1);
    r.style.setProperty('--w', String(anteil));
    r.setAttribute('aria-valuenow', String(w));
    r.setAttribute('aria-valuetext', fmt(w));
    ausgabe.textContent = fmt(w);
  }
  function melde(fertig) { if (typeof beiAenderung === 'function') beiAenderung(w, { fertig }); }
  function ausZeiger(x) {
    const b = innen.getBoundingClientRect();
    if (!b.width) return;
    const vorher = w;
    setze(min + ((x - b.left) / b.width) * (max - min));
    if (w !== vorher) melde(false);
  }
  let zieht = null;
  r.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button > 0) return;
    zieht = e.pointerId;
    try { r.setPointerCapture(e.pointerId); } catch (f) { /* egal */ }
    r.classList.add('zieht');
    ausZeiger(e.clientX);
  });
  r.addEventListener('pointermove', (e) => { if (zieht === e.pointerId) ausZeiger(e.clientX); });
  const los = (e) => {
    if (zieht !== e.pointerId) return;
    zieht = null;
    r.classList.remove('zieht');
    melde(true);
  };
  r.addEventListener('pointerup', los);
  r.addEventListener('pointercancel', los);
  r.addEventListener('keydown', (e) => {
    const s = Number(schritt) > 0 ? Number(schritt) : (max - min) / 20;
    let neu = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') neu = w + s;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') neu = w - s;
    else if (e.key === 'PageUp') neu = w + s * 10;
    else if (e.key === 'PageDown') neu = w - s * 10;
    else if (e.key === 'Home') neu = min;
    else if (e.key === 'End') neu = max;
    if (neu == null) return;
    e.preventDefault();
    const vorher = w;
    setze(neu);
    if (w !== vorher) melde(true);
  });
  setze(wert);
  return { el, setze, wert: () => w };
}

// ---------- Sheet (Blatt von unten) ----------
let offenesSheet = null;
export function schliesseSheet() {
  if (offenesSheet) offenesSheet.ende();
}
export const sheetOffen = () => !!offenesSheet;

// Fokus erst im naechsten Bild (Leistung F3, fc-11:15): focus() rechnet sonst das Layout mitten im Aufbau des Blatts, auf
// schwachen Geraeten 150 bis 250 ms (Vault R20-Kritik/leistung/bericht.md). Im Bild ist das Layout ohnehin faellig.
const imNaechstenBild = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0));

// Schleier, die bei pointerdown schliessen (Dialog in app.js, sheet() und die Blaetter der Pakete): .weg laesst Klicks
// durch bzw. der Ort ist schon weg, der click desselben Tipps traefe also den Knopf darunter (Befund 19.11.2026: Touch,
// "Zurueck zum Start" verliess die Partie). Genau einmal schlucken; der Fang geht nach dem geschluckten click, beim
// naechsten Druck oder nach 600 ms von selbst weg, damit nie ein spaeterer echter Klick verloren geht.
export function schluckeFolgeKlick() {
  let uhr = 0;
  const weg = () => {
    clearTimeout(uhr);
    document.removeEventListener('click', fang, true);
    document.removeEventListener('pointerdown', weg, true);
  };
  const fang = (e) => { e.preventDefault(); e.stopImmediatePropagation(); weg(); };
  document.addEventListener('click', fang, true);
  document.addEventListener('pointerdown', weg, true);
  uhr = setTimeout(weg, 600);
}

// Tab-Halte eines Blatts in der Reihenfolge des Dokuments: was der Browser per Tab erreichen wuerde (tests/r38-tabfalle.test.mjs).
// Eine Radiogruppe (gleicher Name im selben Formular) ist ein Halt: das gerade fokussierte, sonst das gewaehlte, sonst das
// erste (rueckwaerts das letzte).
const TABBAR = 'a[href], button, input, select, textarea, summary, [tabindex]';
function tabHalte(karte, zurueck = false) {
  const alle = [...karte.querySelectorAll(TABBAR)].filter((x) => x.tabIndex >= 0 && !x.matches(':disabled') && !x.closest('[inert]')
    && x.getClientRects().length > 0 && getComputedStyle(x).visibility === 'visible' && (!x.checkVisibility || x.checkVisibility()));
  const gruppe = (x) => alle.filter((y) => y.matches('input[type="radio"]') && y.name === x.name && y.form === x.form);
  return alle.filter((x) => {
    if (!x.matches('input[type="radio"]') || !x.name) return true;
    const g = gruppe(x);
    return x === (g.find((y) => y === document.activeElement) || g.find((y) => y.checked) || g[zurueck ? g.length - 1 : 0]);
  });
}

// sperreMs: Knoepfe der Art "gefahr" nehmen erst so viele ms nach dem Oeffnen einen Tipp an und nie einen Doppeltipp
// (detail > 1). Sonst landet der zweite Tipp eines Doppeltipps auf dem Knopf, der an derselben Stelle des naechsten Blatts sitzt.
export function sheet({ titel = '', text = '', knoepfe = [{ text: 'OK', wert: true, art: 'primaer' }], abbrechen = null, inhalt = null,
  klasse = '', sperreMs = 0 } = {}) {
  // Ersetzt dieses Blatt ein offenes, geht der Fokus am Ende an dessen Ausloeser zurueck (das alte Blatt gibt ihn dann
  // nicht erst zurueck, nur damit dieses ihn wieder nimmt)
  const ersetzt = offenesSheet;
  if (ersetzt) ersetzt.ende({ ohneFokus: true });
  return new Promise((resolve) => {
    const ort = document.createElement('div');
    ort.className = 'sheet-ort';
    const id = 'sh' + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
    ort.innerHTML = `<div class="sheet-schleier"></div>
      <div class="sheet-karte${klasse ? ' ' + esc(klasse) : ''}" role="alertdialog" aria-modal="true" aria-labelledby="${id}-t"${text ? ` aria-describedby="${id}-x"` : ''}>
        <div class="sheet-griff" aria-hidden="true"></div><h3 id="${id}-t"></h3>${text ? `<p id="${id}-x"></p>` : ''}<div class="sheet-knoepfe"></div></div>`;
    ort.querySelector('h3').textContent = titel;
    if (text) ort.querySelector('p').textContent = text;
    const karte = ort.querySelector('.sheet-karte');
    const schleier = ort.querySelector('.sheet-schleier');
    const leiste = ort.querySelector('.sheet-knoepfe');
    if (inhalt) leiste.before(inhalt);
    const vorherFokus = ersetzt && ersetzt.vorherFokus && ersetzt.vorherFokus.isConnected ? ersetzt.vorherFokus : document.activeElement;
    let fertig = false;
    let fokusAusstehend = false;   // true vom Oeffnen bis zum Fokus im naechsten Bild
    const stillgelegt = [];
    const taste = (e) => {
      // Codex-Kaltreview 22.11. B1: bis zum naechsten Bild ist der Hintergrund noch nicht inert, der Fokus kann dort stehen
      // (Brettfeld). preventDefault haelt nur die Browser-Aktion an; eigene Handler dahinter (js/board.js _feldTaste) bekaemen
      // die Taste trotzdem und waehlten eine Figur. Eine Taste von hinter dem Blatt geht deshalb nicht weiter als bis hier.
      // Text, Backspace und Entf in einem Feld dahinter haelt nicht diese Falle an, sondern eingabe (beforeinput, unten).
      if (e.target instanceof Element && e.target !== document.body && e.target !== document.documentElement && !ort.contains(e.target)) e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); ende(abbrechen); return; }
      // Enter oder Leertaste vor dem Fokus im naechsten Bild: den Fokus jetzt setzen und die Taste dort wirken lassen, wie
      // vor F3 (sonst faellt die erste Taste ins Leere und die zweite trifft den Knopf, Kaltreview c9 Befund 1, Probe F).
      // Nur bis zu diesem Bild: liegt der Fokus spaeter ausserhalb (Klick auf den Text), loest keine Taste den Knopf aus.
      if ((e.key === 'Enter' || e.key === ' ') && fokusAusstehend && !karte.contains(document.activeElement)) {
        fokusAusstehend = false;
        e.preventDefault();
        erster.focus({ preventScroll: true });
        erster.click();
        return;
      }
      if (e.key === 'Tab') {
        const k = tabHalte(karte, e.shiftKey);
        if (!k.length) return;
        const i = k.indexOf(document.activeElement);
        const naechster = e.shiftKey ? (i <= 0 ? k[k.length - 1] : k[i - 1]) : (i < 0 || i === k.length - 1 ? k[0] : k[i + 1]);
        e.preventDefault();
        naechster.focus();
      }
    };
    // Codex-Bericht T-016 Befund 4 und Kaltreview 42 zu #327: bis zum naechsten Bild ist der Hintergrund nicht inert; steht
    // der Fokus in einem Textfeld dahinter, aenderten Tasten dessen verdeckten Inhalt. Text kommt nicht nur ueber keydown:
    // Diktat, Wortvorschlaege und Autokorrektur am iPhone, AltGr-Zeichen und Eingabehilfen (IME) schreiben ohne passende Taste. beforeinput sieht jede dieser Aenderungen, bevor sie
    // geschieht: solange das Blatt offen ist, aendert nichts hinter ihm seinen Inhalt. Laesst der Browser eine Aenderung nicht
    // anhalten (Komposition einer Eingabehilfe, in Chromium gemessen: insertCompositionText), merkt sich das Feld seinen Inhalt
    // vor der ersten solchen Aenderung und bekommt ihn nach jeder Aenderung zurueck; der Fokus wandert ins Blatt.
    // Grenze: nur Felder mit value (input, textarea); ein contenteditable dahinter gibt es in der App nicht.
    const vorher = new Map();   // Feld hinter dem Blatt -> [value, selectionStart, selectionEnd]
    const eingabe = (e) => {
      if (!(e.target instanceof Element) || ort.contains(e.target)) return;
      e.preventDefault();
      if (e.cancelable) return;
      if (typeof e.target.value === 'string' && !vorher.has(e.target)) vorher.set(e.target, [e.target.value, e.target.selectionStart, e.target.selectionEnd]);
      if (erster) { fokusAusstehend = false; erster.focus({ preventScroll: true }); }
    };
    const zurueck = (e) => {
      const alt = vorher.get(e.target);
      if (!alt) return;
      e.stopImmediatePropagation();
      e.target.value = alt[0];
      try { e.target.setSelectionRange(alt[1], alt[2]); } catch (f) { /* Feldart ohne Auswahl */ }
    };
    function ende(wert, { ohneFokus = false } = {}) {
      if (fertig) return;
      fertig = true;
      document.removeEventListener('keydown', taste, true);
      document.removeEventListener('beforeinput', eingabe, true);
      document.removeEventListener('input', zurueck, true);
      document.removeEventListener('compositionend', zurueck, true);
      vorher.clear();
      for (const el of stillgelegt) el.inert = false;
      if (offenesSheet && offenesSheet.ort === ort) offenesSheet = null;
      ort.classList.add('weg');
      if (tempo() === 0) ort.remove();
      else {
        // Bewegungsregel R32 (js/bewegung.js BEW): geht kuerzer als es kam
        const a = anim(karte, [{ transform: 'none' }, { transform: 'translateY(110%)' }], { d: BEW.geht, k: 'raus', fill: 'forwards' });
        anim(schleier, [{ opacity: 1 }, { opacity: 0 }], { d: BEW.geht, k: 'sanft', fill: 'forwards' });
        Promise.resolve(a.finished).catch(() => {}).then(() => ort.remove());
      }
      // Zurueck an den Ausloeser, sofort: die Aufrufer im then bauen darauf (profil.js und ich.js zeichnen neu und suchen den
      // Nachfolger, tests/r22-tastatur.test.mjs). Ersetzt ein neues Blatt dieses, uebernimmt es den Ausloeser (ohneFokus).
      if (!ohneFokus && vorherFokus && vorherFokus.isConnected && typeof vorherFokus.focus === 'function') {
        try { vorherFokus.focus({ preventScroll: true }); } catch (f) { /* egal */ }
      }
      resolve(wert);
    }
    const offenSeit = Date.now();
    for (const k of knoepfe) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'knopf gross dr' + (k.art ? ' ' + k.art : '');
      b.textContent = k.text;
      if (k.name) b.dataset.knopf = k.name;
      if (k.aus) b.disabled = true;
      b.addEventListener('click', (e) => {
        if (sperreMs > 0 && k.art === 'gefahr' && (e.detail > 1 || Date.now() - offenSeit < sperreMs)) return;
        if (typeof k.beiKlick === 'function') {
          try { Promise.resolve(k.beiKlick(b)).catch((f) => console.error(f)); } catch (f) { console.error(f); }
        }
        if (!k.bleibt) ende(k.wert);
      });
      leiste.append(b);
    }
    schleier.addEventListener('pointerdown', () => { ende(abbrechen); schluckeFolgeKlick(); });
    document.addEventListener('keydown', taste, true);
    document.addEventListener('beforeinput', eingabe, true);
    document.addEventListener('input', zurueck, true);
    document.addEventListener('compositionend', zurueck, true);
    // U4 (Flo 09.11.2026): alles hinter dem Blatt stilllegen, damit auch ein Bildschirmleser nicht dahinter springt.
    // Die Meldungen (role=status) bleiben hoerbar; zurueckgesetzt wird nur, was hier stillgelegt wurde.
    // R27 Tempo (Trace iPhone 13, 22.11.2026: 48 ms Stil fuer 955 Elemente vor dem ersten Bild des Shop-Blatts): erst im
    // naechsten Bild. Bis dahin faengt der Schleier jeden Zeiger und die Tasten-Falle (taste, capture) jede Taste; die Karte
    // gleitet als Web Animation weiter (tests/r27-blatt-tempo.test.mjs). Ist das Blatt bis dahin zu, bleibt alles, wie es ist.
    document.body.append(ort);
    imNaechstenBild(() => {
      if (fertig) return;
      for (const el of document.body.children) {
        if (el === ort || el.inert || el.matches('script, [role="status"], [aria-live]')) continue;
        el.inert = true;
        stillgelegt.push(el);
      }
    });
    offenesSheet = { ort, vorherFokus, ende: (o) => ende(abbrechen, o) };
    anim(karte, [{ transform: 'translateY(100%)' }, { transform: 'none' }], { d: BEW.kommt, k: 'gleiten' });
    anim(schleier, [{ opacity: 0 }, { opacity: 1 }], { d: BEW.karte, k: 'sanft' });
    // Rueckfrage zum Aufgeben: der sichere Knopf (ohne Art "gefahr") bekommt den Fokus
    const erster = leiste.querySelector('.primaer') || [...leiste.querySelectorAll('button')].find((b) => !b.classList.contains('gefahr'))
      || leiste.querySelector('button');
    // einmal, im naechsten Bild; hat bis dahin schon etwas im Blatt den Fokus (Aufrufer, Tab), bleibt er dort
    if (erster) {
      fokusAusstehend = true;
      imNaechstenBild(() => {
        fokusAusstehend = false;
        if (fertig || karte.contains(document.activeElement)) return;
        erster.focus({ preventScroll: true });
      });
    }
  });
}

// ---------- Halte-Knopf ----------
export function halteKnopf({ text = '', icon = '', dauer = 1000, beiAusloesen = null, frage = null, klasse = '', label = '', hinweis = '' } = {}) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'knopf halte-knopf' + (klasse ? ' ' + klasse : '');
  el.setAttribute('aria-label', label || t('rahmen.bauteile.halten', { text }));
  el.innerHTML = `<span class="halte-symbol"><svg class="halte-ring" viewBox="0 0 36 36" aria-hidden="true" focusable="false">` +
    `<circle class="halte-bahn" cx="18" cy="18" r="16"/><circle class="halte-fuell" cx="18" cy="18" r="16" pathLength="100"/></svg>` +
    `${icon || ''}</span><span class="halte-text">${esc(text)}</span>`;
  const fuell = el.querySelector('.halte-fuell');
  const ms = Math.max(200, Number(dauer) || 1000);
  let laeuft = null;     // { id, uhr, a }
  let zeigerZeit = 0;    // letzter pointerdown: ein Klick danach kam vom Zeiger, nicht von der Tastatur
  let weg = false;
  const ausloesen = () => { if (!weg && typeof beiAusloesen === 'function') beiAusloesen(); };
  function abbruch(mitHinweis) {
    if (!laeuft) return;
    clearTimeout(laeuft.uhr);
    if (laeuft.a) try { laeuft.a.cancel(); } catch (e) { /* egal */ }
    laeuft = null;
    el.classList.remove('haelt');
    if (mitHinweis && hinweis) toast(hinweis, { dauer: 1800 });
  }
  el.addEventListener('pointerdown', (e) => {
    if (el.disabled || (e.button != null && e.button > 0)) return;
    zeigerZeit = Date.now();
    abbruch(false);
    try { el.setPointerCapture(e.pointerId); } catch (f) { /* egal */ }
    el.classList.add('haelt');
    // Ring: die Haltezeit ist eine Sicherung, keine Zierde, deshalb immer dauer ms (auch bei Tempo aus)
    let a = null;
    if (typeof fuell.animate === 'function') {
      a = fuell.animate([{ strokeDashoffset: 100 }, { strokeDashoffset: 0 }], { duration: ms, easing: 'linear', fill: 'forwards' });
    }
    const id = e.pointerId;
    laeuft = { id, a, uhr: setTimeout(() => {
      if (!laeuft || laeuft.id !== id) return;
      laeuft = null;
      el.classList.remove('haelt');
      el.classList.add('ausgeloest');
      setTimeout(() => { el.classList.remove('ausgeloest'); if (a) try { a.cancel(); } catch (f) { /* egal */ } }, 400);
      ausloesen();
    }, ms) };
  });
  el.addEventListener('pointerup', (e) => {
    zeigerZeit = Date.now();
    if (laeuft && laeuft.id === e.pointerId) abbruch(true);
  });
  el.addEventListener('pointercancel', (e) => { zeigerZeit = Date.now(); if (laeuft && laeuft.id === e.pointerId) abbruch(false); });
  el.addEventListener('lostpointercapture', (e) => { if (laeuft && laeuft.id === e.pointerId) abbruch(false); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', (e) => {
    // Klick direkt nach einem Zeiger: das Halten entscheidet (oder hat schon entschieden), nicht der Klick.
    // Tastatur und Bedienhilfen klicken ohne Zeiger (detail 0): dann die Rueckfrage als Blatt.
    if (e.detail !== 0 && (laeuft || Date.now() - zeigerZeit < 800)) return;
    e.preventDefault();
    const f = frage || {};
    sheet({
      titel: f.titel || text, text: f.text || '',
      knoepfe: [{ text: f.nein || t('allgemein.abbrechen'), wert: false }, { text: f.ja || text, wert: true, art: 'gefahr' }],
      abbrechen: false,
    }).then((ja) => { if (ja) ausloesen(); });
  });
  return { el, verlasse() { weg = true; abbruch(false); } };
}

// ---------- Toast (Meldung) ----------
let toastOrt = null;
let toastUhr = 0;
export function toast(text, { art = 'info', dauer = 3200 } = {}) {
  if (typeof document === 'undefined' || !document.body) return;
  if (!toastOrt || !toastOrt.isConnected) {
    toastOrt = document.createElement('div');
    toastOrt.className = 'toast-ort';
    toastOrt.setAttribute('role', 'status');
    toastOrt.setAttribute('aria-live', 'polite');
    document.body.append(toastOrt);
  }
  const t = document.createElement('div');
  t.className = 'toast ' + (art === 'fehler' ? 'fehler' : 'info');
  t.textContent = String(text);
  toastOrt.replaceChildren(t);
  clearTimeout(toastUhr);
  toastUhr = setTimeout(() => {
    t.classList.add('weg');
    toastUhr = setTimeout(() => t.remove(), Math.round(BEW.geht * tempo()));
  }, dauer);
}
export function toastLeeren() {
  clearTimeout(toastUhr);
  if (toastOrt) toastOrt.replaceChildren();
}

// ---------- Mini-Brett ----------
const FIGUR = /^[prnbqkPRNBQK]$/;
// sterne: Felder mit goldenem Stern (Kurs Erste Schritte, Art sammeln, 19.11.2026), liegen ueber der Figur; gross: die
// Figuren als grosses Bild (3,4 Felder), am Brettrand verankert, damit nichts abgeschnitten wird (fuer eine Figur gedacht)
export function miniBrett(fen, { zuletzt = [], klasse = '', sterne = [], gross = false } = {}) {
  const reihen = String(fen || '').trim().split(/\s+/)[0].split('/');
  const felder = [];
  for (let r = 0; r < 8; r++) {
    const zeile = reihen[r] || '8';
    let f = 0;
    for (const z of zeile) {
      if (f >= 8) break;
      if (/[1-8]/.test(z)) { for (let i = 0; i < Number(z) && f < 8; i++, f++) felder.push(null); }
      else if (FIGUR.test(z)) { felder.push((z === z.toUpperCase() ? 'w' : 'b') + z.toUpperCase()); f++; }
    }
    while (f < 8) { felder.push(null); f++; }
  }
  const markiert = new Set((Array.isArray(zuletzt) ? zuletzt : []).map((x) => String(x).toLowerCase()));
  const stern = new Set((Array.isArray(sterne) ? sterne : []).map((x) => String(x).toLowerCase()));
  const anker = (r, c) => `${c === 0 ? 'left' : c === 7 ? 'right' : 'center'} ${r === 0 ? 'top' : r === 7 ? 'bottom' : 'center'}`;
  let html = '';
  for (let i = 0; i < 64; i++) {
    const r = Math.floor(i / 8);
    const c = i % 8;
    const name = 'abcdefgh'[c] + (8 - r);
    const dunkel = (r + c) % 2 === 1;
    const fig = felder[i];
    const bild = fig ? `<img${gross ? ` class="g" style="transform-origin: ${anker(r, c)}"` : ''} src="${PIECES}${fig}.svg" alt="" loading="lazy" draggable="false">` : '';
    // ein Stern am Rand rueckt nach innen (--sx/--sy), sonst schnitte der Brettrand ihn ab
    const rand = stern.has(name) && (c % 7 === 0 || r % 7 === 0)
      ? ` style="--sx: ${c === 0 ? '28%' : c === 7 ? '-28%' : '0%'}; --sy: ${r === 0 ? '28%' : r === 7 ? '-28%' : '0%'}"` : '';
    html += `<i class="${dunkel ? 'd' : 'h'}${markiert.has(name) ? ' z' : ''}${stern.has(name) ? ' s' : ''}"${rand}>${bild}</i>`;
  }
  return `<div class="mini${gross ? ' mini-gross' : ''}${klasse ? ' ' + esc(klasse) : ''}" aria-hidden="true">${html}</div>`;
}

// ---------- Wischleiste: weiche Kanten dort, wo es weitergeht ----------
export function wischKanten(el) {
  if (!el || typeof el.addEventListener !== 'function') return () => {};
  let ro = null;
  let weg = false;
  let warDrin = false;   // oft wird die Leiste gebaut, bevor sie im Dokument steht: erst nach dem Einhaengen zaehlt "weg"
  const setze = () => {
    if (weg) return;
    if (el.isConnected) warDrin = true;
    else { if (warDrin) aufraeumen(); return; }
    const links = el.scrollLeft > 2;
    const rechts = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    const wert = [links ? 'links' : '', rechts ? 'rechts' : ''].filter(Boolean).join(' ');
    if (el.dataset.wisch !== wert) el.dataset.wisch = wert;
  };
  function aufraeumen() {
    weg = true;
    el.removeEventListener('scroll', setze);
    if (ro) { try { ro.disconnect(); } catch (e) { /* egal */ } ro = null; }
  }
  el.addEventListener('scroll', setze, { passive: true });
  try { ro = new ResizeObserver(setze); ro.observe(el); } catch (e) { ro = null; }
  setze();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(setze);
  return aufraeumen;
}
