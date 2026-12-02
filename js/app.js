// Crownmate: App-Rahmen. Routing per location.hash, Screens als Module (js/ui/<name>.js),
// gemeinsame Dienste fuer alle Screens (Engines, Einstellungen, Meldungen, Rueckfragen).
//
// Vertrag (ARCHITEKTUR.md "Runde 2"): jedes Screen-Modul exportiert
//   zeige(root, params, app) -> { verlasse() }
// app = { gehe, zurueck, engine, einstellungen, setzeEinstellungen, meldung, vorab }
// Zusaetze: app.frage({ titel, text, knoepfe: [{ text, wert, art }], abbrechen }) -> Promise<wert>
//           (Rueckfrage-Dialog), app.schliesseDialog() (offene Rueckfrage mit "abbrechen" schliessen),
//           app.test (true bei ?test in der URL).
// Ausserdem exportiert: icon(name, klasse) -> SVG-Text der gemeinsamen Strich-Icons (wohnt in js/ui/icons.js).
// Registriert sw.js (Offline-Cache) und zeigt bei einer neuen Version den Hinweis "Neu laden".
//
// Runde 4 (Erweiterungspunkte, ARCHITEKTUR.md):
//   - laedt die Pakete aus der Liste PAKETE in ./erweiterungen.js per dynamischem import(), nur mit ?test
//     zusaetzlich ?erw=pfad1,pfad2 (relativ zu js/, ohne .js, nur [a-z0-9/-], z. B.
//     ?test&erw=pakete/kartei/index), und zwar bevor app:bereit kommt und der erste Screen erscheint. Ein
//     Paket, das nicht laedt, landet als console.error in der Konsole; die App startet trotzdem (nach
//     hoechstens PAKETE_WARTEN_MS auch dann, wenn ein Paket nie fertig wird). Nur mit ?test&kern laedt die App die
//     Spielpakete aus PAKETE (Pfade unter pakete/) nicht: so pruefen e2e (Block Kern) und die Kern-Gruppen von
//     tests/app.test.mjs, dass der Kern ohne Pakete unveraendert bleibt
//   - Screens 'training' und 'start' gehoeren Paketen: fehlt ihre Datei, geht es still zur Arena (seit U2 ist 'training'
//     Kern-Screen, siehe unten)
//   - sendet app:bereit (einmal vor dem ersten Screen), app:screen (nach zeige() eines Screens) und
//     app:sichtbar (bei visibilitychange; setzt html[data-sichtbar="ja"|"nein"])
//   - Wahl-Ort app:erster-screen? (nur ohne Hash und ohne Verlaufseintrag), kontext { partienZahl }
//   - speicher:fehler: einmal je Sitzung ein Hinweis, dass der Speicher voll ist
//
// W0+a "Spiel-Fundament" (SPIELKONZEPT 6.2):
//   - SCREENS zusaetzlich bestenliste, raetsel, lernen, lektion, ich, spielplan, spielhalle: alle gehoeren Paketen
//     (PAKET_SCREENS); fehlt ihre Datei, geht es wie bei training und start still zur Arena
//   - untere Leiste mit den Reitern Arena, Training, Bestenliste, Ich (nav.reiter-leiste), nur vorbereitet: Sie
//     erscheint erst, wenn REITER in ./erweiterungen.js Screens nennt (das macht die Integration; im Testmodus
//     auch ?reiter=training,ich), und nur auf den Reiter-Screens. Ohne Pakete bleibt sie unsichtbar
//     (hidden, html[data-reiter] fehlt). Die Optik kommt mit dem Premium-Umbau.
//   - beim Start: storage.dauerhaftAnfragen() (navigator.storage.persist, Fehler still) und, kurz nach dem ersten
//     Screen, storage.duenneAnalysenAus() (MAX_REVIEWS 12; aeltere Speicherstaende hatten bis zu 20)
//   - w0plus-a-fix: Screen werkstatt (Werkstatt-Vorschau aus Schub 2b, Paket werkstatt), gehoert zum Reiter Ich.
//     dauerhaftAnfragen fragt nur dort an, wo kein Dialog droht (Firefox ausserhalb der installierten App nicht).
//
// Premium-Umbau U1 (Theme-Fundament): wendeEinstellungenAn(e) ruft zusaetzlich setzeBewegung(e.bewegung) (bewegung.js),
//   wendeThemaAn({ thema, modus }) (thema.js) und, sobald es sie gibt, klang.einstellen(e) (sounds.js, U3). Start:
//   starteDruck() (Druck-Rueckmeldung fuer .dr). Hell/Dunkel wechselt ueber app.setzeEinstellungen({ modus }) ohne Neuladen.
//   Nach ladePakete() gilt die gespeicherte Ansicht noch einmal (Themes aus Paketen kennt thema.js erst dann).
//
// Premium-Umbau U2 (Navigation, PLAN 2.1, 2.10, Flo D2/D5), seit Etappe A (Konzept 2026-11-06) als Glas-Leiste:
//   - Reiter Start, Bots, Liga, Ich mit gleitender .reiter-pille hinter dem aktiven Reiter (.an, gemessen; ein
//     ResizeObserver misst bei jeder Groessenaenderung neu). Lage: Querformat ab 1021 px als Seitenleiste links
//     (html[data-reiter="seite"], die Screens ruecken nach rechts), sonst als schwebende Glas-Kapsel unten
//     (html[data-reiter="unten"], die Screens werden um --reiter-h kuerzer). Auf Screens ohne Reiter (Partie, Analyse,
//     Einstellungen) faehrt sie weg (bei Tempo 0 sofort).
//     html[data-reiter-wurzel="ja"] auf dem Screen eines Reiters selbst (dort blendet der Kopf seinen Zurueck-Knopf
//     aus), html[data-reiter-liste] nennt die Reiter.
//   - Training, Raetsel und Lobby gehoeren zu Start, Verlauf und Werkstatt zu Ich (reiterVon()).
//   - 'training' ist Kern-Screen (js/ui/training.js, Huelle fuer training:karten), nicht mehr in PAKET_SCREENS.
//   - app.meldung() benutzt toast() aus js/ui/bauteile.js; ein Screen-Wechsel schliesst auch ein offenes Blatt (sheet).
//
// Tester-Bericht (Luecken-Check 10): js/protokoll.js ist der ERSTE Import (seine Fenster-Hoerer haengen, bevor die
// uebrigen Module auswerten). ladePakete() meldet ein Paket, das nicht laedt, und Pakete, die nach PAKETE_WARTEN_MS noch
// laden; zeigeScreen() einen Kern-Screen, der nicht laedt (Paket-Screens ohne Datei bleiben still, das ist kein Fehler),
// und einen Screen, dessen zeige() oder verlasse() wirft; engine() einen Engine-Abbruch und den Rueckfall vom Blob-Start
// dorthin, dazu die Startzeit einer Engine (merkeEngineStart). Alles bleibt auf dem Geraet.
import { protokolliere, merkeEngineStart } from './protokoll.js';
import * as erweiterungen from './erweiterungen.js';
import { Engine } from './engine.js';
import { erstelleVorabSpeicher } from './vorab-speicher.js';
import { klang } from './sounds.js';
import { setzeSymbole } from './board.js';
import { SYMBOLE } from './symbole.js';
import {
  ladeEinstellungen, speichereEinstellungen, ladeLaufendePartie, ladePartien, dauerhaftAnfragen, duenneAnalysenAus,
} from './storage.js';
import { icon, spielSymbol } from './ui/icons.js';
import { hoere, sende } from './ereignisse.js';
import { waehle } from './orte.js';
import { wendeThemaAn, themaVon, aktuellesThema, floAvatar } from './thema.js';
import { setzeBewegung, starteDruck, anim, tempo, BEW } from './bewegung.js';
import { toast, toastLeeren, schliesseSheet, schluckeFolgeKlick } from './ui/bauteile.js';
import { setzeSprache, geraeteSprache, SPRACHEN, t } from './sprache.js';
import './sprachen/allgemein.js';
import './sprachen/rahmen.js';
import { linkAnmeldungFrisch } from './konto.js';
import { klangWahl, brettFlaeche } from './labor.js';
import { wahl as ausWahl, ladeBesitz } from './ausruestung.js';
import { ladeSonderstuecke, sonderstueckeBekannt, istErfinder } from './sonderstuecke.js';
import { profilWahl } from './profil.js';
import { sitzung, eigenerName, ladeProfil, userId, kontoHinweis } from './konto.js';
import { uebernimmEinladungsLink } from './online.js';
import { pruefeUmzug } from './umzug.js';
import { wechselNeuLaden, NEU_GELADEN_MERKER } from './sw-wechsel.js';
import { uebernimmLink as uebernimmFreundLink } from './freunde.js';
import { cssFehlerFuerScreen } from './paket-css.js';

// icon bleibt hier exportiert (Rueckwaertskompatibel fuer die Screens)
export { icon };

// Listen aus erweiterungen.js ueber den Namensraum: fehlt eine (z. B. eine aeltere Datei ohne REITER), startet die
// App trotzdem (ein fehlender benannter Import braeche sonst den ganzen Modulgraphen ab)
const PAKETE = erweiterungen.PAKETE;
const REITER = erweiterungen.REITER;

const SCREENS = ['heim', 'arena', 'partie', 'analyse', 'verlauf', 'einstellungen', 'training', 'start', 'online',
  'bestenliste', 'raetsel', 'lernen', 'lektion', 'ich', 'spielplan', 'spielhalle', 'werkstatt', 'premium', 'lobby',
  'raetsel-duell', 'postfach', 'schule'];
const TITEL = {
  heim: 'Start', arena: 'Bots', partie: 'Partie', analyse: 'Spielanalyse', verlauf: 'Verlauf', einstellungen: 'Einstellungen',
  training: 'Lernen', start: 'Willkommen', online: 'Online',
  bestenliste: 'Bestenliste', raetsel: 'Rätsel', lernen: 'Lernen', lektion: 'Lektion', ich: 'Ich', spielplan: 'Spielplan',
  spielhalle: 'Spielhalle', werkstatt: 'Werkstatt', premium: 'Premium', schule: 'Schulmodus', lobby: 'Online',
  'raetsel-duell': 'Rätsel-Duell', postfach: 'Postfach',
};
// Englische Version: TITEL bleibt die deutsche Quelle (gleich js/sprachen/rahmen.js 'titel.<screen>'); gezeigt wird
// titelVon(name) = t('rahmen.titel.<screen>') beim Zeichnen, null fuer einen unbekannten Screen
function titelVon(name) {
  return Object.prototype.hasOwnProperty.call(TITEL, name) ? t('rahmen.titel.' + name) : null;
}
// Screens aus Paketen (Runde 4, W0+a): fehlt die Datei, geht es ohne Hinweis zur Arena. Premium-Umbau U2: 'training' ist
// Kern-Screen (Huelle fuer training:karten) und steht deshalb nicht mehr hier.
const PAKET_SCREENS = new Set(['start', 'bestenliste', 'raetsel', 'lernen', 'lektion', 'ich', 'spielplan', 'spielhalle',
  'werkstatt', 'lobby', 'raetsel-duell', 'postfach', 'schule']);
const TEST = typeof location !== 'undefined' && /[?&]test\b/.test(location.search);
// Design-Proben (R27, Flo 22.11.2026): nur im Testmodus setzt ?test&design=a,b das Attribut html[data-design="a b"], CSS
// waehlt per html[data-design~="a"]. Nur kleine Namen aus a-z, 0-9 und "-"; ohne Parameter bleibt das Attribut weg.
const DESIGN_PROBE = TEST ? (new URLSearchParams(location.search).get('design') || '').toLowerCase().split(/[,\s]+/)
  .filter((n) => /^[a-z0-9-]+$/.test(n)).join(' ') : '';
// Texte aus den Woerterbuechern in HTML einsetzen
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Einstellungen ----------

function wendeEinstellungenAn(e) {
  // Sprache zuerst (die Screens zeichnen danach mit t()); ein Wechsel zur Laufzeit laedt die Seite neu (Einstellungen)
  setzeSprache(e.spracheGewaehlt ? e.sprache : spracheOhneWahl());
  klang.aus = !e.klang;
  // Premium-Umbau: Klang-Einstellungen (Paket, Lautstaerke, Stufe, Gruppen), sobald sounds.js sie kennt (U3)
  // Labor-Klangsets nur fuer den Erfinder (js/labor.js), andere hoeren still den Standard der Ansicht
  if (typeof klang.einstellen === 'function') {
    try { klang.einstellen({ ...e, klangpaket: klangWahl(e.klangpaket) }); } catch (f) { console.error(f); }
  }
  // Theme (Ansicht, Hell/Dunkel) und Animationstempo; ein Fehler darf die App nie anhalten
  setzeBewegung(e.bewegung);
  wendeThemaAn({ thema: e.thema, modus: e.modus }).catch((f) => console.error(f));
  const html = document.documentElement;
  // Labor-Bretter nur fuer den Erfinder, Shop-Bretter mit Kauf-Besitz (js/ausruestung.js); sonst still das Standardbrett,
  // die gespeicherte Wahl bleibt (die Sammlung zeigt sie mit Schloss)
  html.dataset.brett = ausWahl('brett', e.brett);
  if (DESIGN_PROBE) html.dataset.design = DESIGN_PROBE;
  // Oberflaeche der seltenen Labor-Bretter (js/brett-flaechen.js, nur dann geladen)
  brettFlaeche(html, html.dataset.brett);
  html.dataset.koordinaten = e.koordinaten ? 'an' : 'aus';
  html.dataset.balken = e.balken ? 'an' : 'aus';
  html.dataset.live = e.liveBewertung ? 'an' : 'aus';
  window.dispatchEvent(new CustomEvent('schach:einstellungen', { detail: e }));
}

// Themes aus Paketen (registriereThema) kennt thema.js erst nach ladePakete(): die gespeicherte Ansicht dann noch
// einmal anwenden. Nicht abwarten (bremst den Start nicht); wendeThemaAn schaltet erst um, wenn das CSS da ist.
function themaNachPaketen() {
  const e = ladeEinstellungen();
  if (e.thema === aktuellesThema().thema || !themaVon(e.thema)) return;
  wendeThemaAn({ thema: e.thema, modus: e.modus }).catch((f) => console.error(f));
  // Codex-Befund (PR #4): ohne gewaehltes Klangpaket bestimmt das Theme den Standard, der gilt erst jetzt
  if (typeof klang.einstellen === 'function') {
    try { klang.einstellen({ ...e, klangpaket: klangWahl(e.klangpaket) }); } catch (f) { console.error(f); }
  }
}

// ---------- Engines (zwei Instanzen, lazy, einmal init) ----------

// Stockfish braucht WebAssembly mit SIMD (Safari ab iOS/iPadOS 16.4). Einmal vorab pruefen:
// Fehlt SIMD oder die Engine-Datei, gibt es sofort eine klare Meldung statt einer stillen
// Wartezeit bei jedem Zug (ein gescheiterter Start im Worker meldet sich nicht von selbst).
// w0c: SIMD prueft ein kleines Test-Modul; die 1,8-MB-.wasm wird nur EINMAL geholt (offline aus dem Cache
// des Service Workers), geprueft und beiden Workern als Blob-URL uebergeben. stockfish.js liest die Adresse
// der .wasm aus dem #-Teil seiner eigenen Adresse; den verliert ein Worker-Skript aus dem Cache des Service
// Workers (seine Adresse ist dann die der Cache-Antwort), deshalb startet auch das Skript (28 KB) als Blob.
// So laden die Worker nichts mehr selbst und haengen offline nicht davon ab, ob das Geraet ihre Anfragen
// ueber den Service Worker leitet. Klappt der Start so nicht, laden die Worker wie bisher selbst. Das merkt
// sich das Geraet (WASM_DIREKT, Zeitpunkt), aber nur bei einem echten Fehler (Fehler-Ereignis, "Aborted(...)"),
// nicht beim Zeitlimit (iPad gesperrt, Speicherdruck), und nur WASM_DIREKT_TAGE lang; danach, nach
// "Fortschritt zuruecksetzen" oder wenn der Wert fehlt, versucht es der naechste Start wieder per Blob.
// Pfade relativ zu diesem Modul (klappt unter / und unter /schach/).
const ENGINE_PFAD = new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url).href;
const WASM_PFAD = new URL('../vendor/stockfish/stockfish-19-lite-single.wasm', import.meta.url).href;
const WASM_DIREKT = 'schach-arena:v1:wasm-direkt';
const WASM_DIREKT_TAGE = 30;
// kleinstes Modul mit einem SIMD-Befehl (v128)
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
// Texte der dauerhaften Engine-Fehler (Schluessel in js/sprachen/rahmen.js, t() erst beim Fehler)
const ENGINE_TEXT = {
  'kein-simd': 'rahmen.engine.keinSimd',
  'kein-wasm': 'rahmen.engine.keinWasm',
  'wasm-kaputt': 'rahmen.engine.wasmKaputt',
};
let wasmPruefung = null;
let engineGemeldet = false;

function dauerhafterFehler(code) {
  const f = new Error(ENGINE_TEXT[code] ? t(ENGINE_TEXT[code]) : code);
  f.code = code;
  f.dauerhaft = true;
  return f;
}

// -> Promise<string|null>: Blob-URL der geprueften .wasm fuer die Worker (null: ohne fetch/Blob, dann
// laden die Worker selbst). Wirft dauerhafte Fehler (kein-wasm, kein-simd, wasm-kaputt) oder, wenn die
// Datei nicht erreichbar ist, einen voruebergehenden (dann beim naechsten Mal neu versuchen).
export function pruefeWasm({ simdTest = SIMD_TEST, pfad = WASM_PFAD } = {}) {
  if (!wasmPruefung) {
    const p = (async () => {
      if (typeof WebAssembly !== 'object' || typeof WebAssembly.validate !== 'function') throw dauerhafterFehler('kein-wasm');
      if (!WebAssembly.validate(simdTest)) throw dauerhafterFehler('kein-simd');
      if (typeof fetch !== 'function') return null;
      const antwort = await fetch(pfad);   // kommt offline aus dem Cache des Service Workers
      if (!antwort.ok) throw new Error('Engine-Datei nicht erreichbar (' + antwort.status + ')');
      const bytes = new Uint8Array(await antwort.arrayBuffer());
      if (!WebAssembly.validate(bytes)) throw dauerhafterFehler('wasm-kaputt');
      // Geraet laedt direkt (Blob-Start scheiterte einmal): die Bytes nicht als Blob festhalten
      if (direktLaden() || typeof Blob !== 'function' || typeof URL.createObjectURL !== 'function') return null;
      // Typ application/wasm: der Worker kompiliert per instantiateStreaming
      return URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
    })();
    // nur dauerhafte Fehler merken, sonst beim naechsten Mal neu versuchen
    p.catch((e) => { if (!(e && e.dauerhaft) && wasmPruefung === p) wasmPruefung = null; });
    wasmPruefung = p;
  }
  return wasmPruefung;
}

function meldeEngineFehler(e) {
  if (!e || !e.dauerhaft || engineGemeldet) return;
  engineGemeldet = true;
  frage({ titel: t('rahmen.engine.titel'), text: e.message, knoepfe: [{ text: 'OK', wert: true, art: 'primaer' }], abbrechen: true });
}

// Die Worker bekommen Skript und gepruefte Bytes als Blob-URL. Hat das nicht geklappt (der Worker
// startet dann nicht), laden sie wie bisher selbst; das merkt sich das Geraet WASM_DIREKT_TAGE lang
// (WASM_DIREKT = Zeitpunkt in ms).
function direktLaden() {
  try {
    const t = Number(localStorage.getItem(WASM_DIREKT));
    const alter = Date.now() - t;
    return t > 0 && alter >= 0 && alter < WASM_DIREKT_TAGE * 86400000;
  } catch (e) { return false; }
}
function merkeDirekt() {
  try { localStorage.setItem(WASM_DIREKT, String(Date.now())); } catch (e) { /* egal */ }
}
// Laedt der Worker die .wasm nicht (z. B. Blob-Adresse dort ungueltig), endet das bei stockfish.js still in einem
// unbehandelten Promise-Fehler. Der Vorspann meldet ihn als Zeile "Aborted(...)" wie ein Emscripten-Abbruch;
// dann sagt engine.init() sofort ab und der Rueckfall kommt gleich, nicht erst nach dem Zeitlimit.
const SKRIPT_VORSPANN = "self.addEventListener('unhandledrejection', function (e) { var r = e && e.reason; "
  + "postMessage('Aborted(' + String(r && r.message || r) + ')'); });\n";
let skriptBlob = null;
function engineSkript() {
  if (!skriptBlob) {
    const p = fetch(ENGINE_PFAD).then((r) => {
      if (!r.ok) throw new Error('Engine-Skript nicht erreichbar (' + r.status + ')');
      return r.blob();
    }).then((b) => URL.createObjectURL(new Blob([SKRIPT_VORSPANN, b], { type: 'text/javascript' })));
    p.catch(() => { if (skriptBlob === p) skriptBlob = null; });
    skriptBlob = p;
  }
  return skriptBlob;
}
async function starteEngine(wasmUrl, merke) {
  let skript = null;
  if (wasmUrl && !direktLaden()) {
    try { skript = await engineSkript(); } catch (f) { skript = null; }
  }
  // nur Tests: kuerzeres Zeitlimit fuer den Engine-Start (?test, window.__test.engineZeitlimit in ms)
  const testZeit = TEST && window.__test && Number(window.__test.engineZeitlimit);
  const opt = testZeit > 0 ? { zeitlimitMs: testZeit } : {};
  if (skript) {
    const e = new Engine(skript + '#' + encodeURIComponent(wasmUrl), opt);
    merke(e);
    try {
      await e.init();
      return e;
    } catch (f) {
      try { e.terminate(); } catch (g) { /* egal */ }
      console.warn('Engine mit Blob-URL startet nicht, lade die .wasm direkt', f);
      protokolliere('engine', f, { vorsatz: 'Blob-Start' });
      // ein Zeitlimit (gesperrtes iPad, Speicherdruck) ist kein Grund, es nie wieder per Blob zu versuchen
      if (!(f && f.zeitlimit)) merkeDirekt();
    }
  }
  const e = new Engine(ENGINE_PFAD, opt);
  merke(e);
  await e.init();
  return e;
}

const engines = new Map();
function engine(name) {
  const schluessel = name === 'bot' ? 'bot' : 'bewertung';
  let p = engines.get(schluessel);
  if (!p) {
    let e = null;
    const t0 = Date.now();
    p = pruefeWasm().then((wasmUrl) => starteEngine(wasmUrl, (x) => { e = x; }));
    p.then(() => merkeEngineStart(Date.now() - t0), () => {});
    p.catch((f) => {
      protokolliere('engine', f);
      meldeEngineFehler(f);
      // dauerhafte Fehler bleiben stehen (sofortige Absage statt neuer Versuche je Zug)
      if (!(f && f.dauerhaft) && engines.get(schluessel) === p) engines.delete(schluessel);
      try { if (e) e.terminate(); } catch (g) { /* egal */ }
    });
    engines.set(schluessel, p);
  }
  return p;
}

// ---------- Meldungen (Toast) ----------

// Premium-Umbau U2: die Meldung ist das Bauteil toast() (js/ui/bauteile.js), gleiche Elemente wie vorher
function meldung(text, opt = {}) {
  toast(text, opt);
}

// Speicher voll (storage.js sendet speicher:fehler): einmal je Sitzung Bescheid sagen
let speicherGemeldet = false;
hoere('speicher:fehler', () => {
  if (speicherGemeldet || typeof document === 'undefined' || !document.body) return;
  speicherGemeldet = true;
  meldung(t('rahmen.speicherVoll'), { art: 'fehler', dauer: 6000 });
});

// ---------- Rueckfrage-Dialog ----------

let offenerDialog = null;
function frage({ titel = '', text = '', knoepfe = [{ text: 'OK', wert: true, art: 'primaer' }], abbrechen = null } = {}) {
  schliesseDialog();
  return new Promise((resolve) => {
    const ort = document.createElement('div');
    ort.className = 'dialog-ort';
    const id = 'dlg' + Date.now().toString(36);
    ort.innerHTML = `<div class="dialog flaeche" role="alertdialog" aria-modal="true" aria-labelledby="${id}-t" aria-describedby="${id}-x">
      <h2 id="${id}-t"></h2><p id="${id}-x"></p><div class="dialog-knoepfe"></div></div>`;
    ort.querySelector('h2').textContent = titel;
    const p = ort.querySelector('p');
    if (text) p.textContent = text; else p.remove();
    const leiste = ort.querySelector('.dialog-knoepfe');
    const vorherFokus = document.activeElement;
    let fertig = false;
    const ende = (wert) => {
      if (fertig) return;
      fertig = true;
      document.removeEventListener('keydown', taste, true);
      // zuklappend: nicht mehr bedienbar und fuer Bildschirmleser weg (sonst zwei Dialoge, wenn gleich der naechste kommt);
      // Klicks gehen per CSS (.dialog-ort.weg) schon durch aufs Brett
      ort.classList.add('weg');
      ort.inert = true;
      ort.setAttribute('aria-hidden', 'true');
      // so lange wie .dialog-ort.weg (--bew-geht, Bewegungsregel R32); bei Tempo 0 sofort
      setTimeout(() => ort.remove(), Math.round(BEW.geht * tempo()));
      if (offenerDialog && offenerDialog.ort === ort) offenerDialog = null;
      // Fokus zurueck, wo er vorher war
      if (vorherFokus && vorherFokus.isConnected && typeof vorherFokus.focus === 'function') {
        try { vorherFokus.focus({ preventScroll: true }); } catch (e) { /* egal */ }
      }
      resolve(wert);
    };
    const taste = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); ende(abbrechen); return; }
      // Tab bleibt im Dialog (aria-modal): vom letzten Knopf zum ersten und umgekehrt
      if (e.key === 'Tab') {
        const k = [...leiste.querySelectorAll('button')];
        if (!k.length) return;
        const i = k.indexOf(document.activeElement);
        const naechster = e.shiftKey ? (i <= 0 ? k[k.length - 1] : k[i - 1]) : (i < 0 || i === k.length - 1 ? k[0] : k[i + 1]);
        e.preventDefault();
        naechster.focus();
      }
    };
    for (const k of knoepfe) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'knopf' + (k.art ? ' ' + k.art : '');
      b.textContent = k.text;
      b.addEventListener('click', () => ende(k.wert));
      leiste.append(b);
    }
    ort.addEventListener('pointerdown', (e) => {
      if (e.target !== ort) return;
      ende(abbrechen);
      schluckeFolgeKlick();
    });
    document.addEventListener('keydown', taste, true);
    document.body.append(ort);
    offenerDialog = { ort, ende: () => ende(abbrechen) };
    const erster = leiste.querySelector('.primaer') || leiste.querySelector('button');
    if (erster) erster.focus({ preventScroll: true });
  });
}

function schliesseDialog() {
  if (offenerDialog) offenerDialog.ende();
  offenerDialog = null;
}

// ---------- Reiter-Leiste (W0+a vorbereitet; Etappe A: Glas-Leiste nach Konzept 2026-11-06) ----------
// Reiter -> Screen in der Reihenfolge Start, Bots, Liga, Ich. Start und Bots sind immer dabei, Liga und Ich nur, wenn
// REITER (erweiterungen.js) sie nennt. Training und Verlauf sind keine Reiter mehr: Training erreicht man ueber die
// Startseite, der Verlauf gehoert zu Ich. Der Name je Reiter ist die deutsche Quelle; gezeigt wird
// t('rahmen.reiter.<reiter>') beim Bauen der Leiste.
const REITER_ALLE = [['heim', 'Start', 'heim'], ['arena', 'Bots', 'bots'], ['bestenliste', 'Liga', 'liga'], ['ich', 'Ich', 'ich']];
const REITER_FEST = new Set(['heim', 'arena']);
// fruehere Reiter: im Testmodus (?reiter=training oder verlauf) schalten sie nur die Leiste ein, ohne eigenen Reiter
const REITER_FRUEHER = new Set(['training', 'verlauf']);
// Screens, die zu einem Reiter gehoeren (dort ist die Leiste sichtbar, wenn es sie gibt); verlauf: reiterVon()
const REITER_VON = { heim: 'heim', arena: 'arena', lobby: 'heim', 'raetsel-duell': 'heim', training: 'heim', raetsel: 'heim', lernen: 'heim', bestenliste: 'bestenliste',
  ich: 'ich', werkstatt: 'ich', postfach: 'heim' };
// Querformat ab 1021 px (iPad quer, PC): Seitenleiste links (Entwurf ipad-pc-v2 .nav), sonst schwebt sie unten (.dock)
const OBEN_MQ = '(min-width: 1021px) and (orientation: landscape)';

export function reiterListe(suche = typeof location !== 'undefined' ? location.search : '') {
  const erlaubt = new Set(REITER_ALLE.map(([n]) => n).filter((n) => !REITER_FEST.has(n)));
  // ?test&kern: nur der Kern, also auch ohne die fest eingetragenen REITER (wie ohne PAKETE); ?reiter gilt weiter
  let kern = false;
  try { kern = TEST && new URLSearchParams(suche || '').has('kern'); } catch (e) { kern = false; }
  const aus = new Set((!kern && Array.isArray(REITER) ? REITER : []).filter((n) => erlaubt.has(n)));
  let an = aus.size > 0;
  if (TEST) {
    let test = null;
    try { test = new URLSearchParams(suche || '').get('reiter'); } catch (e) { test = null; }
    if (test) {
      for (const roh of test.split(',')) {
        const n = roh.trim();
        if (erlaubt.has(n)) { aus.add(n); an = true; } else if (REITER_FRUEHER.has(n)) an = true;
      }
    }
  }
  return an ? REITER_ALLE.filter(([n]) => REITER_FEST.has(n) || aus.has(n)).map(([n]) => n) : [];
}

// Reiter, zu dem ein Screen gehoert (null: keiner, dort ist die Leiste weg). Handy-Runde 08.11.: Online (ohne laufende
// Partie) und das Zu-zweit-Startblatt (Partie mit modus zuzweit, ohne Partie und ohne Fortsetzen) gehoeren zu Start;
// sobald eine Partie laeuft (partieId, zuzweit, fortsetzen), ist die Leiste weg.
export function reiterVon(screen, liste = reiterListe(), params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  if (screen === 'verlauf') return liste.includes('ich') ? 'ich' : null;
  if (screen === 'online') return p.partieId ? null : 'heim';
  if (screen === 'partie') return p.modus === 'zuzweit' && !p.zuzweit && !p.fortsetzen ? 'heim' : null;
  return Object.prototype.hasOwnProperty.call(REITER_VON, screen) ? REITER_VON[screen] : null;
}

const leiste = { el: null, pille: null, lage: null, sichtbar: false, gezeigt: false, wegAnim: null, pilleLage: null, pilleV: null, pilleB: null,
  ro: null, rahmen: 0, pilleRahmen: 0, fokusFolgt: false };

function baueReiter(liste) {
  if (leiste.el) return;
  const nav = document.createElement('nav');
  nav.className = 'reiter-leiste';
  nav.setAttribute('aria-label', t('rahmen.reiter.label'));
  nav.hidden = true;
  // die Marke zeigt nur die Seitenleiste (css/navigation.css), wie im Entwurf ipad-pc-v2
  nav.innerHTML = '<span class="reiter-marke" aria-hidden="true">Crownmate</span><span class="reiter-pille" aria-hidden="true"></span>'
    + REITER_ALLE.filter(([n]) => liste.includes(n)).map(([n, , ic]) =>
    `<button type="button" class="reiter dr" data-reiter="${n}">${spielSymbol(ic)}<span>${t('rahmen.reiter.' + n)}</span></button>`).join('');
  nav.addEventListener('click', (e) => {
    const k = e.target.closest('[data-reiter]');
    if (!k) return;
    const ziel = k.dataset.reiter;
    if (aktuell && aktuell.name === ziel && reiterVon(aktuell.name) === ziel) return;
    try { klang.spiele('wechsel'); } catch (f) { /* still */ }
    // Tastatur (Klick ohne Zeiger): der Fokus folgt auf den neuen Reiter
    leiste.fokusFolgt = e.detail === 0;
    gehe(ziel, {}, { ersetzen: true });
  });
  leiste.el = nav;
  leiste.pille = nav.querySelector('.reiter-pille');
  document.body.append(nav);
  // Neu messen, sobald sich die Leiste (Schrift geladen, enger) oder das Fenster (Drehen) aendert; im naechsten Bild,
  // damit die Messung selbst keine Schleife ausloest
  const spaeter = () => {
    if (leiste.rahmen) return;
    leiste.rahmen = requestAnimationFrame(() => { leiste.rahmen = 0; if (leiste.sichtbar) platziereReiter({ imBild: true }); });
  };
  if (typeof ResizeObserver === 'function') {
    leiste.ro = new ResizeObserver(spaeter);
    leiste.ro.observe(nav);
    leiste.ro.observe(document.documentElement);
  } else {
    window.addEventListener('resize', spaeter);
  }
  try {
    const mq = matchMedia(OBEN_MQ);
    if (mq.addEventListener) mq.addEventListener('change', spaeter);
    else if (mq.addListener) mq.addListener(spaeter);
  } catch (e) { /* egal */ }
}

// unten (schwebende Glas-Kapsel) oder seite (Seitenleiste links im Querformat ab 1021 px); die Leiste haengt immer am body
function platziereReiter({ imBild = false } = {}) {
  const nav = leiste.el;
  if (!nav) return;
  let seite = false;
  try { seite = matchMedia(OBEN_MQ).matches; } catch (e) { seite = false; }
  if (nav.parentNode !== document.body) document.body.append(nav);
  leiste.lage = seite ? 'seite' : 'unten';
  nav.dataset.lage = leiste.lage;
  document.documentElement.dataset.reiter = leiste.lage;
  // die Pille misst den aktiven Reiter: im naechsten Bild, nicht mitten im Aufbau des neuen Screens (Leistung F2, fc-11:15;
  // dort kostete das Messen auf schwachen Geraeten ein eigenes Layout von 200 ms). Mehrere Aufrufe je Bild: einmal messen.
  // Laeuft der Aufruf schon im Bild (Drehen, Groesse), sofort: sonst stand die Pille ein gemaltes Bild lang daneben (f2)
  if (imBild || typeof requestAnimationFrame !== 'function') { setzePille(); return; }
  if (!leiste.pilleRahmen) leiste.pilleRahmen = requestAnimationFrame(() => { leiste.pilleRahmen = 0; setzePille(); });
}

// Pille hinter den aktiven Reiter; gleitet mit der weichen Feder vom alten Platz, unten waagrecht, in der Seitenleiste
// senkrecht (nach einem Wechsel der Lage springt sie ohne Gleiten)
function setzePille() {
  const nav = leiste.el;
  const p = leiste.pille;
  if (!nav || !p || !nav.isConnected || nav.hidden) return;
  const k = nav.querySelector('[aria-current="page"]');
  if (!k || !k.offsetWidth) { p.style.opacity = '0'; return; }
  const senkrecht = leiste.lage === 'seite';
  const v = senkrecht ? k.offsetTop : k.offsetLeft;
  const b = senkrecht ? k.offsetHeight : k.offsetWidth;
  const achse = senkrecht ? 'translateY' : 'translateX';
  const mass = senkrecht ? 'height' : 'width';
  p.style.opacity = '';
  if (leiste.pilleLage === leiste.lage && leiste.pilleV != null && (leiste.pilleV !== v || leiste.pilleB !== b) && tempo() > 0) {
    anim(p, [{ transform: `${achse}(${leiste.pilleV}px)`, [mass]: `${leiste.pilleB}px` }, { transform: `${achse}(${v}px)`, [mass]: `${b}px` }],
      { d: 520, k: 'weich' });
  }
  p.style.transform = `${achse}(${v}px)`;
  p.style.width = senkrecht ? '' : `${b}px`;
  p.style.height = senkrecht ? `${b}px` : '';
  leiste.pilleLage = leiste.lage;
  leiste.pilleV = v;
  leiste.pilleB = b;
}

// Wegfahren und Einfahren: unten nach unten, die Seitenleiste nach links
const wegNach = () => (leiste.lage === 'seite' ? 'translateX(-115%)' : 'translateY(160%)');

function versteckeReiter() {
  const html = document.documentElement;
  delete html.dataset.reiter;
  delete html.dataset.reiterWurzel;
  delete html.dataset.reiterListe;
  const nav = leiste.el;
  if (!nav) return;
  const war = leiste.sichtbar;
  leiste.sichtbar = false;
  // faehrt weg (Partie, Analyse, Einstellungen)
  if (war && nav.isConnected && !nav.hidden && tempo() > 0) {
    nav.classList.add('weg');
    const a = anim(nav, [{ transform: 'none', opacity: 1 }, { transform: wegNach(), opacity: 0 }], { d: 420, k: 'gleiten', fill: 'forwards' });
    leiste.wegAnim = a;
    Promise.resolve(a.finished).catch(() => {}).then(() => {
      if (leiste.wegAnim !== a) return;
      leiste.wegAnim = null;
      nav.hidden = true;
      nav.classList.remove('weg');
      try { a.cancel(); } catch (e) { /* egal */ }
    });
  } else {
    nav.hidden = true;
    nav.classList.remove('weg');
  }
  if (nav.parentNode !== document.body) document.body.append(nav);
}

function zeigeReiter(screen, params = {}) {
  const liste = reiterListe();
  const aktiv = screen ? reiterVon(screen, liste, params) : null;
  if (!liste.length || !aktiv) {
    versteckeReiter();
    return;
  }
  baueReiter(liste);
  const nav = leiste.el;
  const html = document.documentElement;
  for (const k of nav.querySelectorAll('[data-reiter]')) {
    const an = k.dataset.reiter === aktiv;
    if (an) k.setAttribute('aria-current', 'page');
    else k.removeAttribute('aria-current');
    k.classList.toggle('an', an);
  }
  html.dataset.reiterWurzel = aktiv === screen ? 'ja' : 'nein';
  html.dataset.reiterListe = liste.join(' ');
  const warWeg = leiste.gezeigt && (!leiste.sichtbar || !!leiste.wegAnim);
  if (leiste.wegAnim) { try { leiste.wegAnim.cancel(); } catch (e) { /* egal */ } leiste.wegAnim = null; }
  nav.classList.remove('weg');
  nav.hidden = false;
  leiste.sichtbar = true;
  platziereReiter();
  // zurueck aus Partie, Analyse oder Einstellungen: wieder einfahren
  if (warWeg) {
    anim(nav, [{ transform: wegNach(), opacity: 0 }, { transform: 'none', opacity: 1 }], { d: 520, k: 'gleiten' });
  }
  leiste.gezeigt = true;
  if (leiste.fokusFolgt) {
    leiste.fokusFolgt = false;
    const a = nav.querySelector('[aria-current="page"]');
    if (a) { try { a.focus({ preventScroll: true }); } catch (e) { /* egal */ } }
  }
}

// ---------- Routing ----------

let aktuell = null;    // { name, params, hash, handle }
let ladeNr = 0;
let tiefe = 0;         // Anzahl eigener Eintraege im Browser-Verlauf vor dem aktuellen
// Kundenblick 09.11. (Befund 9): der zuletzt gezeigte Hauptort. Zurueck aus der Partie fuehrt dorthin, woher man kam
// (Start oder Bots), nicht immer zu den Bots.
const HEIM_ORTE = new Set(['heim', 'arena', 'lernen', 'bestenliste', 'ich']);
let herkunft = 'arena';

function hashFuer(name, params) {
  if (name === 'online' && params?.partieId) return '#online/partie/' + encodeURIComponent(params.partieId);
  // Raetsel-Duell per Freundes-Link: #raetsel-duell/CODE (Etappe 5)
  if (name === 'raetsel-duell' && typeof params?.code === 'string' && /^[A-Z0-9]{6}$/.test(params.code)) return '#raetsel-duell/' + params.code;
  if (name === 'analyse' && params && params.partieId) return '#analyse/' + encodeURIComponent(params.partieId);
  // Einstellungen auf dem Handy: ein Bereich als eigene Seite (js/ui/einstellungen.js), Zurueck fuehrt zur Liste
  if (name === 'einstellungen' && params && typeof params.seite === 'string' && /^[a-z0-9-]{1,24}$/.test(params.seite)) return '#einstellungen/' + params.seite;
  return '#' + name;
}

function ausHash(hash) {
  const h = String(hash || '').replace(/^#\/?/, '');
  const [name, rest] = h.split('/');
  if (name === 'online' && rest === 'partie') return { name, params: { partieId: decodeURIComponent(h.split('/')[2] || '') } };
  if (name === 'raetsel-duell' && rest && /^[A-Za-z0-9]{6}$/.test(rest)) return { name, params: { code: rest.toUpperCase() } };
  if (name === 'analyse') return rest ? { name, params: { partieId: decodeURIComponent(rest) } } : { name: 'verlauf', params: {} };
  if (name === 'einstellungen' && rest && /^[a-z0-9-]{1,24}$/.test(rest)) return { name, params: { seite: rest } };
  if (SCREENS.includes(name)) return { name, params: {} };
  // ohne Hash (frisches Oeffnen nach dem Willkommen): die Startseite heim; ein unbekannter Hash bleibt bei der Arena
  return { name: name ? 'arena' : 'heim', params: {} };
}

// Nur einfache Werte in den Verlauf (structured clone)
function sauber(params) {
  try { return JSON.parse(JSON.stringify(params || {})); } catch (e) { return {}; }
}

// Einmal-Effekte nicht im Browser-Verlauf ablegen: Zurueck oder Neuladen wuerden die
// Freischalt-Animation sonst erneut abspielen. Der neue Bot bleibt ueber waehle vorgewaehlt.
function fuerVerlauf(name, params) {
  const p = sauber(params);
  if (name === 'arena' && p.neuFreigeschaltet) {
    if (!p.waehle) p.waehle = p.neuFreigeschaltet;
    delete p.neuFreigeschaltet;
  }
  return p;
}

// Partie ueber Verlauf/Neuladen: nur fortsetzen, wenn eine laufende Partie gespeichert ist
function pruefeZiel(ziel) {
  if (ziel.name !== 'partie') return ziel;
  const laufend = ladeLaufendePartie();
  if (laufend) return { name: 'partie', params: { botId: laufend.botId, farbe: laufend.spielerFarbe, fortsetzen: true } };
  return { name: 'arena', params: {} };
}

function gehe(name, params = {}, { ersetzen = null } = {}) {
  if (!SCREENS.includes(name)) name = 'arena';
  // Eine (beendete oder pausierte) Partie bleibt nicht im Verlauf stehen, ausser fuer die Einstellungen
  const weg = ersetzen != null ? ersetzen : !!(aktuell && aktuell.name === 'partie' && name !== 'einstellungen');
  const hash = hashFuer(name, params);
  const neueTiefe = weg ? tiefe : tiefe + 1;
  const zustand = { schach: true, name, params: fuerVerlauf(name, params), tiefe: neueTiefe };
  try {
    if (weg) history.replaceState(zustand, '', hash);
    else history.pushState(zustand, '', hash);
  } catch (e) { /* z. B. file:// */ }
  tiefe = neueTiefe;
  pruefeSonderstuecke();
  pruefeName();
  // eine bereitliegende neue Version uebernimmt beim Seitenwechsel (nicht ins Spiel hinein); der Verlauf steht schon auf
  // dem Ziel, nach dem Neuladen oeffnet also genau diese Seite
  if (wartenderSW && aktiviereSW && !SPIEL_SCREENS.has(name) && !imSpiel()) { aktiviereSW(wartenderSW); return; }
  zeigeScreen(name, params, hash);
}

function zurueck() {
  if (tiefe > 0) history.back();
  else gehe('arena', {}, { ersetzen: true });
}

function ausVerlauf() {
  const s = history.state;
  if (s && s.schach && SCREENS.includes(s.name)) {
    tiefe = Number(s.tiefe) || 0;
    let ziel = { name: s.name, params: s.params || {} };
    // Partie aus dem Verlauf: immer die gespeicherte laufende Partie fortsetzen
    return pruefeZiel(ziel);
  }
  tiefe = 0;
  return pruefeZiel(ausHash(location.hash));
}

// Wahl-Ort app:erster-screen? (z. B. ein Willkommens-Screen beim allerersten Start): nur ohne Hash
// und ohne eigenen Verlaufseintrag, also beim frischen Oeffnen der App
function ersterScreen() {
  if (String(location.hash || '').replace(/^#\/?/, '') || (history.state && history.state.schach)) return null;
  let wahl = null;
  try { wahl = waehle('app:erster-screen?', { partienZahl: ladePartien().length }); } catch (e) { wahl = null; }
  return typeof wahl === 'string' && SCREENS.includes(wahl) ? pruefeZiel({ name: wahl, params: {} }) : null;
}

// Freundes-Link #freund/<code>: merken und die Bestenliste mit dem Reiter Freunde zeigen, dort wird gefragt
function freundZiel() {
  return uebernimmFreundLink() ? { name: 'bestenliste', params: { reiter: 'freunde' }, freund: true } : null;
}

function beiVerlauf() {
  // nur ein eigener Verlaufseintrag (Zurueck/Vor) bekommt seine Scrollposition zurueck, ein frischer Link beginnt oben
  const eigenerEintrag = !!(history.state && history.state.schach);
  const einladung = uebernimmEinladungsLink();
  const freund = !einladung && freundZiel();
  const erster = !einladung && !freund && ersterScreen();
  const ziel = einladung ? { name: 'online', params: {} } : freund || erster || ausVerlauf();
  const hash = hashFuer(ziel.name, ziel.params);
  if (!einladung && !ziel.freund && aktuell && aktuell.hash === hash && aktuell.name === ziel.name && ziel.name !== 'partie') return;
  const wiederherstellen = eigenerEintrag && !einladung && !freund && !erster && hash === location.hash;
  if (hash !== location.hash || !(history.state && history.state.schach)) {
    try { history.replaceState({ schach: true, name: ziel.name, params: sauber(ziel.params), tiefe }, '', hash); } catch (e) { /* egal */ }
  }
  zeigeScreen(ziel.name, ziel.params, hash, { wiederherstellen });
}

// Scrollposition je Verlaufseintrag (R13 CLS-1, 10.11.2026: nach Zurueck landete man immer oben). Gescrollt wird meist ein
// inneres Element des Screens (div.inhalt, .ms-rumpf, .pm-rumpf ...), nicht die Seite. Nur im Speicher: nach dem Neuladen
// beginnt jeder Screen oben, und beim Zurueck ist der verlassene Verlaufseintrag nicht mehr beschreibbar.
const scrollMerker = new Map();   // 'tiefe|hash' -> { wo, y }
function scrollerIn(root) {
  let best = null;
  let flaeche = 0;
  for (const el of root.querySelectorAll('*')) {
    if (el.scrollHeight <= el.clientHeight + 1 || !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
    const f = el.clientWidth * el.clientHeight;
    if (f > flaeche) { best = el; flaeche = f; }
  }
  const seite = document.scrollingElement;
  if (seite && seite.scrollHeight > seite.clientHeight + 1 && (!best || seite.clientWidth * seite.clientHeight > flaeche)) return seite;
  return best;
}
const scrollerKennung = (el) => (el === document.scrollingElement ? 'seite' : el.tagName.toLowerCase() + '.' + [...el.classList].join('.'));

function merkeScroll() {
  if (!aktuell) return;
  const schluessel = aktuell.tiefe + '|' + aktuell.hash;
  const el = scrollerIn(document.getElementById('app'));
  const y = el ? Math.round(el.scrollTop) : 0;
  scrollMerker.delete(schluessel);
  if (y > 0) scrollMerker.set(schluessel, { wo: scrollerKennung(el), y });
  if (scrollMerker.size > 50) scrollMerker.delete(scrollMerker.keys().next().value);
}

// Gemerkte Position setzen, sobald der Inhalt hoch genug ist: zuerst synchron vor dem ersten Bild (kein Sprung), laedt der
// Screen nach, pro Bild hoechstens 1 s lang. Eine eigene Eingabe oder ein neuer Screen beendet das Nachsetzen.
function stelleScrollHer(root, nr, ziel) {
  const ende = Date.now() + 1000;
  const eingaben = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  let aus = false;
  const stopp = () => { aus = true; eingaben.forEach((e) => window.removeEventListener(e, stopp, true)); };
  eingaben.forEach((e) => window.addEventListener(e, stopp, true));
  const versuch = () => {
    if (aus || nr !== ladeNr) return stopp();
    const el = scrollerIn(root);
    if (el && scrollerKennung(el) === ziel.wo) {
      el.scrollTop = ziel.y;
      if (Math.abs(el.scrollTop - ziel.y) <= 1) return stopp();
    }
    if (Date.now() > ende) return stopp();
    requestAnimationFrame(versuch);
  };
  versuch();
}

const NEU_GELADEN = 'schach-arena:neu-geladen';
let ladeFertig = 0;   // ladeNr des zuletzt gezeigten Screens; ungleich ladeNr = ein Screen laedt gerade
async function zeigeScreen(name, params, hash, { wiederherstellen = false } = {}) {
  const nr = ++ladeNr;
  schliesseDialog();
  let modul = null;
  let ladeFehler = null;
  try {
    modul = await import(`./ui/${name}.js`);
    if (typeof modul.zeige !== 'function') throw new Error('zeige() fehlt in ui/' + name + '.js');
  } catch (e) {
    ladeFehler = e;
    modul = null;
  }
  if (nr !== ladeNr) return;  // inzwischen woanders hin
  merkeScroll();
  if (aktuell && aktuell.handle) {
    try { aktuell.handle.verlasse(); } catch (e) {
      console.error(e);
      protokolliere('fehler', e, { vorsatz: 'Screen ' + aktuell.name + ' verlassen' });
    }
  }
  // Meldungen und ein offenes Blatt gehoeren zum alten Screen ("Zug zurückgenommen" nicht in der naechsten Partie)
  toastLeeren();
  schliesseSheet();
  const root = document.getElementById('app');
  root.replaceChildren();
  aktuell = { name, params, hash, handle: null, tiefe };
  if (HEIM_ORTE.has(name)) herkunft = name;
  ladeFertig = nr;
  document.documentElement.dataset.screen = name;
  document.title = name === 'arena' || name === 'heim' ? 'Crownmate' : `${titelVon(name)} · Crownmate`;
  window.scrollTo(0, 0);
  if (!modul) {
    if (TEST) console.info('Screen nicht geladen: ' + name, ladeFehler && ladeFehler.message);
    // Screen eines Pakets, dessen Datei nicht laedt (Flo 31.10.2026 abends: "wenn ich in der Meisterschule auf eine Lektion
    // tippe, springt er auf die Bots"; typisch mitten im Wechsel auf eine neue Version, alte und neue Dateien passen nicht
    // zusammen): einmal neu laden, der Verlauf steht schon auf dem Ziel. Liegt eine neue Version bereit, uebernimmt sie dabei.
    // Hoechstens einmal je Minute; danach wie bisher zur Arena, der Tester-Bericht nennt den Grund.
    const echterFehler = !!ladeFehler && !/zeige\(\) fehlt/.test(String(ladeFehler.message || ladeFehler));
    // Ohne Netz (fc-14:00, 20.11.2026): direkt nach einem Update liegt nur der Kern im Cache. Neu laden hilft dann nicht, und
    // still zur Arena zu springen sieht aus wie ein Fehler der App: der Platzhalter sagt, was fehlt und was hilft.
    if (echterFehler && ohneNetz()) {
      protokolliere('skript', ladeFehler, { vorsatz: 'Screen ' + name + ' (ohne Netz)' });
      aktuell.handle = zeigePlatzhalter(root, name, 'ohneNetz');
      zeigeReiter(null);
      return;
    }
    if (PAKET_SCREENS.has(name) && echterFehler) {
      protokolliere('skript', ladeFehler, { vorsatz: 'Screen ' + name });
      let zuletzt = 0;
      try { zuletzt = Number(sessionStorage.getItem(NEU_GELADEN) || 0); } catch (e) { zuletzt = Date.now(); }
      if (Date.now() - zuletzt > 60000) {
        try { sessionStorage.setItem(NEU_GELADEN, String(Date.now())); } catch (e) { /* egal */ }
        aktuell.handle = { verlasse() {} };
        if (wartenderSW && aktiviereSW) aktiviereSW(wartenderSW); else location.reload();
        return;
      }
    }
    // Screen eines Pakets, das (noch) nicht da ist: still zur Arena
    if (PAKET_SCREENS.has(name)) {
      aktuell.handle = { verlasse() {} };
      try { history.replaceState({ schach: true, name: 'arena', params: {}, tiefe }, '', '#arena'); } catch (e) { /* egal */ }
      zeigeScreen('arena', {}, '#arena');
      return;
    }
    // ein Kern-Screen, der nicht laedt (Netz, alter Cache, Fehler beim Auswerten): Flo sieht den Platzhalter, der
    // Tester-Bericht nennt den Grund (ein gescheitertes import() loest kein window 'error' aus)
    protokolliere('skript', ladeFehler || 'nicht geladen', { vorsatz: 'Screen ' + name });
    aktuell.handle = zeigePlatzhalter(root, name);
    zeigeReiter(null);
    return;
  }
  // Ohne Netz und ohne das CSS seines Pakets (js/paket-css.js) waere der Screen ungestaltet: derselbe Satz wie oben
  if (ohneNetz() && cssFehlerFuerScreen(name)) {
    aktuell.handle = zeigePlatzhalter(root, name, 'ohneNetz');
    zeigeReiter(null);
    return;
  }
  // Leiste VOR dem Zeichnen: Sie bestimmt die Hoehe des Screens (html[data-reiter]). Danach gesetzt, rechnete die Partie
  // ihr Brett im 88 px kuerzeren Screen und alles wuchs sichtbar nach (R11 Pixel 10.11.2026, iPhone 13: CLS 0,109)
  zeigeReiter(name, params || {});
  try {
    aktuell.handle = modul.zeige(root, params || {}, app) || { verlasse() {} };
  } catch (e) {
    console.error(e);
    protokolliere('fehler', e, { vorsatz: 'Screen ' + name });
    root.replaceChildren();
    aktuell.handle = zeigePlatzhalter(root, name, 'kaputt');
    zeigeReiter(null);
    return;
  }
  // Bildschirmwechsel blendet weich ein statt hart zu schneiden (R32, T-030, Flo 28.11.: "clean wie Apple"). Nur Deckkraft:
  // ein transform am #app waere fuer jedes position:fixed darin der Bezug und verschoebe Messungen (Brett-Rechteck) waehrend
  // des Einblendens. anim() rechnet das Tempo ein, bei Tempo 0 steht der Screen sofort; ohne fill bleibt nichts haengen.
  anim(root, [{ opacity: 0 }, { opacity: 1 }], { d: BEW.kommt, k: 'gleiten' });
  richteSprunglinkEin(root);
  const gemerkt = wiederherstellen && scrollMerker.get(tiefe + '|' + hash);
  if (gemerkt) stelleScrollHer(root, nr, gemerkt);
  sende('app:screen', { name, params: params || {} });
}

// Der Sprunglink lebt ausserhalb der einzelnen Screens, damit er bei jedem Wechsel das erste
// fokussierbare Element bleibt. Das Ziel wird dagegen bei jedem Zeichnen neu vergeben.
function richteSprunglinkEin(root) {
  let link = document.querySelector('.zum-inhalt');
  if (!link) {
    link = document.createElement('a');
    link.className = 'zum-inhalt';
    link.href = '#hauptinhalt';
    // Kein Hash-Wechsel: der Router kennt #hauptinhalt nicht und zeigte sonst die Arena (auch mitten in einer Partie)
    link.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('hauptinhalt')?.focus();
    });
    document.body.insertBefore(link, document.body.firstChild);
  }
  link.textContent = t('rahmen.zumInhalt');
  const ziel = root && root.querySelector('.screen');
  if (ziel) {
    ziel.id = 'hauptinhalt';
    ziel.tabIndex = -1;
  }
}

const ohneNetz = () => typeof navigator !== 'undefined' && navigator.onLine === false;

// Scheitert das Paket-CSS erst NACH dem Zeigen (Frist oder Fehler, js/paket-css.js meldet immer asynchron), ersetzt
// ohne Netz der Platzhalter den offenen Screen; mit Netz bleibt er, wie er ist
function beiPaketFehler(e) {
  const d = (e && e.detail) || {};
  if (!ohneNetz() || !aktuell || ladeFertig !== ladeNr || !(d.screens || []).includes(aktuell.name)) return;
  const root = document.getElementById('app');
  if (root.querySelector(':scope > .screen.platzhalter')) return;
  if (aktuell.handle) {
    try { aktuell.handle.verlasse(); } catch (f) { console.error(f); }
  }
  root.replaceChildren();
  aktuell.handle = zeigePlatzhalter(root, aktuell.name, 'ohneNetz');
  zeigeReiter(null);
}

// Freundlicher Ersatz, wenn ein Screen-Modul nicht laedt (Netz) oder abstuerzt. Ein gescheiterter
// Modul-Import bleibt bis zum Neuladen im Browser haengen, deshalb der Knopf "Neu laden".
// art: 'nichtGeladen' (Vorgabe), 'kaputt' (zeige() warf) oder 'ohneNetz' (der Teil liegt noch nicht im Cache)
function zeigePlatzhalter(root, name, art = 'nichtGeladen') {
  const s = document.createElement('section');
  s.className = 'screen platzhalter';
  const titel = titelVon(name);
  s.setAttribute('aria-label', titel || t('rahmen.bereich'));
  s.innerHTML = `
    <header class="kopf">
      <button class="icon-knopf" type="button" data-aktion="zurueck" aria-label="${esc(t('allgemein.zurueck'))}">${icon('zurueck')}</button>
      <div class="titel"><h2></h2></div>
    </header>
    <div class="platzhalter-inhalt">
      <div class="platzhalter-karte flaeche">
        <div class="platzhalter-icon">${icon('ziel')}</div>
        <div class="logo">${esc(t('rahmen.platzhalter.hoppla'))}</div>
        <p></p>
        <button class="knopf primaer gross" type="button" data-aktion="neu-laden">${icon('nochmal')} ${esc(t('rahmen.neuLaden'))}</button>
        <button class="knopf gross" type="button" data-aktion="arena">${icon('zurueck')} ${esc(t('rahmen.zurArena'))}</button>
      </div>
    </div>`;
  s.querySelector('h2').textContent = titel || t('rahmen.bereich');
  s.querySelector('p').textContent = t('rahmen.platzhalter.' + art, { name: titel || name });
  s.querySelector('[data-aktion="zurueck"]').addEventListener('click', () => zurueck());
  s.querySelector('[data-aktion="neu-laden"]').addEventListener('click', () => location.reload());
  s.querySelector('[data-aktion="arena"]').addEventListener('click', () => gehe('arena', {}, { ersetzen: true }));
  root.append(s);
  richteSprunglinkEin(root);
  return { verlasse() {} };
}

// ---------- App-Objekt ----------

export const app = {
  gehe,
  zurueck,
  herkunft: () => herkunft,
  engine,
  einstellungen: () => ladeEinstellungen(),
  setzeEinstellungen(teil) {
    const e = speichereEinstellungen(teil);
    wendeEinstellungenAn(e);
    return e;
  },
  meldung,
  frage,
  schliesseDialog,
  // gerechnete Stellungen (Live-Bewertung, Analyse), dauerhaft und gedeckelt (T-021, js/vorab-speicher.js)
  vorab: erstelleVorabSpeicher(),
  test: TEST,
};
// "Alles loeschen" leert auch die gerechneten Stellungen im Arbeitsspeicher (sonst schriebe der Vorab-Speicher sie
// beim naechsten Sichern zurueck)
hoere('speicher:zurueckgesetzt', () => app.vorab.clear());

// ---------- Service Worker (offline, Updates; Bau C) ----------
// Nur ueber https oder localhost, Fehler bleiben still. Mit ?test nur zusammen mit ?sw, weil
// die Browser-Tests Anfragen abfangen (route), die sonst der Cache beantworten wuerde.
// Update: Die neue Version wartet. Liegt sie schon beim Start bereit, uebernimmt sie sofort
// (einmal neu laden), sonst erscheint der Hinweis "Neue Version" mit "Neu laden".
const SW_MERKER = 'schach-arena:sw-wechsel';
let updateHinweis = null;
// Flo 31.10.2026 abends ("Auf dem Handy hat sich nichts veraendert", "Wann ist alles live?"): Eine neue Version wartete,
// bis Flo im Hinweis tippte, und die App sah nur stuendlich nach. Jetzt: beim Zurueckkehren in die App alle 5 Minuten
// nachsehen; liegt eine neue Version bereit, uebernimmt sie beim naechsten Seitenwechsel oder Zurueckkehren, nur nicht
// mitten in einer Partie oder Lektion (dort bleibt der Hinweis).
const SPIEL_SCREENS = new Set(['partie', 'lektion', 'online']);
let wartenderSW = null;
let aktiviereSW = null;
const imSpiel = () => !!(aktuell && SPIEL_SCREENS.has(aktuell.name)) || /^#(partie|lektion|online\/partie)/.test(location.hash);

function registriereSW() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const lokal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (location.protocol !== 'https:' && !lokal) return;
  if (TEST && !/[?&]sw\b/.test(location.search)) return;
  const sw = navigator.serviceWorker;
  let wechsel = false;
  // nur im Test: Ablauf des Versionswechsels fuer die Fehlermeldung von tests/e2e.test.mjs (Update)
  const swLog = (s) => { if (TEST) console.info('SW-Ablauf ' + s); };
  // nur im Test kuerzer (?swnot=ms, tests/sw-update.test.mjs Runde 2)
  const NOTBREMSE_MS = (TEST && Number((location.search.match(/[?&]swnot=(\d+)/) || [])[1])) || 30000;
  const neuLaden = (grund) => {
    if (!wechsel) return;
    wechsel = false;
    swLog('neu laden: ' + grund);
    location.reload();
  };
  const hatteController = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    swLog('controllerchange wechsel=' + wechsel);
    if (wechsel) { neuLaden('controllerchange'); return; }
    // den Wechsel hat eine fruehere Seite angestossen (Notbremse) oder ein anderer Tab (js/sw-wechsel.js)
    let zuletztNeu = 0;
    try { zuletztNeu = Number(sessionStorage.getItem(NEU_GELADEN_MERKER) || 0); } catch (e) { /* egal */ }
    const was = wechselNeuLaden({ eigenerWechsel: false, hatteController, imSpiel: imSpiel() || !!(aktuell && aktuell.name === 'analyse'),
      zuletztNeu, jetzt: Date.now() });
    swLog('fremder Wechsel: ' + was);
    if (was === 'neu laden') {
      try { sessionStorage.setItem(NEU_GELADEN_MERKER, String(Date.now())); } catch (e) { /* egal */ }
      location.reload();
    } else if (was === 'hinweis') zeigeUpdateHinweis(() => location.reload());
  });
  const aktiviere = (w) => {
    swLog('aktiviere von ' + String((new Error().stack || '').split('\n')[2] || '').trim().replace(/^.*\/js\//, ''));
    wechsel = true;
    try { sessionStorage.setItem(SW_MERKER, String(Date.now())); } catch (e) { /* egal */ }
    // laufende Partie sichern (verlasse speichert den Stand), dann uebernimmt die neue Version
    if (aktuell && aktuell.handle) { try { aktuell.handle.verlasse(); } catch (e) { /* egal */ } aktuell.handle = null; }
    // Neu laden erst, wenn die neue Version wirklich uebernommen hat. Ein fester 4-s-Reload kam auf langsamen Geraeten zu
    // frueh (b6, CI 13.11.2026): der alte Worker beantwortete die Seite noch aus dem alten Cache, die neue Version
    // uebernahm danach ohne Neuladen, und die alte Seite lief mit dem neuen Service Worker.
    w.addEventListener('statechange', () => {
      swLog('neuer Worker ' + w.state);
      if (w.state === 'activated' || w.state === 'redundant') neuLaden('statechange ' + w.state);
    });
    w.postMessage('aktivieren');
    if (w.state === 'activated' || w.state === 'redundant') neuLaden('schon ' + w.state);
    // falls die neue Version haengt (eine Anfrage im alten Worker ist noch offen): die Seite ist schon verlassen. Der Merker
    // zaehlt neu, damit die neue Seite nur den Hinweis zeigt, statt den Wechsel wieder anzustossen und 30 s spaeter erneut
    // neu zu laden; uebernimmt die neue Version danach, laedt controllerchange einmal neu.
    setTimeout(() => {
      if (!wechsel) return;
      try { sessionStorage.setItem(SW_MERKER, String(Date.now())); } catch (e) { /* egal */ }
      neuLaden('Notbremse');
    }, NOTBREMSE_MS);
  };
  const kuerzlich = () => {
    try { return Date.now() - Number(sessionStorage.getItem(SW_MERKER) || 0) < 15000; } catch (e) { return true; }
  };
  aktiviereSW = aktiviere;
  sw.register('sw.js').then((reg) => {
    swLog('register wartet=' + !!reg.waiting + ' kuerzlich=' + kuerzlich() + ' screen=' + (aktuell && aktuell.name));
    if (reg.waiting && sw.controller) {
      wartenderSW = reg.waiting;
      const inPartie = (aktuell && aktuell.name === 'partie') || /^#partie/.test(location.hash);
      if (!kuerzlich() && !inPartie) aktiviere(reg.waiting);
      else zeigeUpdateHinweis(() => aktiviere(reg.waiting));
    }
    reg.addEventListener('updatefound', () => {
      const neu = reg.installing;
      if (!neu) return;
      neu.addEventListener('statechange', () => {
        if (neu.state === 'installed' && sw.controller) { wartenderSW = neu; zeigeUpdateHinweis(() => aktiviere(neu)); }
      });
    });
    // Home-Bildschirm-Apps bleiben lange offen: beim Zurueckkehren uebernimmt eine bereitliegende Version (ausser im
    // Spiel), sonst hoechstens alle 5 Minuten nachsehen
    let geprueft = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (wartenderSW && !imSpiel() && !kuerzlich()) { aktiviere(wartenderSW); return; }
      if (Date.now() - geprueft < 300000) return;
      geprueft = Date.now();
      reg.update().catch(() => {});
    });
  }).catch(() => { /* ohne Service Worker geht es auch, nur nicht offline */ });
}

function zeigeUpdateHinweis(neuLaden) {
  if (updateHinweis) updateHinweis.remove();
  const h = document.createElement('div');
  h.className = 'update-hinweis';
  h.setAttribute('role', 'status');
  h.setAttribute('aria-live', 'polite');
  h.innerHTML = `<span class="u-text">${esc(t('rahmen.update.neu'))}<span class="u-lang"> ${esc(t('rahmen.update.verfuegbar'))}</span></span>
    <button class="knopf primaer" type="button" data-aktion="neu-laden">${icon('nochmal')} ${esc(t('rahmen.neuLaden'))}</button>
    <button class="icon-knopf" type="button" data-aktion="spaeter" aria-label="${esc(t('rahmen.update.spaeter'))}">${icon('kreuz')}</button>`;
  h.querySelector('[data-aktion="neu-laden"]').addEventListener('click', () => { h.remove(); neuLaden(); });
  h.querySelector('[data-aktion="spaeter"]').addEventListener('click', () => { h.remove(); updateHinweis = null; });
  document.body.append(h);
  updateHinweis = h;
}

// ---------- iPad: Safari-Tab oder Home-Bildschirm ----------
// Auf iOS hat die App vom Home-Bildschirm einen eigenen Speicher, der Fortschritt aus dem
// Safari-Tab wird nicht uebernommen (und Safari loescht Tab-Daten nach 7 Tagen ohne Besuch).
// navigator.standalone gibt es nur auf iOS: false = Safari-Tab, true = Home-Bildschirm.
const HINWEIS_MERKER = 'schach-arena:v1:hinweis-installieren';
function pruefeInstallation() {
  if (typeof navigator === 'undefined') return;
  // Home-Bildschirm-App: dauerhaften Speicher fragt starte() an (W0+a: storage.dauerhaftAnfragen, fuer alle)
  if (navigator.standalone === true) return;
  if (navigator.standalone !== false) return;
  // Gerade per Anmelde-Link gekommen: Der Hinweis wuerde den Abgleich-Dialog schliessen (kommt beim naechsten Start)
  try { if (linkAnmeldungFrisch()) return; } catch (e) { /* ohne Konto weiter */ }
  try {
    if (localStorage.getItem(HINWEIS_MERKER)) return;
    localStorage.setItem(HINWEIS_MERKER, '1');
  } catch (e) { return; }
  setTimeout(() => frage({
    titel: t('rahmen.installieren.titel'),
    text: t('rahmen.installieren.text'),
    knoepfe: [{ text: t('rahmen.installieren.ok'), wert: true, art: 'primaer' }],
    abbrechen: true,
  }), 1200);
}

// ---------- Pakete (PAKETE aus erweiterungen.js, im Testmodus dazu ?test&erw=pakete/x/index) ----------
// Pfade relativ zu js/, ohne Endung, nur Kleinbuchstaben, Ziffern, "-" und "/" (kein "..", kein
// fremder Server). Alles andere wird ignoriert. Ohne ?test gibt es den Weg ueber ?erw nicht.
const ERW_PFAD = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;
// So lange wartet der Start hoechstens auf die Pakete (ein Paket, das nie fertig wird, haelt die App nicht auf)
const PAKETE_WARTEN_MS = 10000;
export function erwPfade(suche) {
  let wert = null;
  try { wert = new URLSearchParams(suche || '').get('erw'); } catch (e) { wert = null; }
  if (!wert) return [];
  return [...new Set(wert.split(',').map((t) => t.trim()).filter((t) => ERW_PFAD.test(t)))];
}

// Jedes Paket einzeln per import(): ein Fehler in einem Paket stoppt weder die anderen noch die App
function ladePakete() {
  const kern = TEST && new URLSearchParams(location.search).has('kern');
  const liste = Array.isArray(PAKETE) ? PAKETE.filter((p) => typeof p === 'string' && ERW_PFAD.test(p) && !(kern && p.startsWith('pakete/'))) : [];
  const pfade = [...new Set([...liste, ...(TEST ? erwPfade(location.search) : [])])];
  if (!pfade.length) return null;
  const laufend = new Set(pfade);
  const alle = Promise.all(pfade.map((p) => import(`./${p}.js`).catch((e) => {
    console.error('Paket nicht geladen: ' + p, e);
    protokolliere('paket', e, { vorsatz: p });
  }).finally(() => laufend.delete(p))));
  let uhr = 0;
  const zeit = new Promise((r) => {
    uhr = setTimeout(() => {
      console.error('Pakete laden zu lange, die App startet ohne zu warten');
      protokolliere('paket', `laden nach ${Math.round(PAKETE_WARTEN_MS / 1000)} s noch: ${[...laufend].join(', ')}`, { vorsatz: 'Pakete' });
      r();
    }, PAKETE_WARTEN_MS);
  });
  return Promise.race([alle, zeit]).then(() => clearTimeout(uhr));
}

// ---------- Sichtbarkeit (Tab im Hintergrund, iPad gesperrt) ----------
function setzeSichtbar() {
  const sichtbar = document.visibilityState !== 'hidden';
  document.documentElement.dataset.sichtbar = sichtbar ? 'ja' : 'nein';
  return sichtbar;
}

// ---------- Start ----------

// ?sprache=en schaltet um und merkt es sich als Wahl (?sprache=de zurueck); wie die Wahl in den Einstellungen
function spracheAusAdresse() {
  try {
    const s = new URLSearchParams(location.search).get('sprache');
    const e = ladeEinstellungen();
    if (s && SPRACHEN.includes(s) && (e.sprache !== s || !e.spracheGewaehlt)) speichereEinstellungen({ sprache: s, spracheGewaehlt: true });
  } catch (e) { /* egal */ }
}

// Ohne eigene Wahl gilt die Sprache des Geraets (js/sprache.js geraeteSprache). Automatisierte Laeufe (Tests, ?test)
// bleiben deutsch, damit die Suiten nicht von der Sprache des Rechners abhaengen; ?autosprache prueft das Verhalten.
function spracheOhneWahl() {
  try {
    const suche = location.search || '';
    const automat = (typeof navigator !== 'undefined' && navigator.webdriver === true) || /[?&]test\b/.test(suche);
    if (automat && !/[?&]autosprache\b/.test(suche)) return 'de';
  } catch (e) { return 'de'; }
  return geraeteSprache();
}

// Lade-Screen aus index.html (steht, bis die Pakete geladen sind) in der gewaehlten Sprache
function ladeScreenTexte() {
  const lade = document.querySelector('#app > .lade-screen');
  if (!lade) return;
  lade.setAttribute('aria-label', t('rahmen.laden.label'));
  const unter = lade.querySelector('.logo-unter');
  if (unter) unter.textContent = t('rahmen.laden.unter');
}

function starte() {
  setzeSymbole(SYMBOLE);
  spracheAusAdresse();
  wendeEinstellungenAn(ladeEinstellungen());
  ladeScreenTexte();
  starteDruck();
  setzeSichtbar();
  document.addEventListener('visibilitychange', () => sende('app:sichtbar', { sichtbar: setzeSichtbar() }));
  // Weiche Trennstellen (U+00AD, z. B. in den Orden-Namen der Vitrine) gehoeren nur zur Darstellung: beim Kopieren fallen
  // sie weg, sonst findet eine Suche nach dem kopierten Wort es nicht (Kaltreview 9b, 17.11.2026). Die Trennstellen bleiben
  // in den Texten, weil sie je Sprache dort stehen, wo der Name steht; hyphens: auto ist nicht auf jedem Geraet verlaesslich
  document.addEventListener('copy', (ev) => {
    const text = String(document.getSelection() || '');
    if (!ev.clipboardData || !text.includes('\u00AD')) return;
    ev.clipboardData.setData('text/plain', text.replace(/\u00AD/g, ''));
    ev.preventDefault();
  });
  // Klang: der AudioContext darf auf iOS erst nach der ersten Beruehrung starten
  const entsperren = () => {
    klang.aktivieren();
    if (klang.zustand() === 'bereit') {
      for (const t of ['pointerup', 'touchend', 'keydown']) document.removeEventListener(t, entsperren, true);
    }
  };
  for (const t of ['pointerup', 'touchend', 'keydown']) document.addEventListener(t, entsperren, true);
  if (TEST) window.__app = app;
  // W0+a: dauerhaften Speicher anfragen (Safari loescht Web-App-Speicher sonst nach Tagen ohne Nutzung)
  dauerhaftAnfragen();
  // Pakete zuerst laden (PAKETE, im Testmodus dazu ?erw), dann app:bereit und der erste Screen
  const pakete = ladePakete();
  if (pakete) pakete.then(() => { themaNachPaketen(); ersterStart(); });
  else ersterStart();
}

// Erfinder-Status (Labor: Meisterschule, Labor-Bretter, Klaenge) vom Server holen, sobald ein Konto angemeldet ist und
// fuer dieses Konto noch keine Antwort vorliegt: beim Start und bei jedem Seitenwechsel, nicht erst in der Sammlung (Flo
// 31.10.2026 abends: "beim Handy habe ich die Lektionen immer noch nicht"; nach der Anmeldung auf dem Handy fehlte das
// Labor, bis er einmal "Ich" geoeffnet hatte). Hat sich der Status geaendert, wird die offene Seite neu gezeigt, nur
// nicht mitten im Spiel. Hoechstens eine Anfrage zur Zeit, nach einem Fehler fruehestens nach einer Minute wieder.
let sonderLaeuft = false;
let sonderFehlerBis = 0;
// Kauf-Besitz (R32, js/ausruestung.js): wie die Sonderstuecke einmal je Konto vom Server holen (rest/v1/besitz, nur lesend
// ueber die vorhandene Regel). Bringt die Antwort Stuecke, gelten Brett, Figuren und Effekte sofort, ausser mitten im Spiel.
// Einmal je App-Start und Konto frisch vom Server (ein Kauf oder Geschenk auf einem anderen Geraet kommt sonst nie an),
// dazu beim Zurueckkehren in die App, hoechstens jede Minute (die Kasse oeffnet ein eigenes Fenster; abo-sql 28.11.2026).
// Was sich aendert, meldet ladeBesitz als 'schach:besitz'; beiBesitz wendet es an (auch nach dem Abholen im Postfach).
let besitzLaeuft = false;
let besitzFehlerBis = 0;
let besitzFuer = null;   // Konto, dessen Besitz in diesem Start schon frisch kam
let besitzZuletzt = 0;
function pruefeKaufBesitz(frisch = false) {
  let id;
  try {
    id = userId(sitzung());
    if (besitzLaeuft || Date.now() < besitzFehlerBis || !id || (besitzFuer === id && !frisch)) return;
    if (frisch && Date.now() - besitzZuletzt < 60000) return;
  } catch (e) { return; }
  besitzLaeuft = true;
  besitzZuletzt = Date.now();
  ladeBesitz().then((ids) => {
    if (!ids) { besitzFehlerBis = Date.now() + 60000; return; }
    besitzFuer = id;
  }).catch(() => { besitzFehlerBis = Date.now() + 60000; }).finally(() => { besitzLaeuft = false; });
}
function beiBesitz() {
  wendeEinstellungenAn(ladeEinstellungen());
  // das Postfach zeichnet sich selbst neu (offener Brief und Meldung bleiben stehen)
  if (!aktuell || aktuell.name === 'postfach' || SPIEL_SCREENS.has(aktuell.name) || ladeNr !== ladeFertig) return;
  zeigeScreen(aktuell.name, aktuell.params || {}, aktuell.hash);
}
function pruefeSonderstuecke() {
  pruefeKaufBesitz();
  try {
    if (sonderLaeuft || Date.now() < sonderFehlerBis || !sitzung() || sonderstueckeBekannt()) return;
  } catch (e) { return; }
  sonderLaeuft = true;
  const vorher = istErfinder();
  const figurVorher = profilWahl().figur;
  ladeSonderstuecke().then((ids) => {
    if (!ids) { sonderFehlerBis = Date.now() + 60000; return; }
    // R26 (Befund 9f, 21.11.2026): das eigene Bild hing bis hierher an der gespeicherten Wahl; aendert die Antwort es
    // (belegt kein Erfinder: Koenig wird Bauer), tauschen alle offenen Bilder, auch in Partie, Duell und VS-Intro
    if (profilWahl().figur !== figurVorher) {
      for (const el of document.querySelectorAll('svg[data-eigen-avatar]')) {
        try { el.outerHTML = floAvatar(el.dataset.eigenAvatar === 'b' ? 'b' : 'w'); } catch (e) { /* naechster */ }
      }
    }
    // Labor-Brett und Figurensatz haengen am Erfinder-Status: neu anwenden (Feldfarben am html, schach:einstellungen),
    // damit auch ein Spiel-Screen, der nicht neu gezeigt wird, den eigenen Skin bekommt (Befund 4 vom 11.11.2026)
    if (istErfinder() !== vorher) wendeEinstellungenAn(ladeEinstellungen());
    // laedt gerade ein Screen, zeigt der schon den neuen Stand
    if (istErfinder() === vorher || !aktuell || SPIEL_SCREENS.has(aktuell.name) || ladeNr !== ladeFertig) return;
    zeigeScreen(aktuell.name, aktuell.params || {}, aktuell.hash);
  }).catch(() => { sonderFehlerBis = Date.now() + 60000; }).finally(() => { sonderLaeuft = false; });
}

// Eigener Benutzername (js/konto.js eigenerName): angemeldet und noch nicht gemerkt, einmal vom Server holen (Flo 01.11.2026:
// ein Freund sah "Flo" als seinen Namen). Ohne Benutzernamen erst in 10 Minuten wieder fragen, nach einem Fehler in 1 Minute.
// R19 (Flo 15.11.2026: "Der Benutzername ist nicht fest"): auch ein gemerkter Name wird einmal je Start und Konto mit dem
// Server abgeglichen, sonst blieb ein auf einem anderen Geraet geaenderter Name hier fuer immer der alte.
let nameLaeuft = false;
let nameBis = 0;
let nameFuer = null;   // Konto-ID, deren Name in diesem Start schon vom Server kam
function pruefeName() {
  let id;
  try {
    id = userId(sitzung());
    if (nameLaeuft || Date.now() < nameBis || !id || (nameFuer === id && eigenerName())) return;
  } catch (e) { return; }
  nameLaeuft = true;
  const vorher = eigenerName();
  ladeProfil().then(() => {
    if (userId(sitzung()) !== id) return;
    nameFuer = id;
    if (!eigenerName()) { nameBis = Date.now() + 600000; return; }
    if (eigenerName() === vorher) return;
    // die Profilkarte im Ich-Screen zeigt den Namen sofort (nicht mitten in eine Partie)
    if (!aktuell || aktuell.name !== 'ich' || ladeNr !== ladeFertig) return;
    zeigeScreen(aktuell.name, aktuell.params || {}, aktuell.hash);
  }).catch(() => { nameBis = Date.now() + 60000; }).finally(() => { nameLaeuft = false; });
}

function ersterStart() {
  window.addEventListener('schach:paket-fehler', beiPaketFehler);
  window.addEventListener('popstate', beiVerlauf);
  window.addEventListener('schach:besitz', beiBesitz);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pruefeKaufBesitz(true); });
  window.addEventListener('hashchange', () => {
    if (aktuell && location.hash === aktuell.hash) return;  // schon ueber popstate erledigt
    beiVerlauf();
  });
  sende('app:bereit', { app });
  beiVerlauf();
  pruefeSonderstuecke();
  pruefeName();
  pruefeInstallation();
  // Konto-Trennung (R27): wurde eine Anmeldung beim Start lokal zurueckgenommen (Speicher voll), sagt es der erste Bildschirm
  try { const h = kontoHinweis(); if (h) meldung(h, { art: 'fehler', dauer: 9000 }); } catch (e) { /* ohne Konto weiter */ }
  // Umzug auf crownmate.de: schlaeft, bis die neue Adresse die App ausliefert (js/umzug.js). Im Test mit ?test&umzug=alt
  setTimeout(() => {
    pruefeUmzug({ app, test: TEST && new URLSearchParams(location.search).get('umzug') === 'alt' }).catch(() => {});
  }, 1500);
  // W0+a: Analysen ueber MAX_REVIEWS still entfernen (nach dem ersten Screen, bremst den Start nicht)
  setTimeout(() => { try { duenneAnalysenAus(); } catch (e) { /* egal */ } }, 0);
  // erst nach dem Laden, damit das Vorladen des Caches den Start nicht bremst
  if (document.readyState === 'complete') registriereSWBeiRuhe();
  else window.addEventListener('load', registriereSWBeiRuhe, { once: true });
}

// Erstbesuch (noch kein Worker steuert die Seite): erst anmelden, wenn die Seite selbst nichts mehr laedt. "load" feuert
// mitten im Nachladen von Klaengen, Paket-CSS und Avataren; die Installation teilte sich danach die Leitung mit der Seite
// und dauerte unter WebKit (Ende nach etwa 30 s) auf Fast 3G bis 28,5 s statt 25 s (tests/sw-erstbesuch.test.mjs, PR #314).
// Ruhe heisst: SW_RUHE_MS lang keine fertig geladene Datei (PerformanceObserver 'resource'); spaetestens SW_DECKEL_MS nach
// load. Mit Worker (Wiederbesuch, Update) sofort wie bisher: der Update-Weg bleibt unveraendert. Das gilt auch, wenn schon
// eine Registrierung besteht, die Seite aber keinen Controller hat (hartes Neuladen, Shift+F5): dort meldet die App sofort
// an statt erst nach Netz-Ruhe. Die Update-Pruefung macht dabei nicht registriereSW (reg.update laeuft nur bei
// visibilitychange, hoechstens alle 5 min), sondern der Browser selbst nach der Navigation (Chromium etwa 0,9 s nach
// load, gemessen im Kaltreview 29.11., alter und neuer Weg gleich). Ob das unter WebKit etwas bringt, ist ungeprueft.
const SW_RUHE_MS = 1500;
const SW_DECKEL_MS = 10000;
function registriereSWBeiRuhe() {
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
  if (!sw || sw.controller || typeof PerformanceObserver !== 'function' || typeof sw.getRegistration !== 'function') {
    registriereSW();
    return;
  }
  sw.getRegistration().then((reg) => { if (reg) registriereSW(); else registriereSWNachRuhe(); }, registriereSWNachRuhe);
}
function registriereSWNachRuhe() {
  let erledigt = false, ruhe = null, beobachter = null;
  const los = () => {
    if (erledigt) return;
    erledigt = true;
    clearTimeout(ruhe);
    clearTimeout(deckel);
    try { if (beobachter) beobachter.disconnect(); } catch (e) { /* egal */ }
    registriereSW();
  };
  const warteRuhe = () => { clearTimeout(ruhe); ruhe = setTimeout(los, SW_RUHE_MS); };
  const deckel = setTimeout(los, SW_DECKEL_MS);
  try {
    beobachter = new PerformanceObserver(warteRuhe);
    beobachter.observe({ type: 'resource' });
  } catch (e) { los(); return; }
  warteRuhe();
}

if (typeof document !== 'undefined' && document.getElementById('app')) starte();
