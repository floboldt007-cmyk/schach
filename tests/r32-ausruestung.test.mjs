// R32 (T-019/T-020, Flo 28.11.2026): EINE Liste der ausruestbaren Stuecke (js/ausruestung.js) statt drei fester
// Brettlisten, mit Shop-Vorrat und Editionen. Vertrag:
// - stueck(id, art?) loest eine Kennung in ein Stueck auf; ohne art nur, wenn die Kennung ueber alle Arten eindeutig ist.
// - besitzt(id) prueft den Kauf-Besitz des angemeldeten Kontos (Merker aus rest/v1/besitz, nur status 'aktiv').
// - frei(stueck): Standard immer, Labor nur Erfinder, Shop und Edition Erfinder ODER Besitz.
// - Pin Schreibweg (Befund 28.11.): besitz.produkt_id ist die von Hand vergebene Kennung der Edition
//   (supabase/ANLEITUNG.md Schritt 8). Sie MUSS gleich der Kennung im Vorrat bzw. dem Editions-Schluessel sein. Darum:
//   Vorrat und Editionen sind ueber alle Arten eindeutig, jede Kennung aus auslage.json loest auf, eine unbekannte
//   produkt_id wird sichtbar verworfen. Vor dem Anlegen einer Edition laeuft dieser Test.
// - Unbekannte Kennungen fallen nicht mehr still durch die Einstellungen: EINSTELLUNG_WERTE kennt jede Kennung der Liste.
// - Keine eigenen Brettlisten mehr in partie.js, online.js und der Sammlung.
// Reiner Node-Test mit nachgebautem localStorage.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (p) => readFileSync(path.join(WURZEL, p), 'utf8');
const lager = new Map();
globalThis.localStorage = {
  getItem: (k) => (lager.has(k) ? lager.get(k) : null), setItem: (k, v) => { lager.set(k, String(v)); },
  removeItem: (k) => { lager.delete(k); }, clear: () => lager.clear(), key: (i) => [...lager.keys()][i] ?? null,
  get length() { return lager.size; },
};
let ok = 0, gesamt = 0;
function pruefe(name, gut, info = '') {
  gesamt++; if (gut) ok++;
  console.log(`${gut ? 'ok  ' : 'FEHLER'} ${name}${gut ? '' : ' ' + JSON.stringify(info)}`);
}
let a;
try { a = await import('../js/ausruestung.js'); } catch (e) { pruefe('js/ausruestung.js laedt', false, String(e)); console.log(`\n${ok}/${gesamt} ok`); process.exit(1); }
const so = await import('../js/sonderstuecke.js');
const { SITZUNG_SCHLUESSEL } = await import('../js/konto.js');
const { EINSTELLUNG_WERTE } = await import('../js/storage.js');
const { KATALOG } = await import('../js/pakete/sammlung/shop.js');

const UID = '33333333-3333-3333-3333-333333333333';
const anmelden = (uid = UID) => localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify({ access_token: 'x.y.z', user: { id: uid } }));
const erfinder = (an) => localStorage.setItem(so.SONDER_SCHLUESSEL, JSON.stringify({ konto: UID, ids: an ? [so.ERFINDER.titel] : [] }));

// 1. Liste gleich Vorrat
const vorrat = JSON.parse(lies('assets/shop/vorrat.json')).stuecke;
const ART = (v) => (v.art === 'effekt' ? (v.anlass === 'sieg' ? 'siegEffekt' : 'zugEffekt') : v.art);
for (const v of vorrat) {
  const s = a.stueck(v.id, ART(v));
  pruefe(`Vorrat ${v.id} (${ART(v)}) steht in der Liste`, !!s && s.art === ART(v) && (s.herkunft === 'shop'), s);
  if (s && v.hell) pruefe(`Vorrat ${v.id}: Farben wie vorrat.json`, s.hell === v.hell && s.dunkel === v.dunkel, [s.hell, s.dunkel]);
}
pruefe('Liste hat keine Vorrat-Stuecke, die vorrat.json nicht kennt',
  a.alleStuecke().filter((s) => s.herkunft === 'shop').every((s) => vorrat.some((v) => v.id === s.id)), '');
for (const art of a.ARTEN) pruefe(`Art ${art}: Standard "${a.STANDARD[art]}" steht vorn und ist frei`, a.stuecke(art)[0]?.id === a.STANDARD[art] && a.frei(a.stuecke(art)[0]), a.stuecke(art)[0]);

// 2. Editionen und Eindeutigkeit (Pin Schreibweg)
for (const id of Object.keys(KATALOG)) {
  const s = a.stueck(id);
  pruefe(`Edition ${id} loest ohne Art eindeutig auf`, !!s && s.herkunft === 'edition', s);
}
const verkaeuflich = a.alleStuecke().filter((s) => s.herkunft === 'shop' || s.herkunft === 'edition').map((s) => s.id);
pruefe('Vorrat und Editionen: jede Kennung genau einmal ueber alle Arten', new Set(verkaeuflich).size === verkaeuflich.length,
  verkaeuflich.filter((x, i) => verkaeuflich.indexOf(x) !== i));
pruefe('KATALOG und Vorrat teilen keine Kennung', !Object.keys(KATALOG).some((k) => vorrat.some((v) => v.id === k)), '');
const auslage = JSON.parse(lies('assets/shop/auslage.json'));
for (const p of auslage.plaetze.filter((x) => x.art === 'brett' || x.art === 'figur')) {
  pruefe(`auslage.json Platz ${p.art} ${p.id} loest auf`, !!a.stueck(p.id, p.art === 'figur' ? 'figuren' : 'brett'), p);
}
pruefe('mehrdeutige Kennung ohne Art: kein geratenes Stueck', a.stueck('holz') === null, a.stueck('holz'));
pruefe('mit Art eindeutig: holz als Brett', a.stueck('holz', 'brett')?.art === 'brett', a.stueck('holz', 'brett'));
pruefe('unbekannte Kennung: null', a.stueck('gibt-es-nicht') === null && a.stueck('nacht', 'figuren') === null, '');

// 3. frei() je Herkunft
anmelden(); erfinder(false);
const sand = a.stueck('sandstein', 'brett'), ed = a.stueck('brett-mitternacht'), lab = a.stueck('kuerbis', 'brett'), std = a.stueck('nacht', 'brett');
pruefe('ohne Erfinder, ohne Kauf: Standard frei, Labor/Shop/Edition gesperrt', a.frei(std) && !a.frei(lab) && !a.frei(sand) && !a.frei(ed), [a.frei(std), a.frei(lab), a.frei(sand), a.frei(ed)]);
pruefe('blaupause nur mit Sonderstueck', !a.frei(a.stueck('blaupause', 'figuren')), '');
erfinder(true);
pruefe('Erfinder: ALLES frei', a.alleStuecke().every((s) => a.frei(s)), a.alleStuecke().filter((s) => !a.frei(s)).map((s) => s.id));
erfinder(false);

// 4. Kauf-Besitz: Merker je Konto, nur aktiv, unbekannte produkt_id sichtbar verworfen
const warnungen = [];
const warnAlt = console.warn; console.warn = (...x) => warnungen.push(x.join(' '));
a.setzeBesitzFetch(async (url, opt) => {
  pruefe('Besitz: liest rest/v1/besitz mit produkt_id und status, mit eigenem Token', /\/rest\/v1\/besitz\?select=produkt_id,status/.test(url) && /Bearer x\.y\.z/.test(opt?.headers?.Authorization || ''), url);
  return { ok: true, json: async () => [{ produkt_id: 'sandstein', status: 'aktiv' }, { produkt_id: 'brett-mitternacht', status: 'erstattet' },
    { produkt_id: 'lampion', status: 'aktiv' }, { produkt_id: 'nicht-im-vorrat', status: 'aktiv' }] };
});
const ids = await a.ladeBesitz();
console.warn = warnAlt;
pruefe('Besitz: nur aktive und bekannte Kennungen', JSON.stringify(ids) === JSON.stringify(['sandstein', 'lampion']), ids);
pruefe('Besitz: unbekannte produkt_id sichtbar gemeldet', warnungen.some((w) => w.includes('nicht-im-vorrat')), warnungen);
pruefe('besitzt(): sandstein ja, brett-mitternacht (erstattet) nein', a.besitzt('sandstein') && !a.besitzt('brett-mitternacht'), '');
pruefe('frei(): gekauftes Shop-Brett frei, anderes Shop-Brett nicht', a.frei(sand) && !a.frei(a.stueck('lagune', 'brett')), '');
anmelden('44444444-4444-4444-4444-444444444444');
pruefe('Besitz gilt nur fuer das Konto, das ihn geladen hat', !a.besitzt('sandstein'), '');
localStorage.removeItem(SITZUNG_SCHLUESSEL);
pruefe('abgemeldet: kein Besitz', !a.besitzt('sandstein'), '');

// 4b. zweite Besitz-Quelle (Postfach T-029): Mengen werden zusammengefuehrt, Ausfall einer Quelle schreibt keinen Merker
anmelden(); erfinder(false);
a.setzeBesitzFetch(async () => ({ ok: true, json: async () => [{ produkt_id: 'sandstein', status: 'aktiv' }] }));
let postfach = ['lagune', 'sandstein'];
a.besitzQuelle({ name: 'test-postfach', lies: async ({ sitzung: s }) => (s?.access_token === 'x.y.z' ? postfach : null) });
a.besitzQuelle({ name: 'test-postfach', lies: async () => ['aurora'] });
const zwei = await a.ladeBesitz();
pruefe('zwei Quellen: eine Menge ohne Doppel', JSON.stringify(zwei) === JSON.stringify(['sandstein', 'lagune']), zwei);
pruefe('gleicher Quellen-Name wird nicht doppelt angehaengt', !zwei.includes('aurora'), zwei);
pruefe('besitzt(): Stueck aus der zweiten Quelle', a.besitzt('lagune'), '');
postfach = null;
localStorage.removeItem(a.BESITZ_SCHLUESSEL);
pruefe('faellt eine Quelle aus: null und kein Merker', (await a.ladeBesitz()) === null && !a.besitzBekannt(), '');
postfach = [];
// 4c. Ereignis 'schach:besitz' nur bei Aenderung (app.js wendet dann an); Abmelden vergisst den Merker (konto.js)
const ereignisse = [];
globalThis.dispatchEvent = (e) => { ereignisse.push(e.type); return true; };
await a.ladeBesitz();   // Merker wieder wie nach 4 (nur sandstein) fuer Teil 5
pruefe('Ereignis schach:besitz nach geaendertem Besitz', ereignisse.join() === 'schach:besitz', ereignisse);
await a.ladeBesitz();
pruefe('kein Ereignis, wenn sich nichts aendert', ereignisse.length === 1, ereignisse);
// Kaltreview 28.11.: ohne Merker (erster Start, privates Fenster) und ohne Besitz kein Ereignis, sonst zeichnete jeder Start neu
const fetchMitSand = async () => ({ ok: true, json: async () => [{ produkt_id: 'sandstein', status: 'aktiv' }] });
a.setzeBesitzFetch(async () => ({ ok: true, json: async () => [] }));
localStorage.removeItem(a.BESITZ_SCHLUESSEL);
await a.ladeBesitz();
pruefe('erster Lauf mit leerem Besitz: kein Ereignis', ereignisse.length === 1, ereignisse);
a.setzeBesitzFetch(fetchMitSand);
await a.ladeBesitz();   // wieder sandstein (Aenderung: Ereignis), fuer Teil 5
pruefe('danach Kauf: Ereignis', ereignisse.length === 2, ereignisse);
delete globalThis.dispatchEvent;
pruefe('konto.js vergisst beim Abmelden genau diesen Merker', lies('js/konto.js').includes(`removeItem('${a.BESITZ_SCHLUESSEL}')`), a.BESITZ_SCHLUESSEL);
pruefe('app.js laedt den Besitz je Start frisch (kein besitzBekannt-Riegel mehr)', !/besitzBekannt\(\)/.test(lies('js/app.js')) && /besitzFuer/.test(lies('js/app.js')), '');
localStorage.removeItem(SITZUNG_SCHLUESSEL);

// 5. wahl(): gespeicherte Wahl bleibt, gesperrt faellt auf Standard
anmelden(); erfinder(false);
pruefe('wahl: gekauftes Brett bleibt', a.wahl('brett', 'sandstein') === 'sandstein', a.wahl('brett', 'sandstein'));
pruefe('wahl: gesperrtes Brett faellt auf nacht', a.wahl('brett', 'lagune') === 'nacht', a.wahl('brett', 'lagune'));
pruefe('wahl: Sieg-Effekt ohne Besitz aus', a.wahl('siegEffekt', 'konfetti') === 'aus', a.wahl('siegEffekt', 'konfetti'));
erfinder(true);
pruefe('wahl: Erfinder bekommt Sieg-Effekt', a.wahl('siegEffekt', 'goldkranz') === 'goldkranz', '');
erfinder(false); localStorage.removeItem(SITZUNG_SCHLUESSEL);

// 6. Einstellungen kennen jede Kennung (kein stiller Rueckfall auf den Standard beim Laden)
for (const art of a.ARTEN) {
  const fehlt = a.stuecke(art).map((s) => s.id).filter((id) => !(EINSTELLUNG_WERTE[art] || []).includes(id));
  pruefe(`EINSTELLUNG_WERTE.${art} kennt jede Kennung der Liste`, fehlt.length === 0, fehlt);
}

// 7. keine eigenen Brettlisten mehr
for (const p of ['js/ui/partie.js', 'js/ui/online.js', 'js/pakete/sammlung/index.js']) {
  pruefe(`${p}: keine eigene Brettliste mit Farben`, !/const BRETTER = Object\.freeze\(\[\['nacht'/.test(lies(p)), '');
}
// 8. Figurensatz und Zug-Effekt fragen die Liste
pruefe('figurensatz.js fragt ausruestung.js', /from '\.\/ausruestung\.js'/.test(lies('js/figurensatz.js')), '');
pruefe('zug-effekt.js fragt ausruestung.js', /from '\.\/ausruestung\.js'/.test(lies('js/zug-effekt.js')), '');
// 8b. der Vorrat-Block in js/ausruestung.js ist genau die Ausgabe des Werkzeugs aus assets/shop/vorrat.json (nie abgetippt)
{
  const w = await import('../werkzeuge/ausruestung-vorrat.mjs');
  const js = lies('js/ausruestung.js');
  const a = js.indexOf(w.ANFANG), e = js.indexOf(w.ENDE);
  pruefe('Vorrat-Block gleich werkzeuge/ausruestung-vorrat.mjs (vorrat.json)', a >= 0 && e > a && js.slice(a + w.ANFANG.length, e) === w.vorratBlock(),
    a < 0 ? 'Marken fehlen' : 'abweichend: node werkzeuge/ausruestung-vorrat.mjs');
}
// 9. Anleitung: Regel fuer produkt_id und Pflicht-Lauf dieses Tests
const anl = lies('supabase/ANLEITUNG.md');
pruefe('ANLEITUNG.md nennt die Regel produkt_id = Vorrat-Kennung und diesen Test', /produkt_id/.test(anl) && anl.includes('tests/r32-ausruestung.test.mjs'), '');

console.log(`\n${ok}/${gesamt} ok`);
if (ok !== gesamt) process.exitCode = 1;
