// Freiwilliges Konto: E-Mail-OTP, Anmeldung mit Google und Cloud-Sicherung ohne Supabase-Bibliothek.
// Daten-Fundament (DSGVO): aktiveSitzung() und userId() sind fuer js/daten.js exportiert; Konto loeschen und
// Datenauskunft wohnen dort (Gruppe "Daten" direkt unter dieser Gruppe).
// Google (Supabase OAuth, impliziter Ablauf): googleAnmeldeUrl(basis) -> Adresse von /auth/v1/authorize,
// meldeMitGoogleAn(ort) leitet dorthin. Zurueck kommt der Browser mit #konto#access_token=...; das liest
// uebernimmLinkSitzung() wie den Anmelde-Link (auch ohne das vorangestellte #konto).
// Abgleich-Riegel (30.10.2026): Automatisch hochgeladen wird erst, wenn auf diesem Geraet fuer genau diese Nutzer-ID
// ein Abgleich abgeschlossen ist (ABGEGLICHEN_SCHLUESSEL, gilt fuer alle Tabs). Anlass: Der Anmelde-Link oeffnet einen
// zweiten Tab oder Safari statt der App auf dem Home-Bildschirm; ein abgebrochener Konflikt-Dialog oder ein Tab ohne
// Abgleich ueberschrieb sonst beim Verlassen der Einstellungen den Cloud-Stand (Ultracode-Pruefung PR #76).
import { SUPABASE_URL, SUPABASE_KEY, ANMELDEWEGE } from './konto-config.js';
import { botschutz } from './botschutz.js';
import { nameGesperrt } from './namen.js';
import { aufgeloesterModus } from './thema.js';
import { SPEICHER_VERSION, rohSpeicher } from './storage.js';
import { hoere } from './ereignisse.js';
import { anbieten } from './orte.js';
import { t, locale, sprache } from './sprache.js';
import './sprachen/einstellungen.js';
import './sprachen/allgemein.js';

export const SITZUNG_SCHLUESSEL = 'schach-arena:konto:sitzung';
export const SICHTBAR_SCHLUESSEL = 'schach-arena:konto:sichtbar';
export const RUECKFALL_SCHLUESSEL = 'schach-arena:konto:rueckfall';
export const ABGEGLICHEN_SCHLUESSEL = 'schach-arena:konto:abgeglichen';
// Eigener Benutzername als Merker ({ konto, name }), damit Partie, Duell-Intro und Profilkarte ihn ohne Netz zeigen
// (Flo 01.11.2026: "Ein Freund hat sich angemeldet ... der Account heisst Flo": dort stand fest "Flo").
export const NAME_SCHLUESSEL = 'schach-arena:konto:name';
// Abgleich ueberall (Flo 02.11.2026: "Egal wo ich mich anmelde, in der App oder im Browser, es muss immer der aktuelle
// Stand sein."). Jedes Geraet merkt sich je Konto den Fingerabdruck des Stands, den Geraet und Cloud beim letzten
// Abgleich gemeinsam hatten ({ konto, hash }). Daran sieht synchronisiere(), wer sich seitdem geaendert hat: nur die
// Cloud -> laden, nur das Geraet -> hochladen, beide -> der Stand mit mehr Fortschritt gilt, der andere bleibt gesichert.
export const SYNC_SCHLUESSEL = 'schach-arena:konto:abgleich-stand';
// Der Stand, der bei einem Abgleich mit Aenderungen auf beiden Seiten verloren hat ({ konto, datum, stand }), egal ob
// Geraet oder Cloud. Einstellungen > Konto bietet ihn zum Zurueckholen an, damit keine Entscheidung endgueltig ist.
export const VERDRAENGT_SCHLUESSEL = 'schach-arena:konto:verdraengt';
// sessionStorage: nach dem Neuladen einmal "Spielstand von deinem anderen Geraet geladen" zeigen
export const NACH_LADEN_SCHLUESSEL = 'schach-arena:konto:nach-laden';
// Zeitstempel, wenn ein Tab einen anderen Stand aufs Geraet geladen hat: andere Tabs desselben Browsers laden dann neu
export const GELADEN_SCHLUESSEL = 'schach-arena:konto:geladen';
// Konto-Trennung (Flo 22.11.2026, live: ein zweites, neues Konto auf demselben Geraet bekam sofort den ganzen Stand des
// Hauptkontos). Der Spielstand auf dem Geraet gehoert dem Konto des letzten Abgleichs (SYNC_SCHLUESSEL bleibt beim Abmelden
// stehen, auch Weiterspielen als Gast danach zaehlt fuer dieses Konto). Meldet sich ein ANDERES Konto an, wird der Stand
// nie hochgeladen, sondern je Konto-ID hier geparkt ({ datum, basis, stand }) und der Park des neuen Kontos (sonst ein
// leerer Spielstand) aufs Geraet gelegt. Nur ein Geraet ohne Besitzer (echter Gast) gibt seinen Stand einmal ins Konto.
export const GEPARKT_SCHLUESSEL = 'schach-arena:konto:geparkt:';
// Tausch-Merker { von, nach }: steht er, ist ein Tausch des Geraets nicht zu Ende gelaufen (Kaltreview a6 B1)
export const TAUSCH_SCHLUESSEL = 'schach-arena:konto:tausch';
// Grund, warum eine Anmeldung lokal zurueckgenommen wurde, fuer die Meldung beim ersten Bildschirm (a6 N3, Warnung)
export const HINWEIS_SCHLUESSEL = 'schach-arena:konto:hinweis';
// Was beim Kontowechsel auf dem Geraet bleibt: Einstellungen des Geraets (Sprache, Brett, Klang, Namen zu zweit) und
// die Merker fuer Einfuehrung und Installations-Hinweis
const GERAET_BLEIBT = /^schach-arena:v1:(einstellungen(?::|$)|hinweis-installieren$|modul:start$)/;
// Eintraege, die ein frischer Start ohne jede Partie anlegt: Sie machen aus einem leeren Browser keinen Spielstand.
const OHNE_SPIELSTAND = new Set(['schach-arena:v1:hinweis-installieren', 'schach-arena:v1:modul:start',
  'schach-arena:v1:modul:funken', 'schach-arena:v1:modul:punkte']);
const NAME = /^[A-Za-z0-9_]{3,20}$/;
let fetchFn = (...a) => fetch(...a);
let timer = null;
function K(k, w) { return t('einstellungen.konto.' + k, w); }
// Verweis aus dem Bot-Schutz-Hinweis auf den Absatz #botschutz der Datenschutzerklaerung (Sprache wie js/daten.js).
function datenschutzBotschutz() { return new URL((sprache() === 'en' ? 'datenschutz-en.html' : 'datenschutz.html') + '#botschutz', new URL('../', import.meta.url)).href; }

function lager() { return globalThis.localStorage; }
function jsonLies(k) { try { return JSON.parse(lager().getItem(k)); } catch (e) { return null; } }
function jsonSchreib(k, v) { try { lager().setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
export function setzeKontoFetch(fn) { fetchFn = fn || ((...a) => fetch(...a)); }
export function sitzung() { return jsonLies(SITZUNG_SCHLUESSEL); }

// Kennungen von Supabase Auth (GoTrue) in eigenen Worten. Nie den Server-Text (msg) zeigen: Darin kann die E-Mail-Adresse
// stehen. Unbekannte Kennungen erscheinen im Sammeltext ("Serverfehler (400, kennung)"), damit Flo sie im Tester-Bericht
// sieht. Ein falscher und ein abgelaufener Code liefern beide otp_expired, darum ein Text fuer beides.
// invalid_grant: altes OAuth2-Format von GoTrue (nur error, kein error_code) fuer ein totes Refresh-Token. Die App ruft
// /auth/v1/token nur mit grant_type=refresh_token auf (erneuere), also bedeutet es hier immer "Sitzung tot" (R17).
const SITZUNG_TOT = new Set(['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found', 'session_expired', 'bad_jwt', 'invalid_grant']);
// Neue Konten gesperrt ("Allow new users to sign up" aus): /otp legt Konten ueber Signup an und meldet signup_disabled,
// mit create_user:false otp_disabled; die Google-Rueckkehr traegt signup_disabled als #error_code (supabase/auth
// internal/api signup.go, otp.go, external.go getErrorQueryString, gelesen 13.11.2026).
const KENNUNG_TEXT = Object.freeze({
  email_address_invalid: 'emailUngueltig', otp_expired: 'codeUngueltig',
  over_email_send_rate_limit: 'mailZuOft', over_request_rate_limit: 'codeZuOft', user_banned: 'kontoGesperrt',
  email_address_not_authorized: 'emailNichtFreigegeben', captcha_failed: 'botschutzFehler',
  signup_disabled: 'anmeldungGeschlossen', otp_disabled: 'anmeldungGeschlossen',
});
// Nur eigene Schluessel: Kennungen kommen vom Server oder aus der Adresse, "toString" darf keinen Objekt-Text ergeben
const kennungText = (code) => (Object.prototype.hasOwnProperty.call(KENNUNG_TEXT, code) ? KENNUNG_TEXT[code] : undefined);
function fehlerText(d, status) {
  const code = String(d?.error_code || (typeof d?.code === 'string' ? d.code : '') || d?.error || '');
  const bekannt = SITZUNG_TOT.has(code) ? 'sitzungAbgelaufen' : kennungText(code) || (status === 429 ? 'codeZuOft' : undefined);
  const kennung = /^[a-z0-9_]{1,60}$/.test(code) ? code : '';
  const e = new Error(bekannt ? K(bekannt) : K('serverfehler', { status: kennung ? `${status}, ${kennung}` : status }));
  e.status = status; e.code = d?.code; e.kennung = kennung; e.serverDetails = d; return e;
}
function mitFrist(versprechen, ms) {
  let t; const frist = new Promise((_, nein) => { t = setTimeout(() => nein(new Error(K('offline'))), ms); });
  return Promise.race([versprechen, frist]).finally(() => clearTimeout(t));
}
async function anfrage(pfad, { methode = 'GET', daten, token, prefer } = {}) {
  const kopf = { apikey: SUPABASE_KEY };
  if (daten !== undefined) kopf['Content-Type'] = 'application/json';
  if (token) kopf.Authorization = `Bearer ${token}`;
  if (prefer) kopf.Prefer = prefer;
  let r;
  try { r = await fetchFn(SUPABASE_URL + pfad, { method: methode, headers: kopf, body: daten === undefined ? undefined : JSON.stringify(daten) }); }
  catch (e) { throw new Error(K('offline')); }
  let d = null;
  if (r.status !== 204) { try { d = await r.json(); } catch (e) { /* leere Antwort */ } }
  if (!r.ok) throw fehlerText(d, r.status);
  return d;
}

// basis: Adresse der App ohne Hash. Sie geht als redirect_to mit, damit der Anmelde-Link (Rueckfall ohne SMTP) hierher
// zurueckfuehrt. Ohne redirect_to nimmt Supabase den Referer, und der Browser schickt quer zu supabase.co nur die
// Herkunft (https://floboldt007-cmyk.github.io/ ohne /schach/): Der Link landete auf einer 404-Seite (29.10.2026).
// captchaToken: Token des Bot-Schutzes (js/botschutz.js), nur wenn einer gesetzt ist; ohne Token bleibt der Body wie vorher.
export async function fordereCodeAn(email, basis = basisAdresse(), captchaToken = '') {
  email = String(email || '').trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error(K('emailUngueltig'));
  const ziel = /^https?:\/\//.test(basis) ? '?redirect_to=' + encodeURIComponent(basis) : '';
  const daten = { email, create_user: true };
  if (captchaToken) daten.gotrue_meta_security = { captcha_token: String(captchaToken) };
  await anfrage('/auth/v1/otp' + ziel, { methode: 'POST', daten });
  return true;
}
export function userId(s) {
  if (s?.user?.id) return s.user.id;
  try { return JSON.parse(atob(String(s.access_token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub; } catch (e) { return null; }
}
function merkeSitzung(d, email) {
  const s = { access_token: d.access_token, refresh_token: d.refresh_token,
    expires_at: Number(d.expires_at) || Math.floor(Date.now() / 1000) + Number(d.expires_in || 3600),
    user: d.user || undefined, email: d.user?.email || email };
  if (!s.access_token || !s.refresh_token || !userId(s)) throw new Error(K('sitzungUnvollstaendig'));
  jsonSchreib(SITZUNG_SCHLUESSEL, s); return s;
}
export async function pruefeCode(email, token) {
  token = String(token || '').replace(/\D/g, '');
  if (token.length !== 6) throw new Error(K('codeZiffern'));
  const s = merkeSitzung(await anfrage('/auth/v1/verify', { methode: 'POST', daten: { type: 'email', email: String(email).trim(), token } }), email);
  neueAnmeldung(); return s;
}
// Jede neue Anmeldung (Code, Link, Google) verlangt einen neuen Abgleich: Die Cloud kann sich inzwischen auf einem
// anderen Geraet geaendert haben. Das Erneuern einer Sitzung (erneuereSitzung) laesst den Merker stehen.
function neueAnmeldung() { try { lager().removeItem(ABGEGLICHEN_SCHLUESSEL); } catch (e) { /* egal */ } }
// Gleichzeitige Erneuerungen mit demselben Schluessel teilen sich eine Anfrage (sonst scheitert der zweite Aufrufer,
// Ultracode 30.10.). Die Antwort gilt nur, wenn inzwischen niemand abgemeldet hat (epoche) und noch eine Sitzung desselben
// Kontos gespeichert ist: Eine spaete Antwort darf eine Abmeldung nie rueckgaengig machen. Hat ein anderer Tab schon
// erneuert (anderer Schluessel, gleiches Konto), gilt dessen Sitzung.
let laufendeErneuerung = null;   // { token, versprechen }
// Beim Erneuern melden ausser der toten Sitzung auch ein gesperrtes Konto (user_banned) und eine Sitzung, die der Server
// nicht mehr annimmt (validation_failed), lokal ab: sonst bliebe die Gruppe "angemeldet" und jede Sicherung scheiterte
// still (R18). Die Texte bleiben die der Kennung; andere Auth-Aufrufe melden bei diesen Kennungen nicht ab.
const ERNEUERN_ABMELDEN = new Set([...SITZUNG_TOT, 'user_banned', 'validation_failed']);
export function erneuereSitzung() {
  const s = sitzung(); if (!s?.refresh_token) return Promise.reject(new Error(K('nichtAngemeldet')));
  if (laufendeErneuerung && laufendeErneuerung.token === s.refresh_token) return laufendeErneuerung.versprechen;
  const versprechen = erneuere(s).finally(() => { if (laufendeErneuerung?.versprechen === versprechen) laufendeErneuerung = null; });
  laufendeErneuerung = { token: s.refresh_token, versprechen };
  return versprechen;
}
async function erneuere(s) {
  const e0 = epoche;
  const id = userId(s);
  // die gerade gespeicherte Sitzung, wenn sie zum selben Konto gehoert und ein anderer Tab sie inzwischen erneuert hat
  const vonAnderemTab = () => { const j = sitzung(); return epoche === e0 && j && userId(j) === id && j.refresh_token !== s.refresh_token ? j : null; };
  let d;
  try {
    d = await anfrage('/auth/v1/token?grant_type=refresh_token', { methode: 'POST', daten: { refresh_token: s.refresh_token } });
  } catch (e) {
    const j = vonAnderemTab(); if (j) return j;
    // Tote Sitzung (auf dem Server abgemeldet oder abgelaufen): lokal entfernen, damit die Gruppe "abgemeldet" zeigt,
    // statt still nie mehr zu sichern. Nur wenn noch diese Sitzung gespeichert ist.
    if (ERNEUERN_ABMELDEN.has(e.kennung) && epoche === e0 && sitzung()?.refresh_token === s.refresh_token) {
      epoche++; sitzungTot = true; try { lager().removeItem(SITZUNG_SCHLUESSEL); lager().removeItem(ABGEGLICHEN_SCHLUESSEL); } catch (f) { /* egal */ }
    }
    throw e;
  }
  const j = vonAnderemTab(); if (j) return j;
  if (epoche !== e0 || sitzung()?.refresh_token !== s.refresh_token) throw new Error(K('nichtAngemeldet'));
  return merkeSitzung(d, s.email);
}
export async function aktiveSitzung() {
  const s = sitzung(); if (!s) throw new Error(K('nichtAngemeldet'));
  return Number(s.expires_at) <= Math.floor(Date.now() / 1000) + 30 ? erneuereSitzung() : s;
}
// epoche: zaehlt jedes Abmelden und Loeschen. Ein Abgleich, der waehrenddessen laeuft, schreibt danach nichts mehr.
let epoche = 0;
// Lokal sofort abmelden, danach den Server mit kurzer Frist benachrichtigen, nur fuer diese Sitzung (scope=local):
// Andere Geraete und Browser bleiben angemeldet.
export async function abmelden({ frist = 5000 } = {}) {
  const s = sitzung();
  // EINE Frist fuer alles (Kaltreview a6 B2): Hochladen und Logout teilen sie sich, sonst wartete Abmelden bis zur doppelten
  const ende = Date.now() + frist;
  // Noch nicht abgeglichene Aenderungen gehen vorher in DIESES Konto (Konto-Trennung: danach parkt ein Wechsel den Stand nur
  // noch auf dem Geraet). Nur hochladen, nie laden; offline oder zu langsam: abmelden trotzdem.
  try { if (istAbgeglichen(s) && geraetGeaendert()) await mitFrist(synchronisiere({ laden: false }), frist); } catch (e) { /* lokal abmelden geht vor */ }
  // Abo-Stand (js/abo.js STAND_SCHLUESSEL; kein Import, sonst Kreis): nur der dieses Kontos, und nur wenn es noch angemeldet ist
  // (ein zweiter Tab kann inzwischen ein anderes Konto angemeldet haben). Aenderst du das: Datenschutz Abschnitt 4.
  try { const id = userId(s); if (id && userId(sitzung()) === id && jsonLies('schach-arena:abo:stand')?.uid === id) lager().removeItem('schach-arena:abo:stand'); } catch (e) { /* egal */ }
  meldeLokalAb();
  try {
    if (s?.access_token) {
      const logout = anfrage('/auth/v1/logout?scope=local', { methode: 'POST', token: s.access_token }).catch(() => null);
      const rest = ende - Date.now();
      if (rest > 0) await mitFrist(logout, rest);
    }
  } catch (e) { /* lokal ist schon abgemeldet */ }
}
function meldeLokalAb() {
  epoche++;
  try { lager().removeItem(SITZUNG_SCHLUESSEL); lager().removeItem(ABGEGLICHEN_SCHLUESSEL); lager().removeItem(NAME_SCHLUESSEL); } catch (e) { /* egal */ }
  // Kauf-Besitz (R32, js/ausruestung.js BESITZ_SCHLUESSEL; kein Import, sonst Kreis): geteiltes Geraet, Kaltreview 28.11.
  try { lager().removeItem('schach-arena:konto:kaufbesitz'); } catch (e) { /* egal */ }
}
export function istAbgeglichen(s = sitzung()) {
  try { return !!s && !!userId(s) && lager().getItem(ABGEGLICHEN_SCHLUESSEL) === userId(s); } catch (e) { return false; }
}
function merkeAbgleich() { const id = userId(sitzung()); if (id) try { lager().setItem(ABGEGLICHEN_SCHLUESSEL, id); } catch (e) { /* egal */ } }

// ---------- Geraet: nur Familie und System, nie der User-Agent-String ----------
export function geraetKurz(ua = globalThis.navigator?.userAgent, nav = globalThis.navigator) {
  const s = String(ua || '');
  if (!s) return 'Unbekannt';
  let os = 'Desktop';
  if (/iPhone|iPod/.test(s)) os = 'iOS';
  else if (/iPad/.test(s) || (/Macintosh/.test(s) && Number(nav?.maxTouchPoints) > 1)) os = 'iPadOS';
  else if (/Android/.test(s)) os = 'Android';
  let browser = 'Browser';
  if (/Edg(?:e|A|iOS)?\//.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
  else if (/SamsungBrowser/.test(s)) browser = 'Samsung';
  else if (/Firefox\/|FxiOS/.test(s)) browser = 'Firefox';
  else if (/CriOS|Chrome\/|Chromium\//.test(s)) browser = 'Chrome';
  else if (/Safari\//.test(s)) browser = 'Safari';
  return `${os} ${browser}`.slice(0, 120);
}

export function lokalerStand() {
  const roh = rohSpeicher(); const stand = {};
  for (const k of roh.schluessel()) stand[k] = roh.lies(k);
  return stand;
}
// Lokale Spielernamen gehoeren nicht in die automatische Cloud-Sicherung. Lokale Sicherungsdateien und
// die Rueckfall-Sicherung behalten den vollstaendigen Stand; nur die Kopie fuer den Upload wird bereinigt.
export function cloudStand() {
  const stand = lokalerStand();
  delete stand['schach-arena:v1:einstellungen:zuzweit'];
  for (const schluessel of ['schach-arena:v1:partien', 'schach-arena:v1:laufend']) {
    if (!(schluessel in stand)) continue;
    try {
      const daten = JSON.parse(stand[schluessel]);
      const anonym = (p) => p?.modus === 'zuzweit'
        ? { ...p, zuzweit: { weiss: 'Weiß', schwarz: 'Schwarz', drehen: p.zuzweit?.drehen === true } } : p;
      stand[schluessel] = JSON.stringify(Array.isArray(daten) ? daten.map(anonym) : anonym(daten));
    } catch (e) { delete stand[schluessel]; }
  }
  return stand;
}
export async function ladeCloudStand() {
  const s = await aktiveSitzung();
  const d = await anfrage('/rest/v1/spielstaende?select=*', { token: s.access_token });
  return Array.isArray(d) ? (d[0] || null) : d;
}
export async function ladeProfil() {
  const s = await aktiveSitzung(); const d = await anfrage('/rest/v1/profile?select=*', { token: s.access_token });
  const p = Array.isArray(d) ? (d[0] || null) : d;
  if (p && typeof p.name_bestaetigt === 'boolean') hakenSpalte = true;
  if (p && p.benutzername) merkeName(p.benutzername, s, p.name_bestaetigt);
  return p;
}
// Eigener Benutzername der angemeldeten Nutzer-ID (aus dem Merker), sonst null; meinName() faellt auf "Du" / "You" zurueck.
// Nie ein fester Name: jeder Spieler sieht sich selbst.
export function eigenerName(s = sitzung()) {
  const id = userId(s);
  if (!id) return null;
  const d = jsonLies(NAME_SCHLUESSEL);
  return d && d.konto === id && NAME.test(String(d.name || '')) ? d.name : null;
}
export function meinName() { return eigenerName() || t('allgemein.du'); }
// Gruener Haken am eigenen Namen (supabase/benutzername-bestaetigt-schema.sql): true/false wie vom Server, null = unbekannt
// (SQL nicht eingespielt oder noch nicht gefragt). Gilt nur fuer genau den gemerkten Namen.
export function eigenerNameBestaetigt(s = sitzung()) {
  const id = userId(s); const d = id ? jsonLies(NAME_SCHLUESSEL) : null;
  return d && d.konto === id && typeof d.bestaetigt === 'boolean' ? d.bestaetigt : null;
}
// bestaetigt: nur ein Wahrheitswert wird gemerkt; ohne (z. B. ohne SQL) faellt ein alter Haken weg statt falsch zu bleiben
function merkeName(name, s = sitzung(), bestaetigt) {
  try {
    const id = userId(s);
    if (id && NAME.test(String(name || ''))) lager().setItem(NAME_SCHLUESSEL, JSON.stringify({ konto: id, name, ...(typeof bestaetigt === 'boolean' ? { bestaetigt } : {}) }));
  } catch (e) { /* nur Komfort */ }
  if (bestaetigt === true) hakenStand.set(String(name).toLowerCase(), true);
}
// Hat der Server die Spalte name_bestaetigt? Erst dann schickt die App den Haken mit (sonst lehnt PostgREST die Spalte ab)
let hakenSpalte = false;
// Haken fremder Namen (bestaetigte_namen): kleingeschriebener Name -> true/false. Ein Haken gilt fuer die ganze Seite;
// "kein Haken" nur 10 Minuten (Kaltreview #268), damit ein Gegner, der waehrend der Sitzung bestaetigt, den Haken ohne
// Neuladen bekommt. keinHakenSeit: Name -> Zeitpunkt der Antwort ohne Haken.
const hakenStand = new Map();
const keinHakenSeit = new Map();
const KEIN_HAKEN_MS = 10 * 60 * 1000;
export async function speichereCloudStand(stand = cloudStand()) {
  const e0 = epoche;
  const s = await aktiveSitzung(); const id = userId(s); if (!id) throw new Error(K('keineId'));
  // Waehrend des Erneuerns abgemeldet: nichts mehr hochladen
  if (epoche !== e0 || userId(sitzung()) !== id) throw new Error(K('nichtAngemeldet'));
  // nur Familie und System ("iPadOS Safari"), nie der volle User-Agent-String (Datensparsamkeit)
  const daten = { user_id: id, stand, format_version: SPEICHER_VERSION, geraet: geraetKurz() };
  await anfrage('/rest/v1/spielstaende', { methode: 'POST', token: s.access_token, daten, prefer: 'resolution=merge-duplicates' });
  return new Date();
}
export async function speichereBenutzername(benutzername) {
  benutzername = String(benutzername || '').trim();
  if (!NAME.test(benutzername)) throw new Error(K('nameRegel'));
  // Namensfilter (T-012, js/namen.js, dieselbe Liste wie der Server-Trigger profile_name_pruefen): freundlich vor dem Absenden.
  // Den Namen, den das Konto schon traegt, prueft weder die App noch der Server (bestehende Namen bleiben).
  const sperre = String(eigenerName() || '').toLowerCase() === benutzername.toLowerCase() ? null : nameGesperrt(benutzername);
  if (sperre) throw new Error(K(sperre === 'reserviert' ? 'nameReserviert' : 'nameAnstoessig'));
  const s = await aktiveSitzung();
  // Mit dem Haken-SQL zaehlt jede eigene Eingabe als Bestaetigen (Haken und 30-Tage-Frist setzt der Server); mitgeschickt
  // wird er, damit auch ein vom Server vergebener, gleicher Name bestaetigt werden kann
  const daten = { user_id: userId(s), benutzername, ...(hakenSpalte ? { name_bestaetigt: true } : {}) };
  try {
    await anfrage('/rest/v1/profile', { methode: 'POST', token: s.access_token, daten, prefer: 'resolution=merge-duplicates' });
  } catch (e) {
    if (e.status === 409 || e.code === '23505') throw new Error(K('nameVergeben'));
    // Monats-Sperre des Servers (supabase/benutzername-sperre-schema.sql): detail ist der Zeitpunkt der naechsten Aenderung
    if (e.code === 'P0001' && e.serverDetails?.message === 'NAME_GESPERRT') {
      const bis = new Date(e.serverDetails.details);
      throw new Error(K('nameGesperrt', { datum: Number.isNaN(bis.getTime()) ? '?' : bis.toLocaleDateString(locale()) }));
    }
    // Namensfilter des Servers (Trigger profile_name_pruefen) hat das letzte Wort: hint ist der Grund
    if (e.code === 'P0001' && e.serverDetails?.message === 'NAME_UNZULAESSIG') {
      throw new Error(K(e.serverDetails.hint === 'reserviert' ? 'nameReserviert' : 'nameAnstoessig'));
    }
    throw e;
  }
  merkeName(benutzername, s, hakenSpalte ? true : undefined);
  return benutzername;
}
// Rueckfrage vor dem Bestaetigen (Flo 21.11.2026: in der App, kein Browser-Fenster). true = bestaetigt. Ohne app.frage
// (nur in Tests ohne App) geht es ohne Rueckfrage weiter; die Frist setzt ohnehin der Server.
export async function frageNameBestaetigen(app, name) {
  if (!app?.frage) return true;
  const w = await app.frage({ titel: K('nameTitel'), text: K('nameFrage', { name, tage: NAME_SPERRE_TAGE }),
    knoepfe: [{ text: K('nameAbbrechen'), wert: 'nein' }, { text: K('nameBestaetigen'), wert: 'ja', art: 'konto-gold' }], abbrechen: 'nein' });
  return w === 'ja';
}
// Ist der Name frei (beim Tippen)? true/false vom Server; null = unbekannt (offline, Haken-SQL fehlt): dann entscheidet
// der Server erst beim Speichern. Der eigene Name zaehlt als frei.
export async function nameFrei(name) {
  name = String(name || '').trim();
  if (!NAME.test(name)) return false;
  try {
    const s = await aktiveSitzung();
    const d = await anfrage('/rest/v1/rpc/name_frei', { methode: 'POST', token: s.access_token, daten: { name } });
    return typeof d === 'boolean' ? d : null;
  } catch (e) { return null; }
}
// Welche Namen tragen den Haken? Set kleingeschriebener Namen. Fragt nur, was noch nicht bekannt ist (hoechstens 100 je
// Aufruf, wie der Server). Ohne Sitzung, offline oder ohne SQL: die bisher bekannten, nie ein Fehler.
export async function bestaetigteNamen(namen) {
  const offen = [...new Set((namen || []).map((n) => String(n || '').trim()).filter((n) => NAME.test(n)).map((n) => n.toLowerCase()))]
    .filter((n) => !hakenStand.has(n) || (hakenStand.get(n) === false && Date.now() - (keinHakenSeit.get(n) || 0) >= KEIN_HAKEN_MS)).slice(0, 100);
  if (offen.length && sitzung()?.access_token) {
    try {
      const s = await aktiveSitzung();
      const d = await anfrage('/rest/v1/rpc/bestaetigte_namen', { methode: 'POST', token: s.access_token, daten: { namen: offen } });
      // setof text kommt als Liste von Texten (aeltere PostgREST-Fassungen: Objekte mit dem Funktionsnamen)
      const ja = new Set((Array.isArray(d) ? d : []).map((x) => String(typeof x === 'string' ? x : x?.bestaetigte_namen || '').toLowerCase()));
      const jetzt = Date.now();
      for (const n of offen) { hakenStand.set(n, ja.has(n)); if (ja.has(n)) keinHakenSeit.delete(n); else keinHakenSeit.set(n, jetzt); }
    } catch (e) { /* beim naechsten Mal neu fragen */ }
  }
  return new Set([...hakenStand].filter(([, v]) => v).map(([n]) => n));
}
export function hatHaken(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return false;
  const eigen = eigenerNameBestaetigt();
  if (n === String(eigenerName() || '').toLowerCase() && eigen !== null) return eigen;
  return hakenStand.get(n) === true;
}
// Gruener Haken neben einem Namen; die Beschriftung "Bestaetigt" lesen Bildschirmleser vor
export function hakenHtml() {
  const b = escapeHtml(K('bestaetigt'));
  return `<span class="name-haken" role="img" aria-label="${b}" title="${b}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
}
// Bis wann der Name gesperrt ist (Date) oder null. Ohne eingespieltes SQL fehlt name_geaendert_am: dann null, nie ein Fehler.
export const NAME_SPERRE_TAGE = 30;
export function nameSperreBis(p, jetzt = Date.now()) {
  const am = p && typeof p.name_geaendert_am === 'string' ? Date.parse(p.name_geaendert_am) : NaN;
  if (!Number.isFinite(am)) return null;
  const bis = am + NAME_SPERRE_TAGE * 86400000;
  return bis > jetzt ? new Date(bis) : null;
}
function gueltigerStand(stand) {
  return stand && typeof stand === 'object' && !Array.isArray(stand)
    && Object.entries(stand).every(([k, v]) => k.startsWith('schach-arena:v1:') && typeof v === 'string');
}
// Eintraege, die nie in die Cloud gehen (cloudStand): Laden laesst sie auf dem Geraet stehen (Namen beim Spiel zu zweit)
const NUR_LOKAL = new Set(['schach-arena:v1:einstellungen:zuzweit']);
export function ladeStandAufGeraet(cloud) {
  if (!cloud || cloud.format_version !== SPEICHER_VERSION || !gueltigerStand(cloud.stand)) throw new Error(K('cloudFormat'));
  const vorher = lokalerStand();
  if (!jsonSchreib(RUECKFALL_SCHLUESSEL, { datum: new Date().toISOString(), stand: vorher })) throw new Error(K('rueckfallFehler'));
  const roh = rohSpeicher();
  try {
    for (const k of roh.schluessel()) if (!NUR_LOKAL.has(k) || k in cloud.stand) roh.entferne(k);
    for (const [k, v] of Object.entries(cloud.stand)) if (!roh.schreib(k, v)) throw new Error('Schreiben fehlgeschlagen.');
  } catch (e) {
    for (const k of roh.schluessel()) roh.entferne(k);
    for (const [k, v] of Object.entries(vorher)) roh.schreib(k, v);
    throw new Error(K('cloudLadenFehler'));
  }
  return true;
}
export function vorschau(stand) {
  const s = stand?.stand || stand || {}; let partien = 0; let level = 1; let funken = 0;
  try { const p = JSON.parse(s['schach-arena:v1:partien']); partien = Array.isArray(p) ? p.length : 0; } catch (e) { /* leer */ }
  // Das Level fuehrt das Funken-Modul (frueher stand hier nur fortschritt.level, das es nicht gibt: immer Level 1)
  try { const f = JSON.parse(s['schach-arena:v1:modul:funken']); level = Number(f?.level) || 1; funken = Number(f?.gesamt) || 0; } catch (e) { /* leer */ }
  return { datum: stand?.aktualisiert_am || null, partien, level, funken };
}
export function hatSpielstand(stand = lokalerStand()) {
  const v = vorschau(stand);
  // Reine Einstellungen (Brett, Klang, Sprache) sind kein Spielstand: sonst bekaeme ein leerer Browser den Konflikt-Dialog
  return v.partien > 0 || v.level > 1
    || Object.keys(stand).some((k) => !OHNE_SPIELSTAND.has(k) && !/^schach-arena:v1:einstellungen(?::|$)/.test(k));
}
// wahl: nur 'geraet' oder 'cloud' entscheiden einen Konflikt. Alles andere (auch der Abbruch-Wert eines Dialogs)
// laesst ihn offen: dann wird nichts geschrieben und der Riegel bleibt zu.
// Liefert null, wenn waehrenddessen abgemeldet oder geloescht wurde: dann schreibt der Abgleich nichts mehr aufs Geraet.
// Ohne Wahl entscheidet synchronisiere() selbst ('gleich' = beide Seiten hatten schon denselben Stand).
export async function gleicheNachAnmeldung(wahl) {
  // Gehoert das Geraet einem anderen Konto, gibt es keinen Konflikt zu entscheiden: der Abgleich trennt die Staende.
  // Ebenso nach einem abgebrochenen Tausch: dann ist das Geraet ein Teilstand und der Abgleich stellt es zuerst wieder her.
  if ((wahl !== 'geraet' && wahl !== 'cloud') || geraetFremd(userId(sitzung())) || tauschOffen()) {
    const r = await synchronisiere();
    return r === 'geladen' ? 'cloud' : r === 'hochgeladen' ? 'geraet' : r;
  }
  const e0 = epoche;
  const id0 = userId(sitzung());
  const gilt = () => epoche === e0 && !!id0 && userId(sitzung()) === id0;
  const cloud = await ladeCloudStand();
  if (!gilt()) return null;
  if (wahl === 'cloud' && cloud) { ladeStandAufGeraet(cloud); merkeSync(id0, standHash(cloud.stand)); andereTabsNeuLaden(); return 'cloud'; }
  if (cloud && gueltigerStand(cloud.stand)) jsonSchreib(VERDRAENGT_SCHLUESSEL, { konto: id0, datum: new Date().toISOString(), stand: cloud.stand });
  const stand = cloudStand();
  await speichereCloudStand(stand); if (!gilt()) return null;
  merkeSync(id0, standHash(stand)); return 'geraet';
}

// Fingerabdruck eines Stands: unabhaengig von der Reihenfolge der Schluessel (jsonb sortiert sie in der Cloud um)
export function standHash(stand) {
  const t = JSON.stringify(Object.keys(stand || {}).sort().map((k) => [k, stand[k]]));
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0') + ':' + t.length;
}
function merkeSync(id, hash) { if (id) jsonSchreib(SYNC_SCHLUESSEL, { konto: id, hash }); merkeAbgleich(); }
export function gemerkterStand(id = userId(sitzung())) { const d = jsonLies(SYNC_SCHLUESSEL); return id && d && d.konto === id ? d.hash || null : null; }
// Hat sich das Geraet seit dem letzten Abgleich geaendert? (fuer die Uhr: ohne Aenderung keine Anfrage)
export function geraetGeaendert() { const h = gemerkterStand(); return !h || h !== standHash(cloudStand()); }

// Der eine Abgleich fuer Start, Rueckkehr, Partie-Ende, "Jetzt sichern" und die Anmeldung. Liefert 'gleich',
// 'hochgeladen', 'geladen' (dann neu laden: die Module halten ihren Stand im Arbeitsspeicher) oder null (waehrenddessen
// abgemeldet). Fragt nie: Flo will ueberall ohne Dialog den aktuellen Stand. Laeuft nie doppelt.
// laden: false (in einer Partie): Muesste der Abgleich laden, wartet er ('spaeter') und schreibt nichts.
// Geteilt wird ein Lauf nur mit demselben Konto in derselben Epoche (Kaltreview a6 B3): Ein Upload von A, der beim Abmelden
// haengt, haelt sonst den Abgleich von B fest, und B saehe den Stand von A, bis das Netz die alte Anfrage beendet.
let syncLauf = null;
export function synchronisiere({ laden = true } = {}) {
  const id = userId(sitzung());
  if (syncLauf && syncLauf.id === id && syncLauf.epoche === epoche) return syncLauf.p;
  const lauf = { id, epoche };
  lauf.p = sync(laden).finally(() => { if (syncLauf === lauf) syncLauf = null; });
  syncLauf = lauf;
  return lauf.p;
}
// Wem gehoert der Spielstand auf dem Geraet? Ein anderes Konto als id: true (dann nie hochladen, sondern trennen)
export function geraetFremd(id) { const k = jsonLies(SYNC_SCHLUESSEL)?.konto; return !!id && typeof k === 'string' && !!k && k !== id; }
// Spielstand des Geraets durch stand ersetzen; die Geraete-Einstellungen (GERAET_BLEIBT) bleiben die von jetzt. Scheitert das
// Schreiben, kommt der vorige Stand zurueck; false, wenn auch das nicht ganz gelang (dann bleibt ein Tausch-Merker stehen).
function legeAufGeraet(stand) {
  const jetzt = lokalerStand();
  const neu = Object.fromEntries([...Object.entries(stand).filter(([k]) => !GERAET_BLEIBT.test(k)),
    ...Object.entries(jetzt).filter(([k]) => GERAET_BLEIBT.test(k))]);
  const roh = rohSpeicher();
  try {
    for (const k of roh.schluessel()) roh.entferne(k);
    for (const [k, v] of Object.entries(neu)) if (!roh.schreib(k, v)) throw new Error('Schreiben fehlgeschlagen.');
    return { ok: true };
  } catch (e) {
    for (const k of roh.schluessel()) roh.entferne(k);
    let heil = true;
    for (const [k, v] of Object.entries(jetzt)) if (!roh.schreib(k, v)) heil = false;
    return { ok: false, heil };
  }
}
// ---------- Tausch des Geraets zwischen zwei Konten (Konto-Trennung R27, Kaltreview a6) ----------
// Ablauf mit Merker { von, nach, phase }:  Merker 'park' -> parke(von) -> Merker 'geraet' -> Geraet schreiben -> Besitzer = nach
// -> Park von nach weg -> Merker weg. Ein Abbruch an jeder Stelle ist heilbar (tauschZuEnde):
//   Besitzer schon nach          -> das Geraet war fertig geschrieben, nur aufraeumen
//   Phase 'park', Besitzer von   -> das Geraet ist unberuehrt, eine eben geschriebene Park-Kopie faellt weg
//   Phase 'geraet', Besitzer von -> das Geraet kann ein Teilstand sein, der vollstaendige Park von "von" kommt zurueck
// INVARIANTE (a6, N3): Parks schreibt nur parke(), und nur in Phase 'park' des eigenen Tauschs, solange das Geraet dem
// geparkten Konto gehoert und unberuehrt ist. Ein Teilstand entsteht erst in Phase 'geraet', wird also nie geparkt. Ein schon
// vorhandener Park wird nie ueberschrieben: er wandert unter ':alt' (gibt es den auch, unterbleibt der Tausch).
const entferne = (...weg) => { try { for (const k of weg) lager().removeItem(k); } catch (e) { /* naechster Start raeumt auf */ } };
export function tauschOffen() { return !!jsonLies(TAUSCH_SCHLUESSEL); }
// Nur fuer Tests (a6 W1): jede Schutzschicht des Tauschs einzeln pruefbar
export const _tauschIntern = Object.freeze({ parke: (...a) => parke(...a), trenneGeraet: (...a) => trenneGeraet(...a) });
function parke(konto, basis) {
  const t = jsonLies(TAUSCH_SCHLUESSEL);
  if (!t || t.phase !== 'park' || t.von !== konto || jsonLies(SYNC_SCHLUESSEL)?.konto !== konto) throw new Error('parke() nur im eigenen Tausch');
  const schl = GEPARKT_SCHLUESSEL + konto;
  try {
    const vorher = lager().getItem(schl);
    if (vorher !== null) {
      if (lager().getItem(schl + ':alt') !== null) return false;
      lager().setItem(schl + ':alt', vorher); lager().removeItem(schl);
    }
  } catch (e) { return false; }
  return jsonSchreib(schl, { datum: new Date().toISOString(), basis: basis || null, stand: lokalerStand() });
}
// Kann das Geraet nicht sicher getauscht werden (Speicher voll), wird die Anmeldung des neuen Kontos lokal zurueckgenommen
// (Kaltreview a6 B4): Es spielt nie auf dem Stand eines anderen weiter, und dessen Stand bleibt unangetastet auf dem Geraet.
// Der Grund bleibt gemerkt, damit ihn auch ein Start ohne Dialog meldet (kontoHinweis, beim ersten Bildschirm).
let hinweis = null;
function nimmAnmeldungZurueck() {
  const s = sitzung();
  meldeLokalAb();
  hinweis = 'tauschVoll';
  try { lager().setItem(HINWEIS_SCHLUESSEL, hinweis); } catch (e) { /* im Arbeitsspeicher gemerkt */ }
  if (s?.access_token) anfrage('/auth/v1/logout?scope=local', { methode: 'POST', token: s.access_token }).catch(() => null);
  throw new Error(K('tauschVoll'));
}
// Einmal abholen: Text fuer die Meldung beim ersten Bildschirm oder null
export function kontoHinweis() {
  let k = hinweis;
  try { k = k || lager().getItem(HINWEIS_SCHLUESSEL); lager().removeItem(HINWEIS_SCHLUESSEL); } catch (e) { /* nur Arbeitsspeicher */ }
  hinweis = null;
  return k === 'tauschVoll' ? K(k) : null;
}
// Liefert true, wenn das Geraet zurueckgeholt wurde (die App muss neu laden); wirft, wenn das Zurueckholen scheitert (der Merker
// bleibt dann stehen, und solange er steht, parkt und tauscht niemand).
function tauschZuEnde() {
  const t = jsonLies(TAUSCH_SCHLUESSEL);
  if (!t) return false;
  const besitzer = jsonLies(SYNC_SCHLUESSEL)?.konto;
  if (typeof t.von !== 'string' || typeof t.nach !== 'string') { entferne(TAUSCH_SCHLUESSEL); return false; }
  if (besitzer === t.nach) { entferne(GEPARKT_SCHLUESSEL + t.nach, TAUSCH_SCHLUESSEL); return false; }
  if (besitzer !== t.von) { entferne(TAUSCH_SCHLUESSEL); return false; }
  if (t.phase === 'park') { entferne(GEPARKT_SCHLUESSEL + t.von, TAUSCH_SCHLUESSEL); return false; }
  const park = jsonLies(GEPARKT_SCHLUESSEL + t.von);
  if (!park || !gueltigerStand(park.stand)) { entferne(TAUSCH_SCHLUESSEL); return false; }
  if (!legeAufGeraet(park.stand).ok) throw new Error(K('cloudLadenFehler'));
  // sauber zurueckgespielt: das Geraet ist wieder der neueste Stand, ein aelterer Park unter ':alt' ist damit ueberholt (a6 W2)
  entferne(GEPARKT_SCHLUESSEL + t.von, GEPARKT_SCHLUESSEL + t.von + ':alt', TAUSCH_SCHLUESSEL);
  andereTabsNeuLaden();
  return true;
}
// Den Stand des bisherigen Besitzers parken und den Park von id (sonst einen leeren Spielstand) aufs Geraet legen. Liefert true,
// wenn das Geraet getauscht wurde (die App muss danach neu laden). Bei offenem Merker nie: erst heilen (tauschZuEnde).
function trenneGeraet(id) {
  if (tauschOffen()) throw new Error(K('cloudLadenFehler'));
  const alt = jsonLies(SYNC_SCHLUESSEL);
  if (!geraetFremd(id)) return false;
  const merker = { von: alt.konto, nach: id };
  if (!jsonSchreib(TAUSCH_SCHLUESSEL, { ...merker, phase: 'park' })) nimmAnmeldungZurueck();
  if (!parke(alt.konto, alt.hash)) { entferne(TAUSCH_SCHLUESSEL); nimmAnmeldungZurueck(); }
  if (!jsonSchreib(TAUSCH_SCHLUESSEL, { ...merker, phase: 'geraet' })) { entferne(GEPARKT_SCHLUESSEL + alt.konto, TAUSCH_SCHLUESSEL); nimmAnmeldungZurueck(); }
  const park = jsonLies(GEPARKT_SCHLUESSEL + id);
  const mitPark = !!park && gueltigerStand(park.stand);
  const r = legeAufGeraet(mitPark ? park.stand : {});
  if (!r.ok) {
    // Geraet wieder ganz beim alten Besitzer: dessen Park-Kopie und Merker weg; sonst bleibt beides, der naechste Start heilt
    if (r.heil) entferne(GEPARKT_SCHLUESSEL + alt.konto, TAUSCH_SCHLUESSEL);
    nimmAnmeldungZurueck();
  }
  // Mit Park gilt dessen letzter gemeinsamer Stand als Basis (Weiterspielen vor dem Wechsel zaehlt dann als Geraete-Aenderung).
  // Ohne Park gehoert das leere Geraet jetzt id, noch ohne Abgleich.
  jsonSchreib(SYNC_SCHLUESSEL, { konto: id, hash: mitPark ? park.basis || null : null });
  // Park von id sauber zurueckgespielt: ein aelterer Park unter ':alt' ist ueberholt und sperrt sonst den naechsten Tausch (a6 W2)
  entferne(GEPARKT_SCHLUESSEL + id, ...(mitPark ? [GEPARKT_SCHLUESSEL + id + ':alt'] : []), TAUSCH_SCHLUESSEL);
  andereTabsNeuLaden();
  return true;
}
async function sync(laden = true) {
  const e0 = epoche;
  const id0 = userId(sitzung());
  if (!id0) return null;
  const gilt = () => epoche === e0 && userId(sitzung()) === id0;
  // Fremder Stand oder abgebrochener Tausch: in einer Partie warten (nie hochladen), sonst erst heilen bzw. trennen;
  // danach muss die App in jedem Fall neu laden
  if ((geraetFremd(id0) || tauschOffen()) && !laden) return 'spaeter';
  const geholt = tauschZuEnde();
  if (trenneGeraet(id0)) { const r = await syncEigen(laden, id0, gilt); return r === null ? null : 'geladen'; }
  const r = await syncEigen(laden, id0, gilt);
  return geholt && r !== null ? 'geladen' : r;
}
// Abgleich zwischen Geraet und Cloud desselben Kontos (das Geraet gehoert schon id0)
async function syncEigen(laden, id0, gilt) {
  const cloud = await ladeCloudStand();
  if (!gilt()) return null;
  const lokal = cloudStand(); const hL = standHash(lokal);
  const hoch = async () => { await speichereCloudStand(lokal); if (!gilt()) return null; merkeSync(id0, hL); return 'hochgeladen'; };
  const lade = () => { if (!laden) return 'spaeter'; ladeStandAufGeraet(cloud); merkeSync(id0, hC); andereTabsNeuLaden(); return 'geladen'; };
  if (!cloud) return hoch();
  if (cloud.format_version !== SPEICHER_VERSION || !gueltigerStand(cloud.stand)) throw new Error(K('cloudFormat'));
  const hC = standHash(cloud.stand);
  const basis = gemerkterStand(id0);
  if (hL === hC) { merkeSync(id0, hC); return 'gleich'; }
  const geraet = lokalerStand();
  const verdraengt = (stand) => jsonSchreib(VERDRAENGT_SCHLUESSEL, { konto: id0, datum: new Date().toISOString(), stand });
  if (basis && hC === basis) {                              // nur das Geraet hat sich geaendert
    // Weniger Fortschritt als in der Cloud (z. B. "Alles zuruecksetzen", das laut Text auch die Cloud leert): hochladen,
    // aber den Cloud-Stand zurueckholbar behalten
    if (mehrFortschritt(vorschau(geraet), vorschau(cloud)) === 'cloud') verdraengt(cloud.stand);
    return hoch();
  }
  if ((basis && hL === basis) || !hatSpielstand(geraet)) return lade();   // nur die Cloud (oder ein leeres Geraet)
  // Beide geaendert, oder dieses Geraet hat noch nie mit dem Konto abgeglichen: mehr Fortschritt (Level, Funken,
  // Partien) gewinnt, bei Gleichstand die Cloud. Der Verlierer kommt nach VERDRAENGT_SCHLUESSEL (zurueckholbar).
  if (mehrFortschritt(vorschau(geraet), vorschau(cloud)) !== 'geraet') { if (laden) verdraengt(geraet); return lade(); }
  verdraengt(cloud.stand);
  return hoch();
}
// Verdraengter Stand dieses Kontos (Vorschau fuer Einstellungen > Konto) und Zurueckholen: tauscht ihn mit dem Stand auf
// dem Geraet. Der gemerkte Abgleich bleibt, also laedt der naechste Abgleich ihn als Geraete-Aenderung hoch.
export function verdraengterStand(id = userId(sitzung())) {
  const d = jsonLies(VERDRAENGT_SCHLUESSEL);
  return id && d && d.konto === id && gueltigerStand(d.stand) ? d : null;
}
export function holeVerdraengtZurueck() {
  const id = userId(sitzung()); const d = verdraengterStand(id);
  if (!d) throw new Error(K('nichtsZurueck'));
  const jetzt = lokalerStand();
  ladeStandAufGeraet({ format_version: SPEICHER_VERSION, stand: d.stand });
  jsonSchreib(VERDRAENGT_SCHLUESSEL, { konto: id, datum: new Date().toISOString(), stand: jetzt });
  andereTabsNeuLaden();
  return true;
}
export function planeSicherung(ms = 1200) {
  clearTimeout(timer);
  // Nach dem Partie-Ende steht noch das Ergebnis: dort nur hochladen, geladen wird danach im Hintergrund
  timer = setTimeout(() => { if (istAbgeglichen()) synchronisiere({ laden: !imSpiel() }).then((r) => { if (r === 'geladen') neuLaden(); }).catch(() => {}); }, ms);
}
function andereTabsNeuLaden() { try { lager().setItem(GELADEN_SCHLUESSEL, String(Date.now())); } catch (e) { /* egal */ } }
// Nach dem Laden eines anderen Stands neu starten, damit kein Modul seinen alten Stand zurueckschreibt
let neuLadenFn = () => globalThis.location?.reload?.();
export function setzeNeuLaden(fn) { neuLadenFn = fn || (() => globalThis.location?.reload?.()); }
export function neuLaden() {
  try { globalThis.sessionStorage?.setItem(NACH_LADEN_SCHLUESSEL, '1'); } catch (e) { /* nur Komfort */ }
  neuLadenFn();
}

// Rueckfall, solange Supabase ohne eigenen SMTP-Versand einen Anmelde-Link statt des Codes schickt:
// Der Link fuehrt mit #access_token=...&refresh_token=... zurueck auf die Seite (redirect_to aus fordereCodeAn).
let abgleichOffen = false;
let linkFehler = false;     // Textschluessel zu #error=... (abgelaufener Link, Google abgelehnt): Meldung beim ersten Zeichnen
let sitzungTot = false;     // die Sitzung ist auf dem Server abgelaufen: Meldung bleibt ueber das Neuzeichnen stehen
// Auch direkt nach dem Neuladen wegen eines geladenen Stands: dann kein Installations-Hinweis darueber
let frischGeladen = false;
try { frischGeladen = globalThis.sessionStorage?.getItem(NACH_LADEN_SCHLUESSEL) === '1'; } catch (e) { /* egal */ }
export function linkAnmeldungFrisch() { return abgleichOffen || linkFehler || frischGeladen; }
export function uebernimmLinkSitzung(ort = globalThis.location, verlauf = globalThis.history) {
  let h = String(ort?.hash || '');
  // Google-Anmeldung: Supabase haengt die Antwort mit einem weiteren "#" an redirect_to an (#konto#access_token=...)
  const letztes = h.lastIndexOf('#');
  if (letztes > 0) h = h.slice(letztes);
  if (!/^#(?:.*&)?(?:access_token|error)=/.test(h)) return false;
  const p = new URLSearchParams(h.slice(1));
  if (p.get('access_token')) {
    try {
      let email;
      try { email = JSON.parse(atob(p.get('access_token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email; } catch (e) { /* ohne */ }
      merkeSitzung({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token'),
        expires_at: p.get('expires_at'), expires_in: p.get('expires_in') }, email);
      neueAnmeldung();
      abgleichOffen = true;
    } catch (e) { /* unvollstaendiger Link: ignorieren */ }
  } else {
    // otp_expired heisst hier "Link abgelaufen", nicht "Code falsch"; unbekannte Kennungen ebenso
    const text = kennungText(p.get('error_code'));
    linkFehler = text && text !== 'codeUngueltig' ? text : 'linkUngueltig';
  }
  // zur Konto-Seite der Einstellungen (Handy: eigene Seite, iPad: dorthin gerollt), dort steht "Angemeldet als ..."
  try { verlauf.replaceState(null, '', ort.pathname + ort.search + '#einstellungen/konto'); } catch (e) { /* egal */ }
  return true;
}

// Anmeldung mit Google oder Apple ueber Supabase (OAuth). basis: Adresse der App ohne Hash (im Test frei waehlbar).
function basisAdresse(ort = globalThis.location) { return String(ort?.href || '').split('#')[0]; }
export function anmeldeUrl(anbieter, basis = basisAdresse()) {
  return SUPABASE_URL + '/auth/v1/authorize?provider=' + encodeURIComponent(anbieter) + '&redirect_to=' + encodeURIComponent(basis + '#konto');
}
export function googleAnmeldeUrl(basis = basisAdresse()) { return anmeldeUrl('google', basis); }
export function meldeMitAnbieterAn(anbieter, ort = globalThis.location) {
  const url = anmeldeUrl(anbieter, basisAdresse(ort));
  ort.assign(url);
  return url;
}
export function meldeMitGoogleAn(ort = globalThis.location) { return meldeMitAnbieterAn('google', ort); }

// Welche Anmeldewege die Konto-Gruppe zeigt (js/konto-config.js); setzeAnmeldewege nur fuer Tests
let wegeTest = null;
export function setzeAnmeldewege(w = null) { wegeTest = w; }
export function anmeldewege() { return wegeTest || ANMELDEWEGE; }

// Welcher Stand hat mehr Fortschritt? Erst das Level, dann die Funken, dann die Zahl der Partien. Gleich: null.
export function mehrFortschritt(geraet, cloud) {
  const g = geraet || {}; const c = cloud || {};
  if ((g.level || 1) !== (c.level || 1)) return (g.level || 1) > (c.level || 1) ? 'geraet' : 'cloud';
  if ((g.funken || 0) !== (c.funken || 0)) return (g.funken || 0) > (c.funken || 0) ? 'geraet' : 'cloud';
  if ((g.partien || 0) !== (c.partien || 0)) return (g.partien || 0) > (c.partien || 0) ? 'geraet' : 'cloud';
  return null;
}

export function kontoFreigeschaltet(hash = globalThis.location?.hash || '', speicher = lager()) {
  try {
    if (/^#konto(?:$|[/?])/.test(hash)) speicher.setItem(SICHTBAR_SCHLUESSEL, '1');
    return speicher.getItem(SICHTBAR_SCHLUESSEL) === '1';
  } catch (e) { return false; }
}

// Seit 31.10.2026 fuer alle sichtbar (Flo: "jeder soll ein Konto machen koennen"). kontoFreigeschaltet() bleibt der
// Schalter fuer die Testbereiche (Online, Schule, Abo, Coach), die weiter erst nach #konto erscheinen.
function kontoSichtbar() { return true; }

// Netz-Stand der Konto-Gruppen (Antwort 7): EIN online/offline-Paar fuer alle Gruppen. Vorher haengte jeder Aufruf von
// kontoGruppe ein eigenes Paar an window, das erst beim naechsten Netzwechsel wieder abging; jedes Oeffnen der
// Einstellungen stapelte eins mehr (Review antworten-b, gemessen: 6 Paare nach 6 Oeffnungen, tests/r26-konto-rest.test.mjs).
// Abgehaengte Gruppen fallen beim naechsten Aufruf heraus; die neue ist dann noch nicht im Dokument und bleibt.
const netzGruppen = new Map();   // Gruppen-Element -> netzStand
let netzHoert = false;
function meldeNetzGruppe(el, netzStand) {
  for (const g of netzGruppen.keys()) if (!g.isConnected) netzGruppen.delete(g);
  netzGruppen.set(el, netzStand);
  if (netzHoert) return;
  netzHoert = true;
  const beiNetz = () => { for (const [g, stand] of netzGruppen) if (g.isConnected) stand(); };
  addEventListener('online', beiNetz); addEventListener('offline', beiNetz);
}

export function kontoGruppe({ app } = {}) {
  if (!kontoSichtbar() || typeof document === 'undefined') return null;
  const el = document.createElement('section'); el.className = 'es-gruppe flaeche konto-gruppe';
  let email = sitzung()?.email || ''; let zuletzt = '';
  const melden = (t, fehler = false) => { const x = el.querySelector('.konto-status'); if (x) { x.textContent = t; x.dataset.fehler = fehler ? 'ja' : 'nein'; } };
  let gezeichnetMit = null;   // angemeldet beim letzten Zeichnen (die Gruppe "Daten" kann das Konto loeschen)
  let schutz = null;          // Bot-Schutz (js/botschutz.js), nur ohne Sitzung und nur mit Site-Key
  const render = () => {
    const s = sitzung();
    schutz?.entferne(); schutz = null;
    if (s) sitzungTot = false;
    gezeichnetMit = !!s;
    // R16 A2: ohne Sitzung steht die Statuszeile direkt unter "Code senden" (dort entstehen ihre Meldungen), vor "oder"
    const status = `<p class="konto-status" aria-live="polite"${sitzungTot && !s ? ' data-fehler="ja"' : ''}>${!s ? (sitzungTot ? K('sitzungAbgelaufen') : '') : zuletzt ? K('zuletzt', { zeit: zuletzt }) : K('nochNicht')}</p>`;
    el.innerHTML = `<h3 class="es-titel">${K('titel')}</h3>${s ? `<p>${K('angemeldetAls', { email: `<b>${escapeHtml(s.email || email)}</b>` })}</p>
      <div class="konto-name-block">
      <label class="konto-name-titel" for="konto-name-feld">${K('benutzername')}</label>
      <div class="konto-name-zeile"><input id="konto-name-feld" class="konto-name" maxlength="20" pattern="[A-Za-z0-9_]{3,20}" autocomplete="username" autocapitalize="none" spellcheck="false">`
      + `<span class="konto-name-haken" hidden>${hakenHtml()}<span>${K('bestaetigt')}</span></span>`
      + `<button class="knopf konto-name-knopf" type="button" data-konto="name" hidden disabled>${K('nameBestaetigen')}</button></div>
      <p class="es-hilfe konto-name-pruef" aria-live="polite"></p>
      <p class="es-hilfe konto-name-hinweis" hidden>${K('nameWaehlen')}</p>
      <p class="es-hilfe konto-name-sperre" hidden></p>
      </div>
      <div class="es-knoepfe konto-sichern-zeile"><button class="knopf konto-sichern" data-konto="sichern">${K('sichern')}</button><button class="knopf konto-abmelden" data-konto="abmelden">${K('abmelden')}</button></div>${verdraengtZeile()}` : `<label>${K('email')} <input class="konto-email" type="email" autocomplete="email" value="${escapeHtml(email)}"></label>
      <div class="konto-botschutz" hidden></div><button class="knopf primaer" data-konto="code">${K('codeSenden')}</button><div class="konto-code" hidden><fieldset><legend>${K('code')}</legend><div class="konto-ziffern">
      ${[0, 1, 2, 3, 4, 5].map((i) => `<input aria-label="${K('ziffer', { nr: i + 1 })}" inputmode="numeric" ${i === 0 ? 'autocomplete="one-time-code"' : ''} maxlength="1" pattern="[0-9]">`).join('')}</div></fieldset><button class="knopf primaer" data-konto="pruefen">${K('anmelden')}</button></div>
      ${status}<p class="es-hilfe konto-oder">${K('oder')}</p><div class="es-knoepfe konto-anbieter"><button class="knopf konto-google" type="button" data-konto="google">${K('google')}</button>`
      + `<button class="knopf konto-apple" type="button" data-konto="apple" hidden>${K('apple')}</button></div>`
      + `<p class="es-hilfe konto-netz-hinweis" hidden>${K('brauchtNetz')}</p>`
      + (alsApp() ? `<p class="es-hilfe konto-app-hinweis">${K('appHinweis')}</p>` : '')}
      ${s ? status : ''}
      <p class="es-hilfe">${K('gespeichert')}${anmeldewege().apple ? ' ' + K('gespeichertApple') : ''}${s ? ' ' + K('datenHinweis') : ''}</p>`;
    zeigeWege();
    netzStand();
    if (s) zeigeName();
    if (!s) {
      schutz = botschutz(el.querySelector('.konto-botschutz'), { modus: aufgeloesterModus(), sprache: sprache() });
      // Kaltreview R16-p1 A2: der Hinweis steht vor "Code senden", damit die Statuszeile direkt unter dem Knopf bleibt
      if (schutz) el.querySelector('[data-konto="code"]').insertAdjacentHTML('beforebegin', `<p class="es-hilfe konto-botschutz-hinweis">${K('botschutzHinweis')} <a href="${datenschutzBotschutz()}" target="_blank" rel="noopener">${K('botschutzMehr')}</a></p>`);
    }
  };
  // Eigener Name im Feld; ein Konto ohne Namen (neues Konto) bekommt den Hinweis, einen zu waehlen. Erst nach der
  // Profil-Abfrage, sonst sieht ein bestehendes Konto den Hinweis kurz, bevor sein Name da ist. Nur das Feld und den
  // Hinweis anfassen, nie neu zeichnen: Die Statuszeile (z. B. "Geraetestand hochgeladen") bleibt stehen.
  // R19: das Profil wird auch mit gemerktem Namen einmal abgefragt, denn erst der Server weiss, ob die Monats-Sperre laeuft
  // (supabase/benutzername-sperre-schema.sql). Solange sie laeuft, ist das Feld nur lesbar und darunter steht das Datum.
  let profilFuer = null; let profilLaeuft = null;   // Konto-ID, deren Profil schon abgefragt ist bzw. gerade abgefragt wird
  let sperreBis = null;
  const zeigeName = () => {
    const id = userId(sitzung()); if (!id) return;
    const feld = el.querySelector('.konto-name'); const name = eigenerName();
    if (feld && !feld.value && name) feld.value = name;
    const hinweis = el.querySelector('.konto-name-hinweis'); if (hinweis) hinweis.hidden = !!name || profilFuer !== id;
    const bis = profilFuer === id ? sperreBis : null;
    const sperre = el.querySelector('.konto-name-sperre');
    const tage = bis ? Math.max(1, Math.ceil((bis.getTime() - Date.now()) / 86400000)) : 0;
    if (sperre) { sperre.hidden = !bis; sperre.textContent = bis ? K(tage === 1 ? 'nameAbEinTag' : 'nameAb', { datum: bis.toLocaleDateString(locale()), tage }) : ''; }
    if (feld) { feld.readOnly = !!bis; feld.classList.toggle('gesperrt', !!bis); }
    pruefeEingabe();
    if (profilFuer === id || profilLaeuft === id) return;
    profilLaeuft = id;
    // offline oder Serverfehler: kein Hinweis (der Name koennte existieren), beim naechsten Zeichnen neu fragen
    ladeProfil().then((p) => { if (userId(sitzung()) === id) { profilFuer = id; sperreBis = nameSperreBis(p); zeigeName(); } }, () => {})
      .finally(() => { if (profilLaeuft === id) profilLaeuft = null; });
  };
  // Flo 21.11.2026: beim Tippen pruefen, ob der Name frei ist; "Bestaetigen" erst, wenn er gueltig und frei ist. Gruener
  // Haken, solange im Feld der eigene, bestaetigte Name steht. Gesperrt: kein Knopf, nur das Datum (zeigeName).
  let pruefUhr = null; let pruefNr = 0;
  const pruefZeile = (text = '', art = '') => {
    const z = el.querySelector('.konto-name-pruef'); if (!z) return;
    z.textContent = text; z.dataset.art = art;
    // "Der Name ist frei" mit kleinem gruenem Haken davor (Flos Ja zum Konto-Entwurf 21.11.)
    if (art === 'gut' && text) z.insertAdjacentHTML('afterbegin', `<svg class="konto-frei-haken" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`);
  };
  const pruefeEingabe = () => {
    const feld = el.querySelector('.konto-name'); const knopf = el.querySelector('[data-konto="name"]'); if (!feld || !knopf) return;
    clearTimeout(pruefUhr); const nr = ++pruefNr;
    const wert = feld.value.trim(); const eigen = eigenerName(); const haken = eigenerNameBestaetigt();
    const istEigen = !!eigen && wert === eigen;
    const h = el.querySelector('.konto-name-haken'); if (h) h.hidden = !(istEigen && haken === true);
    // Flos Ja 21.11.: "Bestaetigen" ist ein kleiner Knopf im Feld und erscheint erst, wenn der Name gueltig und frei ist
    // (bzw. der Server ihn vergeben hat und er noch keinen Haken traegt); gesperrt, leer oder schon bestaetigt: kein Knopf
    knopf.disabled = true; knopf.hidden = true;
    if (feld.readOnly || !wert || (istEigen && haken !== false)) { pruefZeile(); return; }
    if (istEigen) { knopf.hidden = false; knopf.disabled = false; pruefZeile(); return; }   // vom Server vergeben: selbst bestaetigen
    if (!NAME.test(wert)) { pruefZeile(K('nameRegel'), 'fehler'); return; }
    pruefZeile(K('namePruefe'));
    pruefUhr = setTimeout(async () => {
      const frei = await nameFrei(wert);
      if (nr !== pruefNr) return;
      if (frei === false) { pruefZeile(K('nameVergeben'), 'fehler'); return; }
      // null = unbekannt (offline oder ohne SQL): bestaetigen geht, der Server entscheidet
      knopf.hidden = false; knopf.disabled = false; pruefZeile(frei ? K('nameIstFrei') : '', frei ? 'gut' : '');
    }, 350);
  };
  el.addEventListener('input', (e) => { if (e.target.classList?.contains('konto-name')) pruefeEingabe(); });
  // true = gespeichert; false = abgebrochen. Fehler (vergeben, gesperrt) gehen an den Aufrufer.
  const bestaetigeName = async () => {
    const name = el.querySelector('.konto-name')?.value.trim() || '';
    if (!NAME.test(name)) { pruefZeile(K('nameRegel'), 'fehler'); return false; }
    if (!(await frageNameBestaetigen(app, name))) return false;
    await speichereBenutzername(name);
    profilFuer = null; sperreBis = null;
    melden(K('nameGespeichert', { name }));
    zeigeName();
    return true;
  };
  const verdraengtZeile = () => {
    const d = verdraengterStand(); if (!d) return '';
    const v = vorschau(d.stand);
    return `<p class="es-hilfe konto-verdraengt">${K('verdraengt', { datum: new Date(d.datum).toLocaleString(locale()), level: v.level, partien: v.partien })}</p>`
      + `<div class="es-knoepfe"><button class="knopf" type="button" data-konto="zurueckholen">${K('zurueckholen')}</button></div>`;
  };
  const zeigeWege = () => {
    const wege = anmeldewege();
    const g = el.querySelector('.konto-google'); const ap = el.querySelector('.konto-apple');
    if (g) g.hidden = !wege.google;
    if (ap) ap.hidden = !wege.apple;
    const oder = el.querySelector('.konto-oder'); if (oder) oder.hidden = !wege.google && !wege.apple;
  };
  // Flo 20.11.2026 (Antwort 7): ohne Netz fuehrten Google und Apple ins Leere. Dann gesperrt mit Hinweis, online wieder frei
  // (Muster netzStand in js/ui/online.js). Die Gruppe wird oft neu gezeichnet, deshalb liest render() den Stand selbst.
  const netzStand = () => {
    const aus = navigator.onLine === false;
    for (const k of el.querySelectorAll('.konto-anbieter [data-konto]')) k.disabled = aus;
    const h = el.querySelector('.konto-netz-hinweis');
    if (h) h.hidden = !aus || [...el.querySelectorAll('.konto-anbieter [data-konto]')].every((k) => k.hidden);
  };
  meldeNetzGruppe(el, netzStand);
  el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-konto]')?.dataset.konto; if (!a) return;
    try {
      if (a === 'code') {
        email = el.querySelector('.konto-email').value;
        let token = '';
        if (schutz) {
          token = await schutz.token();
          if (!token) { melden(K(schutz.fehler ? 'botschutzFehler' : 'botschutzWarten'), true); return; }
        }
        try { await fordereCodeAn(email, basisAdresse(), token); } finally { schutz?.verbraucht(); }
        el.querySelector('.konto-code').hidden = false; melden(K('codeGesendet') + ' ' + K(alsApp() ? 'linkNichtInApp' : 'linkHier')); }
      if (a === 'pruefen') { const code = [...el.querySelectorAll('.konto-ziffern input')].map((x) => x.value).join(''); await pruefeCode(email, code); const abgleich = await gleicheNachAnmeldung(); render(); meldeAbgleich(abgleich); }
      if (a === 'sichern') {
        // nur ein geaenderter Name geht an den Server, und nur mit Rueckfrage (Haken und 30-Tage-Sperre ab jetzt);
        // abgebrochen: der Name bleibt, der Spielstand wird trotzdem gesichert
        const name = el.querySelector('.konto-name').value.trim();
        if (name && name !== eigenerName()) await bestaetigeName();
        // Nie blind hochladen (02.11.2026): Hat ein anderes Geraet inzwischen mehr geschafft, laedt "Jetzt sichern" dessen Stand
        const abgleich = await gleicheNachAnmeldung(); if (abgleich === 'geraet' || abgleich === 'gleich') zuletzt = new Date().toLocaleString(locale());
        render(); meldeAbgleich(abgleich);
      }
      if (a === 'name') await bestaetigeName();
      if (a === 'abmelden') { await abmelden(); render(); }
      if (a === 'zurueckholen') {
        const d = verdraengterStand(); if (!d) { render(); return; }
        const v = vorschau(d.stand);
        const w = await app?.frage?.({ titel: K('zurueckTitel'), text: K('zurueckText', { level: v.level, partien: v.partien }),
          knoepfe: [{ text: K('zurueckholen'), wert: 'ja', art: 'primaer' }], abbrechen: true });
        if (w !== 'ja') return;
        holeVerdraengtZurueck(); neuLaden();
      }
      if (a === 'google') { melden(K('zuGoogle')); meldeMitGoogleAn(); }
      if (a === 'apple') { melden(K('zuApple')); meldeMitAnbieterAn('apple'); }
    } catch (f) {
      // Nur Status und Kennung: der Server-Text (msg) kann die E-Mail-Adresse enthalten
      if (f?.serverDetails) console.error('Konto-Serverfehler', f.status, f.kennung || '');
      melden(f.message || t('einstellungen.nichtGeklappt'), true); }
  });
  // Bot-Schutz erst bei Benutzung laden (Fokus im E-Mail-Feld; "Code senden" startet ihn ueber token() selbst)
  el.addEventListener('focusin', (e) => { if (e.target.closest?.('.konto-email')) schutz?.starte(); });
  el.addEventListener('input', (e) => {
    const z = e.target.closest('.konto-ziffern input'); if (!z) return;
    z.value = z.value.replace(/\D/g, '').slice(-1);
    if (z.value) z.nextElementSibling?.focus();
  });
  el.addEventListener('paste', (e) => {
    const z = e.target.closest('.konto-ziffern input'); if (!z) return;
    const code = e.clipboardData?.getData('text')?.replace(/\D/g, '').slice(0, 6); if (!code) return;
    e.preventDefault(); const felder = [...el.querySelectorAll('.konto-ziffern input')];
    code.split('').forEach((wert, i) => { if (felder[i]) felder[i].value = wert; }); felder[Math.min(code.length, 6) - 1]?.focus();
  });
  // Ergebnis eines Abgleichs: 'cloud' heisst, ein anderer Stand liegt jetzt auf dem Geraet, also neu laden
  const meldeAbgleich = (abgleich) => {
    if (!abgleich) return;
    if (abgleich.konflikt) return konfliktDialog(abgleich);
    if (abgleich === 'cloud') return neuLaden();
    melden(K(abgleich === 'gleich' ? 'aktuell' : 'hochgeladen'));
  };
  async function konfliktDialog(k) {
    const c = k.cloud, g = k.geraet;
    const zahlen = { gp: g.partien, gl: g.level, cp: c.partien, cl: c.level };
    const mehr = mehrFortschritt(g, c);
    const text = (c.datum ? K('konfliktTextDatum', { ...zahlen, datum: new Date(c.datum).toLocaleString(locale()) }) : K('konfliktText', zahlen))
      + (mehr ? ' ' + K(mehr === 'cloud' ? 'mehrCloud' : 'mehrGeraet') : '');
    // Flo 31.10.2026: der Stand mit mehr Fortschritt steht vorn und ist hervorgehoben, damit niemand aus Versehen den
    // kleineren behaelt. Gleichstand: wie bisher das Geraet vorn.
    const geraetKnopf = { text: K('geraetBehalten') + (mehr === 'geraet' ? ' · ' + K('empfohlen') : ''), wert: 'geraet', art: mehr === 'cloud' ? undefined : 'primaer' };
    const cloudKnopf = { text: K('cloudLaden') + (mehr === 'cloud' ? ' · ' + K('empfohlen') : ''), wert: 'cloud', art: mehr === 'cloud' ? 'primaer' : undefined };
    const w = await app?.frage?.({ titel: K('konfliktTitel'), text, knoepfe: mehr === 'cloud' ? [cloudKnopf, geraetKnopf] : [geraetKnopf, cloudKnopf], abbrechen: true });
    if (w !== 'geraet' && w !== 'cloud') { melden(K('abgleichOffen')); return; }
    // Ein anderer Tab hat inzwischen entschieden: nicht noch einmal (womoeglich entgegengesetzt) schreiben
    if (istAbgeglichen()) { melden(K('schonAbgeglichen')); return; }
    meldeAbgleich(await gleicheNachAnmeldung(w));
  }
  // Angemeldet, aber auf diesem Geraet noch nicht abgeglichen (Link-Tab, anderer Tab, abgebrochener Dialog, Sitzung von
  // vor dem Riegel): beim Zeichnen der Gruppe abgleichen, statt still nie mehr zu sichern.
  let abgleichLaeuft = false;
  const gleicheAb = () => {
    if (abgleichLaeuft || !sitzung() || istAbgeglichen()) return;
    abgleichLaeuft = true;
    gleicheNachAnmeldung().then((abgleich) => {
      render();
      if (abgleich === 'gleich') return;   // beim blossen Oeffnen der Gruppe nichts melden
      meldeAbgleich(abgleich);
    }).catch((f) => melden(f.message || t('einstellungen.nichtGeklappt'), true)).finally(() => { abgleichLaeuft = false; });
  };
  render();
  if (linkFehler) { const text = linkFehler; linkFehler = false; melden(K(text), true); }
  abgleichOffen = false;
  gleicheAb();
  // Abmelden von aussen (Konto loeschen in der Gruppe "Daten") oder Anmeldung in einem anderen Tab: neu zeichnen
  const uhr = setInterval(() => { if (!!sitzung() !== gezeichnetMit) { render(); gleicheAb(); } }, 1000);
  // Bot-Schutz beim Verlassen abmelden: sonst bleibt das Widget bei Turnstile eingetragen, waehrend sein Ort verschwindet
  // ("Cannot find Widget ..., consider using turnstile.remove()" bei jedem Besuch, fable-check 19.11. Nr 7)
  return { el, verlasse() { clearInterval(uhr); planeSicherung(0); schutz?.entferne(); schutz = null; } };
}
function alsApp() {
  try { return globalThis.navigator?.standalone === true || !!globalThis.matchMedia?.('(display-mode: standalone)')?.matches; } catch (e) { return false; }
}
function escapeHtml(t) { return String(t || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// Abgleich im Hintergrund (Flo 02.11.2026: "immer der aktuelle Stand"): beim Start, bei jeder Rueckkehr in die App und
// alle 30 Sekunden, wenn sich auf dem Geraet etwas geaendert hat. Nie mitten in einer Partie, Lektion oder Online-Partie:
// ein geladener Stand startet die App neu.
let appRef = null;
// Partie (auch zu zweit), Lektion, Online-Partie, Raetsel, Training und Spielanalyse: dort nie neu laden
function imSpiel() { return /^#(partie|lektion|online\/partie|raetsel|training|analyse)/.test(String(globalThis.location?.hash || '')); }
export function abgleichImHintergrund() {
  try { if (!sitzung() || imSpiel()) return Promise.resolve(null); } catch (e) { return Promise.resolve(null); }
  return synchronisiere().then((r) => { if (r === 'geladen') neuLaden(); return r; }).catch(() => null);
}
function nachLadenMelden() {
  try {
    if (globalThis.sessionStorage?.getItem(NACH_LADEN_SCHLUESSEL) !== '1') return;
    globalThis.sessionStorage.removeItem(NACH_LADEN_SCHLUESSEL);
    appRef?.meldung?.(K('geladenVonAnderem'));
  } catch (e) { /* nur Komfort */ }
}

// Registrierung ist defensiv: Das Konto darf die Offline-App nie am Start hindern.
try { uebernimmLinkSitzung(); kontoFreigeschaltet(); anbieten('einstellungen:gruppen', kontoGruppe, { reihenfolge: 5, paket: 'konto' }); hoere('partie:beendet', () => planeSicherung());
  hoere('app:bereit', (d) => {
    appRef = d?.app || null;
    nachLadenMelden();
    setTimeout(abgleichImHintergrund, 800);
    setInterval(() => { try { if (globalThis.document?.visibilityState !== 'hidden' && sitzung() && geraetGeaendert()) abgleichImHintergrund(); } catch (e) { /* egal */ } }, 30000);
  });
  // Ein anderer Tab hat einen anderen Stand geladen: dieser Tab haelt den alten im Arbeitsspeicher, also neu laden
  globalThis.addEventListener?.('storage', (e) => { if (e.key === GELADEN_SCHLUESSEL && e.newValue && !imSpiel()) neuLaden(); });
  hoere('app:sichtbar', (d) => { if (d?.sichtbar) abgleichImHintergrund(); else { try { if (sitzung() && geraetGeaendert()) abgleichImHintergrund(); } catch (e) { /* egal */ } } });
} catch (e) { /* App laeuft ohne Konto weiter */ }

// Nach-Review a6 N1: Ein abgebrochener Tausch wird schon beim Laden geheilt, unabhaengig von Anmeldung und Partie. Sonst
// spielte ein Gast oder eine direkt geoeffnete Partie (laden:false heilt nicht) auf dem Teilstand, und der spaetere Abgleich
// holte den Park zurueck: das Weiterspielen waere weg. Rein lokal, nie ein Upload. Module, die vor diesem schon ausgewertet
// wurden, koennten den Teilstand im Arbeitsspeicher halten: darum nach dem Heilen einmal neu laden (nur dann, also keine Schleife).
// N2: Gehoert das Geraet danach (oder ueberhaupt beim Start) einem anderen Konto als dem angemeldeten, wird der Tausch gleich
// lokal fertig; sonst spielte eine direkt geoeffnete Partie des angemeldeten Kontos auf dem fremden Stand.
// N3: Scheitert das Heilen, bleibt der Merker stehen; dann parkt und tauscht niemand (trenneGeraet wirft bei offenem Merker).
// Gehoert das Geraet dann nicht dem Angemeldeten, wird dessen Anmeldung zurueckgenommen: er spielt nie auf fremdem Teilstand.
{
  let neu = false;
  try { neu = tauschZuEnde(); } catch (e) {
    try { const id = userId(sitzung()); if (id && jsonLies(SYNC_SCHLUESSEL)?.konto !== id) nimmAnmeldungZurueck(); } catch (f) { /* gemerkt */ }
  }
  try { const id = userId(sitzung()); if (id && !tauschOffen() && trenneGeraet(id)) neu = true; } catch (e) { /* Speicher voll: Anmeldung zurueckgenommen, Grund gemerkt */ }
  if (neu && globalThis.document) globalThis.location?.reload?.();
}
