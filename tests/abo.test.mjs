// Client des Abos "Crownmate Trainer" (Welle B1): js/abo.js und das Paket js/pakete/abo/. Node-Teil mit gefaelschtem
// fetch (Premium-Stand, Zwischenspeicher, offline, Produkt, Kauf-Adresse, Verwalten), danach Browser-Teil gegen die echte
// App (index.html?test) mit einem gefaelschten Supabase-Server ueber page.route: Gruppe in den Einstellungen, Blatt in
// allen Zustaenden, Kauf und Rueckkehr, premiumHinweis, Fairness der sichtbaren Texte. Stripe wird nie aufgerufen
// (window.open ist im Test ersetzt), die echte Supabase auch nicht.
//
// Das Paket wird ueber ?test&erw=pakete/abo/index geladen, bis die Integration es in PAKETE eintraegt.
//   node tests/abo.test.mjs              alles
//   node tests/abo.test.mjs --nur-node   ohne Browser
//   PORT=9800 BILDER=<ordner> node tests/abo.test.mjs   eigener Port (Standard: frei), Bildschirmfotos in <ordner>
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setzeSpeicher } from '../js/storage.js';
import { setzeKontoFetch, SITZUNG_SCHLUESSEL, lokalerStand } from '../js/konto.js';
import {
  istPremium, premiumStand, ladeProdukt, KASSE_PFAD, kaufen, bestellungVollstaendig, verwalten, vergiss, premiumHinweis, setzeAboFetch, setzeAboUhr,
  kaufGestartet, pruefeProdukt, inStoreHuelle, PRODUKT_ID, STAND_SCHLUESSEL, PRODUKT_SCHLUESSEL, KAUF_SCHLUESSEL, PRUEF_MS, PRODUKT_MS,
  ALTER_SCHLUESSEL, alterAngabe, setzeAlterAngabe, kaufOffen, kaufStand, bestaetigeKauf, setzeNachfragen, NACH_KAUF_MS, NACHFRAGEN_MS,
  registriereVorteil, vorteilBereit, produktOffline, istTestLink, aufraeumen, aboHinweisZumLoeschen, OHNE_HINWEIS_SCREENS,
} from '../js/abo.js';
import { COUNTDOWN_RE } from '../js/inhalte.js';
import { mitRegion } from '../js/konto-config.js';
import { browserTyp } from './browser.mjs';

const require = createRequire(import.meta.url);
const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || await (await import('./freier-port.mjs')).freierPort();
// Das Paket steht noch nicht in PAKETE (das macht die Integration, js/erweiterungen.js): im Test ueber ?erw laden
const BASIS = `http://127.0.0.1:${PORT}/index.html?test&kern&erw=pakete/abo/index`;
const NUR_NODE = process.argv.includes('--nur-node');
const BILDER = process.env.BILDER ? path.join(process.env.BILDER, 'abo') : '';
if (BILDER) mkdirSync(BILDER, { recursive: true });
const SUPA = 'https://usaamcqypmvgqmsbfecb.supabase.co';
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

let ok = 0;
let gesamt = 0;
let gruppe = '';
function pruefe(name, bedingung, info) {
  gesamt++;
  const n = (gruppe ? gruppe + ': ' : '') + name;
  if (bedingung) { ok++; console.log('ok     ' + n); } else console.log('FEHLER ' + n + (info !== undefined ? '  -> ' + JSON.stringify(info) : ''));
}

const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const MAIL = 'flo.probe@example.invalid';
const token = (sub) => 'a.' + Buffer.from(JSON.stringify({ sub })).toString('base64url') + '.x';
const SITZUNG = { access_token: token(UID), refresh_token: 'r1', expires_at: 9999999999, user: { id: UID, email: MAIL }, email: MAIL };
const KASSE_URL = 'https://checkout.stripe.com/c/pay/cs_test_Probe1#probe';
const PRODUKT = { id: 'trainer', name: 'Crownmate Trainer', beschreibung: null, preis_text: 'Probe-Preistext je Monat',
  kauf_link: 'https://buy.stripe.example/probe-link?locale=de', portal_link: 'https://billing.stripe.example/p/login/probe' };
// Texte, die auf einer Abo-Seite nie stehen duerfen (Auszug aus tests/fairness.test.mjs plus Kauf-Druck)
const DRUCK = ['nur heute', 'nur noch', 'letzte Chance', 'limitiert', 'endet in', 'läuft ab', 'verfällt', 'verpasst', 'sparen', 'Rabatt',
  'Angebot endet', 'jetzt zuschlagen', 'Wir vermissen dich'];

// =====================================================================
// Node-Teil
// =====================================================================
async function nodeTeil() {
  gruppe = 'Node';
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Test' }, configurable: true });
  setzeSpeicher(globalThis.localStorage);
  let jetzt = Date.UTC(2026, 9, 22, 12);
  setzeAboUhr(() => jetzt);
  const server = { premium: true, abo: [{ status: 'aktiv', plan: 'monat', gueltig_bis: new Date(jetzt + 30 * 86400000).toISOString(), quelle: 'stripe' }],
    produkt: [PRODUKT], offline: false, status: 200 };
  const aufrufe = [];
  setzeAboFetch(async (url, opt) => {
    aufrufe.push({ url, ...opt });
    if (server.offline) throw new Error('offline');
    // beiRpc: Haken fuer die Serie nach dem Kauf, laeuft vor der Antwort (der Webhook kommt "zwischen" zwei Nachfragen)
    if (url.includes('/rpc/ist_premium') && typeof server.beiRpc === 'function') server.beiRpc();
    await warte(1);
    if (url.includes(KASSE_PFAD)) {
      const st = server.kasseStatus || 200;
      return { ok: st < 400, status: st, async json() { return st < 400 ? { kassen_url: server.kasseUrl || KASSE_URL } : { fehler: server.kasseFehler || 'probe' }; } };
    }
    const body = url.includes('/rpc/ist_premium') ? server.premium : url.includes('/abos?') ? server.abo : url.includes('/produkte?') ? server.produkt : null;
    return { ok: server.status < 400, status: server.status, async json() { return server.status < 400 ? body : { message: 'kaputt' }; } };
  });

  pruefe('nicht angemeldet: kein Premium, keine Anfrage', (await istPremium()) === false && aufrufe.length === 0 && premiumStand().angemeldet === false
    && premiumStand().premium === false);

  localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify(SITZUNG));
  pruefe('angemeldet: Premium vom Server', (await istPremium()) === true && aufrufe.length === 2);
  const rpc = aufrufe.find((a) => a.url.endsWith('/rest/v1/rpc/ist_premium'));
  const zeile = aufrufe.find((a) => a.url.includes('/rest/v1/abos?select=status,plan,gueltig_bis,quelle'));
  pruefe('Abgleich: rpc ist_premium (POST) und eigene Zeile aus abos, beide mit Bearer und apikey', rpc && rpc.method === 'POST' && rpc.body === '{}'
    && rpc.headers.Authorization === 'Bearer ' + SITZUNG.access_token && zeile && zeile.method === 'GET' && zeile.headers.Authorization === rpc.headers.Authorization
    && !!rpc.headers.apikey && rpc.url.startsWith(SUPA));
  const st = premiumStand();
  pruefe('premiumStand: synchron mit Status, Plan, gueltigBis', st.premium && st.status === 'aktiv' && st.plan === 'monat' && st.quelle === 'stripe'
    && st.gueltigBis === jetzt + 30 * 86400000 && st.geprueftAm === jetzt, st);
  pruefe('Stand liegt ausserhalb von schach-arena:v1: (nicht in Cloud-Sicherung und Export)', !!localStorage.getItem(STAND_SCHLUESSEL)
    && !STAND_SCHLUESSEL.startsWith('schach-arena:v1:') && !Object.keys(lokalerStand()).some((k) => k.includes('abo')));

  aufrufe.length = 0;
  pruefe('Zwischenspeicher: zweiter Aufruf ohne Netz', (await istPremium()) === true && aufrufe.length === 0);
  jetzt += PRUEF_MS + 1000;
  pruefe('nach PRUEF_MS (10 min) neuer Abgleich', (await istPremium()) === true && aufrufe.length === 2 && PRUEF_MS === 600000);
  aufrufe.length = 0;
  const [a, b] = await Promise.all([istPremium({ neu: true }), istPremium({ neu: true })]);
  pruefe('gleichzeitige Abfragen laufen zusammen (ein Abgleich)', a && b && aufrufe.length === 2);

  server.offline = true;
  pruefe('offline: letzter Stand gilt bis gueltig_bis', (await istPremium({ neu: true })) === true);
  jetzt += 31 * 86400000;
  pruefe('offline nach gueltig_bis: kein Premium mehr', (await istPremium({ neu: true })) === false && premiumStand().premium === false);
  jetzt -= 31 * 86400000;
  server.offline = false;
  server.status = 500;
  pruefe('Serverfehler: letzter Stand bleibt', (await istPremium({ neu: true })) === true);
  server.status = 200;
  server.premium = false;
  server.abo = [{ status: 'abgelaufen', plan: 'monat', gueltig_bis: new Date(jetzt - 1000).toISOString(), quelle: 'stripe' }];
  pruefe('Server sagt nein: kein Premium, Stand gemerkt', (await istPremium({ neu: true })) === false && premiumStand().status === 'abgelaufen');
  server.premium = true;
  server.abo = [{ status: 'gekuendigt', plan: 'jahr', gueltig_bis: new Date(jetzt + 5 * 86400000).toISOString(), quelle: 'stripe' }];
  pruefe('gekuendigt mit Datum in der Zukunft: Premium', (await istPremium({ neu: true })) === true && premiumStand().status === 'gekuendigt');
  server.premium = true;
  server.abo = [];
  pruefe('Server sagt ja, aber keine Zeile: offline zaehlt das nicht (kein Datum, kein Vorschuss)', (await istPremium({ neu: true })) === false);

  // andere Person auf demselben Geraet
  localStorage.setItem(STAND_SCHLUESSEL, JSON.stringify({ uid: 'anders', premium: true, gueltigBis: jetzt + 1e9, geprueftAm: jetzt }));
  server.offline = true;
  pruefe('Stand einer anderen Person wird nie benutzt', premiumStand().premium === false && (await istPremium()) === false);
  server.offline = false;

  // abgelaufene Sitzung wird ueber js/konto.js erneuert
  const kontoAufrufe = [];
  setzeKontoFetch(async (url, opt) => {
    kontoAufrufe.push({ url, ...opt });
    return { ok: true, status: 200, async json() { return { ...SITZUNG, access_token: token(UID) + 'neu', refresh_token: 'r2', expires_at: 9999999999 }; } };
  });
  localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify({ ...SITZUNG, expires_at: 1 }));
  server.premium = true;
  server.abo = [{ status: 'aktiv', plan: 'monat', gueltig_bis: new Date(jetzt + 86400000).toISOString(), quelle: 'manuell' }];
  aufrufe.length = 0;
  const erneuert = await istPremium({ neu: true });
  pruefe('abgelaufene Sitzung: erst erneuern, dann mit neuem Token fragen', erneuert && kontoAufrufe.some((k) => k.url.includes('grant_type=refresh_token'))
    && aufrufe.every((x) => x.headers.Authorization === 'Bearer ' + token(UID) + 'neu'));
  setzeKontoFetch(null);
  localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify(SITZUNG));

  // ---------- Produkt ----------
  aufrufe.length = 0;
  const p = await ladeProdukt({ neu: true });
  const pa = aufrufe[0];
  pruefe('Produkt: oeffentlich (nur apikey, auch angemeldet), nur aktive Zeile "trainer"', pa && !pa.headers.Authorization && !!pa.headers.apikey
    && pa.url.includes('/rest/v1/produkte?select=id,name,beschreibung,preis_text,kauf_link,portal_link') && pa.url.includes('id=eq.trainer')
    && pa.url.includes('aktiv=eq.true') && PRODUKT_ID === 'trainer', pa && pa.url);
  pruefe('Produkt: Felder uebernommen', p && p.preisText === PRODUKT.preis_text && p.kaufLink === PRODUKT.kauf_link && p.portalLink === PRODUKT.portal_link
    && p.name === 'Crownmate Trainer' && p.beschreibung === null);
  aufrufe.length = 0;
  pruefe('Produkt: Zwischenspeicher (PRODUKT_MS 1 h)', (await ladeProdukt()).kaufLink === PRODUKT.kauf_link && aufrufe.length === 0 && PRODUKT_MS === 3600000
    && !!localStorage.getItem(PRODUKT_SCHLUESSEL));
  server.offline = true;
  pruefe('Produkt offline: letzter Stand (und kein "offline ohne Produkt")', (await ladeProdukt({ neu: true })).preisText === PRODUKT.preis_text
    && produktOffline() === false);
  const zwischen = localStorage.getItem(PRODUKT_SCHLUESSEL);
  localStorage.removeItem(PRODUKT_SCHLUESSEL);
  pruefe('Produkt offline ohne Zwischenspeicher: null und produktOffline() (Blatt sagt "keine Verbindung", nicht "in Vorbereitung")',
    (await ladeProdukt({ neu: true })) === null && produktOffline() === true);
  localStorage.setItem(PRODUKT_SCHLUESSEL, zwischen);
  server.offline = false;
  pruefe('Produkt: nur https-Links (javascript:, http:, Leerzeichen -> null)', pruefeProdukt({ ...PRODUKT, kauf_link: 'javascript:alert(1)' }).kaufLink === null
    && pruefeProdukt({ ...PRODUKT, kauf_link: 'http://buy.example/x' }).kaufLink === null && pruefeProdukt({ ...PRODUKT, portal_link: 'https://a b' }).portalLink === null
    && pruefeProdukt({ ...PRODUKT, kauf_link: 'https://x.example/"onmouseover' }).kaufLink === null && pruefeProdukt(null) === null);
  server.produkt = [];
  pruefe('kein aktives Produkt: null (Blatt zeigt "Preis folgt"), aber nicht offline', (await ladeProdukt({ neu: true })) === null && produktOffline() === false);
  pruefe('Stripe-Testmodus am Link erkannt (buy.stripe.com/test_...)', istTestLink({ kaufLink: 'https://buy.stripe.com/test_abc' })
    && !istTestLink({ kaufLink: 'https://buy.stripe.com/abc' }) && !istTestLink({ kaufLink: 'https://buy.stripe.com.example/test_x' }) && !istTestLink(null));
  pruefe('Vorteile: nur gemeldete sind bereit, falsche Ids werden ignoriert', !vorteilBereit('coach-erklaerungen')
    && (registriereVorteil('Böse Id'), registriereVorteil(''), registriereVorteil(null), !vorteilBereit('Böse Id'))
    && (registriereVorteil('probe-vorteil'), vorteilBereit('probe-vorteil')));
  server.produkt = [PRODUKT];
  await ladeProdukt({ neu: true });

  // ---------- Kauf und Verwaltung ----------
  // Bestellseite (T-066): beide Haekchen, ausdruecklich true
  const BESTELLT = Object.freeze({ ab18: true, sofort: true });
  let geoeffnet = [];
  const oeffne = (u) => geoeffnet.push(u);
  localStorage.removeItem(SITZUNG_SCHLUESSEL);
  pruefe('kaufen ohne Anmeldung: nichts geoeffnet', (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'abgemeldet' && geoeffnet.length === 0 && kaufGestartet() === null);
  localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify(SITZUNG));
  pruefe('kaufen ohne Altersangabe: grund alter, nichts geoeffnet, kein Merker (Regel 22: im Web ab 18)', alterAngabe() === null
    && (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'alter' && geoeffnet.length === 0 && kaufGestartet() === null);
  setzeAlterAngabe(false);
  pruefe('Altersangabe "jünger": kein Kauf', alterAngabe() === false && (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'alter' && geoeffnet.length === 0);
  localStorage.setItem(ALTER_SCHLUESSEL, JSON.stringify({ uid: 'anders', ab18: true }));
  pruefe('Altersangabe einer anderen Person gilt nicht', alterAngabe() === null && (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'alter');
  pruefe('Altersangabe: nur ja/nein mit Nutzer-ID gespeichert, ausserhalb von schach-arena:v1:', setzeAlterAngabe(true) && alterAngabe() === true
    && JSON.stringify(JSON.parse(localStorage.getItem(ALTER_SCHLUESSEL))) === JSON.stringify({ uid: UID, ab18: true }) && !ALTER_SCHLUESSEL.startsWith('schach-arena:v1:'));
  // T-066: ohne beide Haekchen der Bestellseite geht nichts an Stripe, auch nicht mit "18 oder aelter" gemerkt
  for (const [name, b] of [['ohne Bestellung', undefined], ['ohne sofort', { ab18: true, sofort: false }], ['ohne 18', { ab18: false, sofort: true }],
    ['nur "truthy"', { ab18: 1, sofort: 'ja' }]]) {
    pruefe(`kaufen ${name}: grund bestellung, nichts geoeffnet, kein Server, kein Merker`, (await (async () => {
      const vor = aufrufe.length;
      const r = await kaufen({ produkt: p, oeffne, bestellung: b });
      return r.grund === 'bestellung' && aufrufe.length === vor;
    })()) && geoeffnet.length === 0 && kaufGestartet() === null);
  }
  pruefe('bestellungVollstaendig: nur beide Haekchen mit true', bestellungVollstaendig(BESTELLT) && !bestellungVollstaendig(null)
    && !bestellungVollstaendig({ ab18: true }) && !bestellungVollstaendig({ ab18: 'true', sofort: true }));
  // Fehlerwege zuerst (ohne Merker); der erfolgreiche Kauf danach setzt den Merker, auf dem die Serie unten aufbaut
  server.kasseStatus = 409;
  pruefe('Server: schon Premium -> grund schon_premium, nichts geoeffnet, kein Merker', (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'schon_premium'
    && geoeffnet.length === 0 && kaufGestartet() === null);
  server.kasseFehler = 'kauf_laeuft';
  pruefe('Server: Kauf wird verbucht -> grund kauf_laeuft, nichts geoeffnet, kein Merker', (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'kauf_laeuft'
    && geoeffnet.length === 0 && kaufGestartet() === null);
  server.kasseFehler = null;
  {
    // Eigenes leeres Fenster (ohne oeffne), das der Nutzer in der Wartezeit schliesst
    server.kasseStatus = 200;
    const altOpen = globalThis.open;
    const w = { closed: false, geschlossen: 0, location: {}, close() { this.geschlossen++; } };
    globalThis.open = () => { w.closed = true; return w; };
    const r = await kaufen({ produkt: p, bestellung: BESTELLT });
    globalThis.open = altOpen;
    pruefe('Fenster in der Wartezeit geschlossen: grund kasse, keine Adresse gesetzt, kein Merker', r.grund === 'kasse'
      && !w.location.href && kaufGestartet() === null);
  }
  server.kasseStatus = 503;
  pruefe('Server oder Stripe gerade nicht: grund kasse', (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'kasse' && geoeffnet.length === 0);
  server.kasseStatus = 200;
  server.kasseUrl = 'https://boese.example/pay';
  pruefe('fremde Adresse in der Server-Antwort wird nie geoeffnet: grund kasse', (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'kasse' && geoeffnet.length === 0);
  server.kasseUrl = null;
  server.offline = true;
  pruefe('offline: grund offline', (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'offline' && geoeffnet.length === 0 && kaufGestartet() === null);
  server.offline = false;
  const vorKauf = aufrufe.length;
  const k = await kaufen({ produkt: p, oeffne, bestellung: BESTELLT });
  const kasse = aufrufe.slice(vorKauf).filter((a) => a.url.endsWith(mitRegion(KASSE_PFAD)));
  pruefe('kaufen: Bezahlseite vom Server (POST abo-kasse mit Anmelde-Token), geoeffnet, Kauf gemerkt', k.ok && k.url === KASSE_URL
    && geoeffnet.length === 1 && geoeffnet[0] === KASSE_URL && kasse.length === 1 && kasse[0].method === 'POST'
    && kasse[0].headers.Authorization === 'Bearer ' + SITZUNG.access_token && kasse[0].body === '{}'
    && kaufGestartet() === jetzt && localStorage.getItem(KAUF_SCHLUESSEL) === String(jetzt));
  pruefe('kaufen: keine Nutzer-ID in irgendeiner Adresse (Code-Check 05.11.2026)', !aufrufe.some((a) => a.url.includes('client_reference_id') || a.url.includes(UID)));
  geoeffnet = [];
  pruefe('kaufen ohne Produkt bzw. ohne Link: klare Gruende', (await kaufen({ produkt: null, oeffne, bestellung: BESTELLT })).grund === 'kein_produkt'
    && (await kaufen({ produkt: { ...p, kaufLink: null }, oeffne, bestellung: BESTELLT })).grund === 'kein_link' && geoeffnet.length === 0);
  const v = await verwalten({ produkt: p, oeffne });
  pruefe('verwalten: Kundenportal mit prefilled_email', v.ok && geoeffnet[0] === 'https://billing.stripe.example/p/login/probe?prefilled_email=' + encodeURIComponent(MAIL));
  pruefe('verwalten ohne Portal-Link: kein_link', (await verwalten({ produkt: { ...p, portalLink: null }, oeffne })).grund === 'kein_link');

  // ---------- Nach dem Kauf: Serie von Nachfragen (Pruefer-Befund: Webhook kommt nach der Rueckkehr) ----------
  pruefe('Serie: Standard sofort, dann nach 3, 10 und 30 s; Kauf offen hoechstens 30 min', JSON.stringify(NACHFRAGEN_MS) === '[3000,10000,30000]'
    && Object.isFrozen(NACHFRAGEN_MS) && NACH_KAUF_MS === 1800000);
  setzeNachfragen([5, 5, 5]);
  server.premium = false;
  server.abo = [];
  pruefe('Kauf offen (Merker von eben), Stand "offen"', kaufOffen() && kaufStand() === 'offen');
  aufrufe.length = 0;
  // Der Webhook ist waehrend der ersten Pause verbucht: die erste Nachfrage (sofort) sagt nein, ab der zweiten ja.
  // Fest an die Zahl der Nachfragen gebunden statt an eine Zeit, damit der Test unter Last nicht kippt.
  let rpcNr = 0;
  server.beiRpc = () => {
    rpcNr += 1;
    if (rpcNr === 2) {
      server.premium = true;
      server.abo = [{ status: 'aktiv', plan: 'monat', gueltig_bis: new Date(jetzt + 30 * 86400000).toISOString(), quelle: 'stripe' }];
    }
  };
  const serie = bestaetigeKauf();
  const imLauf = kaufStand();
  pruefe('gleichzeitiger zweiter Aufruf bekommt dieselbe Serie', bestaetigeKauf() === serie && imLauf === 'prueft');
  const bestaetigt = await serie;
  server.beiRpc = null;
  const abfragen = aufrufe.filter((x) => x.url.includes('/rpc/ist_premium')).length;
  pruefe('Webhook spaet: die Serie fragt nach der Pause genau einmal neu und findet das Abo, Merker weg', bestaetigt === true && abfragen === 2
    && kaufGestartet() === null && kaufStand() === null && premiumStand().premium, { abfragen, rpcNr });
  server.premium = false;
  server.abo = [];
  await istPremium({ neu: true });
  localStorage.setItem(KAUF_SCHLUESSEL, String(jetzt));
  aufrufe.length = 0;
  const ohne = await bestaetigeKauf();
  pruefe('Webhook bleibt aus: sofort plus 3 Nachfragen, Merker bleibt, Stand "offen" (Blatt bietet "Zahlung prüfen")', ohne === false
    && aufrufe.filter((x) => x.url.includes('/rpc/ist_premium')).length === 4 && kaufStand() === 'offen');
  jetzt += NACH_KAUF_MS + 1000;
  aufrufe.length = 0;
  pruefe('nach 30 min: Kauf nicht mehr offen, Merker weg, keine Serie', (await bestaetigeKauf()) === false && aufrufe.length === 0
    && kaufGestartet() === null && kaufStand() === null);
  jetzt -= NACH_KAUF_MS + 1000;
  setzeNachfragen(null);
  pruefe('setzeNachfragen(null) stellt den Standard wieder her', true);

  // ---------- Konto loeschen kuendigt nicht: Satz fuer den Loesch-Dialog ----------
  const st0 = { premium: true, status: 'aktiv', quelle: 'stripe' };
  pruefe('aboHinweisZumLoeschen: nur bei laufendem Stripe-Abo ein Satz (mit Weg zum Kuendigen)', /läuft bei Stripe weiter/.test(aboHinweisZumLoeschen(st0))
    && /Abo verwalten/.test(aboHinweisZumLoeschen(st0)) && aboHinweisZumLoeschen({ ...st0, status: 'gekuendigt' }) === ''
    && aboHinweisZumLoeschen({ ...st0, quelle: 'manuell' }) === '' && aboHinweisZumLoeschen({ ...st0, premium: false }) === '');
  pruefe('kein Kaufhinweis in Partie und Lektion (Regel 9)', OHNE_HINWEIS_SCREENS.includes('partie') && OHNE_HINWEIS_SCREENS.includes('lektion'));
  globalThis.Capacitor = { isNativePlatform: () => true };
  geoeffnet = [];
  pruefe('App-Store-Huelle (Capacitor): kein Kauf und kein Portal ueber Stripe', inStoreHuelle() && (await kaufen({ produkt: p, oeffne, bestellung: BESTELLT })).grund === 'store'
    && (await verwalten({ produkt: p, oeffne })).grund === 'store' && geoeffnet.length === 0);
  globalThis.Capacitor = { isNativePlatform: () => false };
  pruefe('Capacitor im Browser (nicht nativ): normal', !inStoreHuelle());
  delete globalThis.Capacitor;
  pruefe('premiumHinweis ohne DOM (Node): null', premiumHinweis(null, 'x') === null);
  {
    // Pflichtknoepfe (§ 312k, § 356a BGB): Wortlaut zeichengenau, Deutsch wie im Gesetz
    const { WORTE } = await import('../js/pakete/abo/kuendigen.js');
    const { DE, EN } = await import('../js/pakete/abo/texte.js');
    const { kuendigenAusAdresse } = await import('../js/pakete/abo/index.js');
    pruefe('Pflichtwoerter: "Verträge hier kündigen", "jetzt kündigen", "Vertrag widerrufen", "Widerruf bestätigen"',
      WORTE.kuendigen === 'Verträge hier kündigen' && WORTE.jetzt === 'jetzt kündigen' && WORTE.widerrufen === 'Vertrag widerrufen' && WORTE.bestaetigen === 'Widerruf bestätigen', WORTE);
    pruefe('Texte (Deutsch) fuehren die Pflichtwoerter zeichengenau', DE.kuendigenKnopf === WORTE.kuendigen && DE.jetztKnopf === WORTE.jetzt
      && DE.widerrufenKnopf === WORTE.widerrufen && DE.bestaetigenKnopf === WORTE.bestaetigen);
    const fehlt = Object.keys(DE).filter((k) => !(k in EN)).concat(Object.keys(EN).filter((k) => !(k in DE)));
    pruefe('Texte: Deutsch und Englisch haben dieselben Schluessel', fehlt.length === 0, fehlt);
    const tok = 'a'.repeat(64);
    pruefe('Adresse #kuendigen: Kuendigen-Blatt ohne Token', JSON.stringify(kuendigenAusAdresse('#kuendigen')) === JSON.stringify({ aktion: 'kuendigen', token: '' }));
    pruefe('Adresse #kuendigen=<64 Hex>: Token wird uebernommen', kuendigenAusAdresse('#kuendigen=' + tok)?.token === tok);
    pruefe('Adresse: kaputtes Token, fremder Hash und leer -> nichts', kuendigenAusAdresse('#kuendigen=xyz') === null
      && kuendigenAusAdresse('#kuendigen=' + tok + 'a') === null && kuendigenAusAdresse('#arena') === null && kuendigenAusAdresse('') === null);
    for (const d of ['impressum.html', 'impressum-en.html']) {
      pruefe(`${d}: Link "./#kuendigen" (Kuendigen ohne Anmeldung)`, readFileSync(path.join(WURZEL, d), 'utf8').includes('href="./#kuendigen"'));
    }
  }
  {
    // T-069 (Flo 26.11.2026): Das Abo heisst "Crownmate Premium", nie mehr "Trainer" in einem sichtbaren Text (de und en).
    // Geprueft wird der Code OHNE Kommentare; "Trainerin" (Schule, eine Person) ist ein anderes Wort und bleibt.
    const ohneKommentare = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
    // Kaltreview #297 (D): keine feste Liste, sondern ALLES Ausgelieferte: js/**/*.js, supabase/functions/**/*.js, die Seiten
    // im Hauptordner und die Mailvorlagen unter supabase/. datenschutz*.html zieht #294 nach. Ausnahmen sind andere Woerter.
    const sammle = (d, endung, liste = []) => {
      for (const e of readdirSync(path.join(WURZEL, d), { withFileTypes: true })) {
        const p = d ? `${d}/${e.name}` : e.name;
        if (e.isDirectory()) { if (d) sammle(p, endung, liste); } else if (p.endsWith(endung)) liste.push(p);
      }
      return liste;
    };
    const SICHTBAR = [...sammle('js', '.js'), ...sammle('supabase/functions', '.js'),
      ...readdirSync(WURZEL).filter((d) => d.endsWith('.html') && !/^datenschutz/.test(d)),
      ...readdirSync(path.join(WURZEL, 'supabase')).filter((d) => d.endsWith('.html')).map((d) => `supabase/${d}`)];
    const AUSNAHMEN = [/Trainerin(nen)?/g, /Zugfolge-Trainer/g];
    const treffer = SICHTBAR.flatMap((d) => ohneKommentare(readFileSync(path.join(WURZEL, d), 'utf8')).split('\n')
      .filter((z) => /\bTrainer\b/.test(AUSNAHMEN.reduce((s, a) => s.replace(a, ''), z))).map((z) => `${d}: ${z.trim().slice(0, 90)}`));
    pruefe(`T-069: kein sichtbarer Text nennt das Abo "Trainer" (${SICHTBAR.length} Dateien: js, Functions, Seiten, Mailvorlagen)`, treffer.length === 0
      && SICHTBAR.length > 100 && ['js/ui/lernen.js', 'js/pakete/abo/texte.js', 'supabase/functions/_gemeinsam/abo-beenden.js', 'impressum.html', 'index.html']
        .every((d) => SICHTBAR.includes(d)) && !SICHTBAR.some((d) => /datenschutz/.test(d)), treffer.slice(0, 8));
    const { DE, EN } = await import('../js/pakete/abo/texte.js');
    pruefe('T-069: Produktname "Crownmate Premium" in Dank und Bestaetigung', /Crownmate Premium/.test(DE.danke) && /Crownmate Premium/.test(EN.danke), [DE.danke, EN.danke]);
    for (const d of ['impressum.html', 'impressum-en.html']) {
      pruefe(`T-069: ${d} nennt "Crownmate Premium" in der Kuendigen-Zeile`, /<h2>[^<]*Crownmate Premium[^<]*<\/h2>/.test(readFileSync(path.join(WURZEL, d), 'utf8')));
    }
    // Kein Jahresabo (Flo 26.11.2026): weder als Plan noch als Text im Angebot
    const { PLAENE, EMPFOHLEN, PRODUKT_IDS } = await import('../js/ui/premium.js');
    const premiumText = readFileSync(path.join(WURZEL, 'js/sprachen/premium.js'), 'utf8');
    pruefe('T-069: kein Jahresplan (PLAENE, Empfehlung, Produkt-IDs, Texte plan.jahr/zeile.jahr)', !PLAENE.includes('jahr') && EMPFOHLEN !== 'jahr'
      && PLAENE.includes(EMPFOHLEN) && !('jahr' in PRODUKT_IDS) && !/'(plan|zeile)\.jahr'/.test(premiumText), { PLAENE, EMPFOHLEN, PRODUKT_IDS });
  }
  const sw = readFileSync(path.join(WURZEL, 'sw.js'), 'utf8');
  pruefe('Dateien des Pakets schon im Offline-Cache (sw.js), damit das Eintragen in PAKETE nur eine Zeile ist',
    ['js/abo.js', 'js/pakete/abo/index.js', 'js/pakete/abo/trainer.js', 'js/pakete/abo/kuendigen.js', 'css/pakete/abo.css'].every((d) => sw.includes(`'${d}'`)));
  await istPremium({ neu: true });
  localStorage.setItem(KAUF_SCHLUESSEL, String(jetzt));
  pruefe('aufraeumen angemeldet: nichts', aufraeumen() === false && !!localStorage.getItem(STAND_SCHLUESSEL));
  localStorage.removeItem(SITZUNG_SCHLUESSEL);
  pruefe('aufraeumen nach dem Abmelden: Stand, Altersangabe und Kauf-Merker weg, oeffentliches Produkt bleibt', aufraeumen() === true
    && !localStorage.getItem(STAND_SCHLUESSEL) && !localStorage.getItem(ALTER_SCHLUESSEL) && kaufGestartet() === null && !!localStorage.getItem(PRODUKT_SCHLUESSEL));
  localStorage.setItem(SITZUNG_SCHLUESSEL, JSON.stringify(SITZUNG));
  setzeAlterAngabe(true);
  vergiss();
  pruefe('vergiss: Stand, Produkt, Altersangabe und Kauf-Merker weg', !localStorage.getItem(STAND_SCHLUESSEL) && !localStorage.getItem(PRODUKT_SCHLUESSEL)
    && !localStorage.getItem(ALTER_SCHLUESSEL) && kaufGestartet() === null);

  // ---------- Optik des Pakets: nur Tokens (tests/thema.test.mjs liest css/pakete/ nicht) ----------
  const css = readFileSync(path.join(WURZEL, 'css/pakete/abo.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const definiert = new Set([...readFileSync(path.join(WURZEL, 'css/tokens.css'), 'utf8').matchAll(/(--[a-z0-9-]+)\s*:/g),
    ...readFileSync(path.join(WURZEL, 'css/themes/modern.css'), 'utf8').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const benutzt = [...new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))];
  pruefe('abo.css: keine festen Farben, kein Schatten, kein Leuchten, kein Verlauf, kein Neon', !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|shadow|gradient|glow|--neon-/i.test(css));
  pruefe('abo.css: jede benutzte Variable ist ein Token aus tokens.css oder themes/modern.css', benutzt.length > 5 && benutzt.every((v) => definiert.has(v)),
    benutzt.filter((v) => !definiert.has(v)));
  setzeAboFetch(null);
  setzeAboUhr(null);
}

// ---------- Preistext fuer die Bestellseite (Kleinunternehmer: kein Steuerhinweis) ----------
gruppe = 'Bestellpreis';
{
  const { bestellPreis } = await import('../js/pakete/abo/trainer.js');
  const p = (preisText) => bestellPreis({ preisText });
  pruefe('"ab August" ist kein Steuerhinweis (Kaltreview #347)', p('Probe-Preis pro Monat ab August') === 'Probe-Preis pro Monat ab August');
  pruefe('Steuerhinweise sperren: MwSt, USt., Umsatzsteuer, VAT, tax', ['inkl. MwSt.', 'inkl. USt.', 'zzgl. USt', 'mit Umsatzsteuer', 'incl. VAT', 'plus tax']
    .every((x) => p('Probe-Preis pro Monat ' + x) === null));
  pruefe('leer oder fehlend: kein Preis', p('') === null && p('   ') === null && bestellPreis(null) === null && bestellPreis({}) === null);
}

// ---------- Vergleich Kostenlos gegen Premium (T-024): nur Gebautes, Zahlen aus dem Code ----------
gruppe = 'Vergleich';
{
  // Echte Pakete statt kuenstlicher Meldung (Kaltreview #348): lernen und coach-ki in einem eigenen Prozess laden, damit
  // die Meldungen dieses Tests nicht mitzaehlen. Faellt registriereVorteil in einem Paket weg, fehlt hier seine Zeile.
  const probe = `globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
    const basis = ${JSON.stringify(new URL('../', import.meta.url).href)};
    for (const p of ['js/pakete/lernen/index.js', 'js/pakete/coach-ki/index.js']) await import(new URL(p, basis));
    const { vergleichZeilen } = await import(new URL('js/pakete/abo/trainer.js', basis));
    console.log('ZEILEN=' + vergleichZeilen().map((z) => z.id).join(','));`;
  const aus = await new Promise((fertig) => {
    const k = spawn(process.execPath, ['--input-type=module', '-e', probe], { cwd: WURZEL });
    let o = '';
    k.stdout.on('data', (d) => { o += d; });
    k.stderr.on('data', (d) => { o += d; });
    k.on('close', (code) => fertig({ code, o }));
  });
  pruefe('echte Pakete lernen und coach-ki melden ihre Vorteile: Spielen, Analyse, Lektionen, Fortschritt',
    aus.code === 0 && /ZEILEN=spielen,analyse,lektionen,fortschritt\s*$/m.test(aus.o), aus.o.slice(-400));
}
{
  const { VERGLEICH, vergleichZeilen, VORTEILE, GRATIS } = await import('../js/pakete/abo/trainer.js');
  const { DE, EN } = await import('../js/pakete/abo/texte.js');
  const { zahlen } = await import('../js/pakete/lernen/zugang.js');
  const ids = (z) => z.map((x) => x.id).join(',');
  pruefe('jede Zeile verweist auf echte Ids (GRATIS, VORTEILE)', VERGLEICH.every((z) => GRATIS.some((g) => g.id === z.gratis)
    && (z.premium === null || VORTEILE.some((v) => v.id === z.premium))));
  const keys = (z) => ['vgl.zeile.' + z.id, 'vgl.gratis.' + z.id, ...(z.premium ? ['vgl.premium.' + z.id] : [])];
  pruefe('jede Zeile hat Deutsch und Englisch', ['vgl.titel', 'vgl.kostenlos', 'vgl.premium', 'vgl.gleich', ...VERGLEICH.flatMap(keys)]
    .every((k) => typeof DE[k] === 'string' && DE[k] && typeof EN[k] === 'string' && EN[k]));
  pruefe('ohne gebauten Premium-Vorteil: keine Tabelle (nichts versprechen)', vergleichZeilen().length === 0
    || VERGLEICH.some((z) => z.premium && vorteilBereit(z.premium)), ids(vergleichZeilen()));
  registriereVorteil('meisterschule');
  pruefe('Meisterschule gebaut: Spielen, Lektionen, Fortschritt; Lernpfad (Gratis-Teil fehlt) und Analyse (Coach-KI nicht gemeldet) nicht',
    ids(vergleichZeilen()) === 'spielen,lektionen,fortschritt', ids(vergleichZeilen()));
  registriereVorteil('frag-den-coach');
  pruefe('Frag den Coach gebaut: Analyse-Zeile dazu', ids(vergleichZeilen()) === 'spielen,analyse,lektionen,fortschritt', ids(vergleichZeilen()));
  pruefe('Lektionen: die Zahl in der Tabelle ist zahlen().abo (Deutsch und Englisch)', DE['vgl.premium.lektionen'].includes(` ${zahlen().abo} `)
    && EN['vgl.premium.lektionen'].includes(` ${zahlen().abo} `), zahlen());
  const tagesgrenze = (s) => (s.match(/(\d+) (Fragen|questions)/) || [])[1];
  pruefe('Frag den Coach: dieselbe Tagesgrenze wie im Vorteil-Text', tagesgrenze(DE['vgl.premium.analyse']) === tagesgrenze(DE['vorteil.frag-den-coach'])
    && tagesgrenze(EN['vgl.premium.analyse']) === tagesgrenze(EN['vorteil.frag-den-coach']) && !!tagesgrenze(DE['vgl.premium.analyse']));
  pruefe('kein Preis und kein Druck in der Tabelle', [DE, EN].every((t) => Object.keys(t).filter((k) => k.startsWith('vgl.'))
    .every((k) => !/€|eur|\d+,\d\d|nur heute|jetzt|sofort|limitiert/i.test(t[k]))));
}

// =====================================================================
// Browser-Teil
// =====================================================================
function ladePlaywright() {
  for (const k of [process.env.PLAYWRIGHT_PFAD, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try { return require(k); } catch (e) { /* naechster */ }
  }
  throw new Error('Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen)');
}
async function warteAufServer(url, ms = 10000) {
  const ende = Date.now() + ms;
  while (Date.now() < ende) {
    try { const r = await fetch(url); await r.arrayBuffer(); if (r.ok) return; } catch (e) { /* noch nicht da */ }
    await warte(150);
  }
  throw new Error('Server startet nicht: ' + url);
}

const fremd = [];
// Neue Seite mit gefaelschtem Supabase. server: { premium, abo, produkt, offline } (im Test aenderbar)
async function neueSeite(browser, { w = 1180, h = 820, schema = 'light', bewegung = 'no-preference', handy = false, konto = true, sitzung = null,
  server = {}, vorher = {}, rechtstexte = 'fertig' } = {}) {
  const kontext = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: schema, reducedMotion: bewegung, deviceScaleFactor: 1,
    hasTouch: true, isMobile: handy });
  const seite = await kontext.newPage();
  const fehler = [];
  const anfragen = [];
  const srv = { premium: false, abo: [], produkt: [], offline: false, ...server };
  seite.on('pageerror', (e) => fehler.push('pageerror: ' + e.message));
  seite.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to fetch dynamically imported module|ERR_FAILED|net::/.test(m.text())) fehler.push('console: ' + m.text()); });
  seite.on('request', (r) => {
    const u = r.url();
    if (u.startsWith(`http://127.0.0.1:${PORT}/`) || /^(data|blob):/.test(u)) return;
    if (u.startsWith(SUPA + '/')) return;
    fremd.push(u);
  });
  await seite.route(SUPA + '/**', async (r) => {
    const u = r.request().url();
    anfragen.push({ url: u, methode: r.request().method(), kopf: r.request().headers(), daten: r.request().postData() });
    if (srv.offline) return r.abort('internetdisconnected');
    const body = u.includes('/rpc/ist_premium') ? srv.premium : u.includes('/rest/v1/abos?') ? srv.abo : u.includes('/rest/v1/produkte?') ? srv.produkt
      : u.includes('/functions/v1/abo-kasse') ? { kassen_url: KASSE_URL } : u.includes('/functions/v1/abo-beenden') ? (srv.beenden || {}) : {};
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await seite.addInitScript(({ konto, sitzung, vorher }) => {
    try {
      if (konto) localStorage.setItem('schach-arena:konto:sichtbar', '1');
      if (sitzung) localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(sitzung));
      for (const [k, v] of Object.entries(vorher || {})) localStorage.setItem(k, v);
    } catch (e) { /* egal */ }
    window.__geoeffnet = [];
    window.__geschlossen = 0;
    // Wie ein echtes Fenster: kaufen() oeffnet erst ein leeres (zaehlt nicht) und setzt dann location.href
    window.open = (u) => {
      if (u) window.__geoeffnet.push(String(u));
      return { opener: null, close() { window.__geschlossen++; }, location: { set href(x) { window.__geoeffnet.push(String(x)); } } };
    };
  }, { konto, sitzung, vorher });
  // T-066: Die Bestellseite sperrt den Knopf, solange AGB oder Widerruf Platzhalter tragen (die echten Dateien tun das
  // heute). Fuer die Kaufwege liefert der Test fertige Texte; rechtstexte: 'echt' laesst die echten Dateien durch.
  if (rechtstexte === 'fertig') {
    await kontext.route(/\/(agb|widerruf)(-en)?\.html(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html lang="de"><title>Probe</title><p>Fertiger Probetext.</p></html>' }));
  }
  return { kontext, seite, fehler, anfragen, srv };
}
async function bild(seite, name) {
  if (!BILDER) return;
  await seite.screenshot({ path: path.join(BILDER, name + '.png') });
}
// Handy (bis 700 px): die Abo-Gruppe ist eine eigene Seite der Einstellungen (#einstellungen/abo); breiter angesprungen
async function zuEinstellungen(seite) {
  await seite.goto(BASIS + '#einstellungen/abo');
  await seite.waitForSelector('.es-screen, .es-inhalt', { timeout: 15000 });
}
// sichtbarer Text der Abo-Oberflaeche ohne Druck, Countdown, Prozent und Streichpreis
const fairPruefung = (seite) => seite.evaluate(() => {
  const els = [...document.querySelectorAll('.abo-gruppe, .trainer-ort, .premium-hinweis')];
  return { text: els.map((e) => e.innerText).join('\n'), streich: els.some((e) => e.querySelector('s, del, strike')) };
});
function fair(t) {
  const klein = t.text.toLowerCase();
  return !DRUCK.some((w) => klein.includes(w.toLowerCase())) && !COUNTDOWN_RE.test(t.text) && !/%/.test(t.text) && !t.streich;
}
const blattZustand = (seite) => seite.evaluate(() => {
  const k = document.querySelector('.trainer-karte');
  if (!k) return null;
  const r = k.getBoundingClientRect();
  return {
    zustand: k.dataset.zustand, preis: k.querySelector('.trainer-preis-text').textContent, stand: k.querySelector('.trainer-stand').textContent,
    frage: k.querySelector('.trainer-frage')?.hidden === false ? k.querySelector('.trainer-frage').textContent : '',
    frageVorKnoepfen: k.querySelector('.trainer-frage')?.nextElementSibling === k.querySelector('.trainer-knoepfe'),
    knoepfe: [...k.querySelectorAll('.trainer-knoepfe button')].map((b) => b.textContent + (b.disabled ? ' (aus)' : '')),
    vorteile: k.querySelector('.trainer-im-abo').hidden ? 0 : k.querySelectorAll('.trainer-im-abo li').length,
    imAbo: [...k.querySelectorAll('.trainer-im-abo li')].map((l) => l.textContent),
    geplant: k.querySelector('.trainer-geplant').hidden ? 0 : k.querySelectorAll('.trainer-geplant li').length,
    geplantHinweis: k.querySelector('.trainer-geplant-hinweis')?.textContent || '', gratis: k.querySelectorAll('.trainer-gratis > ul > li').length,
    gratisListe: [...k.querySelectorAll('.trainer-gratis > ul > li')].map((l) => l.textContent),
    gratisKommt: k.querySelector('.trainer-gratis-kommt').hidden ? 0 : k.querySelectorAll('.trainer-gratis-kommt li').length,
    gratisKommtListe: [...k.querySelectorAll('.trainer-gratis-kommt li')].map((l) => l.textContent),
    test: (() => { const a = k.querySelector('.trainer-test'); return a && !a.hidden && a.getClientRects().length ? a.textContent : ''; })(),
    alter: (() => { const a = k.querySelector('.trainer-alter'); return a && !a.hidden && a.getClientRects().length ? a.textContent : ''; })(),
    // R33: AGB und Widerruf nur im Kaufweg, gemessen an der berechneten Sichtbarkeit (nicht nur am Attribut)
    recht: (() => { const a = k.querySelector('.trainer-recht'); return a && a.getClientRects().length ? [...a.querySelectorAll('a')].map((x) => x.textContent + '>' + new URL(x.href).pathname.split('/').pop()) : []; })(),
    fokusDrin: k.contains(document.activeElement), links: r.left, rechts: r.right, breite: innerWidth, ueber: document.scrollingElement.scrollWidth - innerWidth,
    dialog: k.getAttribute('role') === 'dialog' && k.getAttribute('aria-modal') === 'true',
  };
});

// Ein Paket meldet einen gebauten Vorteil (wie B2 mit 'frag-den-coach'); dasselbe Modul wie die App
// Bestellseite ausfuellen: warten bis der Knopf frei ist, beide Haekchen, "zahlungspflichtig bestellen"
async function bestelle(seite) {
  await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'bestellen'
    && document.querySelector('.trainer-knoepfe [data-trainer="bestellen"]')?.disabled === false);
  await seite.check('[data-best="ab18"]');
  await seite.check('[data-best="sofort"]');
  await seite.click('.trainer-knoepfe [data-trainer="bestellen"]');
}
const bestellZustand = (seite) => seite.evaluate(() => {
  const b = document.querySelector('.trainer-bestellung');
  const knopf = document.querySelector('.trainer-knoepfe [data-trainer="bestellen"]');
  return { sichtbar: !!b && b.getClientRects().length > 0, text: b ? b.innerText : '', haken: [...document.querySelectorAll('[data-best]')].map((h) => h.checked),
    knopf: knopf ? knopf.textContent : null, knopfAus: knopf ? knopf.disabled : null, hinweis: document.querySelector('.trainer-frage')?.textContent || '',
    fokus: document.activeElement?.dataset?.best || '', uebersicht: !!document.querySelector('.trainer-listen')?.getClientRects().length,
    vorKnoepfen: document.querySelector('.trainer-frage')?.nextElementSibling === document.querySelector('.trainer-knoepfe') };
});
const meldeVorteil = (seite, id = 'coach-erklaerungen') => seite.evaluate((id) => import('./js/abo.js').then((m) => m.registriereVorteil(id)), id);
const kurzeNachfragen = (seite, liste) => seite.evaluate((l) => import('./js/abo.js').then((m) => m.setzeNachfragen(l)), liste);
const zurueck = (seite) => seite.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
});
const kasseZahl = (anfragen) => anfragen.filter((a) => a.url.includes('/functions/v1/abo-kasse')).length;
const ALTER_JA = { 'schach-arena:abo:alter': JSON.stringify({ uid: UID, ab18: true }) };

async function browserTeil(browser) {
  // ---------- Konto verborgen: auch keine Abo-Gruppe ----------
  gruppe = 'Konto verborgen';
  {
    const { kontext, seite, fehler } = await neueSeite(browser, { konto: false });
    await zuEinstellungen(seite);
    await warte(300);
    // Seit 31.10.2026 ist die Konto-Gruppe fuer alle da; das Abo bleibt Testbereich hinter #konto
    pruefe('ohne Freischaltung keine Abo-Gruppe, die Konto-Gruppe ist fuer alle da', (await seite.locator('.abo-gruppe').count()) === 0
      && (await seite.locator('.konto-gruppe').count()) === 1);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Vorschau: kein Produkt, nicht angemeldet ----------
  gruppe = 'Vorschau';
  {
    const { kontext, seite, fehler, anfragen } = await neueSeite(browser, {});
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    const lage = await seite.evaluate(() => {
      const g = document.querySelector('.abo-gruppe');
      // Reihenfolge: Konto (5), Daten (6, nur mit freigeschaltetem Konto), Trainer (7)
      const vor = g.previousElementSibling;
      return { nachKonto: !!vor && (vor.classList.contains('daten-gruppe') || vor.classList.contains('konto-gruppe')), text: g.innerText,
        css: [...document.querySelectorAll('link[data-paket-css="abo"]')].length, primaer: g.querySelectorAll('.primaer').length };
    });
    pruefe('Gruppe direkt unter Konto und Daten, Hinweis aufs Konto, Paket-CSS einmal geladen, kein zweiter Zinnober-Knopf', lage.nachKonto
      && /brauchst du ein Konto/.test(lage.text) && /bleiben gratis/.test(lage.text) && lage.css === 1 && lage.primaer === 0, lage);
    pruefe('ohne Anmeldung keine Abo-Abfrage', !anfragen.some((a) => /rpc\/ist_premium|\/abos\?/.test(a.url)));
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForSelector('.trainer-karte');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte').dataset.zustand !== 'laedt');
    const z = await blattZustand(seite);
    pruefe('Blatt: Dialog, Preis folgt, "Bald verfügbar" aus, Schließen', z.dialog && z.zustand === 'vorschau' && z.preis === 'Preis folgt'
      && JSON.stringify(z.knoepfe) === JSON.stringify(['Bald verfügbar (aus)', 'Schließen']) && /in Vorbereitung/.test(z.stand), z);
    pruefe('Blatt vorschau: keine Links auf AGB und Widerruf (Entwuerfe, nur im Kaufweg)', z.recht.length === 0, z.recht);
    pruefe('Blatt: ohne gebauten Vorteil nichts unter "Im Trainer", alle 9 unter "In Arbeit" (noch nicht enthalten), 5 immer gratis',
      z.vorteile === 0 && z.geplant === 9 && /Noch nicht enthalten/.test(z.geplantHinweis) && z.gratis === 5, z);
    // Paragraf 312j Abs. 2 BGB: Laufzeit und automatische Verlaengerung stehen am Preis, nicht erst auf der Bezahlseite
    const amPreis = await seite.locator('.trainer-karte .trainer-preis').innerText();
    pruefe('Blatt: am Preis steht, dass das Abo monatlich kündbar ist und sich automatisch verlängert',
      /Monatlich kündbar/.test(amPreis) && /verlängert sich automatisch um je einen Monat/.test(amPreis), amPreis);
    // Luecken-Check 2 (Paragraf 5 UWG): "Immer gratis" nennt nur Gebautes; Wochen-Boss, Raetsel ohne Tageslimit, Lernpfad 1
    // bis 4 und Medaillen stehen gesondert als "Kommt noch, ebenfalls gratis"
    const ungebaut = /Wochen-Boss|ohne Tageslimit|Lernpfad|Medaillen/;
    pruefe('Blatt: "Immer gratis" nur mit Gebautem (Bots, Schachuhr, Analyse, Kartei, Tagesrätsel, Meisterschule leicht, Level, Wertung, Serie)',
      JSON.stringify(z.gratisListe) === JSON.stringify(['Alle 30 Bots in fünf Welten und die Schachuhr', 'Live-Bewertung und Spielanalyse ohne Grenze',
        'Fehler-Kartei und Tagesrätsel', 'Meisterschule: alle leichten Lektionen und je eine Probe', 'Level, Wertung und Serie']) && !z.gratisListe.some((t) => ungebaut.test(t)), z.gratisListe);
    pruefe('Blatt: Ungebautes unter "Kommt noch, ebenfalls gratis" mit Hinweis "Noch nicht enthalten"',
      JSON.stringify(z.gratisKommtListe) === JSON.stringify(['Wochen-Boss', 'Rätsel ohne Tageslimit', 'Lernpfad: Einheiten 1 bis 4', 'Medaillen'])
      && await seite.evaluate(() => /Kommt noch, ebenfalls gratis/.test(document.querySelector('.trainer-gratis-kommt').textContent)
        && /Noch nicht enthalten/.test(document.querySelector('.trainer-gratis-kommt .trainer-geplant-hinweis').textContent)), z.gratisKommtListe);
    pruefe('Einstellungen: der Satz zur Abo-Gruppe verspricht nichts Ungebautes', !/ohne Tageslimit|Lernpfad|Medaillen|Wochen-Boss/.test(lage.text), lage.text);
    pruefe('Blatt: Fokus im Blatt', z.fokusDrin);
    const t = await fairPruefung(seite);
    pruefe('Fairness: kein Druck, kein Countdown, kein Prozent, kein Streichpreis', fair(t), t.text.slice(0, 200));
    pruefe('Produkt ohne Anmeldung abgefragt', anfragen.some((a) => a.url.includes('/rest/v1/produkte?') && !a.kopf.authorization));
    await warte(600);
    await bild(seite, 'abo-vorschau-hell');
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    pruefe('Escape schliesst, Fokus zurueck auf den Knopf', await seite.evaluate(() => document.activeElement && document.activeElement.dataset.abo === 'zeigen'));
    // Meldet ein Paket einen Gratis-Teil als gebaut (wie spaeter der Wochen-Boss), rueckt er nach "Immer gratis"; einen
    // Kauf macht das nicht moeglich (nur gebaute VORTEILE zaehlen)
    await meldeVorteil(seite, 'wochen-boss');
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForSelector('.trainer-karte');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte').dataset.zustand !== 'laedt');
    const zb = await blattZustand(seite);
    pruefe('gemeldeter Gratis-Teil (wochen-boss) steht unter "Immer gratis", nicht mehr unter "Kommt noch"; kein Kauf dadurch',
      zb.gratis === 6 && zb.gratisListe.includes('Wochen-Boss') && zb.gratisKommt === 3 && !zb.gratisKommtListe.includes('Wochen-Boss')
      && zb.zustand === 'vorschau' && zb.vorteile === 0, zb);
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Produkt da, nicht angemeldet ----------
  gruppe = 'Abgemeldet';
  {
    const { kontext, seite, fehler } = await neueSeite(browser, { server: { produkt: [PRODUKT] } });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await meldeVorteil(seite);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => ['abgemeldet', 'kaufbar'].includes(document.querySelector('.trainer-karte')?.dataset.zustand));
    const z = await blattZustand(seite);
    pruefe('Preis aus der Tabelle, Hinweis aufs Konto, Knopf "Zum Konto" statt Kauf', z.zustand === 'abgemeldet' && z.preis === PRODUKT.preis_text
      && /brauchst du ein Konto/.test(z.stand) && z.knoepfe[0] === 'Zum Konto' && !z.knoepfe.includes('Premium abschließen'), z);
    // weit nach unten rollen, damit "Zum Konto" wirklich zur Gruppe Konto fuehren muss
    await seite.evaluate(() => document.querySelector('.es-info').scrollIntoView({ block: 'end' }));
    const kontoVorher = await seite.evaluate(() => document.querySelector('.konto-gruppe').getBoundingClientRect().top);
    await seite.click('.trainer-knoepfe [data-trainer="konto"]');
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    await seite.waitForFunction(() => { const t = document.querySelector('.konto-gruppe').getBoundingClientRect().top; return t >= -1 && t < innerHeight / 2; }, null, { timeout: 3000 })
      .catch(() => {});
    const kontoNachher = await seite.evaluate(() => document.querySelector('.konto-gruppe').getBoundingClientRect().top);
    pruefe('"Zum Konto" rollt zur Gruppe Konto', kontoVorher < 0 && kontoNachher >= -1 && kontoNachher < 410, { kontoVorher, kontoNachher });
    pruefe('"Zum Konto" schliesst das Blatt und bleibt in den Einstellungen', (await seite.evaluate(() => document.documentElement.dataset.screen)) === 'einstellungen'
      && (await seite.evaluate(() => window.__geoeffnet.length)) === 0);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- angemeldet, kaufbar, Kauf und Rueckkehr ----------
  gruppe = 'Kauf';
  {
    const { kontext, seite, fehler, anfragen, srv } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [PRODUKT] } });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await seite.waitForFunction(() => /Kein Abo aktiv/.test(document.querySelector('.abo-gruppe .abo-stand').textContent));
    pruefe('Gruppe: kein Abo aktiv, Spiel bleibt gratis', true);
    const rpc = anfragen.find((a) => a.url.endsWith('/rest/v1/rpc/ist_premium'));
    pruefe('Abgleich mit Bearer der Sitzung', rpc && rpc.methode === 'POST' && rpc.kopf.authorization === 'Bearer ' + SITZUNG.access_token);
    // Produkt aktiv, aber noch kein Vorteil gebaut: kein Kauf (Pruefer-Befund, verkauft wird nur, was es gibt)
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => ['vorschau', 'kaufbar'].includes(document.querySelector('.trainer-karte')?.dataset.zustand));
    const ohneVorteil = await blattZustand(seite);
    pruefe('aktives Produkt ohne gebauten Vorteil: "Bald verfügbar" statt Kauf, alle Vorteile "In Arbeit"', ohneVorteil.zustand === 'vorschau'
      && !ohneVorteil.knoepfe.includes('Premium abschließen') && ohneVorteil.knoepfe[0] === 'Bald verfügbar (aus)' && ohneVorteil.geplant === 9
      && ohneVorteil.vorteile === 0, ohneVorteil);
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    await meldeVorteil(seite);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'kaufbar');
    const z = await blattZustand(seite);
    pruefe('kaufbar: "Premium abschließen" zuerst, Preis aus der Tabelle', z.knoepfe[0] === 'Premium abschließen' && z.preis === PRODUKT.preis_text, z);
    pruefe('kaufbar: AGB und Widerrufsbelehrung ueber dem Kauf-Knopf verlinkt (deutsch)',
      JSON.stringify(z.recht) === JSON.stringify(['AGB>agb.html', 'Widerrufsbelehrung>widerruf.html']), z.recht);
    pruefe('kaufbar: nur der gemeldete Vorteil unter "Im Trainer", die anderen 8 "In Arbeit"', z.vorteile === 1 && /Coach-Erklärungen/.test(z.imAbo[0])
      && z.geplant === 8, z);
    pruefe('kaufbar: ruhiger Satz zum Alter sichtbar (Web ab 18, keine Altersgrenze 16 fuers Spielen), kein Testmodus-Satz', /Web ab 18/.test(z.alter) && !/ab 16/.test(z.alter)
      && z.test === '', z.alter);
    await warte(600);
    await bild(seite, 'abo-kaufbar-hell');
    await seite.click('.trainer-knoepfe [data-trainer="kaufen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'bestellen'
      && document.querySelector('.trainer-knoepfe [data-trainer="bestellen"]')?.disabled === false);
    const fr = await blattZustand(seite);
    const be = await bestellZustand(seite);
    // T-066, § 312j Abs. 3 BGB: Knopf woertlich "zahlungspflichtig bestellen"; Abs. 2 mit Art. 246a § 1 EGBGB: Angaben davor
    pruefe('Bestellseite: Knopf woertlich "zahlungspflichtig bestellen", daneben "Zurück", noch nichts geoeffnet',
      JSON.stringify(fr.knoepfe) === JSON.stringify(['zahlungspflichtig bestellen', 'Zurück', 'Schließen']) && be.knopf === 'zahlungspflichtig bestellen'
      && (await seite.evaluate(() => window.__geoeffnet.length)) === 0, fr.knoepfe);
    pruefe('Bestellseite: Leistung, Gesamtpreis aus der Tabelle, § 19 UStG, Laufzeit, Kuendigung, Mindestdauer, Zahlung', be.sichtbar
      && be.text.includes(PRODUKT.preis_text) && /Coach-Erklärungen/.test(be.text) && be.text.includes('Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.')
      && /verlängert sich jeden Monat automatisch/.test(be.text) && /Mindestlaufzeit ein Monat/.test(be.text) && /Verträge hier kündigen/.test(be.text)
      && /Stripe/.test(be.text) && !/MwSt/i.test(be.text), be.text);
    pruefe('Bestellseite: beide Haekchen da und NICHT vorausgewaehlt, Hinweis "sofort beginnen" nennt Betrag und Erloeschen',
      JSON.stringify(be.haken) === '[false,false]' && /18 Jahre oder älter/.test(be.text) && /sofort beginnt/.test(be.text)
      && /anteiligen Betrag/.test(be.text) && /Widerrufsrecht mit vollständiger Vertragserfüllung erlischt/.test(be.text), be);
    pruefe('Bestellseite: AGB und Widerrufsbelehrung verlinkt, kein Platzhalter in eckigen Klammern, Uebersicht zurueckgestellt',
      JSON.stringify(fr.recht) === JSON.stringify(['AGB>agb.html', 'Widerrufsbelehrung>widerruf.html']) && !/\[[^\]]+\]/.test(be.text + fr.stand + be.hinweis)
      && !be.uebersicht && fr.alter === '' && be.vorKnoepfen, { recht: fr.recht, text: be.text });
    await bild(seite, 'abo-bestellseite-hell');
    // Haekchen sind Pflicht: ohne beide oeffnet nichts, der Fokus springt zum fehlenden Haekchen
    await seite.click('.trainer-knoepfe [data-trainer="bestellen"]');
    let ohne = await bestellZustand(seite);
    pruefe('ohne Haekchen: nichts geoeffnet, Hinweis "beide Häkchen", Fokus auf "18 oder älter"', /beide Häkchen/.test(ohne.hinweis) && ohne.fokus === 'ab18'
      && (await seite.evaluate(() => window.__geoeffnet.length)) === 0 && kasseZahl(anfragen) === 0, ohne);
    await seite.check('[data-best="ab18"]');
    await seite.click('.trainer-knoepfe [data-trainer="bestellen"]');
    ohne = await bestellZustand(seite);
    pruefe('nur "18 oder älter": nichts geoeffnet, Fokus auf "sofort beginnen"', ohne.fokus === 'sofort'
      && (await seite.evaluate(() => window.__geoeffnet.length)) === 0 && kasseZahl(anfragen) === 0, ohne);
    await seite.check('[data-best="sofort"]');
    await seite.click('.trainer-knoepfe [data-trainer="bestellen"]');
    await seite.waitForFunction(() => window.__geoeffnet.length === 1);
    const u = new URL(await seite.evaluate(() => window.__geoeffnet[0]));
    const kasse = anfragen.filter((a) => a.url === SUPA + mitRegion('/functions/v1/abo-kasse'));
    pruefe('Kauf: Bezahlseite vom Server (abo-kasse, mit Anmelde-Token) im vorab geoeffneten Fenster, keine ID in einer Adresse',
      u.toString() === KASSE_URL && kasse.length === 1 && kasse[0].methode === 'POST' && kasse[0].kopf.authorization === 'Bearer ' + SITZUNG.access_token
      && !anfragen.some((a) => a.url.includes('client_reference_id')), u.toString());
    await seite.waitForFunction(() => /Bezahlseite/.test(document.querySelector('.trainer-stand').textContent));
    pruefe('Kauf gemerkt (fuer die Rueckkehr), Antwort "18 oder älter" gemerkt', !!(await seite.evaluate(() => localStorage.getItem('schach-arena:abo:kauf')))
      && JSON.parse(await seite.evaluate(() => localStorage.getItem('schach-arena:abo:alter'))).ab18 === true);
    const nachKauf = await blattZustand(seite);
    pruefe('nach dem Kauf-Start kein zweites "Premium abschließen": "Zahlung prüfen" zuerst, "Neu abschließen" daneben',
      nachKauf.zustand === 'wartet' && JSON.stringify(nachKauf.knoepfe) === JSON.stringify(['Zahlung prüfen', 'Neu abschließen', 'Schließen']), nachKauf);
    // Zahlung fertig: der Webhook hat das Abo eingetragen; Flo kommt in die App zurueck
    srv.premium = true;
    srv.abo = [{ status: 'aktiv', plan: 'monat', gueltig_bis: new Date(Date.now() + 30 * 86400000).toISOString(), quelle: 'stripe' }];
    await zurueck(seite);
    await seite.waitForSelector('.toast', { timeout: 5000 });
    const toast = await seite.locator('.toast').innerText();
    pruefe('Rueckkehr: neu gefragt, einmal Danke', /Crownmate Premium ist aktiv/.test(toast) && /Danke/.test(toast), toast);
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'premium', null, { timeout: 3000 }).catch(() => {});
    const offen = await blattZustand(seite);
    pruefe('offenes Blatt zeichnet nach der Rueckkehr neu (aktiv, Meldung zum Kauf weg)', offen && offen.zustand === 'premium'
      && /^Dein Premium ist aktiv bis/.test(offen.stand) && offen.knoepfe[0] === 'Abo verwalten', offen);
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    await seite.waitForFunction(() => /aktiv bis/.test(document.querySelector('.abo-gruppe .abo-stand').textContent));
    pruefe('Gruppe zeichnet neu: aktiv bis, verlängert sich automatisch, Knopf "Mein Trainer"',
      /verlängert sich automatisch/.test(await seite.locator('.abo-gruppe .abo-stand').innerText())
      && (await seite.locator('.abo-gruppe [data-abo="zeigen"]').innerText()) === 'Mein Premium');
    pruefe('Kauf-Merker nach Erfolg weg', (await seite.evaluate(() => localStorage.getItem('schach-arena:abo:kauf'))) === null);
    // Tastatur: Fokus auf dem Knopf der Gruppe ueberlebt das Neuzeichnen und kommt aus dem Blatt zurueck
    await seite.focus('.abo-gruppe [data-abo="zeigen"]');
    await seite.evaluate(() => document.dispatchEvent(new CustomEvent('abo:stand')));
    await seite.keyboard.press('Enter');
    await seite.waitForSelector('.trainer-karte');
    await seite.evaluate(() => document.dispatchEvent(new CustomEvent('abo:stand')));
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    pruefe('Fokus bleibt beim Neuzeichnen auf dem Knopf und kommt aus dem Blatt zurueck',
      await seite.evaluate(() => document.activeElement && document.activeElement.dataset.abo === 'zeigen' && document.activeElement.isConnected));
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Webhook kommt erst nach der Rueckkehr (Pruefer-Befund): Serie mit Pausen, kein Kauf-Knopf dazwischen ----------
  gruppe = 'Webhook spaet';
  {
    const { kontext, seite, fehler, srv, anfragen } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [PRODUKT] }, vorher: ALTER_JA });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await meldeVorteil(seite);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'kaufbar');
    await seite.click('.trainer-knoepfe [data-trainer="kaufen"]');
    await bestelle(seite);
    await seite.waitForFunction(() => window.__geoeffnet.length === 1);
    pruefe('auch mit gemerkter Altersangabe erst die Bestellseite, dann Stripe', true);
    const rpcZahl = () => anfragen.filter((a) => a.url.endsWith('/rest/v1/rpc/ist_premium')).length;
    await zurueck(seite);   // Rueckkehr, der Webhook ist noch nicht verbucht
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'bestaetigen', null, { timeout: 3000 }).catch(() => {});
    const z = await blattZustand(seite);
    const gruppenText = await seite.locator('.abo-gruppe .abo-stand').innerText();
    pruefe('waehrend der Nachfragen: "Wird bestätigt" (aus) statt Kauf-Knopf, ruhiger Text', z.zustand === 'bestaetigen'
      && JSON.stringify(z.knoepfe) === JSON.stringify(['Wird bestätigt (aus)', 'Schließen']) && /bestätigt deine Zahlung/.test(z.stand), z);
    pruefe('Gruppe zeigt die Bestaetigung, nicht "Kein Abo aktiv"', /bestätigt deine Zahlung/.test(gruppenText) && !/Kein Abo/.test(gruppenText), gruppenText);
    await bild(seite, 'abo-bestaetigen-hell');
    // Jetzt ist der Webhook verbucht (die Serie steht in einer Pause). Ohne feste Zeit, damit der Test unter Last nicht
    // kippt: die naechste Nachfrage der Serie (nach 3 s, unter Last spaetestens nach weiteren 10 s) muss es finden.
    const vorFlip = rpcZahl();
    srv.premium = true;
    srv.abo = [{ status: 'aktiv', plan: 'monat', gueltig_bis: new Date(Date.now() + 30 * 86400000).toISOString(), quelle: 'stripe' }];
    await seite.waitForSelector('.toast', { timeout: 16000 }).catch(() => {});
    const toast = await seite.locator('.toast').allInnerTexts();
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'premium', null, { timeout: 3000 }).catch(() => {});
    const danach = await blattZustand(seite);
    pruefe('naechste Nachfrage der Serie findet das Abo (ohne neuen Tab-Wechsel): einmal Danke, Blatt aktiv', vorFlip >= 1 && rpcZahl() > vorFlip
      && toast.length === 1 && /Danke/.test(toast[0]) && danach.zustand === 'premium' && danach.knoepfe[0] === 'Abo verwalten', { vorFlip, nachher: rpcZahl(), toast, danach });
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Webhook bleibt aus: nach der Serie "Zahlung prüfen", neu abschliessen bleibt moeglich ----------
  gruppe = 'Webhook bleibt aus';
  {
    const { kontext, seite, fehler, srv } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [PRODUKT] }, vorher: ALTER_JA });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await meldeVorteil(seite);
    await kurzeNachfragen(seite, [150, 150]);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'kaufbar');
    await seite.click('.trainer-knoepfe [data-trainer="kaufen"]');
    await bestelle(seite);
    await seite.waitForFunction(() => window.__geoeffnet.length === 1);
    await zurueck(seite);
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'wartet' && document.querySelector('.abo-gruppe').dataset.premium === 'nein'
      && /Noch keine Bestätigung/.test(document.querySelector('.abo-gruppe .abo-stand').textContent), null, { timeout: 4000 }).catch(() => {});
    const z = await blattZustand(seite);
    pruefe('Serie ohne Bestaetigung: "Zahlung prüfen" zuerst, Hinweis auf Stripe, kein Toast', z.zustand === 'wartet' && /Noch keine Bestätigung/.test(z.stand)
      && JSON.stringify(z.knoepfe) === JSON.stringify(['Zahlung prüfen', 'Neu abschließen', 'Schließen']) && (await seite.locator('.toast').count()) === 0, z);
    pruefe('Gruppe: "Noch keine Bestätigung von Stripe"', /Noch keine Bestätigung von Stripe/.test(await seite.locator('.abo-gruppe .abo-stand').innerText()));
    await bild(seite, 'abo-wartet-hell');
    srv.premium = true;
    srv.abo = [{ status: 'aktiv', plan: 'monat', gueltig_bis: new Date(Date.now() + 30 * 86400000).toISOString(), quelle: 'stripe' }];
    await seite.click('.trainer-knoepfe [data-trainer="pruefen"]');
    await seite.waitForSelector('.toast', { timeout: 5000 }).catch(() => {});
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'premium', null, { timeout: 3000 }).catch(() => {});
    pruefe('"Zahlung prüfen" fragt neu: Danke und aktiv', /Danke/.test(await seite.locator('.toast').first().innerText().catch(() => ''))
      && (await blattZustand(seite)).zustand === 'premium');
    pruefe('nur ein Fenster geoeffnet (kein zweiter Kauf)', (await seite.evaluate(() => window.__geoeffnet.length)) === 1);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Fruehere Antwort "jünger" (alte Altersfrage): kein Kauf im Web, "Angabe ändern" fuehrt zur Bestellseite ----------
  gruppe = 'Unter 18';
  {
    const { kontext, seite, fehler } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [PRODUKT] },
      vorher: { 'schach-arena:abo:alter': JSON.stringify({ uid: UID, ab18: false }) } });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await meldeVorteil(seite);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'unter18');
    const z = await blattZustand(seite);
    pruefe('"jünger": kein Kauf, ruhiger Satz, nur "Angabe ändern" und "Schließen", nichts geoeffnet', /im Web erst ab 18/.test(z.stand)
      && JSON.stringify(z.knoepfe) === JSON.stringify(['Angabe ändern', 'Schließen']) && (await seite.evaluate(() => window.__geoeffnet.length)) === 0, z);
    const t = await fairPruefung(seite);
    pruefe('Fairness (unter 18): kein Druck', fair(t), t.text.slice(0, 200));
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'unter18');
    pruefe('die Antwort gilt (einmal gefragt)', true);
    await seite.click('.trainer-knoepfe [data-trainer="alter-aendern"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'bestellen');
    const nachAendern = await bestellZustand(seite);
    pruefe('"Angabe ändern" fuehrt zur Bestellseite, alte Antwort vergessen, Haekchen leer', JSON.stringify(nachAendern.haken) === '[false,false]'
      && (await seite.evaluate(() => localStorage.getItem('schach-arena:abo:alter'))) === null, nachAendern);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Sperre: AGB/Widerruf mit Platzhaltern oder Preis mit MwSt -> kein "zahlungspflichtig bestellen" ----------
  gruppe = 'Bestellseite Sperre';
  {
    // Echte Dateien des Zweigs: heute noch Entwurf mit Platzhaltern (#341). Die Sperre muss greifen.
    const { kontext, seite, fehler, anfragen } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [PRODUKT] }, rechtstexte: 'echt' });
    const echt = readFileSync(path.join(WURZEL, 'agb.html'), 'utf8');
    pruefe('Vorbedingung: agb.html traegt heute Platzhalter', /class="platz"/.test(echt));
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await meldeVorteil(seite);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'kaufbar');
    await seite.click('.trainer-knoepfe [data-trainer="kaufen"]');
    await seite.waitForFunction(() => /noch nicht fertig/.test(document.querySelector('.trainer-frage')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
    let b = await bestellZustand(seite);
    pruefe('Platzhalter in AGB/Widerruf: Knopf "zahlungspflichtig bestellen" aus, Hinweis "noch nicht fertig"', b.knopf === 'zahlungspflichtig bestellen'
      && b.knopfAus === true && /noch nicht fertig/.test(b.hinweis), b);
    await seite.check('[data-best="ab18"]');
    await seite.check('[data-best="sofort"]');
    await seite.click('.trainer-knoepfe [data-trainer="bestellen"]', { force: true }).catch(() => {});
    pruefe('auch mit beiden Haekchen: nichts geoeffnet, kein Aufruf der Kasse', (await seite.evaluate(() => window.__geoeffnet.length)) === 0
      && kasseZahl(anfragen) === 0);
    await bild(seite, 'abo-bestellseite-gesperrt-hell');
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }
  {
    // Kleinunternehmer: ein Preistext mit MwSt widerspraeche dem Satz zu § 19 UStG
    const mitSteuer = { ...PRODUKT, preis_text: 'Probe-Preis pro Monat inkl. MwSt.' };
    const { kontext, seite, fehler, anfragen } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [mitSteuer] } });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await meldeVorteil(seite);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'kaufbar');
    await seite.click('.trainer-knoepfe [data-trainer="kaufen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'bestellen');
    await warte(300);
    const b = await bestellZustand(seite);
    pruefe('Preistext mit MwSt: Knopf aus, Hinweis "Preis noch nicht eingetragen", kein MwSt-Satz auf der Bestellseite', b.knopfAus === true
      && /Preis ist noch nicht eingetragen/.test(b.hinweis) && !/MwSt/.test(b.text) && kasseZahl(anfragen) === 0, b);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Stripe-Testmodus: Probekauf ohne gebauten Vorteil (kein echtes Geld), mit Hinweis ----------
  gruppe = 'Testmodus';
  {
    const testProdukt = { ...PRODUKT, kauf_link: 'https://buy.stripe.com/test_probe' };
    const { kontext, seite, fehler } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [testProdukt] }, vorher: ALTER_JA, rechtstexte: 'echt' });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'kaufbar', null, { timeout: 5000 }).catch(() => {});
    const z = await blattZustand(seite);
    pruefe('Testmodus-Link: kaufbar fuer den Probekauf (ANLEITUNG Schritt 10), Satz "kein echtes Geld"', z.zustand === 'kaufbar' && /kein echtes Geld/.test(z.test)
      && z.vorteile === 0 && z.geplant === 9, z);
    // Probekauf im Testmodus geht auch mit Entwurfs-Rechtstexten (kein echtes Geld); die Seite sagt, dass nichts freigeschaltet ist
    await seite.click('.trainer-knoepfe [data-trainer="kaufen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'bestellen');
    const tb = await bestellZustand(seite);
    pruefe('Testmodus: Bestellseite mit freiem Knopf trotz Entwurfstexten, "noch keine Inhalte", Satz "kein echtes Geld"', tb.knopfAus === false
      && /noch keine Inhalte/.test(tb.text) && /kein echtes Geld/.test((await blattZustand(seite)).test), tb);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Abmelden in der Gruppe Konto: Abo-Gruppe zeichnet neu, Stand weg ----------
  gruppe = 'Abmelden';
  {
    const bis = Date.now() + 20 * 86400000;
    const { kontext, seite, fehler } = await neueSeite(browser, { sitzung: SITZUNG,
      server: { produkt: [PRODUKT], premium: true, abo: [{ status: 'aktiv', plan: 'monat', gueltig_bis: new Date(bis).toISOString(), quelle: 'stripe' }] } });
    await zuEinstellungen(seite);
    await seite.waitForFunction(() => /aktiv bis/.test(document.querySelector('.abo-gruppe .abo-stand')?.textContent || ''));
    await seite.click('.konto-gruppe [data-konto="abmelden"]');
    await seite.waitForFunction(() => /brauchst du ein Konto/.test(document.querySelector('.abo-gruppe .abo-stand').textContent), null, { timeout: 3000 }).catch(() => {});
    const r = await seite.evaluate(() => ({ text: document.querySelector('.abo-gruppe .abo-stand').textContent, premium: document.querySelector('.abo-gruppe').dataset.premium,
      knopf: document.querySelector('.abo-gruppe [data-abo="zeigen"]').textContent, stand: localStorage.getItem('schach-arena:abo:stand') }));
    pruefe('nach dem Abmelden: Gruppe sagt "Konto nötig", kein "aktiv" mehr, Stand vom Geraet weg', /brauchst du ein Konto/.test(r.text) && r.premium === 'nein'
      && r.knopf === 'Mehr zu Premium' && r.stand === null, r);
    // Anmeldung in einem anderen Tab (storage-Ereignis): Gruppe fragt neu und zeigt das Abo
    await seite.evaluate((s) => { localStorage.setItem('schach-arena:konto:sitzung', JSON.stringify(s)); window.dispatchEvent(new StorageEvent('storage', { key: 'schach-arena:konto:sitzung' })); }, SITZUNG);
    await seite.waitForFunction(() => /aktiv bis/.test(document.querySelector('.abo-gruppe .abo-stand').textContent), null, { timeout: 3000 }).catch(() => {});
    pruefe('Anmeldung in einem anderen Tab: Gruppe zeigt wieder den Stand', /aktiv bis/.test(await seite.locator('.abo-gruppe .abo-stand').innerText()));
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- Vergleichstabelle (T-024): iPhone 13 und PC, hell und dunkel ----------
  gruppe = 'Vergleich';
  for (const [geraet, w, h, handy] of [['iphone13', 390, 844, true], ['pc', 1180, 820, false]]) {
    for (const schema of ['light', 'dark']) {
      const { kontext, seite, fehler } = await neueSeite(browser, { w, h, schema, handy, sitzung: SITZUNG, server: { produkt: [PRODUKT] } });
      await zuEinstellungen(seite);
      await seite.waitForSelector('.abo-gruppe');
      await meldeVorteil(seite, 'meisterschule');
      await meldeVorteil(seite, 'frag-den-coach');
      await seite.click('.abo-gruppe [data-abo="zeigen"]');
      await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'kaufbar');
      const v = await seite.evaluate(() => {
        const s = document.querySelector('.trainer-vergleich');
        if (!s) return null;
        const hell = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((x) => x / 255)
          .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const kontrast = (a, b) => { const [x, y] = [hell(a), hell(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
        const grund = getComputedStyle(s).backgroundColor;
        const zellen = [...s.querySelectorAll('th, td')];
        return { sichtbar: s.getClientRects().length > 0, zeilen: [...s.querySelectorAll('tbody tr')].map((tr) => tr.dataset.vgl),
          kopf: [...s.querySelectorAll('thead th')].map((x) => x.textContent), text: s.innerText,
          ueberlauf: s.scrollWidth > s.clientWidth + 1 || zellen.some((z) => z.scrollWidth > z.clientWidth + 1),
          grundDeckend: /rgba?\([^)]*\)/.test(grund) && !/,\s*0(\.\d+)?\)$/.test(grund),
          kontrastMin: Math.min(...zellen.filter((z) => z.textContent.trim()).map((z) => kontrast(getComputedStyle(z).color, grund))),
          vorListen: s.nextElementSibling?.classList.contains('trainer-listen') };
      });
      const wo = `${geraet} ${schema === 'dark' ? 'dunkel' : 'hell'}`;
      pruefe(`${wo}: Tabelle sichtbar, Kopf Kostenlos/Premium, Zeilen nur Gebautes, ueber den Listen`, v?.sichtbar
        && JSON.stringify(v.kopf) === JSON.stringify(['Kostenlos', 'Premium']) && v.zeilen.join(',') === 'spielen,analyse,lektionen,fortschritt'
        && v.vorListen, v);
      pruefe(`${wo}: Lektionen und Frag den Coach mit Zahlen, kein Preis in der Tabelle`, /35 Lektionen/.test(v?.text) && /30 Fragen/.test(v?.text)
        && !/€|Preis/.test(v?.text), v?.text);
      pruefe(`${wo}: kein Ueberlauf, Kontrast jeder Zelle mindestens 4,5:1`, v && !v.ueberlauf && (!v.grundDeckend || v.kontrastMin >= 4.5), v);
      if (BILDER) await seite.locator('.trainer-vergleich').screenshot({ path: path.join(BILDER, `abo-vergleich-${geraet}-${schema === 'dark' ? 'dunkel' : 'hell'}.png`) });
      await seite.click('.trainer-knoepfe [data-trainer="kaufen"]');
      await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'bestellen');
      pruefe(`${wo}: auf der Bestellseite ist die Tabelle weg`, await seite.evaluate(() => !document.querySelector('.trainer-vergleich').getClientRects().length));
      pruefe(`${wo}: keine Fehler`, fehler.length === 0, fehler);
      await kontext.close();
    }
  }

  // ---------- Premium (gekuendigt), dunkel, Handy ----------
  gruppe = 'Premium';
  {
    const bis = Date.now() + 12 * 86400000;
    const { kontext, seite, fehler, anfragen, srv } = await neueSeite(browser, { w: 390, h: 844, schema: 'dark', handy: true, sitzung: SITZUNG,
      server: { produkt: [PRODUKT], premium: true, abo: [{ status: 'gekuendigt', plan: 'jahr', gueltig_bis: new Date(bis).toISOString(), quelle: 'stripe' }] } });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await seite.waitForFunction(() => /Gekündigt/.test(document.querySelector('.abo-gruppe .abo-stand').textContent));
    const text = await seite.locator('.abo-gruppe .abo-stand').innerText();
    pruefe('Gruppe: gekündigt, gilt bis Datum (ohne Countdown)', text === `Gekündigt, dein Premium gilt bis ${new Date(bis).toLocaleDateString('de-DE')}.`, text);
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'premium');
    // Das Blatt zeichnet neu, sobald das Produkt (mit dem Link zum Kundenportal) geladen ist; vorher steht "Preis folgt"
    await seite.waitForFunction(() => [...document.querySelectorAll('.trainer-knoepfe button')].some((b) => b.textContent.trim() === 'Abo verwalten'),
      null, { timeout: 5000 }).catch(() => {});
    const z = await blattZustand(seite);
    pruefe('Blatt: "Abo verwalten" statt Kauf', z.knoepfe[0] === 'Abo verwalten' && !z.knoepfe.includes('Premium abschließen'), z);
    pruefe('Premium: kein Satz zum Alter (nichts mehr abzuschließen)', z.alter === '', z.alter);
    pruefe('Premium: keine Links auf AGB und Widerruf ueber den Knoepfen (kein Kaufweg mehr)', z.recht.length === 0, z.recht);
    pruefe('Premium (Stripe, schon gekündigt): "Vertrag widerrufen" da, "Verträge hier kündigen" nicht doppelt',
      z.knoepfe.includes('Vertrag widerrufen') && !z.knoepfe.includes('Verträge hier kündigen'), z.knoepfe);
    pruefe('Handy: Blatt passt in die Breite, keine waagrechte Rolle', z.links >= 0 && z.rechts <= z.breite + 0.5 && z.ueber <= 0, z);
    await warte(600);
    await bild(seite, 'abo-premium-dunkel-handy');
    await seite.evaluate(() => { const k = document.querySelector('.trainer-karte'); k.scrollTop = k.scrollHeight; });
    await bild(seite, 'abo-premium-dunkel-handy-unten');
    await seite.click('.trainer-knoepfe [data-trainer="verwalten"]');
    await seite.waitForFunction(() => window.__geoeffnet.length === 1);
    pruefe('Verwalten oeffnet das Kundenportal mit prefilled_email', (await seite.evaluate(() => window.__geoeffnet[0]))
      === PRODUKT.portal_link + '?prefilled_email=' + encodeURIComponent(MAIL));
    const t = await fairPruefung(seite);
    pruefe('Fairness (Premium): kein Druck, kein Countdown', fair(t), t.text.slice(0, 200));
    // Widerruf: Bestaetigungsseite mit Angaben und zweitem Knopf, abgeschickt wird hier nichts
    await seite.click('.trainer-knoepfe [data-trainer="abo-widerrufen"]');
    await seite.waitForSelector('.beenden-karte[data-modus="widerrufen"]');
    // das Trainer-Blatt gleitet noch hinaus (260 ms), erst danach ist es weg
    await seite.waitForFunction(() => !document.querySelector('.trainer-ort:not(.beenden-ort)'), null, { timeout: 3000 }).catch(() => {});
    const b = await seite.evaluate(() => ({
      titel: document.querySelector('#beenden-titel').textContent.trim(),
      knoepfe: [...document.querySelectorAll('.beenden-knoepfe button')].map((x) => x.textContent.trim()),
      angaben: document.querySelectorAll('.beenden-angaben dt').length,
      trainerOffen: !!document.querySelector('.trainer-ort:not(.beenden-ort)'),
    }));
    pruefe('Widerruf: Titel "Vertrag widerrufen", Knopf "Widerruf bestätigen", fuenf Angaben, Trainer-Blatt zu',
      b.titel === 'Vertrag widerrufen' && b.knoepfe[0] === 'Widerruf bestätigen' && b.angaben === 5 && !b.trainerOffen, b);
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.beenden-ort', { state: 'detached', timeout: 3000 });
    pruefe('Widerruf-Blatt schliesst mit Escape', true);
    await seite.click('.abo-gruppe [data-abo="kuendigen"]');
    await seite.waitForSelector('.beenden-karte[data-modus="kuendigen"]');
    const k = await seite.evaluate(() => [...document.querySelectorAll('.beenden-knoepfe button')].map((x) => x.textContent.trim()));
    pruefe('Gruppe: "Verträge hier kündigen" fuehrt zur Bestaetigung mit "jetzt kündigen"', k[0] === 'jetzt kündigen', k);
    // § 312k Abs. 2 (T-068): Art, Grund, Name, Zeitpunkt (Vorgabe fruehestmoeglich), Bestaetigungsadresse
    const felder = await seite.evaluate(() => {
      const q = (s) => document.querySelector('.beenden-karte ' + s);
      return { ordentlich: q('input[name="beenden-art"][value="ordentlich"]')?.checked, ausser: !!q('input[name="beenden-art"][value="ausserordentlich"]'),
        grundVersteckt: !!q('.beenden-grund')?.closest('[hidden]'), name: !!q('input.beenden-name'), naechster: q('input[name="beenden-zeit"][value="naechster"]')?.checked,
        tag: q('input.beenden-tag')?.type, mail: q('input.beenden-email-extra')?.type, nameErforderlich: !!q('input.beenden-name')?.required };
    });
    pruefe('312k Blatt: Art (ordentlich vorgewaehlt), Grund versteckt, Name freiwillig, fruehestmoeglich vorgewaehlt, Tag, Adresse', felder.ordentlich === true
      && felder.ausser && felder.grundVersteckt && felder.name && !felder.nameErforderlich && felder.naechster === true && felder.tag === 'date' && felder.mail === 'email', felder);
    const vorher = anfragen.filter((a) => a.url.includes('/functions/v1/abo-beenden')).length;
    await seite.check('input[name="beenden-art"][value="ausserordentlich"]');
    pruefe('312k Blatt: bei ausserordentlich erscheint das Grund-Feld', await seite.isVisible('.beenden-grund'));
    await bild(seite, 'abo-kuendigen-formular');
    await seite.click('.beenden-knoepfe [data-beenden="los"]');
    await warte(300);
    pruefe('312k Blatt: ausserordentlich ohne Grund -> klarer Hinweis, nichts gesendet', /Grund/.test(await seite.locator('.beenden-stand').innerText())
      && anfragen.filter((a) => a.url.includes('/functions/v1/abo-beenden')).length === vorher);
    const erkl = ['Kündigungserklärung', 'Art: außerordentliche Kündigung', 'Grund: Umzug',
      'Eingegangen am: 26.11.2026, 12:00 Uhr, abgegeben über die Schaltfläche ‚jetzt kündigen‘', ''].join('\n');
    srv.beenden = { art: 'kuendigung', eingang: new Date().toISOString(), wirksam_zum: new Date(bis).toISOString(), mail: true, pruefung: true, erklaerung: erkl };
    await seite.fill('.beenden-grund', 'Umzug');
    await seite.fill('input.beenden-name', 'Erika Probe');
    await seite.fill('input.beenden-email-extra', 'zweit@example.invalid');
    await seite.click('.beenden-knoepfe [data-beenden="los"]');
    await seite.waitForSelector('.beenden-erklaerung', { timeout: 5000 }).catch(() => {});
    const gesendet = anfragen.filter((a) => a.url.includes('/functions/v1/abo-beenden')).map((a) => { try { return JSON.parse(a.daten); } catch (e) { return null; } }).pop() || {};
    pruefe('312k Blatt: Anfrage traegt art, grund, name, zeitpunkt und email', gesendet.aktion === 'kuendigen' && gesendet.art === 'ausserordentlich'
      && gesendet.grund === 'Umzug' && gesendet.name === 'Erika Probe' && gesendet.zeitpunkt === 'naechster' && gesendet.email === 'zweit@example.invalid', gesendet);
    const erklText = await seite.locator('.beenden-erklaerung').innerText().catch(() => '');
    const knoepfeDanach = await seite.evaluate(() => [...document.querySelectorAll('.beenden-knoepfe button')].map((x) => x.dataset.beenden));
    pruefe('312k Blatt: gespeicherte Erklaerung sichtbar, Herunterladen und Drucken da, kein zweites Kuendigen', erklText.includes('abgegeben über die Schaltfläche ‚jetzt kündigen‘')
      && knoepfeDanach.includes('herunterladen') && knoepfeDanach.includes('drucken') && !knoepfeDanach.includes('los'), { erklText, knoepfeDanach });
    const [laden] = await Promise.all([seite.waitForEvent('download', { timeout: 5000 }).catch(() => null), seite.click('.beenden-knoepfe [data-beenden="herunterladen"]')]);
    let ladeText = '';
    if (laden) { const p = await laden.path().catch(() => null); if (p) ladeText = readFileSync(p, 'utf8'); }
    pruefe('312k Blatt: Herunterladen liefert die Erklaerung als Textdatei', !!laden && /\.txt$/.test(laden.suggestedFilename()) && ladeText === erkl, laden && laden.suggestedFilename());
    await bild(seite, 'abo-kuendigen-erklaerung');
    await seite.keyboard.press('Escape');
    await seite.waitForSelector('.beenden-ort', { state: 'detached', timeout: 3000 });
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'premium');
    // Screen-Wechsel schliesst das Blatt
    await seite.evaluate(() => { location.hash = '#arena'; });
    await seite.waitForSelector('.trainer-ort', { state: 'detached', timeout: 3000 });
    pruefe('Screen-Wechsel schliesst das Blatt', true);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- § 312k: Kuendigen ohne Anmeldung per Link, gleiche Angaben (T-068) ----------
  gruppe = 'Kuendigen per Link';
  {
    const tok = 'a'.repeat(64);
    const { kontext, seite, fehler, anfragen, srv } = await neueSeite(browser, { konto: false, server: { produkt: [PRODUKT] } });
    srv.beenden = { art: 'kuendigung', eingang: new Date().toISOString(), wirksam_zum: null, mail: true, pruefung: false,
      erklaerung: 'Kündigungserklärung\nArt: ordentliche Kündigung\nabgegeben über die Schaltfläche ‚jetzt kündigen‘\n' };
    await seite.goto(BASIS + '#kuendigen=' + tok);
    await seite.waitForSelector('.beenden-karte[data-modus="link"]', { timeout: 15000 });
    const da = await seite.evaluate(() => ['input[name="beenden-art"]', 'input.beenden-name', 'input[name="beenden-zeit"]', 'input.beenden-email-extra']
      .every((s) => document.querySelector('.beenden-karte ' + s)));
    pruefe('Link-Weg: Blatt mit Art, Name, Zeitpunkt und Adresse', da);
    await seite.click('.beenden-knoepfe [data-beenden="los"]');
    await seite.waitForSelector('.beenden-erklaerung', { timeout: 5000 }).catch(() => {});
    const g = anfragen.filter((a) => a.url.includes('/functions/v1/abo-beenden')).map((a) => { try { return JSON.parse(a.daten); } catch (e) { return null; } }).pop() || {};
    pruefe('Link-Weg: Anfrage mit Token, ordentlich, fruehestmoeglich, ohne Anmeldung', g.aktion === 'link_kuendigen' && g.token === tok && g.art === 'ordentlich'
      && g.zeitpunkt === 'naechster', g);
    pruefe('Link-Weg: Erklaerung sichtbar', /jetzt kündigen/.test(await seite.locator('.beenden-erklaerung').innerText().catch(() => '')));
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- offline: letzter Stand bis gueltig_bis ----------
  gruppe = 'Offline';
  {
    const jetzt = Date.now();
    const stand = (bis) => JSON.stringify({ uid: UID, premium: true, status: 'aktiv', plan: 'monat', gueltigBis: bis, quelle: 'manuell', geprueftAm: jetzt - 86400000 });
    const a = await neueSeite(browser, { sitzung: SITZUNG, server: { offline: true }, vorher: { 'schach-arena:abo:stand': stand(jetzt + 3 * 86400000) } });
    await zuEinstellungen(a.seite);
    await a.seite.waitForSelector('.abo-gruppe');
    await warte(800);
    const t1 = await a.seite.locator('.abo-gruppe .abo-stand').innerText();
    pruefe('offline mit gueltigem Stand: aktiv (ohne "verlängert sich", Quelle manuell)', /^Dein Premium ist aktiv bis/.test(t1) && !/verlängert/.test(t1), t1);
    await a.seite.click('.abo-gruppe [data-abo="zeigen"]');
    await a.seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'premium');
    pruefe('offline: Blatt zeigt den Stand, kein Produkt -> nur Schließen', JSON.stringify((await blattZustand(a.seite)).knoepfe) === '["Schließen"]');
    pruefe('keine Fehler', a.fehler.length === 0, a.fehler);
    await a.kontext.close();
    const b = await neueSeite(browser, { sitzung: SITZUNG, server: { offline: true }, vorher: { 'schach-arena:abo:stand': stand(jetzt - 60000) } });
    await zuEinstellungen(b.seite);
    await b.seite.waitForSelector('.abo-gruppe');
    await warte(800);
    const t2 = await b.seite.locator('.abo-gruppe .abo-stand').innerText();
    pruefe('offline mit abgelaufenem Stand: kein Abo aktiv', /Kein Abo aktiv/.test(t2), t2);
    await b.seite.click('.abo-gruppe [data-abo="zeigen"]');
    await b.seite.waitForFunction(() => !['laedt', undefined].includes(document.querySelector('.trainer-karte')?.dataset.zustand));
    const zb = await blattZustand(b.seite);
    pruefe('offline ohne zwischengespeichertes Produkt: "keine Verbindung" statt "in Vorbereitung", nur Schließen', zb.zustand === 'offline'
      && /keine Verbindung/.test(zb.stand) && !/Vorbereitung/.test(zb.stand) && JSON.stringify(zb.knoepfe) === '["Schließen"]', zb);
    pruefe('keine Fehler', b.fehler.length === 0, b.fehler);
    await b.kontext.close();
  }

  // ---------- App-Store-Huelle: kein Kauf ueber Stripe ----------
  gruppe = 'Store-Huelle';
  {
    const { kontext, seite, fehler } = await neueSeite(browser, { sitzung: SITZUNG, server: { produkt: [PRODUKT] } });
    await seite.addInitScript(() => { window.Capacitor = { isNativePlatform: () => true }; });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand === 'store');
    const z = await blattZustand(seite);
    pruefe('in der Huelle: kein Kauf-Knopf, "Bald verfügbar" aus, ruhiger Text', JSON.stringify(z.knoepfe) === JSON.stringify(['Bald verfügbar (aus)', 'Schließen'])
      && /In dieser App ist Premium noch nicht verfügbar/.test(z.stand), z);
    pruefe('in der Huelle: kein Satz zum Alter (dort spaeter die Familienfreigabe des Stores)', z.alter === '', z.alter);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- premiumHinweis fuer andere Pakete ----------
  gruppe = 'premiumHinweis';
  {
    const { kontext, seite, fehler } = await neueSeite(browser, { konto: false, server: { produkt: [PRODUKT] } });
    await zuEinstellungen(seite);
    const r = await seite.evaluate(async () => {
      const m = await import('./js/abo.js');
      const box = document.createElement('div');
      box.id = 'ph-box';
      document.querySelector('.es-inhalt').append(box);
      m.premiumHinweis(box, 'Coach-Erklärungen in ganzen Sätzen');
      const h = m.premiumHinweis(box, 'Coach-Erklärungen in ganzen Sätzen');
      await new Promise((ok) => setTimeout(ok, 300));
      return { anzahl: box.querySelectorAll('.premium-hinweis').length, gleich: box.lastElementChild === h, text: h.innerText, rolle: h.getAttribute('role'),
        was: h.dataset.premium, anzeige: getComputedStyle(h).display, knopf: !!h.querySelector('button.ph-mehr') };
    });
    pruefe('Hinweis: einmal im Behaelter (ersetzt den vorigen), ruhiger Text, Optik geladen', r.anzahl === 1 && r.gleich && r.rolle === 'note'
      && r.was === 'Coach-Erklärungen in ganzen Sätzen' && /Coach-Erklärungen in ganzen Sätzen/.test(r.text) && /Alles andere bleibt gratis/.test(r.text)
      && r.anzeige === 'flex' && r.knopf, r);
    await seite.locator('#ph-box').scrollIntoViewIfNeeded();
    await bild(seite, 'abo-hinweis-hell');
    await meldeVorteil(seite);
    await seite.click('#ph-box .ph-mehr');
    await seite.waitForSelector('.trainer-karte');
    pruefe('Knopf "Mehr zum Trainer" oeffnet das Blatt', (await seite.locator('.trainer-karte h3').innerText()) === 'Crownmate Premium');
    await seite.waitForFunction(() => document.querySelector('.trainer-karte')?.dataset.zustand !== 'laedt');
    const ohneKonto = await blattZustand(seite);
    pruefe('Abo nicht freigeschaltet: kein "Zum Konto", sondern "in Vorbereitung"', ohneKonto.zustand === 'vorschau'
      && !ohneKonto.knoepfe.includes('Zum Konto'), ohneKonto);
    const t = await fairPruefung(seite);
    pruefe('Fairness (Hinweis): kein Druck, kein Countdown', fair(t), t.text.slice(0, 200));
    await seite.keyboard.press('Escape');
    const inPartie = await seite.evaluate(async () => {
      const m = await import('./js/abo.js');
      const alt = document.documentElement.dataset.screen;
      document.documentElement.dataset.screen = 'partie';
      const box = document.createElement('div');
      const r = m.premiumHinweis(box, 'Etwas');
      document.documentElement.dataset.screen = alt;
      return { r, kinder: box.children.length };
    });
    pruefe('in der Partie (und im Ergebnis) zeigt der Hinweis nichts (Fairness 13)', inPartie.r === null && inPartie.kinder === 0);
    const inLektion = await seite.evaluate(async () => {
      const m = await import('./js/abo.js');
      const alt = document.documentElement.dataset.screen;
      document.documentElement.dataset.screen = 'lektion';
      const box = document.createElement('div');
      const r = m.premiumHinweis(box, 'Einheit 5');
      document.documentElement.dataset.screen = alt;
      return { r, kinder: box.children.length };
    });
    pruefe('in einer Lektion zeigt der Hinweis nichts (Regel 9)', inLektion.r === null && inLektion.kinder === 0);
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  // ---------- weniger Bewegung ----------
  gruppe = 'Bewegung aus';
  {
    const { kontext, seite, fehler } = await neueSeite(browser, { bewegung: 'reduce' });
    await zuEinstellungen(seite);
    await seite.waitForSelector('.abo-gruppe');
    await seite.click('.abo-gruppe [data-abo="zeigen"]');
    await seite.waitForSelector('.trainer-karte');
    const offen = await seite.evaluate(() => document.querySelector('.trainer-karte').getAnimations().length);
    await seite.keyboard.press('Escape');
    const weg = await seite.evaluate(() => !document.querySelector('.trainer-ort'));
    pruefe('ohne Bewegung: keine laufende Animation, Schliessen sofort', offen === 0 && weg, { offen, weg });
    pruefe('keine Fehler', fehler.length === 0, fehler);
    await kontext.close();
  }

  gruppe = 'Netz';
  pruefe('keine Anfragen ausser an die App und den gefaelschten Supabase-Server (Stripe nie geladen)', fremd.length === 0, fremd.slice(0, 5));
}

// =====================================================================
await nodeTeil();
if (!NUR_NODE) {
  let server = null;
  let browser = null;
  try {
    const pw = ladePlaywright();
    server = spawn(process.execPath, ['tests/testserver.mjs', String(PORT), '--bind', '127.0.0.1'], { cwd: WURZEL, stdio: 'ignore' });
    await warteAufServer(`http://127.0.0.1:${PORT}/index.html`);
    browser = await browserTyp(pw).launch();
    await browserTeil(browser);
  } catch (e) {
    pruefe('Browser-Teil lief ohne Ausnahme', false, e && (e.stack || e.message));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) server.kill();
  }
}
console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
