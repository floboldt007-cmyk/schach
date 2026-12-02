// Ausruestbare Stuecke (R32, T-019/T-020, Flo 28.11.2026): EINE Liste fuer Bretter, Figurensaetze, Zug-Animationen und
// Sieg-Effekte. Sie ersetzt die drei festen Brettlisten (js/ui/partie.js, js/ui/online.js, js/pakete/sammlung/index.js)
// und nimmt den Shop-Vorrat (assets/shop/vorrat.json) und die Editionen (KATALOG in js/pakete/sammlung/shop.js) auf.
// Flos Regeln vom 28.11.: nicht Besessenes erscheint ausgegraut mit Schloss und "Im Shop"; der Erfinder hat alles frei;
// unbekannte Kennungen fallen nicht still auf einen Standard.
//
// Schnittstelle (auch fuer das Postfach T-029, bitte klein halten):
//   stueck(id, art?) -> Stueck | null   loest eine Kennung auf; ohne art nur, wenn sie ueber alle Arten eindeutig ist
//                                       (holz ist Brett UND Figurensatz)
//   besitzt(id) -> boolean              Kauf-Besitz des angemeldeten Kontos (Merker aus rest/v1/besitz, nur 'aktiv')
//   frei(stueck) -> boolean             Standard immer; Sonderstueck nur mit Besitz; Labor nur der Erfinder;
//                                       Shop und Edition: Erfinder oder Kauf-Besitz
//   Weiter: ARTEN, STANDARD, EDITIONEN, stuecke(art), alleStuecke(), wahl(art, id), kopfBretter(aktuell), vorratName(s), ladeBesitz(),
//   besitzBekannt(), Ereignis 'schach:besitz' am window, wenn ladeBesitz() einen geaenderten Besitz merkt, besitzQuelle(quelle) (weitere Besitz-Quelle, z. B. Postfach T-029), setzeBesitzFetch(fn) (nur Tests)
//
//   Stueck: { id, art, herkunft, name?, name_en?, seltenheit?, hell?, dunkel?, rand?, datei?, ordner? }
//     art 'brett' | 'figuren' | 'zugEffekt' | 'siegEffekt' (die Namen der Einstellungen)
//     herkunft 'frei' | 'sonder' | 'labor' | 'shop' | 'edition'
//
// Schreibweg des Besitzes (Befund 28.11.2026): werkstatt-webhook schreibt in besitz.produkt_id die Kennung der Edition,
// die Flo beim Anlegen von Hand vergibt (supabase/ANLEITUNG.md Schritt 8). Sie muss fuer ein Stueck aus dem Vorrat gleich
// seiner Kennung dort sein, fuer ein Editions-Brett gleich dem Schluessel in EDITIONEN. tests/r32-ausruestung.test.mjs
// haelt fest, dass beide Mengen ueber alle Arten eindeutig sind; eine unbekannte produkt_id meldet ladeBesitz in der Konsole.
// Gelesen wird nur ueber die vorhandene Regel "Eigenen Besitz lesen" (supabase/werkstatt-schema.sql), kein neues SQL.
import { SUPABASE_URL, SUPABASE_KEY } from './konto-config.js';
import { sitzung, aktiveSitzung, userId } from './konto.js';
import { istErfinder, hatSonderstueck, ERFINDER } from './sonderstuecke.js';
import { LABOR_BRETTER, MOTIV_BRETTER, LABOR_FIGUREN } from './labor.js';
import { sprache } from './sprache.js';

export const ARTEN = Object.freeze(['brett', 'figuren', 'zugEffekt', 'siegEffekt']);
export const STANDARD = Object.freeze({ brett: 'nacht', figuren: 'cburnett', zugEffekt: 'aus', siegEffekt: 'aus' });
export const BESITZ_SCHLUESSEL = 'schach-arena:konto:kaufbesitz';

// Editionen (limitierte Bretter, Kauf ueber werkstatt-kasse); KATALOG in js/pakete/sammlung/shop.js ist dieselbe Liste
export const EDITIONEN = Object.freeze({
  'brett-mitternacht': Object.freeze({ art: 'brett', name: 'Mitternacht & Gold', hell: '#e8d9a8', dunkel: '#3b4a7a', rand: '#1E2540' }),
});

// VORRAT ANFANG (werkzeuge/ausruestung-vorrat.mjs schreibt diesen Block, nicht von Hand aendern)
const SHOP = [
  ['figuren', 'lampion', 'Lampion', 'Lantern', 'Episch', { ordner: 'assets/shop/figuren/lampion' }],
  ['figuren', 'sternwarte', 'Sternwarte', 'Observatory', 'Episch', { ordner: 'assets/shop/figuren/sternwarte' }],
  ['figuren', 'uhrwerk', 'Uhrwerk', 'Gearwork', 'Episch', { ordner: 'assets/shop/figuren/uhrwerk' }],
  ['figuren', 'kristall', 'Kristall', 'Crystal', 'Episch', { ordner: 'assets/shop/figuren/kristall' }],
  ['figuren', 'origami', 'Origami', 'Origami', 'Episch', { ordner: 'assets/shop/figuren/origami' }],
  ['figuren', 'rubinkrone', 'Rubinkrone', 'Ruby Crown', 'Exklusiv', { ordner: 'assets/shop/figuren/rubinkrone' }],
  ['figuren', 'goldelfenbein', 'Gold und Elfenbein', 'Gold and Ivory', 'Episch', { ordner: 'assets/pieces/goldelfenbein' }],
  ['brett', 'sandstein', 'Sandstein', 'Sandstone', 'Selten', { hell: '#F1E1C2', dunkel: '#C4935E', rand: '#6E4A2A', datei: 'assets/shop/bretter/sandstein.svg' }],
  ['brett', 'mitternacht', 'Nachtblau', 'Night Blue', 'Selten', { hell: '#C9CFE6', dunkel: '#4958A2', rand: '#12152B', datei: 'assets/shop/bretter/mitternacht.svg' }],
  ['brett', 'bluetenhain', 'Blütenhain', 'Blossom Grove', 'Selten', { hell: '#FBE8EC', dunkel: '#D98AA0', rand: '#6B2E3E', datei: 'assets/shop/bretter/bluetenhain.svg' }],
  ['brett', 'lagune', 'Lagune', 'Lagoon', 'Selten', { hell: '#E6F4EF', dunkel: '#3E9C9A', rand: '#154747', datei: 'assets/shop/bretter/lagune.svg' }],
  ['brett', 'nebelstein', 'Nebelstein', 'Mist Stone', 'Selten', { hell: '#D7DADF', dunkel: '#59606B', rand: '#23262B', datei: 'assets/shop/bretter/nebelstein.svg' }],
  ['brett', 'honigholz', 'Honigholz', 'Honeywood', 'Selten', { hell: '#F3DDB4', dunkel: '#C98A4B', rand: '#5A3418', datei: 'assets/shop/bretter/honigholz.svg' }],
  ['brett', 'kupfer', 'Kupfer', 'Copper', 'Selten', { hell: '#F2D3B8', dunkel: '#B4643A', rand: '#4A2412', datei: 'assets/shop/bretter/kupfer.svg' }],
  ['brett', 'aurora', 'Aurora', 'Aurora Veil', 'Episch', { hell: '#E8F1F7', dunkel: '#3A5D9B', rand: '#0D1626', datei: 'assets/shop/bretter/aurora.svg' }],
  ['brett', 'kronsaal', 'Kronsaal', 'Crown Hall', 'Exklusiv', { hell: '#F3E3B6', dunkel: '#AD2C41', rand: '#B8862B', datei: 'assets/shop/bretter/kronsaal.svg' }],
  ['zugEffekt', 'wellenring', 'Wellenring', 'Ripple Ring', 'Häufig', { datei: 'assets/shop/effekte/wellenring.svg' }],
  ['zugEffekt', 'funkenspur', 'Funkenspur', 'Spark Trail', 'Häufig', { datei: 'assets/shop/effekte/funkenspur.svg' }],
  ['zugEffekt', 'blattwirbel', 'Blattwirbel', 'Leaf Swirl', 'Häufig', { datei: 'assets/shop/effekte/blattwirbel.svg' }],
  ['zugEffekt', 'pixelstaub', 'Pixelstaub', 'Pixel Dust', 'Häufig', { datei: 'assets/shop/effekte/pixelstaub.svg' }],
  ['siegEffekt', 'konfetti', 'Konfetti', 'Confetti', 'Selten', { datei: 'assets/shop/effekte/konfetti.svg' }],
  ['siegEffekt', 'lichtsaeule', 'Lichtsäule', 'Light Pillar', 'Selten', { datei: 'assets/shop/effekte/lichtsaeule.svg' }],
  ['siegEffekt', 'sternschnuppe', 'Sternschnuppe', 'Shooting Star', 'Selten', { datei: 'assets/shop/effekte/sternschnuppe.svg' }],
  ['siegEffekt', 'kronenregen', 'Kronenregen', 'Crown Rain', 'Episch', { datei: 'assets/shop/effekte/kronenregen.svg' }],
  ['siegEffekt', 'goldkranz', 'Goldkranz', 'Golden Wreath', 'Exklusiv', { datei: 'assets/shop/effekte/goldkranz.svg' }],
];
// VORRAT ENDE

// Farben wie css/tokens.css (Feldfarben) und das Sammelbild (rand)
const FREIE_BRETTER = [['nacht', '#e4e8f6', '#7c87b6', '#2A3150'], ['gruen', '#eeeed2', '#769656', '#3E5A2A'], ['holz', '#f0d9b5', '#b58863', '#6E4420']];

const LISTE = (() => {
  const l = [];
  const neu = (o) => l.push(Object.freeze(o));
  for (const [id, hell, dunkel, rand] of FREIE_BRETTER) neu({ id, art: 'brett', herkunft: 'frei', hell, dunkel, rand });
  for (const b of [...LABOR_BRETTER, ...MOTIV_BRETTER]) neu({ id: b.id, art: 'brett', herkunft: 'labor', hell: b.hell, dunkel: b.dunkel, rand: b.rand, seltenheit: b.seltenheit });
  neu({ id: 'cburnett', art: 'figuren', herkunft: 'frei', ordner: 'assets/pieces' });
  neu({ id: 'blaupause', art: 'figuren', herkunft: 'sonder', ordner: 'assets/pieces/blaupause' });
  neu({ id: 'aus', art: 'zugEffekt', herkunft: 'frei' });
  neu({ id: 'aus', art: 'siegEffekt', herkunft: 'frei' });
  const shopIds = new Set(SHOP.map((s) => s[0] + ':' + s[1]));
  // Labor-Figuren, die nicht auch im Shop stehen (goldelfenbein ist beides: dann gilt der Shop, der Erfinder hat ihn ohnehin)
  for (const id of LABOR_FIGUREN) if (!shopIds.has('figuren:' + id)) neu({ id, art: 'figuren', herkunft: 'labor', ordner: 'assets/pieces/' + id });
  for (const [art, id, name, name_en, seltenheit, extra] of SHOP) neu({ id, art, herkunft: 'shop', name, name_en, seltenheit, ...extra });
  for (const [id, e] of Object.entries(EDITIONEN)) neu({ id, art: e.art, herkunft: 'edition', name: e.name, hell: e.hell, dunkel: e.dunkel, rand: e.rand });
  return Object.freeze(l);
})();

export const alleStuecke = () => LISTE;
export const stuecke = (art) => LISTE.filter((s) => s.art === art);
export function stueck(id, art) {
  if (typeof id !== 'string') return null;
  const treffer = LISTE.filter((s) => s.id === id && (!art || s.art === art));
  return treffer.length === 1 ? treffer[0] : null;
}

// Kauf-Besitz: Merker je Konto wie js/sonderstuecke.js (nicht im Spielstand, nicht in der Cloud-Sicherung)
const VERKAEUFLICH = new Set(LISTE.filter((s) => s.herkunft === 'shop' || s.herkunft === 'edition').map((s) => s.id));
let fetchFn = (...a) => fetch(...a);
export function setzeBesitzFetch(fn) { fetchFn = fn || ((...a) => fetch(...a)); }
function merker() {
  try {
    const m = JSON.parse(globalThis.localStorage.getItem(BESITZ_SCHLUESSEL));
    return m && typeof m.konto === 'string' && Array.isArray(m.ids) ? m : null;
  } catch (e) { return null; }
}
function eigenerMerker() {
  const s = sitzung();
  const uid = s ? userId(s) : null;
  const m = merker();
  return uid && m && m.konto === uid ? m : null;
}
export const besitzBekannt = () => !!eigenerMerker();
export function besitzt(id) {
  const m = eigenerMerker();
  return !!m && m.ids.includes(id);
}
// Quellen des Besitzes: jede liefert Stueck-Kennungen (oder null bei Fehler), ladeBesitz fuehrt sie zu EINER Menge zusammen.
// Heute nur die Kaeufe (public.besitz). Das Postfach (T-029, public.postfach_briefe) haengt sich mit besitzQuelle() an;
// die Tabelle besitz bleibt dabei, wie sie ist (abo-sql 28.11.2026).
// Form einer Quelle: { name, lies: async ({ sitzung, fetchFn, url, key }) => string[] | null }
const kaeufe = {
  name: 'besitz',
  async lies({ sitzung: s, fetchFn: f, url, key }) {
    const r = await f(`${url}/rest/v1/besitz?select=produkt_id,status`, {
      headers: { apikey: key, Authorization: `Bearer ${s.access_token}` } });
    if (!r.ok) return null;
    const zeilen = await r.json();
    return (Array.isArray(zeilen) ? zeilen : [])
      .filter((z) => z && z.status === 'aktiv' && typeof z.produkt_id === 'string').map((z) => z.produkt_id);
  },
};
const QUELLEN = [kaeufe];
export function besitzQuelle(quelle) {
  if (quelle && typeof quelle.lies === 'function' && !QUELLEN.some((q) => q.name === quelle.name)) QUELLEN.push(quelle);
}
let ladung = 0;
let geschrieben = 0;
export async function ladeBesitz() {
  if (!sitzung()) return null;
  // hat eine spaeter begonnene Ladung schon geschrieben, gilt die aeltere nicht mehr: sie naehme das Geschenk sonst wieder weg.
  // Faellt die spaetere aus, bleibt die aeltere gueltig.
  const nr = ++ladung;
  try {
    const s = await aktiveSitzung();
    const uid = userId(s);
    if (!uid) return null;
    // faellt eine Quelle aus, wird kein Merker geschrieben: sonst gaelte ein unvollstaendiger Besitz als bekannt
    const teile = await Promise.all(QUELLEN.map((q) => q.lies({ sitzung: s, fetchFn, url: SUPABASE_URL, key: SUPABASE_KEY })));
    if (teile.some((t) => !Array.isArray(t))) return null;
    const ids = [];
    for (const id of teile.flat()) {
      if (typeof id !== 'string') continue;
      if (!VERKAEUFLICH.has(id)) { console.warn('Besitz: unbekannte Kennung', id, '(supabase/ANLEITUNG.md Schritt 8)'); continue; }
      if (!ids.includes(id)) ids.push(id);
    }
    const jetzt = sitzung();
    if (!jetzt || userId(jetzt) !== uid || nr < geschrieben) return null;
    geschrieben = nr;
    const vorher = eigenerMerker();
    try { globalThis.localStorage.setItem(BESITZ_SCHLUESSEL, JSON.stringify({ konto: uid, ids })); } catch (e) { /* nur Komfort */ }
    // geaendert (neuer Kauf, abgeholtes Geschenk, erstattet): js/app.js wendet Brett und Figuren neu an und zeichnet neu
    // nur bei echter Aenderung: ohne Merker (erster Start, privates Fenster) zaehlt ein leerer Besitz nicht (Kaltreview 28.11.)
    const alt = vorher ? vorher.ids : [];
    if (alt.length !== ids.length || ids.some((id) => !alt.includes(id))) {
      try { globalThis.dispatchEvent?.(new CustomEvent('schach:besitz', { detail: { ids } })); } catch (e) { /* ohne Fenster */ }
    }
    return ids;
  } catch (e) { return null; }
}

export function frei(s) {
  if (!s) return false;
  if (s.herkunft === 'frei') return true;
  // der Erfinder hat alles frei (Flo 28.11.2026), auch sein Sonderstueck ohne eigene Zeile
  if (istErfinder()) return true;
  if (s.herkunft === 'sonder') return s.id === 'blaupause' && hatSonderstueck(ERFINDER.figuren);
  return (s.herkunft === 'shop' || s.herkunft === 'edition') && besitzt(s.id);
}
// Was die App anwendet: die gespeicherte Wahl, wenn sie frei ist, sonst der Standard. Die Einstellung selbst bleibt stehen,
// damit die Sammlung das Stueck als gesperrt zeigt und es nach Kauf oder Anmeldung sofort wieder gilt.
export function wahl(art, id) {
  const s = stueck(id, art);
  return s && frei(s) ? s.id : STANDARD[art];
}
// Der eigene Sieg-Effekt (js/sieg-effekt.js reicht ihn weiter): hier im Kern, damit die Partie js/sieg-effekt.js nur laedt,
// wenn wirklich einer laeuft. Ohne Wahl kein Abruf, also ohne Netz kurz nach dem Erstbesuch auch keiner, der scheitert.
export const eigenerSiegEffekt = (e) => (e && typeof e.siegEffekt === 'string' ? wahl('siegEffekt', e.siegEffekt) : 'aus');
// Name aus dem Vorrat bzw. der Edition in der Sprache der App; null fuer Stuecke, deren Namen das Woerterbuch fuehrt
export function vorratName(s) {
  if (!s || !s.name) return null;
  return (sprache() === 'en' && s.name_en) || s.name;
}
// Brettwahl im Kopf der Partie: die drei freien Bretter, dazu das getragene Shop- oder Editions-Brett (mit eigenem Namen).
// Labor-Bretter stehen wie bisher nicht im Kopf (ihre Namen fuehrt nur die Sammlung).
export function kopfBretter(aktuell) {
  const l = stuecke('brett').filter((s) => s.herkunft === 'frei');
  const a = stueck(aktuell, 'brett');
  return a && frei(a) && (a.herkunft === 'shop' || a.herkunft === 'edition') ? [...l, a] : l;
}
