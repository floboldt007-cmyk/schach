// R32 (T-018, Flo 28.11.2026): "Version NNN · Erfinder-Status: aktiv / fuer dieses Konto nicht gefunden" unten in den
// Einstellungen. Anlass: Flo sah seine Erfinder-Stuecke nicht. Ursache war ein Home-Bildschirm-Symbol der alten Adresse
// (github.io/schach): GitHub leitet sw.js auf crownmate.de um, der Browser lehnt ein umgeleitetes Service-Worker-Skript ab,
// das Geraet blieb auf Version 239 stehen. Die Zeile zeigt kuenftig beides auf einen Blick: welche Version laeuft und ob
// der Server fuer das angemeldete Konto den Erfinder-Titel kennt. Vertrag:
// - erfinderStatus(): null abgemeldet · 'offen' angemeldet, aber fuer DIESES Konto noch keine Server-Antwort gemerkt
//   (auch wenn der Merker einem anderen Konto gehoert) · 'fehlt' Antwort ohne erfinder-titel · 'aktiv' mit erfinder-titel.
// - Die Texte gibt es deutsch und englisch; die Zeile steht am Ende von "Info und Lizenzen" (ganz unten).
// - Pin: Altgeraete auf Version 239 zeigen den Umzugs-Hinweis nur, solange https://crownmate.de/manifest.webmanifest
//   den Namen "Crownmate" traegt (js/umzug.js neueAdresseBereit). Wer den Namen aendert, macht den Hinweis fuer alle
//   Altnutzer stumm.
// Reiner Node-Test mit nachgebautem localStorage.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lager = new Map();
globalThis.localStorage = {
  getItem: (k) => (lager.has(k) ? lager.get(k) : null), setItem: (k, v) => { lager.set(k, String(v)); },
  removeItem: (k) => { lager.delete(k); }, clear: () => lager.clear(), key: (i) => [...lager.keys()][i] ?? null,
  get length() { return lager.size; },
};
const so = await import('../js/sonderstuecke.js');
const { SITZUNG_SCHLUESSEL } = await import('../js/konto.js');
const { t, setzeSprache } = await import('../js/sprache.js');
await import('../js/sprachen/einstellungen.js');

let ok = 0, gesamt = 0;
function pruefe(name, gut, info = '') {
  gesamt++; if (gut) ok++;
  console.log(`${gut ? 'ok  ' : 'FEHLER'} ${name}${gut ? '' : ' ' + JSON.stringify(info)}`);
}
const UID = '22222222-2222-2222-2222-222222222222';
const anmelden = () => localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify({ access_token: 'x.y.z', user: { id: UID } }));
const merker = (ids, konto = UID) => localStorage.setItem(so.SONDER_SCHLUESSEL, JSON.stringify({ konto, ids }));
const status = () => (typeof so.erfinderStatus === 'function' ? so.erfinderStatus() : 'keine Funktion erfinderStatus');

pruefe('abgemeldet: kein Status', status() === null, status());
anmelden();
pruefe('angemeldet, noch keine Server-Antwort: offen', status() === 'offen', status());
merker([so.ERFINDER.titel], 'anderes-konto');
pruefe('Merker gehoert einem anderen Konto: offen, nie aktiv', status() === 'offen', status());
merker([]);
pruefe('Antwort ohne Stuecke: fehlt', status() === 'fehlt', status());
merker([so.ERFINDER.banner, so.ERFINDER.figuren]);
pruefe('Antwort ohne erfinder-titel: fehlt', status() === 'fehlt', status());
merker(Object.values(so.ERFINDER));
pruefe('Antwort mit allen vier Erfinder-Stuecken: aktiv', status() === 'aktiv', status());
localStorage.removeItem(SITZUNG_SCHLUESSEL);
pruefe('wieder abgemeldet: kein Status, auch mit Merker', status() === null, status());

for (const spr of ['de', 'en']) {
  try { setzeSprache(spr); } catch (e) { /* unten sichtbar */ }
  const text = t('einstellungen.info.erfinderAktiv');
  pruefe(`Text ${spr}: info.erfinderAktiv`, typeof text === 'string' && text !== 'einstellungen.info.erfinderAktiv' && text.length > 5, text);
}
setzeSprache('de');
pruefe('deutscher Wortlaut wie von Flo bestellt', t('einstellungen.info.erfinderAktiv') === 'Erfinder-Status: aktiv',
  t('einstellungen.info.erfinderAktiv'));

// Kaltreview 42 zu #311 (vor dem Live-Gang): der Erfinder-Teil erscheint NUR bei 'aktiv'. Ein normales Konto sah sonst
// "fuer dieses Konto nicht gefunden" (wirkt wie ein Fehler), ohne Netz blieb "wird geprueft" dauerhaft stehen.
// Gemessen am echten Text der Zeile (versionsZeile aus js/ui/einstellungen.js) und am echten ladeSonderstuecke.
{
  const ui = await import('../js/ui/einstellungen.js');
  const zeileVon = (v) => (typeof ui.versionsZeile === 'function' ? ui.versionsZeile(v, status()) : 'keine Funktion versionsZeile');
  const NUR = 'App-Version 400';
  const MIT = 'App-Version 400 · Erfinder-Status: aktiv';
  const anmeldenFrisch = () => localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify({
    access_token: 'x.y.z', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: UID } }));
  const antwort = (ids) => ({ ok: true, json: async () => ids.map((stueck_id) => ({ stueck_id })) });

  anmeldenFrisch(); localStorage.removeItem(so.SONDER_SCHLUESSEL);
  so.setzeSonderFetch(async () => antwort([]));
  await so.ladeSonderstuecke();
  pruefe('normales Konto (Antwort ohne Erfinder-Titel): nur die Version, kein Erfinder-Teil', zeileVon(400) === NUR, zeileVon(400));
  pruefe('normales Konto ohne Service Worker: Zeile leer (bleibt verborgen)', zeileVon(null) === '', zeileVon(null));

  localStorage.removeItem(so.SONDER_SCHLUESSEL);
  so.setzeSonderFetch(async () => { throw new TypeError('Failed to fetch'); });
  const ohneNetz = await so.ladeSonderstuecke();
  pruefe('ohne Netz, nichts gemerkt: Abfrage scheitert, kein Erfinder-Teil (kein "wird geprueft")',
    ohneNetz === null && zeileVon(400) === NUR, [ohneNetz, zeileVon(400)]);
  so.setzeSonderFetch(async () => ({ ok: false, status: 503, json: async () => [] }));
  await so.ladeSonderstuecke();
  pruefe('Server-Fehler 503: kein Erfinder-Teil', zeileVon(400) === NUR, zeileVon(400));

  merker([so.ERFINDER.titel]);
  so.setzeSonderFetch(async () => { throw new TypeError('Failed to fetch'); });
  await so.ladeSonderstuecke();
  pruefe('ohne Netz, Merker "aktiv" fuer dieses Konto bekannt: weiter aktiv', zeileVon(400) === MIT, zeileVon(400));

  localStorage.removeItem(so.SONDER_SCHLUESSEL);
  so.setzeSonderFetch(async () => antwort([so.ERFINDER.titel]));
  await so.ladeSonderstuecke();
  pruefe('Erfinder-Konto: "App-Version 400 · Erfinder-Status: aktiv"', zeileVon(400) === MIT, zeileVon(400));

  // langsame Antwort: vor der Antwort nur die Version, danach malt derselbe Aufruf "aktiv" nach
  localStorage.removeItem(so.SONDER_SCHLUESSEL);
  let los;
  so.setzeSonderFetch(() => new Promise((r) => { los = () => r(antwort([so.ERFINDER.titel])); }));
  const lauf = so.ladeSonderstuecke();
  await new Promise((r) => setTimeout(r, 20));
  const vorher = zeileVon(400);
  los(); await lauf;
  pruefe('langsame Antwort: erst nur die Version, nach der Antwort mit "aktiv"', vorher === NUR && zeileVon(400) === MIT, [vorher, zeileVon(400)]);

  so.setzeSonderFetch(null);
  localStorage.removeItem(SITZUNG_SCHLUESSEL); localStorage.removeItem(so.SONDER_SCHLUESSEL);
  pruefe('abgemeldet: nur die Version', zeileVon(400) === NUR, zeileVon(400));
}

// R32_EINSTELLUNGEN: anderen Stand der Datei pruefen (nur fuer die Rot-Probe gegen den alten Commit)
const ein = readFileSync(process.env.R32_EINSTELLUNGEN || path.join(WURZEL, 'js/ui/einstellungen.js'), 'utf8');
const lizenzEnde = ein.indexOf('</ul>', ein.indexOf('es-lizenzen'));
const zeile = ein.indexOf('es-version');
pruefe('Zeile steht ganz unten in "Info und Lizenzen" (nach der Lizenzliste)', zeile > lizenzEnde && lizenzEnde > 0, { zeile, lizenzEnde });

// Kaltreview #311: die Zeile liest den Status bei JEDEM Malen neu und malt nach der Server-Antwort noch einmal
// (sonst bliebe "wird geprueft" stehen, wenn die Antwort erst nach dem Oeffnen kommt)
const zv = ein.slice(ein.indexOf('function zeigeVersion'), ein.indexOf('function ordne'));
const maleKoerper = zv.slice(zv.indexOf('const male'), zv.indexOf('male();'));
pruefe('zeigeVersion: male() liest den Status selbst (nicht einmal vorher)', /\bstatus\(\)|statusText\(\)|erfinderStatus\(\)/.test(maleKoerper), maleKoerper.slice(0, 200));
pruefe('zeigeVersion: bei "offen" wird nach der Server-Antwort neu gemalt', /ladeSonderstuecke\(\)\.then\(male/.test(zv), 'kein ladeSonderstuecke().then(male');
// dasselbe als Verhalten: offen -> Antwort kommt -> derselbe Aufruf liefert jetzt aktiv
anmelden(); localStorage.removeItem(so.SONDER_SCHLUESSEL);
const vorAntwort = status();
merker([so.ERFINDER.titel]);
pruefe('Status vor der Antwort offen, nach der Antwort aktiv (neu gelesen)', vorAntwort === 'offen' && status() === 'aktiv', [vorAntwort, status()]);
localStorage.removeItem(SITZUNG_SCHLUESSEL); localStorage.removeItem(so.SONDER_SCHLUESSEL);

// Pin fuer die Altgeraete auf Version 239 (Umzugs-Hinweis)
const man = JSON.parse(readFileSync(path.join(WURZEL, 'manifest.webmanifest'), 'utf8'));
pruefe('Pin: manifest.webmanifest heisst "Crownmate" (sonst schweigt der Umzugs-Hinweis der Altgeraete)', man.name === 'Crownmate', man.name);
const umzug = readFileSync(path.join(WURZEL, 'js/umzug.js'), 'utf8');
pruefe('Pin: js/umzug.js prueft genau diesen Namen', umzug.includes("m.name === 'Crownmate'"), 'Vergleich fehlt');

console.log(`\n${ok}/${gesamt} ok`);
if (ok !== gesamt) process.exitCode = 1;
