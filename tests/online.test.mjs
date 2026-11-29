// Tests fuer js/online.js (Node, ohne Browser, mit gefaelschtem fetch): node tests/online.test.mjs
// Prueft jeden Aufruf mit Pfad, Methode, Kopfzeilen (apikey, Bearer) und Body, die Abfrage (Start, Pause bei
// verborgener Seite, Stopp, Fehler), die Fehlertexte, den Einladungslink und die Vertraege zu SQL und sw.js.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setzeKontoFetch, sitzung, SITZUNG_SCHLUESSEL, SICHTBAR_SCHLUESSEL } from '../js/konto.js';
import { SUPABASE_URL, SUPABASE_KEY, FUNKTION_REGION, mitRegion } from '../js/konto-config.js';
import { versatz as szVersatz, sicher as szSicher, vergiss as szVergiss } from '../js/serverzeit.js';
import {
  erstelleEinladung, tritteBei, ladePartie, sendeZug, gibAuf, bieteRemis, nimmRemisAn, meinePartien, beobachte, pruefeZeit, meldeStrittig,
  einladungsLink, codeAusLink, uebernimmEinladungsLink, gemerkteEinladung, vergissEinladung, meineFarbe, binAmZug,
  zuegeListe, normalisiereCode, setzeOnlineFetch, FEHLER_TEXTE, LINK_BASIS, EINLADUNG_SCHLUESSEL, ZUG_PFAD, edgeFunktion,
} from '../js/online.js';
import { KENNUNGEN as FUNCTION_KENNUNGEN } from '../supabase/functions/_gemeinsam/online-zug.js';

let ok = 0, gesamt = 0;
function pruefe(name, wert, extra = '') { gesamt++; if (wert) ok++; else console.error('FEHLER ' + name, extra); }
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const quelle = (p) => readFileSync(path.join(WURZEL, p), 'utf8');

const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Test' }, configurable: true });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const tokenFuer = (sub) => 'a.' + b64({ sub }) + '.x';
function anmelden({ sub = 'u1', expiresAt = 9999999999, token = tokenFuer(sub) } = {}) {
  localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify({ access_token: token, refresh_token: 'r', expires_at: expiresAt, user: { id: sub, email: 'a@b.de' } }));
}
const abmelden = () => localStorage.removeItem(SITZUNG_SCHLUESSEL);

const calls = []; const antworten = []; let fetchKaputt = null;
setzeOnlineFetch(async (url, opt = {}) => {
  calls.push({ url, methode: opt.method, headers: opt.headers || {}, body: opt.body, t: Date.now() });
  if (fetchKaputt) throw fetchKaputt;
  const x = antworten.shift() || { status: 200, body: [] };
  if (x.warte) await new Promise((r) => setTimeout(r, x.warte));
  return { ok: x.status < 400, status: x.status, async json() { if (x.body === undefined) throw new Error('leer'); return x.body; } };
});
const letzter = () => calls.at(-1);
const bodyVon = (c) => JSON.parse(c.body);
async function fehlerVon(fn) { try { await fn(); return null; } catch (e) { return e; } }
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FEN_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
const ID = '0b1f6a2e-8c3d-4e5f-9a7b-1c2d3e4f5a6b';
const partie = { id: ID, code: 'ABC234', weiss: 'u1', schwarz: null, erstellt_von: 'u1', status: 'offen', fen: START, zuege: '', am_zug: 'w',
  ergebnis: null, grund: null, remis_angebot: null, bedenkzeit_s: 300, inkrement_s: 2, uhr_weiss_ms: 300000, uhr_schwarz_ms: 300000,
  letzter_zug_am: null, erstellt_am: '2026-10-22T10:00:00.000000+00:00', aktualisiert_am: '2026-10-22T10:00:00.000000+00:00' };

// ---------- ohne Anmeldung ----------
{
  const e = await fehlerVon(() => erstelleEinladung({ farbe: 'w' }));
  pruefe('Ohne Anmeldung: freundlicher Fehler, keine Anfrage', e?.message === FEHLER_TEXTE.ONLINE_NICHT_ANGEMELDET && /anmelden/.test(e.message) && calls.length === 0);
  const f = await fehlerVon(() => meinePartien());
  pruefe('Ohne Anmeldung: auch meinePartien bricht sauber ab', f?.message === FEHLER_TEXTE.ONLINE_NICHT_ANGEMELDET && calls.length === 0);
}

// ---------- Einladung erstellen ----------
anmelden();
{
  antworten.push({ status: 200, body: partie });
  const p = await erstelleEinladung({ farbe: 'w', bedenkzeit: 300, inkrement: 2 });
  const c = letzter();
  pruefe('erstelleEinladung: POST auf rpc/online_erstelle', c.url === `${SUPABASE_URL}/rest/v1/rpc/online_erstelle` && c.methode === 'POST');
  pruefe('erstelleEinladung: apikey, Bearer und JSON-Kopf', c.headers.apikey === SUPABASE_KEY && c.headers.Authorization === `Bearer ${tokenFuer('u1')}` && c.headers['Content-Type'] === 'application/json');
  pruefe('erstelleEinladung: Body mit farbe, bedenkzeit_s, inkrement_s', JSON.stringify(bodyVon(c)) === JSON.stringify({ farbe: 'w', bedenkzeit_s: 300, inkrement_s: 2 }));
  pruefe('erstelleEinladung: liefert die Partie', p.id === ID && p.code === 'ABC234');
  antworten.push({ status: 200, body: [partie] });
  const p2 = await erstelleEinladung();
  pruefe('erstelleEinladung: Standard ist Zufall ohne Uhr, Liste vom Server wird zum Objekt', JSON.stringify(bodyVon(letzter())) === JSON.stringify({ farbe: 'zufall', bedenkzeit_s: null, inkrement_s: null }) && p2.id === ID);
  antworten.push({ status: 200, body: partie });
  await erstelleEinladung({ farbe: 'b', bedenkzeit: 60 });
  pruefe('erstelleEinladung: Bedenkzeit ohne Zuschlag ergibt Zuschlag 0', JSON.stringify(bodyVon(letzter())) === JSON.stringify({ farbe: 'b', bedenkzeit_s: 60, inkrement_s: 0 }));
  const n = calls.length;
  const e1 = await fehlerVon(() => erstelleEinladung({ farbe: 'x' }));
  const e2 = await fehlerVon(() => erstelleEinladung({ farbe: 'w', bedenkzeit: 0 }));
  const e3 = await fehlerVon(() => erstelleEinladung({ farbe: 'w', bedenkzeit: 300, inkrement: 601 }));
  const e4 = await fehlerVon(() => erstelleEinladung({ farbe: 'w', bedenkzeit: 10801 }));
  pruefe('erstelleEinladung: falsche Farbe oder Zeiten werden vor der Anfrage abgefangen', e1?.message === FEHLER_TEXTE.ONLINE_FARBE && e2?.message === FEHLER_TEXTE.ONLINE_BEDENKZEIT && e3?.message === FEHLER_TEXTE.ONLINE_BEDENKZEIT && e4?.message === FEHLER_TEXTE.ONLINE_BEDENKZEIT && calls.length === n);
  antworten.push({ status: 200, body: null });
  const e5 = await fehlerVon(() => erstelleEinladung({ farbe: 'w' }));
  pruefe('erstelleEinladung: leere Antwort ist ein lesbarer Fehler', /keine Partie/.test(e5?.message || ''));
}

// ---------- beitreten ----------
// R19 Kaltreview F1: online_tritt_bei gibt fuer "schon am Brett" die alte Zeile ohne Schreibung zurueck
// (supabase/online-schema.sql); ihr aktualisiert_am ist keine frische Probe der Serveruhr
{
  szVergiss();
  antworten.push({ status: 200, body: { ...partie, status: 'laeuft', schwarz: 'u2', aktualisiert_am: new Date(Date.now() - 540000).toISOString() } });
  await tritteBei('ABC234');
  pruefe('tritteBei: alte Zeile (schon am Brett) ist keine frische Probe, kein Versatz', szVersatz() === 0 && !szSicher(), szVersatz());
  szVergiss();
}
{
  antworten.push({ status: 200, body: { ...partie, status: 'laeuft', schwarz: 'u2' } });
  const p = await tritteBei(' ab-c2 34 ');
  pruefe('tritteBei: Code wird gross und ohne Fuellzeichen gesendet', letzter().url.endsWith('/rest/v1/rpc/online_tritt_bei') && bodyVon(letzter()).code === 'ABC234' && p.status === 'laeuft');
  const n = calls.length;
  const e1 = await fehlerVon(() => tritteBei('ABC'));
  const e2 = await fehlerVon(() => tritteBei('ABC0I1'));
  pruefe('tritteBei: ungueltiger Code wird vor der Anfrage abgefangen, Text wie vereinbart', e1?.message === 'Dieser Code ist ungültig oder die Partie ist schon voll.' && e2?.message === e1.message && calls.length === n);
  antworten.push({ status: 400, body: { code: 'P0001', message: 'ONLINE_CODE_UNGUELTIG' } });
  const e3 = await fehlerVon(() => tritteBei('ZZZZZZ'));
  pruefe('tritteBei: Serverkennung wird uebersetzt, Kennung bleibt am Fehler', e3?.message === FEHLER_TEXTE.ONLINE_CODE_UNGUELTIG && e3.kennung === 'ONLINE_CODE_UNGUELTIG' && e3.status === 400);
  antworten.push({ status: 400, body: { code: 'P0001', message: 'ONLINE_EIGENE_PARTIE' } });
  const e4 = await fehlerVon(() => tritteBei('ABC234'));
  pruefe('tritteBei: eigene Einladung freundlich', /eigene Einladung/.test(e4?.message || ''));
  // Anti-Cheat Etappe 0: online_tritt_bei antwortet mit jsonb. Ein falscher Code ist ein gezaehlter Fehlversuch und
  // kommt deshalb mit Status 200 als { fehler } (ein raise rollte den Zaehler zurueck).
  antworten.push({ status: 200, body: { fehler: 'ONLINE_CODE_UNGUELTIG' } });
  const j1 = await fehlerVon(() => tritteBei('ZZZZZZ'));
  pruefe('tritteBei: neue Antwortform { fehler } wird zum Satz, Kennung und Status bleiben am Fehler',
    j1?.message === FEHLER_TEXTE.ONLINE_CODE_UNGUELTIG && j1.kennung === 'ONLINE_CODE_UNGUELTIG' && j1.status === 200 && j1.detail === 'ONLINE_CODE_UNGUELTIG');
  antworten.push({ status: 200, body: { fehler: 'ONLINE_CODE_ABGELAUFEN' } });
  const j2 = await fehlerVon(() => tritteBei('ABC234'));
  pruefe('tritteBei: { fehler: ONLINE_CODE_ABGELAUFEN } nennt die 24 Stunden', j2?.message === FEHLER_TEXTE.ONLINE_CODE_ABGELAUFEN && /24 Stunden/.test(j2.message) && j2.kennung === 'ONLINE_CODE_ABGELAUFEN');
  antworten.push({ status: 200, body: { fehler: 'ONLINE_GANZ_NEU' } });
  const j3 = await fehlerVon(() => tritteBei('ABC234'));
  pruefe('tritteBei: unbekannte Kennung in { fehler } zeigt einen ganzen Satz, nie die Kennung', j3?.message === 'Das hat nicht geklappt. Bitte erneut versuchen.'
    && !/ONLINE_/.test(j3.message) && j3.kennung === undefined && j3.detail === 'ONLINE_GANZ_NEU');
  for (const kniff of ['constructor', 'toString', '__proto__']) {
    antworten.push({ status: 200, body: { fehler: kniff } });
    const jx = await fehlerVon(() => tritteBei('ABC234'));
    pruefe(`tritteBei: { fehler: '${kniff}' } ist eine unbekannte Kennung`, typeof jx?.message === 'string' && jx.message === 'Das hat nicht geklappt. Bitte erneut versuchen.' && jx.kennung === undefined);
  }
  antworten.push({ status: 200, body: { ...partie, status: 'laeuft', schwarz: 'u2', code: 'DEF567' } });
  const j4 = await tritteBei('DEF567');
  pruefe('tritteBei: neue Antwortform bei Erfolg ist die Zeile (wie bisher)', j4.id === ID && j4.status === 'laeuft' && j4.schwarz === 'u2');
  antworten.push({ status: 400, body: { code: 'P0001', message: 'ONLINE_ZU_VIELE_VERSUCHE' } });
  const j5 = await fehlerVon(() => tritteBei('ABC234'));
  pruefe('tritteBei: zu viele Fehlversuche freundlich (morgen wieder)', j5?.message === FEHLER_TEXTE.ONLINE_ZU_VIELE_VERSUCHE && /morgen/.test(j5.message) && j5.kennung === 'ONLINE_ZU_VIELE_VERSUCHE');
  antworten.push({ status: 400, body: { code: 'P0001', message: 'ONLINE_ZU_VIELE_EINLADUNGEN' } });
  const j6 = await fehlerVon(() => erstelleEinladung({ farbe: 'w' }));
  pruefe('erstelleEinladung: Bremse freundlich, nennt 5 offene und 50 neue in 24 Stunden', j6?.message === FEHLER_TEXTE.ONLINE_ZU_VIELE_EINLADUNGEN
    && /5 offene/.test(j6.message) && /50 neue/.test(j6.message) && /24 Stunden/.test(j6.message) && j6.kennung === 'ONLINE_ZU_VIELE_EINLADUNGEN');
}

// ---------- Partie laden ----------
{
  antworten.push({ status: 200, body: [partie] });
  const p = await ladePartie(ID);
  const c = letzter();
  pruefe('ladePartie: GET auf die Zeile mit select=*, ohne Body', c.url === `${SUPABASE_URL}/rest/v1/partien_online?id=eq.${ID}&select=*` && c.methode === 'GET' && c.body === undefined && !('Content-Type' in c.headers) && c.headers.Authorization.startsWith('Bearer '));
  pruefe('ladePartie: liefert die Zeile', p.id === ID);
  antworten.push({ status: 200, body: [] });
  const e = await fehlerVon(() => ladePartie(ID));
  pruefe('ladePartie: leere Liste (fremd oder unbekannt) ist ein lesbarer Fehler', e?.message === FEHLER_TEXTE.ONLINE_PARTIE_UNBEKANNT);
}

// ---------- Zug senden (Anti-Cheat Etappe 1a: Edge Function online-zug, nur Partie und Zug) ----------
{
  antworten.push({ status: 200, body: { ...partie, zuege: 'e2e4', am_zug: 'b', fen: FEN_E4 } });
  const p = await sendeZug(ID, { uci: 'e2e4' });
  const c = letzter();
  pruefe('sendeZug: POST an die Edge Function online-zug, nicht mehr an rpc/online_zug', ZUG_PFAD === '/functions/v1/online-zug'
    && c.url === `${SUPABASE_URL}/functions/v1/online-zug?forceFunctionRegion=eu-central-1` && c.methode === 'POST');
  pruefe('sendeZug: apikey, Bearer und JSON-Kopf wie bei den Datenbank-Aufrufen', c.headers.apikey === SUPABASE_KEY && c.headers.Authorization === `Bearer ${tokenFuer('u1')}`
    && c.headers['Content-Type'] === 'application/json');
  pruefe('sendeZug: Body ist genau { partie, zug }, die Antwort ist die Partie', JSON.stringify(bodyVon(c)) === JSON.stringify({ partie: ID, zug: 'e2e4' }) && p.zuege === 'e2e4');
}

// ---------- Region der Edge Functions: jeder Aufruf fest auf Frankfurt (Datenschutzerklaerung) ----------
{
  pruefe('Region: eu-central-1 als Query-Parameter forceFunctionRegion (wie supabase-js)', FUNKTION_REGION === 'eu-central-1'
    && mitRegion('/functions/v1/x') === '/functions/v1/x?forceFunctionRegion=eu-central-1');
  antworten.push({ status: 200, body: { richtig: true } });
  await edgeFunktion('/functions/v1/raetsel-duell', { duell: ID, zug: 'e2e4' });
  pruefe('edgeFunktion (Raetsel-Duell): Region gesetzt', letzter().url === `${SUPABASE_URL}/functions/v1/raetsel-duell?forceFunctionRegion=eu-central-1`);
  // Jeder Aufruf einer Function in js/ laeuft ueber mitRegion: jede Zeile mit fetch/anfrage auf einen Function-Pfad
  // (Konstante *_PFAD oder ein Literal /functions/v1/) muss mitRegion enthalten; edgeFunktion setzt sie selbst.
  const dateien = [];
  const sammle = (d) => { for (const e of readdirSync(path.join(WURZEL, d), { withFileTypes: true })) {
    const p = d + '/' + e.name;
    if (e.isDirectory()) sammle(p); else if (p.endsWith('.js')) dateien.push(p);
  } };
  sammle('js');
  const ohne = [];
  let aufrufe = 0;
  for (const d of dateien) {
    const text = quelle(d);
    const pfade = [...text.matchAll(/export const (\w+) = '\/functions\/v1\/[a-z-]+'/g)].map((x) => x[1]);
    for (const zeile of text.split('\n')) {
      const ruft = /\b(fetchFn|fetch|anfrage)\(/.test(zeile)
        && (pfade.some((k) => zeile.includes(k)) || zeile.includes("'/functions/v1/") || zeile.includes('`/functions/v1/'));
      if (ruft) { aufrufe++; if (!zeile.includes('mitRegion(')) ohne.push(d + ': ' + zeile.trim()); }
    }
  }
  pruefe('Quelltext: jeder direkte Function-Aufruf in js/ setzt die Region (online-zug, coach)', aufrufe >= 2 && ohne.length === 0, ohne);
  pruefe('Quelltext: edgeFunktion setzt die Region fuer alle ihre Aufrufer (raetsel-duell)', /return anfrage\(mitRegion\(pfad\)/.test(quelle('js/online.js')));
  pruefe('Quelltext: kein Header x-region (braeuchte neue CORS-Freigabe der Functions)', dateien.every((d) => !/['"`]x-region['"`]/i.test(quelle(d))));
}
{
  // Ein alter Aufrufer mit Stellung, Seite, Ergebnis und Grund: Diese Felder gehen nie mehr an den Server
  antworten.push({ status: 200, body: { ...partie, status: 'beendet', ergebnis: '0-1', grund: 'matt' } });
  await sendeZug(ID, { uci: 'd8h4', fenDanach: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', amZugDanach: 'w', ergebnis: '0-1', grund: 'matt' });
  pruefe('sendeZug: Stellung, Seite am Zug, Ergebnis und Grund werden nie mitgeschickt (rechnet der Server)', JSON.stringify(bodyVon(letzter())) === JSON.stringify({ partie: ID, zug: 'd8h4' }));
  antworten.push({ status: 200, body: { ...partie, zuege: 'e7e8q' } });
  await sendeZug(ID, { uci: 'e7e8q' });
  pruefe('sendeZug: Umwandlung mit Buchstaben', bodyVon(letzter()).zug === 'e7e8q');
  const n = calls.length;
  const formen = [];
  for (const uci of ['e2e9', 'e2e4 e7e5', 'E2E4', 'e7e8k', '', undefined]) formen.push(await fehlerVon(() => sendeZug(ID, { uci })));
  formen.push(await fehlerVon(() => sendeZug(ID)));
  pruefe('sendeZug: die Zugform wird vor der Anfrage geprueft (Pruefung im Browser bleibt)', formen.every((e) => e?.message === FEHLER_TEXTE.ONLINE_ZUG_FORM) && calls.length === n);
  // Fehler der Edge Function kommen als { fehler, text } mit HTTP-Status und werden zu Saetzen der App
  const faelle = [[422, 'ONLINE_ZUG_ILLEGAL', /nicht erlaubt/], [409, 'ONLINE_STAND_VERALTET', /aktuelle Stand wird geladen/],
    [409, 'ONLINE_PARTIE_DEFEKT', /als strittig melden/], [409, 'ONLINE_NICHT_DEIN_ZUG', /^Du bist nicht am Zug\.$/],
    [409, 'ONLINE_PARTIE_BEENDET', /schon beendet/], [409, 'ONLINE_PARTIE_NICHT_GESTARTET', /noch nicht begonnen/],
    [404, 'ONLINE_PARTIE_UNBEKANNT', /nicht gefunden/], [400, 'ONLINE_ZUG_FORM', /ungültiges Format/], [400, 'ONLINE_ANFRAGE', /ungültiges Format/],
    [413, 'ONLINE_ANFRAGE', /ungültiges Format/], [405, 'ONLINE_METHODE', /nur Züge/],
    [503, 'ONLINE_NICHT_EINGERICHTET', /Zugprüfung ist auf dem Server noch nicht eingerichtet/], [503, 'ONLINE_SERVER', /gerade nicht prüfen/]];
  const falsch = [];
  for (const [status, kennung, muster] of faelle) {
    antworten.push({ status, body: { fehler: kennung, text: 'Rueckfall der Function' } });
    const e = await fehlerVon(() => sendeZug(ID, { uci: 'e2e4' }));
    if (!(e?.message === FEHLER_TEXTE[kennung] && muster.test(e.message) && e.kennung === kennung && e.status === status && e.detail === kennung)) falsch.push(kennung);
  }
  pruefe(`sendeZug: ${faelle.length} Antworten der Function werden zu ruhigen Saetzen, Kennung und Status bleiben am Fehler`, falsch.length === 0, falsch);
  pruefe('jede Kennung der Edge Function hat einen Satz in FEHLER_TEXTE', FUNCTION_KENNUNGEN.length >= 13
    && FUNCTION_KENNUNGEN.every((k) => typeof FEHLER_TEXTE[k] === 'string' && FEHLER_TEXTE[k].length > 10), FUNCTION_KENNUNGEN.filter((k) => !FEHLER_TEXTE[k]));
  antworten.push({ status: 401, body: { fehler: 'ONLINE_NICHT_ANGEMELDET', text: 'Rueckfall' } });
  const a = await fehlerVon(() => sendeZug(ID, { uci: 'e2e4' }));
  antworten.push({ status: 401, body: { code: 401, message: 'Invalid JWT' } });
  const g = await fehlerVon(() => sendeZug(ID, { uci: 'e2e4' }));
  pruefe('sendeZug: 401 der Function oder des Gateways heisst "Anmeldung abgelaufen" (mit lokaler Sitzung)', a?.message === 'Die Anmeldung ist abgelaufen. Bitte neu anmelden.'
    && a.kennung === 'ONLINE_NICHT_ANGEMELDET' && a.status === 401 && g?.message === a.message && g.kennung === undefined);
  antworten.push({ status: 404, body: { code: 'NOT_FOUND', message: 'Requested function was not found' } });
  const nf = await fehlerVon(() => sendeZug(ID, { uci: 'e2e4' }));
  pruefe('sendeZug: Function noch nicht hochgeladen (404 des Gateways): "noch nicht eingerichtet", kein englischer Rohtext', nf?.message === 'Der Online-Teil ist auf dem Server noch nicht eingerichtet.'
    && nf.kennung === undefined && nf.detail === 'Requested function was not found');
  const unbekannt = [];
  for (const kennung of ['ONLINE_GANZ_NEU', 'constructor', 'toString', '__proto__']) {
    antworten.push({ status: 409, body: { fehler: kennung } });
    const e = await fehlerVon(() => sendeZug(ID, { uci: 'e2e4' }));
    if (!(typeof e?.message === 'string' && e.message === 'Der Server hat die Anfrage abgelehnt (409).' && e.kennung === undefined)) unbekannt.push(kennung);
  }
  pruefe('sendeZug: unbekannte Kennung (auch constructor, toString) zeigt einen ganzen Satz, nie die Kennung', unbekannt.length === 0, unbekannt);
  fetchKaputt = new Error('Netz weg');
  const off = await fehlerVon(() => sendeZug(ID, { uci: 'e2e4' }));
  fetchKaputt = null;
  pruefe('sendeZug: ohne Netz der Offline-Satz', off?.message === 'Keine Verbindung. Die Partie bleibt auf dem Server gespeichert, versuch es gleich noch einmal.');
  abmelden();
  const n2 = calls.length;
  const ab = await fehlerVon(() => sendeZug(ID, { uci: 'e2e4' }));
  anmelden();
  pruefe('sendeZug: ohne Anmeldung keine Anfrage', ab?.message === FEHLER_TEXTE.ONLINE_NICHT_ANGEMELDET && calls.length === n2);
}

// ---------- aufgeben, Remis, meine Partien ----------
{
  antworten.push({ status: 200, body: { ...partie, status: 'beendet', grund: 'aufgabe' } });
  const p = await gibAuf(ID);
  pruefe('gibAuf: rpc/online_gib_auf mit { partie }', letzter().url.endsWith('/rest/v1/rpc/online_gib_auf') && JSON.stringify(bodyVon(letzter())) === JSON.stringify({ partie: ID }) && p.grund === 'aufgabe');
  antworten.push({ status: 200, body: { ...partie, remis_angebot: 'w' } });
  const r = await bieteRemis(ID);
  pruefe('bieteRemis: rpc/online_biete_remis mit { partie }', letzter().url.endsWith('/rest/v1/rpc/online_biete_remis') && JSON.stringify(bodyVon(letzter())) === JSON.stringify({ partie: ID }) && r.remis_angebot === 'w');
  antworten.push({ status: 200, body: { ...partie, status: 'beendet', ergebnis: '1/2-1/2' } });
  const a = await nimmRemisAn(ID);
  pruefe('nimmRemisAn: rpc/online_nimm_remis_an mit { partie }', letzter().url.endsWith('/rest/v1/rpc/online_nimm_remis_an') && JSON.stringify(bodyVon(letzter())) === JSON.stringify({ partie: ID }) && a.ergebnis === '1/2-1/2');
  antworten.push({ status: 200, body: { ...partie, status: 'beendet', ergebnis: '1-0', grund: 'zeit' } });
  const z = await pruefeZeit(ID);
  pruefe('pruefeZeit: rpc/online_pruefe_zeit mit { partie }, liefert die Partie', letzter().url.endsWith('/rest/v1/rpc/online_pruefe_zeit') && letzter().methode === 'POST' && JSON.stringify(bodyVon(letzter())) === JSON.stringify({ partie: ID }) && z.grund === 'zeit');
  antworten.push({ status: 400, body: { code: 'P0001', message: 'ONLINE_CODE_ABGELAUFEN' } });
  const ea = await fehlerVon(() => tritteBei('ABC234'));
  pruefe('tritteBei: abgelaufene Einladung freundlich (24 Stunden)', ea?.message === FEHLER_TEXTE.ONLINE_CODE_ABGELAUFEN && /24 Stunden/.test(ea.message) && ea.kennung === 'ONLINE_CODE_ABGELAUFEN');
  antworten.push({ status: 200, body: { ...partie, status: 'beendet', ergebnis: null, grund: 'strittig' } });
  const st = await meldeStrittig(ID);
  pruefe('meldeStrittig: POST rpc/online_strittig mit { partie }, liefert die beendete Partie ohne Ergebnis', letzter().url.endsWith('/rest/v1/rpc/online_strittig')
    && letzter().methode === 'POST' && JSON.stringify(bodyVon(letzter())) === JSON.stringify({ partie: ID }) && st.grund === 'strittig' && st.ergebnis === null);
  antworten.push({ status: 400, body: { code: 'P0001', message: 'ONLINE_KEIN_REMISANGEBOT' } });
  const e = await fehlerVon(() => nimmRemisAn(ID));
  pruefe('nimmRemisAn: ohne Angebot freundlich', e?.message === FEHLER_TEXTE.ONLINE_KEIN_REMISANGEBOT);
  antworten.push({ status: 200, body: [partie, { ...partie, id: 'zwei' }] });
  const liste = await meinePartien();
  pruefe('meinePartien: POST auf rpc/online_meine mit leerem Objekt, liefert die Liste', letzter().url.endsWith('/rest/v1/rpc/online_meine') && letzter().methode === 'POST' && letzter().body === '{}' && liste.length === 2 && liste[1].id === 'zwei');
  antworten.push({ status: 200, body: null });
  pruefe('meinePartien: keine Liste vom Server ergibt eine leere Liste', (await meinePartien()).length === 0);
  antworten.push({ status: 200, body: [partie] }, { status: 200, body: [{ ...partie, id: 'fertig', status: 'beendet', aktualisiert_am: '2026-10-23T12:00:00Z' }] });
  const mitArchiv = await meinePartien({ beendete: true });
  pruefe('meinePartien mit Archiv: authentifizierter Lesezugriff auf beendete Partien, neueste zuerst',
    letzter().url.endsWith('/rest/v1/partien_online?status=eq.beendet&select=*&order=aktualisiert_am.desc&limit=100')
    && letzter().methode === 'GET' && letzter().headers.Authorization.startsWith('Bearer ')
    && mitArchiv.length === 2 && mitArchiv[0].id === 'fertig' && mitArchiv[1].id === ID);
}

// ---------- Sitzung erneuern, offline, Serverfehler ----------
{
  anmelden({ expiresAt: 1 });
  const kontoCalls = [];
  setzeKontoFetch(async (url, opt) => { kontoCalls.push({ url, ...opt }); return { ok: true, status: 200, async json() { return { access_token: tokenFuer('u1').replace(/^a\./, 'neu.'), refresh_token: 'r2', expires_at: 9999999999, user: { id: 'u1', email: 'a@b.de' } }; } }; });
  antworten.push({ status: 200, body: [partie] });
  await ladePartie(ID);
  pruefe('Abgelaufene Sitzung: erst erneuern (konto.js), dann mit dem neuen Token anfragen', kontoCalls.length === 1 && kontoCalls[0].url.includes('grant_type=refresh_token') && letzter().headers.Authorization === `Bearer ${tokenFuer('u1').replace(/^a\./, 'neu.')}` && sitzung().refresh_token === 'r2');
  setzeKontoFetch(null);
  fetchKaputt = new Error('offline');
  const e1 = await fehlerVon(() => ladePartie(ID));
  pruefe('Offline: freundlicher Fehler, kein Absturz', /Keine Verbindung/.test(e1?.message || ''));
  fetchKaputt = null;
  antworten.push({ status: 401, body: { message: 'JWT expired' } });
  const e2 = await fehlerVon(() => meinePartien());
  antworten.push({ status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.online_meine' } });
  const e3 = await fehlerVon(() => meinePartien());
  antworten.push({ status: 500, body: undefined });
  const e4 = await fehlerVon(() => meinePartien());
  antworten.push({ status: 409, body: { code: '23505', message: 'duplicate key' } });
  const e5 = await fehlerVon(() => meinePartien());
  antworten.push({ status: 400, body: { code: '23514', message: 'new row for relation "partien_online" violates check constraint "partien_online_zuege_groesse"' } });
  const e6 = await fehlerVon(() => meinePartien());
  antworten.push({ status: 403, body: { code: '42501', message: 'permission denied for table partien_online' } });
  const e7 = await fehlerVon(() => meinePartien());
  pruefe('Serverfehler: 401 abgelaufen, 404 nicht eingerichtet, 500 mit Status und "noch einmal", sonst deutscher Satz mit Originaltext in detail',
    /neu anmelden/.test(e2?.message || '') && /noch nicht eingerichtet/.test(e3?.message || '') && /\(500\)/.test(e4?.message || '') && /noch einmal/.test(e4?.message || '')
    && e5?.message === 'Das gibt es auf dem Server schon.' && e5.detail === 'duplicate key' && e5.code === '23505' && e5.status === 409
    && /abgelehnt/.test(e6?.message || '') && /check constraint/.test(e6?.detail || '') && /Berechtigung/.test(e7?.message || '') && e7.status === 403);
  pruefe('Serverfehler: nie roher englischer Text in der Meldung', [e2, e3, e4, e5, e6, e7].every((x) => x && !/duplicate|violates|constraint|permission|denied|Could not find|JWT/i.test(x.message)), [e2, e3, e4, e5, e6, e7].map((x) => x?.message).join(' | '));
}

// ---------- beobachte (Abfrage) ----------
{
  const hoerer = {};
  globalThis.document = { hidden: false, addEventListener(n, f) { (hoerer[n] ||= []).push(f); }, removeEventListener(n, f) { hoerer[n] = (hoerer[n] || []).filter((x) => x !== f); } };
  const sichtbarkeit = () => (hoerer.visibilitychange || []).forEach((f) => f());
  const aenderungen = []; const fehler = [];
  const n0 = calls.length;
  antworten.push({ status: 200, body: [partie] });
  const b = beobachte(ID, { alle: 10, beiAenderung: (p) => aenderungen.push(p), beiFehler: (e) => fehler.push(e.message) });
  await warte(5);
  pruefe('beobachte: erste Abfrage sofort, ohne Zeitfilter, mit Bearer', calls.length === n0 + 1 && letzter().url === `${SUPABASE_URL}/rest/v1/partien_online?id=eq.${ID}&select=*` && letzter().methode === 'GET' && letzter().headers.Authorization.startsWith('Bearer '));
  pruefe('beobachte: beiAenderung mit der Partie, Stand gemerkt', aenderungen.length === 1 && aenderungen[0].id === ID && b.stand() === partie.aktualisiert_am && b.laeuft());
  await warte(45);
  pruefe('beobachte: weitere Abfragen nur nach Neuerem (aktualisiert_am=gt.), keine Meldung ohne Aenderung', calls.length >= n0 + 3 && letzter().url === `${SUPABASE_URL}/rest/v1/partien_online?id=eq.${ID}&select=*&aktualisiert_am=gt.${encodeURIComponent(partie.aktualisiert_am)}` && aenderungen.length === 1);
  const partie2 = { ...partie, status: 'laeuft', schwarz: 'u2', aktualisiert_am: '2026-10-22T10:00:05.000000+00:00' };
  antworten.push({ status: 200, body: [partie2] });
  await warte(30);
  pruefe('beobachte: Aenderung erkannt, neuer Stand', aenderungen.length === 2 && aenderungen[1].status === 'laeuft' && b.stand() === partie2.aktualisiert_am);
  document.hidden = true; sichtbarkeit();
  await warte(15); const nVerborgen = calls.length; await warte(50);
  pruefe('beobachte: pausiert, solange die Seite verborgen ist', calls.length === nVerborgen);
  document.hidden = false; sichtbarkeit();
  await warte(5);
  pruefe('beobachte: nach dem Sichtbarwerden sofort wieder eine Abfrage', calls.length === nVerborgen + 1);
  const nVorOffline = calls.length;
  fetchKaputt = new Error('offline');
  await warte(160);
  pruefe('beobachte: offline meldet einmal freundlich und fragt weiter', fehler.length === 1 && /Keine Verbindung/.test(fehler[0]) && calls.length >= nVorOffline + 3 && b.laeuft());
  // Zeitpunkte aus dem Fake-Fetch: Last verspaetet Timer nur, sie feuern nie frueher. Darum Untergrenzen
  // (10 ms Takt, dann 20 und 40 ms), nicht "zweiter Abstand groesser als der erste".
  const zeitenOffline = calls.slice(nVorOffline).map((c) => c.t);
  const abstaende = zeitenOffline.slice(1).map((t, i) => t - zeitenOffline[i]);
  pruefe('beobachte: bei Fehlern waechst der Abstand (nicht alle 10 ms weiter)', zeitenOffline.length <= 5 && abstaende.length >= 2 && abstaende[0] >= 18 && abstaende[1] >= 36, `${zeitenOffline.length} Abfragen in 160 ms, Abstaende ${abstaende.join(',')}`);
  fetchKaputt = null;
  await warte(250); // der letzte Fehler-Abstand kann bis 160 ms dauern
  const nWieder = calls.length; await warte(35);
  pruefe('beobachte: nach dem Fehler wieder im normalen Takt', calls.length >= nWieder + 2 && b.laeuft());
  // 401, obwohl die Sitzung lokal noch gilt: genau einmal erneuern, sofort neu fragen, keine Meldung
  const kontoAufrufe = [];
  setzeKontoFetch(async (url, opt) => { kontoAufrufe.push(url); return { ok: true, status: 200, async json() { return { access_token: tokenFuer('u1').replace(/^a\./, 'frisch.'), refresh_token: 'r3', expires_at: 9999999999, user: { id: 'u1', email: 'a@b.de' } }; } }; });
  antworten.push({ status: 401, body: { message: 'JWT expired' } });
  await warte(40);
  pruefe('beobachte: 401 erneuert die Sitzung genau einmal und fragt sofort mit dem neuen Token, ohne Meldung', kontoAufrufe.length === 1 && /grant_type=refresh_token/.test(kontoAufrufe[0]) && fehler.length === 1 && b.laeuft() && letzter().headers.Authorization === `Bearer ${tokenFuer('u1').replace(/^a\./, 'frisch.')}` && aenderungen.length === 2);
  setzeKontoFetch(null);
  b.stop();
  const nStop = calls.length;
  await warte(50);
  pruefe('beobachte: stop beendet die Abfrage und meldet den Sichtbarkeits-Hoerer ab', calls.length === nStop && !b.laeuft() && (hoerer.visibilitychange || []).length === 0);
  b.stop();
  pruefe('beobachte: stop ist mehrfach erlaubt', !b.laeuft());

  // stop() waehrend einer laufenden Anfrage: die Antwort erreicht keinen Hoerer mehr
  const aenderungen7 = []; const fehler7 = [];
  antworten.push({ status: 200, body: [partie], warte: 30 });
  const b7 = beobachte(ID, { alle: 10, beiAenderung: (p) => aenderungen7.push(p), beiFehler: (e) => fehler7.push(e) });
  await warte(5);
  b7.stop();
  await warte(60);
  pruefe('beobachte: nach stop() kommt auch aus einer laufenden Anfrage kein beiAenderung mehr', aenderungen7.length === 0 && fehler7.length === 0 && !b7.laeuft() && b7.grund() === 'stop');

  // 401 und das Erneuern scheitert (totes Refresh-Token): einmal "neu anmelden", dann Schluss
  anmelden();
  const kontoAufrufe8 = [];
  setzeKontoFetch(async (url) => { kontoAufrufe8.push(url); return { ok: false, status: 400, async json() { return { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' }; } }; });
  const fehler8 = [];
  antworten.push({ status: 401, body: { message: 'JWT expired' } });
  const n8 = calls.length;
  const b8 = beobachte(ID, { alle: 10, beiFehler: (e) => fehler8.push(e) });
  await warte(80);
  pruefe('beobachte: totes Refresh-Token: ein Erneuerungsversuch, eine deutsche Meldung, Abfrage endet', kontoAufrufe8.length === 1 && fehler8.length === 1 && /neu anmelden/.test(fehler8[0].message) && fehler8[0].abgemeldet === true && !/Invalid|Refresh Token/.test(fehler8[0].message) && !b8.laeuft() && b8.grund() === 'abgemeldet' && calls.length === n8 + 1);
  // abgelaufene Sitzung und das Erneuern scheitert: keine Abfrage, ein Versuch, Ende
  anmelden({ expiresAt: 1 });
  kontoAufrufe8.length = 0;
  const fehler9 = []; const n9 = calls.length;
  const b9 = beobachte(ID, { alle: 10, beiFehler: (e) => fehler9.push(e) });
  await warte(60);
  pruefe('beobachte: abgelaufene Sitzung, Erneuern abgelehnt: keine Partie-Abfrage, kein Dauer-Erneuern', kontoAufrufe8.length === 1 && calls.length === n9 && fehler9.length === 1 && fehler9[0].abgemeldet === true && !b9.laeuft());
  // 401 und das Erneuern scheitert nur am Netz: wie offline weiter (keine Abmeldung), naechster 401 erneuert wieder
  let kontoNetz = 0;
  setzeKontoFetch(async () => { kontoNetz++; throw new Error('netz weg'); });
  anmelden();
  const fehler12 = [];
  antworten.push({ status: 401, body: { message: 'JWT expired' } }, { status: 401, body: { message: 'JWT expired' } }, { status: 200, body: [partie] });
  const b12 = beobachte(ID, { alle: 10, beiFehler: (e) => fehler12.push(e) });
  await warte(120);
  pruefe('beobachte: Erneuern ohne Netz meldet "Keine Verbindung", meldet nicht ab und versucht beim naechsten 401 wieder', kontoNetz === 2 && b12.laeuft() && fehler12.length >= 1 && fehler12.every((e) => !e.abgemeldet) && /Keine Verbindung/.test(fehler12[0].message));
  b12.stop();
  setzeKontoFetch(null);
  anmelden();

  // beendete Partie: einmal melden, dann haelt die Abfrage an (mit bisEnde: false laeuft sie weiter)
  const aenderungen10 = [];
  antworten.push({ status: 200, body: [{ ...partie2, status: 'beendet', ergebnis: '1-0', grund: 'matt' }] });
  const b10 = beobachte(ID, { alle: 10, beiAenderung: (p) => aenderungen10.push(p) });
  await warte(15); const n10 = calls.length; await warte(40);
  pruefe('beobachte: beendete Partie wird gemeldet, danach keine Abfrage mehr', aenderungen10.length === 1 && aenderungen10[0].status === 'beendet' && !b10.laeuft() && b10.grund() === 'beendet' && calls.length === n10);
  antworten.push({ status: 200, body: [{ ...partie2, status: 'beendet', ergebnis: '1-0', grund: 'matt' }] });
  const b11 = beobachte(ID, { alle: 10, bisEnde: false });
  await warte(40);
  pruefe('beobachte: mit bisEnde: false laeuft sie weiter', b11.laeuft() && b11.grund() === null);
  b11.stop();

  const b2 = beobachte(ID, { alle: 10, seit: partie2.aktualisiert_am });
  await warte(5);
  pruefe('beobachte: seit uebernimmt den bekannten Stand (erste Abfrage schon mit Zeitfilter)', letzter().url.includes(`&aktualisiert_am=gt.${encodeURIComponent(partie2.aktualisiert_am)}`) && b2.stand() === partie2.aktualisiert_am);
  b2.stop();

  const fehler3 = [];
  const n3 = calls.length;
  antworten.push({ status: 200, body: [] });
  const b3 = beobachte(ID, { alle: 10, beiFehler: (e) => fehler3.push(e.message) });
  await warte(5);
  pruefe('beobachte: unbekannte Partie wird gemeldet', fehler3.length === 1 && fehler3[0] === FEHLER_TEXTE.ONLINE_PARTIE_UNBEKANNT && calls.length === n3 + 1);
  await warte(40);
  pruefe('beobachte: unbekannte Partie nur einmal gemeldet, danach keine Abfrage mehr', fehler3.length === 1 && calls.length === n3 + 1 && !b3.laeuft() && b3.grund() === 'unbekannt');
  b3.stop();

  abmelden();
  const fehler4 = []; const n4 = calls.length;
  const b4 = beobachte(ID, { alle: 10, beiFehler: (e) => fehler4.push(e.message) });
  await warte(25);
  pruefe('beobachte: ohne Anmeldung einmal freundlich, keine Anfrage, kein Absturz', fehler4.length === 1 && fehler4[0] === FEHLER_TEXTE.ONLINE_NICHT_ANGEMELDET && calls.length === n4);
  pruefe('beobachte: ohne Anmeldung haelt die Abfrage an (abgemeldet)', !b4.laeuft() && b4.grund() === 'abgemeldet');
  b4.stop();
  anmelden();
  const alterError = console.error; let gemeldet = 0; console.error = () => { gemeldet++; };
  const b5 = beobachte(ID, { alle: 10, beiAenderung: () => { throw new Error('kaputter Hoerer'); } });
  antworten.push({ status: 200, body: [partie] });
  await warte(25);
  console.error = alterError;
  pruefe('beobachte: ein werfender Hoerer stoppt die Abfrage nicht und landet in der Konsole', b5.laeuft() && gemeldet === 1);
  b5.stop();
  delete globalThis.document;
}

// ---------- R28: adaptiver Takt (kurz nur, solange der Gegner in einer laufenden Partie am Zug ist) ----------
// Flo 22.11.2026 ("online spielen geht, aber noch zeitverzoegert"): gemessen ~1 s Mittel, bis 2 s nur durch den 2-s-Takt.
{
  anmelden(); fetchKaputt = null; antworten.length = 0;
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const { KURZ_MS } = await import('../js/online.js');
  const ID2 = '1c2d3e4f-0b1f-4a2e-8c3d-5a6b7c8d9e0f';
  const laeuft = { ...partie, id: ID2, weiss: 'u1', schwarz: 'u2', status: 'laeuft' };
  const zaehle = () => calls.filter((c) => c.url.includes(ID2)).length;
  const fenster = async (opt, ms = 210, vorher = null) => {
    const n0 = zaehle();
    const b = beobachte(ID2, { alle: 200, kurz: 20, seit: laeuft.aktualisiert_am, ...opt });
    if (vorher) await vorher(b);
    await warte(ms); b.stop(); return zaehle() - n0;
  };
  const gegner = await fenster({ partie: { ...laeuft, am_zug: 'b' } });
  pruefe('R28 Takt: Gegner am Zug -> kurzer Abstand (viele Abfragen)', gegner >= 6, gegner);
  const ich = await fenster({ partie: { ...laeuft, am_zug: 'w' } });
  pruefe('R28 Takt: ich am Zug -> normaler Abstand (hoechstens 2 Abfragen in 210 ms)', ich <= 2, ich);
  const offen = await fenster({ partie: { ...laeuft, status: 'offen', schwarz: null, am_zug: 'b' } });
  pruefe('R28 Takt: offene Einladung -> normaler Abstand', offen <= 2, offen);
  const ohne = await fenster({});
  pruefe('R28 Takt: ohne bekannte Partie -> normaler Abstand (nie dauerhaft kurz)', ohne <= 2, ohne);
  const umschalt = await fenster({ partie: { ...laeuft, am_zug: 'w' } }, 160, async (b) => { await warte(30); b.kenne?.({ ...laeuft, am_zug: 'b' }); });
  pruefe('R28 Takt: kenne() nach dem eigenen Zug schaltet sofort auf kurz', umschalt >= 4, umschalt);
  const fremd = await fenster({ partie: { ...laeuft, am_zug: 'w' } }, 160, async (b) => { await warte(30); b.kenne?.({ ...laeuft, id: 'andere', am_zug: 'b' }); });
  pruefe('R28 Takt: kenne() mit fremder Partie aendert nichts', fremd <= 2, fremd);
  antworten.push({ status: 200, body: [] }, { status: 200, body: [{ ...laeuft, am_zug: 'w', aktualisiert_am: '2026-10-22T10:00:09.000000+00:00' }] });
  const zurueck = await fenster({ partie: { ...laeuft, am_zug: 'b' } }, 260);
  pruefe('R28 Takt: Server meldet "ich am Zug" -> zurueck auf normal', zurueck >= 2 && zurueck <= 5, zurueck);
  fetchKaputt = new Error('offline');
  const backoff = await fenster({ partie: { ...laeuft, am_zug: 'b' }, beiFehler: () => {} });
  fetchKaputt = null;
  pruefe('R28 Takt: Fehler-Backoff bleibt (rechnet mit alle, nicht mit kurz)', backoff <= 2, backoff);
  pruefe('R28 Takt: Vorgabe kurz = KURZ_MS (600 ms), alle bleibt 2000', KURZ_MS === 600 && /alle = 2000/.test(quelle('js/online.js')) && /kurz = KURZ_MS/.test(quelle('js/online.js')));
  antworten.length = 0;
  delete globalThis.document;
}

// ---------- T-033: Realtime-Klingel (js/online-realtime.js, Attrappe tests/realtime-attrappe.mjs, kein Netz) ----------
// Flo 28.11.2026 ("noch zu langsam"), Entscheid "Klingel + Abruf": eine Meldung loest sofort eine normale Abfrage aus.
{
  const { setzeRealtimeSocket, verbindeRealtime, realtimeMoeglich, realtimeUrl } = await import('../js/online-realtime.js');
  const { realtimeAttrappe } = await import('./realtime-attrappe.mjs');
  anmelden(); fetchKaputt = null; antworten.length = 0;
  let hoerer = null;
  let verborgen = false;
  globalThis.document = { get hidden() { return verborgen; }, addEventListener(t, f) { hoerer = f; }, removeEventListener() { hoerer = null; } };
  const ID3 = '2d3e4f5a-0b1f-4a2e-8c3d-5a6b7c8d9e0f';
  const laeuft = { ...partie, id: ID3, weiss: 'u1', schwarz: 'u2', status: 'laeuft', am_zug: 'b' };
  const zaehle = () => calls.filter((c) => c.url.includes(ID3)).length;
  const neu = (sek) => ({ ...laeuft, am_zug: 'w', zuege: 'e2e4', aktualisiert_am: `2026-10-22T10:00:${String(sek).padStart(2, '0')}.000000+00:00` });

  pruefe('Realtime: Schalter aus (Vorgabe) -> realtimeMoeglich() false', !realtimeMoeglich());
  {
    const rt = realtimeAttrappe();
    setzeRealtimeSocket(rt.Socket, { an: false });
    const b = beobachte(ID3, { alle: 200, kurz: 20, seit: laeuft.aktualisiert_am, partie: laeuft });
    await warte(80); b.stop();
    pruefe('Realtime: Schalter aus -> kein Socket, heutiger Takt', rt.verbindungen.length === 0);
  }

  // gesunder Kanal
  const rt = realtimeAttrappe();
  setzeRealtimeSocket(rt.Socket);
  pruefe('Realtime: Schalter an + Socket -> realtimeMoeglich() true', realtimeMoeglich());
  const aend = [];
  const n0 = zaehle();
  const b = beobachte(ID3, { alle: 200, kurz: 20, seit: laeuft.aktualisiert_am, partie: laeuft, beiAenderung: (p) => aend.push(p) });
  await warte(60);
  const ws = rt.verbindungen[0];
  const join = ws?.gesendet.find((m) => m.event === 'phx_join');
  pruefe('Realtime: genau ein Socket an die Realtime-Adresse mit oeffentlichem Schluessel und vsn 1.0.0',
    rt.verbindungen.length === 1 && ws.url === realtimeUrl() && ws.url.startsWith(SUPABASE_URL.replace(/^http/, 'ws') + '/realtime/v1/websocket?apikey=')
    && ws.url.includes(encodeURIComponent(SUPABASE_KEY)) && /vsn=1\.0\.0$/.test(ws.url), ws?.url);
  pruefe('Realtime: Beitritt nur fuer diese Partie, nur UPDATE, mit dem Benutzer-Token',
    join?.topic === `realtime:partie-${ID3}` && JSON.stringify(join.payload.config.postgres_changes) === JSON.stringify([{ event: 'UPDATE', schema: 'public', table: 'partien_online', filter: `id=eq.${ID3}` }])
    && join.payload.access_token === sitzung().access_token && join.payload.config.private === false, JSON.stringify(join));
  const nachBereit = zaehle() - n0;
  pruefe('Realtime: nach "bereit" eine Abfrage zum Schliessen der Luecke (Start + Luecke, nicht mehr)', nachBereit === 2, nachBereit);
  const n1 = zaehle(); await warte(450); const ruhig = zaehle() - n1;
  pruefe('Realtime: gesunder Kanal, Gegner am Zug -> nur der ruhige Takt (hoechstens 3 Abfragen in 450 ms statt ~20)', ruhig <= 3, ruhig);
  antworten.push({ status: 200, body: [neu(5)] });
  const n2 = zaehle(); const t2 = Date.now();
  rt.aendere(neu(5));
  await warte(40);
  pruefe('Realtime: Meldung -> sofort genau eine Abfrage, Zug kommt per REST an', zaehle() - n2 === 1 && aend.length === 1 && aend[0].aktualisiert_am === neu(5).aktualisiert_am && Date.now() - t2 < 200, `${zaehle() - n2} ${aend.length}`);
  pruefe('Realtime: Abfrage nach der Meldung filtert ab dem bekannten Stand', calls.at(-1).url.includes('aktualisiert_am=gt.' + encodeURIComponent(laeuft.aktualisiert_am)));
  // Meldung waehrend einer laufenden Abfrage geht nicht verloren
  b.kenne({ ...neu(5), am_zug: 'b', aktualisiert_am: '2026-10-22T10:00:06.000000+00:00' });
  antworten.push({ status: 200, body: [], warte: 60 }, { status: 200, body: [neu(7)] });
  rt.aendere(neu(6));
  await warte(20);
  rt.aendere(neu(7)); // kommt, waehrend die erste Abfrage noch laeuft
  await warte(110);
  pruefe('Realtime: Meldung waehrend laufender Abfrage -> gleich danach noch eine Abfrage, kein Zug verloren', aend.length === 2 && aend[1].aktualisiert_am === neu(7).aktualisiert_am, aend.length);
  // Token-Erneuerung wird an den Kanal weitergegeben
  const altToken = sitzung().access_token;
  anmelden({ token: tokenFuer('u1') + 'neu' });
  rt.aendere(neu(8)); await warte(40);
  const tok = ws.gesendet.filter((m) => m.event === 'access_token');
  pruefe('Realtime: neues Token geht als access_token an den Kanal', tok.length === 1 && tok[0].payload.access_token === sitzung().access_token && tok[0].payload.access_token !== altToken, JSON.stringify(tok));
  // Abbruch: sofort fragen, kurzer Takt, Wiederaufbau
  b.kenne({ ...neu(8), am_zug: 'b', aktualisiert_am: '2026-10-22T10:00:09.000000+00:00' });
  const n3 = zaehle();
  rt.kappe();
  await warte(15);
  const sofortNach = zaehle() - n3;
  await warte(200);
  const kurzNach = zaehle() - n3;
  pruefe('Realtime: Kanal weg -> sofort eine Abfrage und wieder der kurze Takt', sofortNach >= 1 && kurzNach >= 6, `${sofortNach} ${kurzNach}`);
  await warte(1000);
  pruefe('Realtime: nach dem Abbruch nach etwa 1 s ein neuer Kanal', rt.verbindungen.length === 2 && rt.verbindungen[1].gesendet.some((m) => m.event === 'phx_join'), rt.verbindungen.length);
  // verborgene Seite: Kanal zu; sichtbar: neuer Kanal
  verborgen = true; hoerer?.();
  await warte(20);
  pruefe('Realtime: verborgene Seite schliesst den Kanal', rt.verbindungen.every((s) => s.readyState === 3));
  verborgen = false; hoerer?.();
  await warte(60);
  pruefe('Realtime: zurueck sichtbar -> neuer Kanal', rt.verbindungen.length === 3 && rt.verbindungen[2].readyState === 1, rt.verbindungen.length);
  b.stop();
  await warte(20);
  const n4 = zaehle(); rt.aendere(neu(20)); await warte(60);
  pruefe('Realtime: stop() schliesst den Kanal, danach keine Abfrage mehr', rt.verbindungen.every((s) => s.readyState === 3) && zaehle() === n4
    && rt.verbindungen[2].gesendet.some((m) => m.event === 'phx_leave'));

  // Beitritt abgelehnt / Herzschlag ohne Antwort / Socket scheitert -> 'weg', nie haengen
  for (const [name, verhalten] of [['Beitritt abgelehnt', { joinFehler: true }], ['Herzschlag ohne Antwort', { herzStumm: true }], ['Socket scheitert', { oeffnenScheitert: true }]]) {
    const r = realtimeAttrappe({ verhalten });
    setzeRealtimeSocket(r.Socket);
    const z = [];
    const k = verbindeRealtime({ id: ID3, token: 't', herzMs: 20, fristMs: 30, beiZustand: (x) => z.push(x) });
    await warte(120);
    pruefe(`Realtime: ${name} -> Zustand weg, Socket zu`, z.at(-1) === 'weg' && k.zustand() === 'weg' && r.verbindungen.every((s) => s.readyState === 3), z.join(','));
  }
  {
    const r = realtimeAttrappe({ verhalten: { ohneSystem: true } });
    setzeRealtimeSocket(r.Socket);
    const z = [];
    const k = verbindeRealtime({ id: ID3, token: 't', herzMs: 20, fristMs: 30, beiZustand: (x) => z.push(x) });
    await warte(120);
    pruefe('Realtime: Beitritt ok ohne system-Meldung -> lebt (Herzschlag beantwortet), aber nie "bereit" (Takt bleibt kurz)', z.length === 0 && k.zustand() === 'verbindet' && r.verbindungen[0].gesendet.filter((m) => m.event === 'heartbeat').length >= 3, z.join(','));
    k.schliesse();
    await warte(10);
    pruefe('Realtime: schliesse() ohne Rueckruf', z.length === 0 && k.zustand() === 'zu');
  }
  // T-033 Nacharbeit (Kaltreview db, 29.11.2026): Kanal bestaetigt das Abo, liefert aber nichts (Publication fehlt, per
  // online-realtime-zurueck.sql entfernt, Lese-Policy greift nicht). Die Kontrolle im ruhigen Takt findet den Zug ohne
  // Meldung: Kanal taub, kurzer Takt bis zur naechsten echten Meldung.
  {
    const verhalten = { verschlucke: true };
    const r = realtimeAttrappe({ verhalten });
    setzeRealtimeSocket(r.Socket);
    antworten.length = 0;
    const aendT = [];
    // Start-Abfrage leer, die Abfrage nach "bereit" findet einen Stand von VOR dem Abo: der schliesst nur die Luecke
    antworten.push({ status: 200, body: [] }, { status: 200, body: [{ ...laeuft, aktualisiert_am: '2026-10-22T10:00:29.000000+00:00' }] });
    const bt = beobachte(ID3, { alle: 200, kurz: 20, seit: laeuft.aktualisiert_am, partie: laeuft, beiAenderung: (p) => aendT.push(p) });
    await warte(60);
    const nL = zaehle(); await warte(450); const nachLuecke = zaehle() - nL;
    pruefe('Realtime taub: Stand aus der Luecke vor "bereit" macht den Kanal nicht taub (ruhiger Takt, hoechstens 3 in 450 ms)',
      aendT.length === 1 && nachLuecke <= 3, `${aendT.length} ${nachLuecke}`);
    antworten.push({ status: 200, body: [neu(30)] });
    const tZ = Date.now();
    r.aendere(neu(30)); // verschluckt: keine Meldung
    for (let i = 0; i < 40 && aendT.length < 2; i++) await warte(10);
    const dauer = Date.now() - tZ;
    pruefe('Realtime taub: Gegner zieht, keine Meldung -> Zug kommt spaetestens nach einer ruhigen Runde (200 ms) an', aendT.length === 2 && dauer <= 260, `${aendT.length} ${dauer} ms`);
    bt.kenne({ ...neu(30), am_zug: 'b', aktualisiert_am: '2026-10-22T10:00:30.500000+00:00' });
    const nT = zaehle(); await warte(200); const taub = zaehle() - nT;
    pruefe('Realtime taub: danach kurzer Takt, solange der Gegner am Zug ist (mindestens 6 in 200 ms)', taub >= 6, taub);
    verhalten.verschlucke = false;
    antworten.push({ status: 200, body: [neu(32)] });
    r.aendere(neu(32));
    await warte(40);
    bt.kenne({ ...neu(32), am_zug: 'b', aktualisiert_am: '2026-10-22T10:00:32.500000+00:00' });
    const nE = zaehle(); await warte(450); const wieder = zaehle() - nE;
    pruefe('Realtime taub: echte Meldung ueber den Kanal -> wieder der ruhige Takt (hoechstens 3 in 450 ms)', aendT.length === 3 && wieder <= 3, `${aendT.length} ${wieder}`);
    bt.stop();
    antworten.length = 0;
  }
  {
    const r = realtimeAttrappe();
    setzeRealtimeSocket(r.Socket);
    const n5 = zaehle();
    const bb = beobachte(ID3, { alle: 200, kurz: 20, seit: laeuft.aktualisiert_am, partie: laeuft, realtime: false });
    await warte(100); bb.stop();
    pruefe('Realtime: beobachte(..., { realtime: false }) -> kein Kanal, heutiger kurzer Takt', r.verbindungen.length === 0 && zaehle() - n5 >= 4, zaehle() - n5);
  }
  setzeRealtimeSocket(null);
  pruefe('Realtime: setzeRealtimeSocket(null) -> zurueck auf den Schalter (aus)', !realtimeMoeglich());
  antworten.length = 0;
  delete globalThis.document;
}

// ---------- Einladungslink ----------
{
  pruefe('einladungsLink: Basis plus #online/CODE', einladungsLink('abc234', 'https://floboldt007-cmyk.github.io/schach/') === 'https://floboldt007-cmyk.github.io/schach/#online/ABC234');
  pruefe('einladungsLink: alter Hash der Basis wird entfernt', einladungsLink('ABC234', 'https://floboldt007-cmyk.github.io/schach/#arena') === 'https://floboldt007-cmyk.github.io/schach/#online/ABC234');
  pruefe('einladungsLink: ohne location die Live-Adresse', einladungsLink('ABC234') === `${LINK_BASIS}#online/ABC234` && LINK_BASIS === 'https://crownmate.de/');
  globalThis.location = { origin: 'http://localhost:9400', pathname: '/schach/', hash: '#arena' };
  pruefe('einladungsLink: Basis aus location', einladungsLink('ABC234') === 'http://localhost:9400/schach/#online/ABC234');
  globalThis.location = { origin: 'null', pathname: '/x/index.html', hash: '' };
  pruefe('einladungsLink: file:// faellt auf die Live-Adresse zurueck', einladungsLink('ABC234') === `${LINK_BASIS}#online/ABC234`);
  delete globalThis.location;
  pruefe('einladungsLink: ungueltiger Code wirft', (await fehlerVon(async () => einladungsLink('ABC')))?.message === FEHLER_TEXTE.ONLINE_CODE_UNGUELTIG);
  pruefe('codeAusLink: aus Hash und ganzer Adresse, gross geschrieben', codeAusLink('#online/abc234') === 'ABC234' && codeAusLink('https://floboldt007-cmyk.github.io/schach/#online/ABC234') === 'ABC234' && codeAusLink('#online/ABC234/') === 'ABC234');
  pruefe('codeAusLink: nichts bei anderen Hashes, falscher Laenge oder verbotenen Zeichen', codeAusLink('#arena') === null && codeAusLink('#online/ABC') === null && codeAusLink('#online/ABC2340') === null && codeAusLink('#online/ABC0I1') === null && codeAusLink('') === null && codeAusLink(null) === null);
  pruefe('normalisiereCode', normalisiereCode(' ab-c2 34 ') === 'ABC234' && normalisiereCode(null) === '');
  vergissEinladung();
  localStorage.removeItem(SICHTBAR_SCHLUESSEL);
  pruefe('Ungueltiger Einladungslink schaltet kein Konto frei', uebernimmEinladungsLink({ hash: '#online/ABC0I1' }) === null
    && localStorage.getItem(SICHTBAR_SCHLUESSEL) === null && gemerkteEinladung() === null);
  pruefe('uebernimmEinladungsLink: merkt den Code aus #online/CODE', uebernimmEinladungsLink({ hash: '#online/abc234' }) === 'ABC234' && gemerkteEinladung() === 'ABC234' && localStorage.getItem(EINLADUNG_SCHLUESSEL) === 'ABC234');
  pruefe('Gueltiger Einladungslink schaltet das Konto dauerhaft frei', localStorage.getItem(SICHTBAR_SCHLUESSEL) === '1');
  pruefe('uebernimmEinladungsLink: andere Hashes lassen den Merker in Ruhe', uebernimmEinladungsLink({ hash: '#arena' }) === null && gemerkteEinladung() === 'ABC234');
  vergissEinladung();
  pruefe('vergissEinladung: Merker leer', gemerkteEinladung() === null);
  localStorage.setItem(EINLADUNG_SCHLUESSEL, 'kaputt');
  pruefe('gemerkteEinladung: kaputter Merker zaehlt nicht', gemerkteEinladung() === null);
  vergissEinladung();
}

// ---------- Helfer ----------
{
  anmelden({ sub: 'u1' });
  const laeuft = { ...partie, status: 'laeuft', schwarz: 'u2', zuege: 'e2e4 e7e5', am_zug: 'w' };
  pruefe('meineFarbe: aus der Sitzung', meineFarbe(laeuft) === 'w' && meineFarbe({ ...laeuft, weiss: 'u2', schwarz: 'u1' }) === 'b' && meineFarbe({ ...laeuft, weiss: 'x', schwarz: 'y' }) === null && meineFarbe(null) === null);
  pruefe('meineFarbe: Sitzung nur mit Token (ohne user) ueber sub', meineFarbe(laeuft, { access_token: tokenFuer('u1') }) === 'w' && meineFarbe(laeuft, null) === null);
  pruefe('binAmZug: nur laufend und eigene Farbe am Zug', binAmZug(laeuft) === true && binAmZug({ ...laeuft, am_zug: 'b' }) === false && binAmZug({ ...laeuft, status: 'beendet' }) === false && binAmZug({ ...laeuft, status: 'offen' }) === false);
  pruefe('zuegeListe: UCI-Zuege als Liste', JSON.stringify(zuegeListe(laeuft)) === '["e2e4","e7e5"]' && zuegeListe(partie).length === 0 && zuegeListe(null).length === 0);
}

// ---------- Vertraege zu SQL, sw.js, app.js, alle.mjs ----------
{
  const sql = quelle('supabase/online-schema.sql');
  const kennungen = [...new Set([...sql.matchAll(/raise exception '(ONLINE_[A-Z_]+)'/g)].map((x) => x[1]))];
  pruefe('online-schema.sql: jede Fehlerkennung des Servers ist in FEHLER_TEXTE uebersetzt', kennungen.length >= 12 && kennungen.every((k) => typeof FEHLER_TEXTE[k] === 'string' && FEHLER_TEXTE[k].length > 10), kennungen.filter((k) => !FEHLER_TEXTE[k]).join(', '));
  const funktionen = ['online_erstelle', 'online_tritt_bei', 'online_gib_auf', 'online_biete_remis', 'online_nimm_remis_an', 'online_meine', 'online_pruefe_zeit', 'online_strittig'];
  pruefe('online-schema.sql: alle Funktionen, die online.js aufruft, sind definiert und nur fuer authenticated freigegeben', funktionen.every((n) => new RegExp(`create or replace function public\\.${n}\\(`).test(sql) && new RegExp(`grant execute on function public\\.${n}\\([^)]*\\) to authenticated;`).test(sql) && new RegExp(`revoke all on function public\\.${n}\\([^)]*\\) from anon, public;`).test(sql)));
  pruefe('online-schema.sql: kein insert, update und delete fuer authenticated (nur lesen), RLS an', /revoke all on table public\.partien_online from anon, authenticated, public;/.test(sql) && /grant select on table public\.partien_online to authenticated;/.test(sql) && !/grant[^;]*\b(insert|update|delete)\b[^;]*partien_online/.test(sql) && !/create policy[^;]*for insert/.test(sql) && /alter table public\.partien_online enable row level security;/.test(sql));
  // Anti-Cheat Etappe 1a: Zuege nur noch ueber die Edge Function (online_zug_verbuchen, Service-Rolle); der alte Weg ist zu
  pruefe('online-schema.sql: der alte Weg online_zug ist fuer angemeldete Nutzer geschlossen, online_zug_verbuchen nur fuer die Service-Rolle',
    /create or replace function public\.online_zug\(/.test(sql) && /revoke all on function public\.online_zug\(uuid, text, text, text, text, text\) from anon, authenticated, public;/.test(sql)
    && !/grant execute on function public\.online_zug\(/.test(sql) && /create or replace function public\.online_zug_verbuchen\(/.test(sql)
    && /grant execute on function public\.online_zug_verbuchen\([^)]*\) to service_role;/.test(sql) && !/grant execute on function public\.online_zug_verbuchen[^;]*(anon|authenticated)/.test(sql)
    && /revoke all on function public\.online_zug_verbuchen\([^)]*\) from anon, authenticated, public;/.test(sql));
  pruefe('online-schema.sql: Uhr-Pruefung in Zug (bis zur Ankunft), Remis, Remis-Annahme und Aufgabe; Helfer intern', (sql.match(/p := public\.online_uhr_pruefen\(p\);/g) || []).length >= 3
    && sql.includes('p := public.online_uhr_pruefen(p, v_ankunft);')
    && /revoke all on function public\.online_uhr_pruefen\(public\.partien_online\) from anon, authenticated, public;/.test(sql)
    && /revoke all on function public\.online_uhr_pruefen\(public\.partien_online, timestamptz\) from anon, authenticated, public;/.test(sql) && !/grant execute on function public\.online_uhr_pruefen/.test(sql));
  pruefe('online-schema.sql: Code aus gen_random_uuid (nicht random()), Einladungen 24 Stunden', /gen_random_uuid/.test(sql.slice(sql.indexOf('online_vor_anlegen'), sql.indexOf('online_erstelle('))) && !/random\(\) \* 32/.test(sql) && /interval '24 hours'/.test(sql));
  pruefe('online-schema.sql: Zugregel (UCI) und Code-Alphabet wie in online.js', sql.includes("'^[a-h][1-8][a-h][1-8][qrbn]?$'") && sql.includes('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'));
  // Anti-Cheat Etappe 0: jede Kennung im Schema (auch die aus jsonb-Antworten ohne raise) hat einen Satz
  const alleKennungen = [...new Set([...sql.matchAll(/'(ONLINE_[A-Z_]+)'/g)].map((x) => x[1]))];
  pruefe('online-schema.sql: jede Kennung (raise und { fehler }) ist in FEHLER_TEXTE uebersetzt', alleKennungen.length >= 17
    && ['ONLINE_ZU_VIELE_EINLADUNGEN', 'ONLINE_ZU_VIELE_VERSUCHE', 'ONLINE_STELLUNG_FALSCH', 'ONLINE_CODE_UNGUELTIG', 'ONLINE_CODE_ABGELAUFEN'].every((k) => alleKennungen.includes(k))
    && alleKennungen.every((k) => typeof FEHLER_TEXTE[k] === 'string' && FEHLER_TEXTE[k].length > 10), alleKennungen.filter((k) => !FEHLER_TEXTE[k]).join(', '));
  pruefe('online-schema.sql: online_tritt_bei liefert jsonb, alte Fassung wird vorher entfernt, Fehlversuch ohne raise',
    sql.indexOf('drop function if exists public.online_tritt_bei(text);') >= 0
    && sql.indexOf('drop function if exists public.online_tritt_bei(text);') < sql.indexOf('create or replace function public.online_tritt_bei(')
    && /create or replace function public\.online_tritt_bei\(code text\)\s*returns jsonb/.test(sql)
    && /return jsonb_build_object\('fehler', v_fehler\);/.test(sql) && /create table if not exists public\.online_versuche/.test(sql)
    && /revoke all on table public\.online_versuche from anon, authenticated, public;/.test(sql) && !/grant[^;]*online_versuche/.test(sql));
  const definer = [...sql.matchAll(/create or replace function (public\.[a-z_]+)\([^]*?\nas \$\$/g)].map((x) => x[0]).filter((k) => /security definer/.test(k));
  pruefe('online-schema.sql: jede Security-Definer-Funktion mit leerem search_path, nirgends search_path = public',
    definer.length === 10 && definer.every((k) => /security definer\nset search_path = ''\n/.test(k)) && !/search_path = public/.test(sql), definer.length);
  pruefe('online-schema.sql: Bremse mit Sperre je Konto, Aufraeumen nach 48 Stunden, haengende Partien (10 Minuten mit Uhr, 7 Tage ohne)',
    /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('online_erstelle:'/.test(sql) && />= 5\n/.test(sql) && />= 50 then/.test(sql)
    && /interval '48 hours'/.test(sql) && /interval '10 minutes'/.test(sql) && /interval '7 days'/.test(sql) && />= 20 then/.test(sql)
    && (sql.match(/perform public\.online_aufraeumen\(\);/g) || []).length === 2);
  pruefe('online-schema.sql: Ergebnis nur mit passendem Grund, Folgestellung, strittig und zeit-material',
    /elsif v_grund = 'matt' then/.test(sql) && /'patt', 'material', 'wiederholung', '50-zuege'/.test(sql) && /if not public\.online_folge_passt\(p\.fen, zug, fen_danach\) then/.test(sql)
    && /grund = 'strittig'/.test(sql) && /'zeit-material'/.test(sql) && /p\.grund is not distinct from 'strittig'/.test(sql));
  const rls = quelle('supabase/online-rls-test.sql');
  pruefe('online-rls-test.sql: neue Faelle der Etappe 0 (Bremse, Fehlversuche, Ergebnis, Folgestellung, strittig, Material, haengend, search_path)',
    ['ONLINE_ZU_VIELE_EINLADUNGEN', 'ONLINE_ZU_VIELE_VERSUCHE', 'ONLINE_STELLUNG_FALSCH', 'die 6. offene Einladung', 'die 51. neue Einladung',
      'aelter als 48 Stunden', 'richtiger Code nach 19 Fehlversuchen', 'Ergebnis ohne Grund', 'online_strittig', "'zeit-material'",
      'nach strittig entschied die Uhr', 'Partie ohne Uhr nach 10 Minuten', "search_path=\"\"",
      // Etappe 1a
      'ONLINE_STAND_VERALTET', 'Ankunftszeit in der Zukunft', 'online_zug noch direkt aufrufen'].every((t) => rls.includes(t)));
  pruefe('online-rls-test.sql: drei Nutzer, Erfolgsmeldung, rollback am Ende', (rls.match(/@example\.invalid/g) || []).length === 3 && /Online-RLS-Test erfolgreich/.test(rls) && /rollback;\s*$/.test(rls));
  pruefe('app.js uebernimmt Einladungen vor dem Routing und registriert den Online-Screen',
    /import \{ uebernimmEinladungsLink \} from '\.\/online\.js'/.test(quelle('js/app.js'))
    && /const einladung = uebernimmEinladungsLink\(\);[\s\S]*?const ziel = einladung/.test(quelle('js/app.js'))
    && /const SCREENS = \[[^\]]*'online'/.test(quelle('js/app.js')) && /online: 'Online'/.test(quelle('js/app.js')));
  const eigene = quelle('js/online.js');
  // R19 (15.11.2026): dazu die Serveruhr (js/serverzeit.js), ein Blatt ohne eigene Importe
  // T-033 (28.11.2026): dazu die Realtime-Klingel (js/online-realtime.js), die selbst nur die Konfiguration importiert
  pruefe('online.js importiert nur Konfiguration, Konto, Sprache, Serveruhr und Realtime-Klingel, nie app.js, partie.js oder arena.js', [...eigene.matchAll(/from '([^']+)'/g)].map((x) => x[1]).sort().join(',') === './konto-config.js,./konto.js,./online-realtime.js,./serverzeit.js,./sprache.js'
    && [...quelle('js/online-realtime.js').matchAll(/from '([^']+)'/g)].map((x) => x[1]).join(',') === './konto-config.js'
    && [...eigene.matchAll(/import '([^']+)'/g)].map((x) => x[1]).join(',') === './sprachen/online.js'
    && !/^\s*import\b/m.test(quelle('js/serverzeit.js')));
  pruefe('online.js: kein setInterval, keine Supabase-Bibliothek, kein geheimer Schluessel', !/setInterval|@supabase|service_role|eyJ[A-Za-z0-9_-]{20,}/.test(eigene));
  pruefe('online.js: Zuege nur ueber die Edge Function, rpc/online_zug kommt nicht mehr vor', !/['"`]online_zug['"`]/.test(eigene) && !/rpc\('online_zug'/.test(eigene)
    && /export const ZUG_PFAD = '\/functions\/v1\/online-zug';/.test(eigene));
  pruefe('sw.js: js/online.js im Offline-Cache', /'js\/online\.js'/.test(quelle('sw.js')));
  pruefe('online-realtime.js: keine Supabase-Bibliothek, kein geheimer Schluessel, nur der oeffentliche Schluessel aus der Konfiguration',
    !/@supabase|service_role|eyJ[A-Za-z0-9_-]{20,}|sb_secret/.test(quelle('js/online-realtime.js')) && /SUPABASE_KEY/.test(quelle('js/online-realtime.js')));
  pruefe('sw.js: js/online-realtime.js im Offline-Cache', /'js\/online-realtime\.js'/.test(quelle('sw.js')));
  pruefe('konto-config.js: Realtime bleibt AUS, bis die SQL eingespielt ist (T-033)', /export const ONLINE_REALTIME = false;/.test(quelle('js/konto-config.js')));
  const alle = quelle('tests/alle.mjs');
  pruefe('tests/alle.mjs: Suite online direkt nach konto', alle.indexOf("name: 'online'") > alle.indexOf("name: 'konto'") && alle.indexOf("name: 'online'") < alle.indexOf("name: 'storage'") && /datei: 'online\.test\.mjs'/.test(alle));
}

console.log(`${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
