// Kuendigen und Widerrufen des Abos "Crownmate Premium" (Kuendigungsknopf § 312k BGB, Widerrufsknopf § 356a BGB).
// Rechtsgrundlagen und Bauplan: Rechtspruefung vom 05.11.2026 (Vault, Schach-App). Keine Rechtsberatung.
//
// Vier Aktionen (Koerper { aktion, ... }):
//   kuendigen       angemeldet (Bearer). Stripe: cancel_at_period_end, Premium bleibt bis zum Periodenende.
//   widerrufen      angemeldet, nur bis 14 Tage nach Vertragsschluss (Stripe start_date; ein Tag Kulanz fuers
//                   Tagesende). Stripe: Abo sofort beenden, Erstattung des Betrags abzueglich anteiligem Wertersatz fuer
//                   die genutzten Tage (§ 357a Abs. 2 BGB, Zustimmungstext in abo-kasse.js).
//   link_anfordern  OHNE Anmeldung, { email }. Antwortet IMMER gleich ({ ok: true }), damit niemand herausfinden kann,
//                   ob eine Adresse ein Abo hat. Gibt es eins, geht eine Mail mit Einmal-Link (#kuendigen=<token>, 60 Min.)
//                   raus. In der Datenbank steht nur der SHA-256 des Tokens (abo-beenden-schema.sql), dort auch die
//                   Begrenzung auf 3 Links je Adresse und Stunde.
//   link_kuendigen  OHNE Anmeldung, { token }. Wie kuendigen, die Identitaet belegt der Link aus der Mail.
// kuendigen und link_kuendigen nehmen seit T-068 (§ 312k Abs. 2) freiwillig { art, grund, name, zeitpunkt, email }:
//   art 'ordentlich' (Vorgabe) | 'ausserordentlich', grund (bis 500 Zeichen), name (bis 200), zeitpunkt 'naechster'
//   (Vorgabe, fruehestmoeglich) | 'JJJJ-MM-TT', email = weitere Adresse fuer die Bestaetigung (die Kontoadresse bekommt
//   sie immer auch). Ein fehlender Grund fuehrt NIE zur Ablehnung (pruefung: true, wirkt mindestens ordentlich).
//   Die Antwort traegt dazu { pruefung, erklaerung }: der Text der abgegebenen Erklaerung, gespeichert ueber
//   abo_kuendigung_eintragen (abo-kuendigung-312k-schema.sql; fehlt sie, Nachweis wie bisher ohne die Angaben).
// Nach jedem Vorgang: Eintrag in abo_vorgaenge (Nachweis) und Bestaetigung per Mail mit Inhalt, Datum und Uhrzeit.
// Den Abo-Stand in abos setzt wie bisher der Stripe-Webhook (stripe.js wertet cancel_at_period_end und deleted aus).
//
// Reines ES-Modul wie abo-kasse.js, in Node getestet (tests/server-abo-beenden.test.mjs). Huelle:
// supabase/functions/abo-beenden/index.ts. Antworten:
//   200 kuendigen/link_kuendigen { art: 'kuendigung', eingang, wirksam_zum, mail }
//   200 widerrufen { art: 'widerruf', eingang, erstattet_cent, mail }
//   200 link_anfordern { ok: true }
//   204 OPTIONS  400/413 'eingabe'  401 'anmeldung'  405 'methode'  409 'kein_abo' | 'frist_vorbei'
//   410 'link_ungueltig'  502 'stripe'  503 'nicht_eingerichtet' | 'server' | 'stripe'
// Die Antwort enthaelt nie Schluessel, Nutzer-ID, Stripe-Kennungen oder E-Mail.

import { dienstKopf, aboDerZahlung } from './stripe.js';
import { KOPF, STRIPE_API, bearer, stripeArt, rueckkehrAus } from './werkstatt.js';
import { mailBereit, sendeMail } from './mail.js';

export const MAX_KOERPER = 4096;
export const TAG_MS = 24 * 60 * 60 * 1000;
export const WIDERRUF_MS = 14 * TAG_MS;
export const KULANZ_MS = TAG_MS;
export const LINK_GUELTIG_MS = 60 * 60 * 1000;
export const AKTIONEN = Object.freeze(['kuendigen', 'widerrufen', 'link_anfordern', 'link_kuendigen', 'formular_kuendigen']);

const MUSTER = Object.freeze({
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  sub: /^sub_[A-Za-z0-9]{1,200}$/,
  cus: /^cus_[A-Za-z0-9]{1,200}$/,
  ch: /^(ch|py)_[A-Za-z0-9]{1,200}$/,
  email: /^[^\s@<>"']{1,200}@[^\s@<>"']{1,200}\.[A-Za-z]{2,63}$/,
  token: /^[0-9a-f]{64}$/,
});

const TEXTE = Object.freeze({
  methode: { de: 'Nur POST.', en: 'POST only.' },
  anmeldung: { de: 'Bitte melde dich an.', en: 'Please sign in.' },
  eingabe: { de: 'Die Anfrage ist ungültig.', en: 'The request is invalid.' },
  kein_abo: { de: 'Zu diesem Konto läuft kein Abo.', en: 'There is no subscription for this account.' },
  frist_vorbei: { de: 'Die Widerrufsfrist von 14 Tagen ist vorbei. Du kannst das Abo kündigen.', en: 'The 14-day withdrawal period has ended. You can cancel the subscription.' },
  link_ungueltig: { de: 'Der Link ist abgelaufen oder schon benutzt. Fordere bitte einen neuen an.', en: 'This link has expired or was already used. Please request a new one.' },
  nicht_eingerichtet: { de: 'Kündigen ist gerade nicht eingerichtet. Schreib uns bitte an die Adresse im Impressum.', en: 'Cancelling is not set up right now. Please write to the address in the legal notice.' },
  stripe: { de: 'Stripe ist gerade nicht erreichbar. Versuch es bitte gleich noch einmal.', en: 'Stripe is not available right now. Please try again shortly.' },
  server: { de: 'Der Server ist gerade nicht erreichbar.', en: 'The server is not available right now.' },
});

function antwort(status, daten) {
  return { status, kopf: { ...KOPF }, koerper: JSON.stringify(daten) };
}
function fehler(status, kennung) {
  const t = TEXTE[kennung] || TEXTE.server;
  return antwort(status, { fehler: kennung, text: t.de, text_en: t.en });
}

// Datum und Uhrzeit in deutscher Zeit fuer die Bestaetigungs-Mail
export function zeitText(ms) {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(ms)) + ' Uhr';
}
export function datumText(ms) {
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(ms));
}
const euro = (cent) => (cent / 100).toFixed(2).replace('.', ',') + ' €';

export async function sha256hex(text) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function neuesToken(zufall) {
  const b = new Uint8Array(32);
  (zufall || ((x) => globalThis.crypto.getRandomValues(x)))(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// Wertersatz: Anteil der bezahlten Periode, der bis jetzt genutzt wurde, bleibt beim Anbieter; der Rest geht zurueck.
// Ganze Cent, abgerundet zugunsten des Anbieters nur beim Bruchteil eines Cents.
export function erstattungCent({ bezahlt, schonErstattet = 0, periodeStart, periodeEnde, jetztS }) {
  const offen = Math.max(0, Math.floor(bezahlt) - Math.floor(schonErstattet || 0));
  if (!offen || !(periodeEnde > periodeStart)) return offen;
  const genutzt = Math.min(1, Math.max(0, (jetztS - periodeStart) / (periodeEnde - periodeStart)));
  return Math.max(0, Math.floor(offen * (1 - genutzt)));
}

async function stripe(holen, methode, pfad, parameter, schluessel, idempotenz) {
  try {
    const kopf = { Authorization: `Bearer ${schluessel}` };
    if (methode !== 'GET') kopf['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotenz && methode === 'POST') kopf['Idempotency-Key'] = idempotenz;
    const r = await holen(`${STRIPE_API}${pfad}`, { method: methode, headers: kopf, body: methode === 'GET' ? undefined : (parameter || new URLSearchParams()).toString() });
    if (!r) return { ok: false, wiederholen: true, status: null };
    let d = null;
    try { d = await r.json(); } catch (e) { /* ohne Koerper */ }
    if (r.ok) return { ok: true, status: r.status, daten: d };
    const fa = d && d.error && typeof d.error === 'object' ? d.error : {};
    const code = typeof fa.code === 'string' ? fa.code.slice(0, 60) : '';
    return { ok: false, wiederholen: r.status >= 500 || r.status === 429 || r.status === 409, status: r.status, code };
  } catch (e) {
    return { ok: false, wiederholen: true, status: null };
  }
}

// PostgREST-Aufruf. Codex #334 Befund 11: Eine Funktion mit RETURNS void antwortet mit leerem 204, das ist ein Erfolg
// (wert null) und kein Anlass fuer einen Rueckfall. fehlt: 404, die Funktion gibt es auf dem Server (noch) nicht.
async function rpc(holen, basis, schluessel, name, daten) {
  try {
    const r = await holen(`${basis}/rest/v1/rpc/${name}`, { method: 'POST', headers: dienstKopf(schluessel), body: JSON.stringify(daten) });
    if (!r || !r.ok) return { ok: false, fehlt: !!r && r.status === 404 };
    if (r.status === 204) return { ok: true, wert: null };
    let wert = null;
    try { wert = await r.json(); } catch (e) { /* leerer Koerper */ }
    return { ok: true, wert };
  } catch (e) {
    return { ok: false };
  }
}

// Zeile des Stripe-Abos. Codex #334 Befund 8: auch lokal 'abgelaufen' (Zahlungsrueckstand, past_due), denn bei Stripe
// laeuft der Vertrag weiter und muss kuendbar bleiben. Ob er wirklich beendet ist, entscheidet Stripe (aufrufende Stelle).
async function aboZeile(holen, basis, schluessel, uid) {
  try {
    const r = await holen(`${basis}/rest/v1/abos?select=status,abo_id,kunde_id,quelle,gueltig_bis&user_id=eq.${encodeURIComponent(uid)}`, { method: 'GET', headers: dienstKopf(schluessel) });
    if (!r || !r.ok) return { ok: false };
    const d = await r.json();
    const z = Array.isArray(d) ? d[0] : null;
    if (!z || z.quelle !== 'stripe' || !MUSTER.sub.test(String(z.abo_id || '')) || !MUSTER.cus.test(String(z.kunde_id || ''))) return { ok: true, zeile: null };
    // bis: Ende des bezahlten Zeitraums laut abos (unbekannt = null: dann wird kein Wunschtag als cancel_at gesetzt)
    const bis = Date.parse(String(z.gueltig_bis || ''));
    return { ok: true, zeile: { abo: z.abo_id, kunde: z.kunde_id, bis: Number.isFinite(bis) ? bis : null, status: z.status } };
  } catch (e) {
    return { ok: false };
  }
}

// Angemeldeter Nutzer aus dem Token (Supabase prueft es). email nur, wenn bestaetigt.
async function angemeldet(holen, basis, oeffentlich, jwt) {
  try {
    const r = await holen(`${basis}/auth/v1/user`, { method: 'GET', headers: { apikey: oeffentlich, Authorization: `Bearer ${jwt}` } });
    if (r && (r.status === 401 || r.status === 403)) return { ok: false, status: 401 };
    if (!r || !r.ok) return { ok: false, status: 503 };
    const u = await r.json();
    const uid = u && typeof u.id === 'string' && MUSTER.uuid.test(u.id) ? u.id.toLowerCase() : null;
    if (!uid) return { ok: false, status: 401 };
    const bestaetigt = !!(u && typeof u.email_confirmed_at === 'string' && u.email_confirmed_at);
    return { ok: true, uid, email: bestaetigt && typeof u.email === 'string' && MUSTER.email.test(u.email) ? u.email : null };
  } catch (e) {
    return { ok: false, status: 503 };
  }
}

const periode = (s) => {
  const it = s && s.items && Array.isArray(s.items.data) ? s.items.data[0] : null;
  return {
    start: Number((it && it.current_period_start) || s.current_period_start) || null,
    ende: Number((it && it.current_period_end) || s.current_period_end) || null,
  };
};

// ---------- Paragraf 312k: Angaben der Bestaetigungsseite (T-068, Vorlage PR #203) ----------
// Alles freiwillig; Vorgabe ist die ordentliche Kuendigung zum fruehestmoeglichen Zeitpunkt. Eine Kuendigung wird NIE
// wegen eines fehlenden Grundes abgelehnt (Abs. 2 verlangt nur, dass die Seite die Angabe ermoeglicht; eine abgelehnte
// Kuendigung riskiert Abs. 6). null heisst kaputte Form (nur ein Aufrufer ausser der App schickt so etwas) -> 400.
export const MAX_GRUND = 500;
export const MAX_NAME = 200;
export const MAX_VORAUS_TAGE = 730;
export const ARTEN = Object.freeze(['ordentlich', 'ausserordentlich']);
const ohneSteuer = (s, max) => String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// Kaltreview #296: Grund und Name landen woertlich in der Mail, auch an eine frei eingetragene Zweitadresse. Links darin
// machten diese Mail zum Werbe- oder Phishing-Traeger. Ersetzt wird NUR im Text an die Zweitadresse: gespeichert, auf
// der Seite, an Stripe und an die Kontoadresse (der Kunde selbst) geht die Erklaerung woertlich (§ 312k Abs. 4).
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*|\b(?:[a-z0-9-]+\.)+(?:com|de|net|org|io|ru|info|xyz|me|co|app|link|ly|to|eu|uk|biz|online|site|top|shop|click|gg|tk|cn|at|ch|nl|fr|it|pl|su|ws|cc|tv)\b/gi;
export const LINK_ERSATZ = '[Link entfernt]';
export const ohneLinks = (s) => String(s || '').replace(LINK, LINK_ERSATZ);

// Ende eines Kalendertags in deutscher Zeit (Mitternacht danach, Winter 23:00 UTC, Sommer 22:00 UTC). null bei einem
// Tag, den es nicht gibt (31.02.).
function tagesEnde(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
  if (!m) return null;
  const [j, mo, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(j, mo - 1, t));
  if (d.getUTCFullYear() !== j || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== t) return null;
  for (const h of [22, 23]) {
    const ms = Date.UTC(j, mo - 1, t, h);
    const stunde = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).find((x) => x.type === 'hour')?.value;
    if (stunde === '00') return ms;
  }
  return null;
}
const tagText = (tag) => tag.split('-').reverse().join('.');

export function pruefeEingabe(d, jetzt = Date.now()) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const art = d.art === undefined || d.art === null ? 'ordentlich' : d.art;
  if (!ARTEN.includes(art)) return null;
  for (const feld of ['grund', 'name', 'email', 'zeitpunkt']) {
    if (d[feld] !== undefined && d[feld] !== null && typeof d[feld] !== 'string') return null;
  }
  let email = null;
  if (d.email && d.email.trim()) {
    email = d.email.trim();
    if (!MUSTER.email.test(email)) return null;
  }
  let zeitpunkt = 'naechster';
  let tag = null;
  if (d.zeitpunkt && d.zeitpunkt !== 'naechster') {
    const ms = tagesEnde(d.zeitpunkt);
    if (ms === null || ms <= jetzt || ms > jetzt + MAX_VORAUS_TAGE * TAG_MS) return null;
    zeitpunkt = ms;
    tag = d.zeitpunkt;
  }
  return { art, grund: ohneSteuer(d.grund, MAX_GRUND), name: ohneSteuer(d.name, MAX_NAME), email, zeitpunkt, tag };
}

// Stripe: ein Tag NACH dem bezahlten Zeitraum wird cancel_at (Stripe rechnet den Rest anteilig ab), sonst
// cancel_at_period_end. Ein frueherer Wunschtag und jede ausserordentliche Kuendigung stehen als Notiz an Stripe, Flo
// entscheidet von Hand; gekuendigt ist dann in jedem Fall ordentlich zum fruehestmoeglichen Zeitpunkt.
export function kuendigungsParameter({ art, grund, zeitpunkt, tag = null, laeuftBis = null }) {
  const p = new URLSearchParams();
  const spaeter = Number.isFinite(zeitpunkt) && Number.isFinite(laeuftBis) && zeitpunkt > laeuftBis;
  if (spaeter) p.append('cancel_at', String(Math.floor(zeitpunkt / 1000)));
  else p.append('cancel_at_period_end', 'true');
  const notiz = [];
  if (art === 'ausserordentlich') notiz.push(`ausserordentlich: ${grund || 'kein Grund angegeben'}`);
  if (!spaeter && tag) notiz.push(`Wunschtermin ${tag}`);
  if (notiz.length) p.append('cancellation_details[comment]', notiz.join('; ').slice(0, 500));
  return p;
}

// Text der abgegebenen Erklaerung (Abs. 4): so gespeichert, so auf der Seite, so in der Mail
export function erklaerungText({ art, grund, name, tag, eingang, wirksam, pruefung, weg }) {
  const z = [
    'Kündigungserklärung',
    'Vertrag: Abo „Crownmate Premium“',
    `Art: ${art === 'ausserordentlich' ? 'außerordentliche Kündigung' : 'ordentliche Kündigung'}`,
  ];
  if (art === 'ausserordentlich') z.push(`Grund: ${grund || 'kein Grund angegeben'}`);
  if (name) z.push(`Name: ${name}`);
  z.push(`Gewünschter Zeitpunkt: ${tag ? tagText(tag) : 'frühestmöglich'}`);
  z.push(`Eingegangen am: ${zeitText(eingang)}, abgegeben über die Schaltfläche ‚jetzt kündigen‘`
    + (weg === 'link' ? ' (über den Kündigungslink aus unserer E-Mail)'
      : weg === 'formular' ? ' (über das Kündigungsformular, ohne Anmeldung)' : ' (angemeldet in der App)'));
  // -1 s: ein Ende um Mitternacht gehoert zum Tag davor
  z.push(wirksam ? `Wirksam zum: ${datumText(wirksam - 1000)}` : 'Wirksam zum: Ende des laufenden Abrechnungszeitraums');
  if (pruefung) {
    z.push(`Hinweis: ${art === 'ausserordentlich' ? 'Über die außerordentliche Kündigung' : 'Über den früheren Zeitpunkt'} entscheiden wir`
      + ' und melden uns per E-Mail. Die Kündigung wirkt mindestens ordentlich zum frühestmöglichen Zeitpunkt'
      + (wirksam ? `, also spätestens zum ${datumText(wirksam - 1000)}.` : '.'));
  }
  return z.join('\n') + '\n';
}

function mailKuendigung({ erklaerung }) {
  return {
    betreff: 'Bestätigung deiner Kündigung: Crownmate Premium',
    text: [
      'Hallo,',
      '',
      'deine Kündigung ist bei uns eingegangen. So haben wir deine Erklärung gespeichert:',
      '',
      erklaerung.trim(),
      '',
      'Bis dahin kannst du Premium weiter nutzen, danach wird nichts mehr abgebucht.',
      'Das Spiel selbst bleibt für dich gratis.',
      '',
      'Crownmate',
    ].join('\n'),
  };
}

async function kurzHash(text) {
  return (await sha256hex(text)).slice(0, 16);
}
function mailWiderruf({ eingang, erstattet }) {
  return {
    betreff: 'Eingangsbestätigung deines Widerrufs: Crownmate Premium',
    text: [
      'Hallo,',
      '',
      'dein Widerruf ist bei uns eingegangen.',
      '',
      'Inhalt: Widerruf des Vertrags über das Abo „Crownmate Premium“',
      `Eingegangen am: ${zeitText(eingang)}`,
      'Das Abo ist beendet, es wird nichts mehr abgebucht.',
      erstattet != null
        ? `Erstattung: ${euro(erstattet)} über deine Zahlungsart. Für die Tage bis heute bleibt ein anteiliger Betrag (§ 357a Abs. 2 BGB).`
        : 'Den Betrag abzüglich eines anteiligen Betrags für die Tage bis heute (§ 357a Abs. 2 BGB) erstatten wir über deine Zahlungsart, spätestens 14 Tage nach heute.',
      '',
      'Das Spiel selbst bleibt für dich gratis.',
      '',
      'Crownmate',
    ].join('\n'),
  };
}

// Zweitadress-Mails dieses Kontos in den letzten 24 Stunden (Nachweise mit bestaetigung_an). Nicht zaehlbar (Schema
// abo-kuendigung-312k noch nicht eingespielt, Netz) = unbegrenzt viele, also keine weitere Mail an eine Zweitadresse.
export const MAX_ZWEIT_TAG = 3;
async function zweitMailsHeute(holen, basis, schluessel, uid, t) {
  try {
    const seit = encodeURIComponent(new Date(t - TAG_MS).toISOString());
    const r = await holen(`${basis}/rest/v1/abo_vorgaenge?select=id&user_id=eq.${encodeURIComponent(uid)}&bestaetigung_an=not.is.null&erstellt_am=gte.${seit}`,
      { method: 'GET', headers: dienstKopf(schluessel) });
    if (!r || !r.ok) return Infinity;
    const d = await r.json();
    return Array.isArray(d) ? d.length : Infinity;
  } catch (e) {
    return Infinity;
  }
}

// Kuendigung ausfuehren. vorgang: die Erklaerung steht schon in abo_vorgaenge (Formular, abo_formular_eingang), sonst
// legt kuendige() sie selbst an. Codex #334 Befund 10: Die Erklaerung wird VOR dem Stripe-Aufruf gespeichert; laesst sie
// sich nicht speichern, wird nichts gekuendigt und kein Erfolg gemeldet. Danach wird der Vorgang abgeschlossen
// (ausgefuehrt mit Wirksamkeit und Mail-Status, oder fehlgeschlagen). Ohne abo-codex334-schema.sql (Funktion fehlt, 404)
// gilt der alte Ablauf: erst Stripe, dann Nachweis.
async function kuendige(k, { uid, email, weg, eingabe, vorgang = null }) {
  const { f, basis, dienst, rk, t, log, umgebung } = k;
  const z = await aboZeile(f, basis, dienst, uid);
  if (!z.ok) return fehler(503, 'server');
  if (!z.zeile) return fehler(409, 'kein_abo');
  // Codex #334 Befund 8: lokal 'abgelaufen' heisst nicht beendet (Zahlungsrueckstand past_due). Stripe entscheidet.
  if (z.zeile.status === 'abgelaufen') {
    const g = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
    if (!g.ok) {
      if (g.status === 401 || g.status === 403) { log('abo-beenden nicht_eingerichtet stripe ' + g.status); return fehler(503, 'nicht_eingerichtet'); }
      if (g.status === 404) return fehler(409, 'kein_abo');
      return fehler(g.wiederholen ? 503 : 502, 'stripe');
    }
    const sub = g.daten || {};
    if (sub.customer !== z.zeile.kunde || ['canceled', 'incomplete_expired'].includes(sub.status)) return fehler(409, 'kein_abo');
  }
  const ein = eingabe || pruefeEingabe({}, t);
  const art = ein.art;
  const grund = art === 'ausserordentlich' ? ein.grund : '';
  const p = kuendigungsParameter({ art, grund, zeitpunkt: ein.zeitpunkt, tag: ein.tag, laeuftBis: z.zeile.bis });
  const spaeter = p.has('cancel_at');
  const pruefung = art === 'ausserordentlich' || (!!ein.tag && !spaeter);
  let zweit = ein.email && (!email || ein.email.toLowerCase() !== email.toLowerCase()) ? ein.email : null;
  if (zweit) {
    const bremse = z.zeile.status === 'gekuendigt' ? 'schon_gekuendigt'
      : (await zweitMailsHeute(f, basis, dienst, uid, t)) >= MAX_ZWEIT_TAG ? 'tageslimit' : null;
    if (bremse) { log(`abo-beenden zweitadresse_gebremst ${bremse}`); zweit = null; }
  }

  // Erst sichern (Befund 10). Die vorlaeufige Erklaerung nennt noch keinen Wirksamkeitstag, abschliessen ersetzt sie.
  let id = vorgang;
  let alterWeg = false;
  if (id == null) {
    const vorlaeufig = erklaerungText({ art, grund, name: ein.name, tag: ein.tag, eingang: t, wirksam: null, pruefung, weg });
    const ein1 = await rpc(f, basis, dienst, 'abo_kuendigung_eingang', {
      p_user: uid, p_weg: weg, p_abo: z.zeile.abo, p_kuendigung_art: art, p_grund: grund || null, p_name: ein.name || null,
      p_wunsch_zum: ein.tag, p_bestaetigung_an: zweit, p_pruefung: pruefung, p_erklaerung: vorlaeufig,
    });
    if (ein1.ok && Number.isSafeInteger(Number(ein1.wert)) && Number(ein1.wert) > 0) id = Number(ein1.wert);
    else if (!ein1.ok && ein1.fehlt) { alterWeg = true; log('abo-beenden eingang_ohne_codex334'); }
    else { log('abo-beenden eingang_fehlt'); return fehler(503, 'server'); }
  }
  const abschliessen = async (stand, wirksamIso, mail, text) => {
    if (id == null) return;
    const a = await rpc(f, basis, dienst, 'abo_kuendigung_abschliessen', { p_id: id, p_stand: stand, p_wirksam: wirksamIso, p_mail: mail, p_erklaerung: text });
    if (!a.ok) log('abo-beenden abschluss_fehlt ' + stand);
  };

  // Schluessel haengt an den Parametern: ein Doppelklick ist EINE Kuendigung, eine geaenderte Angabe ein neuer Aufruf
  const schluessel = `crownmate-kuendigen-${z.zeile.abo}-${await kurzHash(p.toString())}`;
  let s = await stripe(f, 'POST', `/subscriptions/${z.zeile.abo}`, p, rk, schluessel);
  if (!s.ok && s.wiederholen) s = await stripe(f, 'POST', `/subscriptions/${z.zeile.abo}`, p, rk, schluessel);
  if (!s.ok) {
    await abschliessen('fehlgeschlagen', null, false, null);
    if (s.status === 401 || s.status === 403) { log('abo-beenden nicht_eingerichtet stripe ' + s.status); return fehler(503, 'nicht_eingerichtet'); }
    if (s.status === 404 || (s.status === 400 && /resource_missing|subscription/.test(s.code || ''))) return fehler(409, 'kein_abo');
    log(`abo-beenden stripe ${s.status || 'netz'} ${s.code || '-'}`);
    return fehler(s.wiederholen ? 503 : 502, 'stripe');
  }
  const d = s.daten || {};
  if (d.customer !== z.zeile.kunde) { await abschliessen('fehlgeschlagen', null, false, null); log('abo-beenden fremdes_abo'); return fehler(409, 'kein_abo'); }
  const bis = Number(d.cancel_at) || periode(d).ende;
  const wirksam = bis ? bis * 1000 : null;
  const erklaerung = erklaerungText({ art, grund, name: ein.name, tag: ein.tag, eingang: t, wirksam, pruefung, weg });
  // Bestaetigung an die eingetragene Adresse UND an die Kontoadresse (Schutz vor einer fremden Kuendigung), jede einmal.
  // Kaltreview #296: Die Zweitadresse bekommt nur bei der ERSTEN Kuendigung eines Abos Post und hoechstens
  // MAX_ZWEIT_TAG-mal je Konto in 24 Stunden; sonst geht die Bestaetigung nur an die Kontoadresse (nie eine Ablehnung).
  // (zweit ist oben bestimmt, weil es mit der Erklaerung gespeichert wird)
  const an = [];
  for (const a of [zweit, email]) if (a && !an.some((x) => x.toLowerCase() === a.toLowerCase())) an.push(a);
  let mail = false;
  if (an.length) {
    const m = mailKuendigung({ erklaerung });
    const mZweit = mailKuendigung({ erklaerung: ohneLinks(erklaerung) });
    for (const [i, adresse] of an.entries()) {
      const text = adresse === zweit ? mZweit.text : m.text;
      const r = await sendeMail(f, umgebung, { an: adresse, betreff: m.betreff, text, idempotenz: `kuendigung-${z.zeile.abo}-${Math.floor(t / 60000)}-${i}` });
      mail = mail || r.ok;
    }
  }
  const wirksamIso = wirksam ? new Date(wirksam).toISOString() : null;
  if (!alterWeg) {
    await abschliessen('ausgefuehrt', wirksamIso, mail, erklaerung);
  } else {
    const e = await rpc(f, basis, dienst, 'abo_kuendigung_eintragen', {
      p_user: uid, p_weg: weg, p_abo: z.zeile.abo, p_wirksam: wirksamIso, p_mail: mail,
      p_kuendigung_art: art, p_grund: grund || null, p_name: ein.name || null, p_wunsch_zum: ein.tag, p_bestaetigung_an: zweit,
      p_pruefung: pruefung, p_erklaerung: erklaerung,
    });
    if (!e.ok) {
      // abo-kuendigung-312k-schema.sql noch nicht eingespielt: Nachweis wie bisher, ohne die neuen Angaben
      log('abo-beenden nachweis_ohne_312k');
      const alt = await rpc(f, basis, dienst, 'abo_vorgang_eintragen', {
        p_user: uid, p_art: 'kuendigung', p_weg: weg, p_abo: z.zeile.abo, p_wirksam: wirksamIso, p_erstattet: null, p_mail: mail,
      });
      if (!alt.ok) log('abo-beenden nachweis_fehlt kuendigung');
    }
  }
  log(`abo-beenden kuendigung ${weg} ${art} pruefung=${pruefung} mail=${mail}`);
  return antwort(200, { art: 'kuendigung', eingang: new Date(t).toISOString(), wirksam_zum: wirksamIso, mail, pruefung, erklaerung });
}

async function widerrufe(k, { uid, email }) {
  const { f, basis, dienst, rk, t, log, umgebung } = k;
  const z = await aboZeile(f, basis, dienst, uid);
  if (!z.ok) return fehler(503, 'server');
  if (!z.zeile) return fehler(409, 'kein_abo');
  const g = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
  if (!g.ok) {
    if (g.status === 401 || g.status === 403) return fehler(503, 'nicht_eingerichtet');
    if (g.status === 404) return fehler(409, 'kein_abo');
    return fehler(g.wiederholen ? 503 : 502, 'stripe');
  }
  const sub = g.daten || {};
  if (sub.customer !== z.zeile.kunde) return fehler(409, 'kein_abo');
  const schluesselErstattung = `crownmate-widerruf-erstattung-${z.zeile.abo}`;
  // Erstattung (Codex #334 Befund 7): immer mit DEMSELBEN Idempotency-Key, damit ein Nachholen nie doppelt erstattet
  const erstatte = async (charge, betrag) => {
    const p = new URLSearchParams();
    p.append('charge', charge);
    p.append('amount', String(betrag));
    p.append('reason', 'requested_by_customer');
    p.append('metadata[grund]', 'widerruf');
    let r = await stripe(f, 'POST', '/refunds', p, rk, schluesselErstattung);
    if (!r.ok && r.wiederholen) r = await stripe(f, 'POST', '/refunds', p, rk, schluesselErstattung);
    if (r.ok) {
      const refund = r.daten && typeof r.daten.id === 'string' ? r.daten.id.slice(0, 255) : null;
      const e = await rpc(f, basis, dienst, 'abo_erstattung_erledigt', { p_abo: z.zeile.abo, p_refund: refund });
      if (!e.ok && !e.fehlt) log('abo-beenden erstattung_erledigt_fehlt');
      return true;
    }
    log(`abo-beenden erstattung_offen ${r.status || 'netz'}`);
    return false;
  };

  if (sub.status === 'canceled') {
    // Abo schon beendet: nur eine vorgemerkte, noch offene Erstattung dieses Abos wird nachgeholt (Befund 7)
    const o = await rpc(f, basis, dienst, 'abo_erstattung_offen', { p_user: uid });
    if (!o.ok) return o.fehlt ? fehler(409, 'kein_abo') : fehler(503, 'server');
    const auftrag = (Array.isArray(o.wert) ? o.wert : []).find((x) => x && x.abo_id === z.zeile.abo && x.stand === 'offen');
    if (!auftrag || !MUSTER.ch.test(String(auftrag.charge_id || '')) || !(Number(auftrag.betrag_cent) > 0)) return fehler(409, 'kein_abo');
    const betrag = Number(auftrag.betrag_cent);
    const ok = await erstatte(auftrag.charge_id, betrag);
    log(`abo-beenden widerruf_nachgeholt erstattung=${ok ? 'ok' : 'offen'}`);
    if (!ok) return fehler(503, 'stripe');
    let mail = false;
    if (email) {
      const m = mailWiderruf({ eingang: t, erstattet: betrag });
      mail = (await sendeMail(f, umgebung, { an: email, betreff: m.betreff, text: m.text, idempotenz: `widerruf-erstattung-${z.zeile.abo}` })).ok;
    }
    return antwort(200, { art: 'widerruf', eingang: new Date(t).toISOString(), erstattet_cent: betrag, mail });
  }
  if (sub.status === 'incomplete_expired') return fehler(409, 'kein_abo');
  const start = Number(sub.start_date) * 1000;
  if (!start || t > start + WIDERRUF_MS + KULANZ_MS) return fehler(409, 'frist_vorbei');

  // Zahlung DIESES Abos seit Vertragsbeginn (Codex #334 Befund 3: nicht einfach die neueste des Kunden, die kann zu einem
  // alten Abo gehoeren). Das Abo einer Charge steht nur in ihrer Rechnung (aboDerZahlung). Kann das vor dem Beenden
  // nicht geklaert werden, wird nichts beendet (503, der Kunde versucht es erneut).
  let zahlung = null;
  const c = await stripe(f, 'GET', `/charges?customer=${encodeURIComponent(z.zeile.kunde)}&limit=10`, null, rk);
  if (!c.ok || !c.daten || !Array.isArray(c.daten.data)) { log(`abo-beenden widerruf charges ${c.status || 'netz'}`); return fehler(503, 'stripe'); }
  for (const x of c.daten.data) {
    if (!x || x.paid !== true || x.status !== 'succeeded' || x.refunded || !MUSTER.ch.test(String(x.id || ''))
      || Number(x.created) * 1000 < start - 60 * 60 * 1000) continue;
    const a = await aboDerZahlung(x, rk, f);
    if (a.fehler) { log(`abo-beenden widerruf zahlung_abo ${a.fehler}`); return fehler(503, 'stripe'); }
    if (a.abo === z.zeile.abo) { zahlung = x; break; }
  }

  // Betrag rechnen und VOR dem Beenden vormerken (Befund 7): scheitert die Erstattung danach, holt ein zweiter Widerruf
  // sie nach. Ohne abo-codex334-schema.sql (404) wie bisher ohne Vormerkung.
  let betrag = 0;
  if (zahlung) {
    const pr = periode(sub);
    betrag = erstattungCent({
      bezahlt: Number(zahlung.amount) || 0, schonErstattet: Number(zahlung.amount_refunded) || 0,
      periodeStart: pr.start || start / 1000, periodeEnde: pr.ende || start / 1000 + 30 * 86400, jetztS: t / 1000,
    });
  }
  let erstattungCharge = zahlung ? zahlung.id : null;
  if (betrag > 0) {
    const v = await rpc(f, basis, dienst, 'abo_erstattung_vormerken', { p_user: uid, p_abo: z.zeile.abo, p_charge: zahlung.id, p_betrag: betrag });
    if (!v.ok && !v.fehlt) { log('abo-beenden erstattung_vormerken_fehlt'); return fehler(503, 'server'); }
    // Schon vorgemerkt (zweiter Klick): es gilt der zuerst gemerkte Auftrag
    const gemerkt = v.ok && Array.isArray(v.wert) ? v.wert[0] : null;
    if (gemerkt && MUSTER.ch.test(String(gemerkt.charge_id || '')) && Number(gemerkt.betrag_cent) > 0) {
      erstattungCharge = gemerkt.charge_id;
      betrag = Number(gemerkt.betrag_cent);
    }
  }

  const del = await stripe(f, 'DELETE', `/subscriptions/${z.zeile.abo}`, null, rk);
  if (!del.ok && !(del.status === 404)) {
    log(`abo-beenden stripe widerruf ${del.status || 'netz'} ${del.code || '-'}`);
    return fehler(del.wiederholen ? 503 : 502, 'stripe');
  }

  let erstattet = 0;
  if (betrag > 0) erstattet = (await erstatte(erstattungCharge, betrag)) ? betrag : null;

  let mail = false;
  if (email) {
    const m = mailWiderruf({ eingang: t, erstattet });
    mail = (await sendeMail(f, umgebung, { an: email, betreff: m.betreff, text: m.text, idempotenz: `widerruf-${z.zeile.abo}` })).ok;
  }
  const e = await rpc(f, basis, dienst, 'abo_vorgang_eintragen', {
    p_user: uid, p_art: 'widerruf', p_weg: 'angemeldet', p_abo: z.zeile.abo,
    p_wirksam: new Date(t).toISOString(), p_erstattet: erstattet, p_mail: mail,
  });
  if (!e.ok) log('abo-beenden nachweis_fehlt widerruf');
  log(`abo-beenden widerruf mail=${mail} erstattung=${erstattet == null ? 'offen' : 'ok'}`);
  return antwort(200, { art: 'widerruf', eingang: new Date(t).toISOString(), erstattet_cent: erstattet, mail });
}

export async function verarbeite({ methode, koerper, autorisierung } = {}, umgebung = {}, { fetch: holen, jetzt, protokoll, zufall } = {}) {
  const log = (zeile) => { try { if (typeof protokoll === 'function') protokoll(zeile); } catch (e) { /* egal */ } };
  if (methode === 'OPTIONS') return { status: 204, kopf: { ...KOPF }, koerper: '' };
  if (methode !== 'POST') return fehler(405, 'methode');
  if (typeof koerper !== 'string' || koerper.length > MAX_KOERPER) return fehler(typeof koerper === 'string' ? 413 : 400, 'eingabe');
  let d;
  try { d = JSON.parse(koerper); } catch (e) { return fehler(400, 'eingabe'); }
  if (!d || typeof d !== 'object' || Array.isArray(d) || !AKTIONEN.includes(d.aktion)) return fehler(400, 'eingabe');

  const basis = String(umgebung.SUPABASE_URL || '').replace(/\/+$/, '');
  const dienst = umgebung.SUPABASE_SERVICE_ROLE_KEY;
  const oeffentlich = umgebung.SUPABASE_ANON_KEY || dienst;
  const rk = String(umgebung.ABO_STRIPE_RK || '').trim();
  const art = stripeArt(rk);
  if (!basis || !dienst || (art !== 'test' && art !== 'live') || !mailBereit(umgebung)) {
    log('abo-beenden nicht_eingerichtet ' + (!basis || !dienst ? 'supabase' : art !== 'test' && art !== 'live' ? 'ABO_STRIPE_RK' : 'mail'));
    return fehler(503, 'nicht_eingerichtet');
  }
  const f = holen || globalThis.fetch;
  const t = Number.isFinite(jetzt) ? jetzt : Date.now();
  const k = { f, basis, dienst, rk, t, log, umgebung };

  if (d.aktion === 'link_anfordern') {
    const email = typeof d.email === 'string' ? d.email.trim() : '';
    if (!MUSTER.email.test(email)) return fehler(400, 'eingabe');
    const rueckkehr = rueckkehrAus(umgebung.ABO_RUECKKEHR);
    if (!rueckkehr) { log('abo-beenden nicht_eingerichtet ABO_RUECKKEHR'); return fehler(503, 'nicht_eingerichtet'); }
    const token = neuesToken(zufall);
    const hash = await sha256hex(token);
    const r = await rpc(f, basis, dienst, 'abo_link_anlegen', { p_email: email.toLowerCase(), p_hash: hash, p_ablauf: new Date(t + LINK_GUELTIG_MS).toISOString() });
    if (!r.ok) return fehler(503, 'server');
    if (r.wert === true) {
      const link = `${rueckkehr}#kuendigen=${token}`;
      const m = await sendeMail(f, umgebung, {
        an: email,
        betreff: 'Dein Link zum Kündigen: Crownmate Premium',
        text: ['Hallo,', '', 'du hast einen Link zum Kündigen deines Abos „Crownmate Premium“ angefordert.', '',
          `Hier kündigen: ${link}`, '', 'Der Link gilt 60 Minuten und nur einmal. Hast du ihn nicht angefordert, kannst du diese Mail ignorieren.', '', 'Crownmate'].join('\n'),
      });
      log('abo-beenden link mail=' + m.ok);
    }
    // Immer dieselbe Antwort: ob die Adresse ein Abo hat, bleibt geheim
    return antwort(200, { ok: true });
  }

  // Angaben der Bestaetigungsseite (Paragraf 312k), vor jedem Netzaufruf geprueft
  const mitEingabe = ['kuendigen', 'link_kuendigen', 'formular_kuendigen'].includes(d.aktion);
  const eingabe = mitEingabe ? pruefeEingabe(d, t) : null;
  if (mitEingabe && !eingabe) return fehler(400, 'eingabe');

  // Codex #334 Befund 9 (Paragraf 312k Abs. 2): Kuendigen ohne Anmeldung und ohne Umweg ueber das Postfach. Jede
  // Erklaerung wird gespeichert und sofort auf der Seite bestaetigt. Passt die Adresse zu einem Konto mit Stripe-Abo, wird
  // gleich bei Stripe gekuendigt; sonst prueft Flo von Hand (abo_vorgaenge, stand 'ohne_vertrag'). Die Antwort ist in
  // beiden Faellen gleich gebaut und verraet nicht, ob es ein Abo gibt. Offene Frage an Flo: siehe ANLEITUNG.
  if (d.aktion === 'formular_kuendigen') {
    if (!eingabe.email) return fehler(400, 'eingabe');
    const art = eingabe.art;
    const grund = art === 'ausserordentlich' ? eingabe.grund : '';
    const pruefung = art === 'ausserordentlich' || !!eingabe.tag;
    const erklaerung = erklaerungText({ art, grund, name: eingabe.name, tag: eingabe.tag, eingang: t, wirksam: null, pruefung, weg: 'formular' });
    const r = await rpc(f, basis, dienst, 'abo_formular_eingang', {
      p_email: eingabe.email, p_name: eingabe.name || null, p_kuendigung_art: art, p_grund: grund || null, p_wunsch_zum: eingabe.tag, p_erklaerung: erklaerung,
    });
    if (!r.ok) { log('abo-beenden formular_eingang_fehlt'); return fehler(503, 'server'); }
    const z = Array.isArray(r.wert) ? r.wert[0] : null;
    if (!z || z.vorgang == null) return fehler(429, 'zu_oft');
    const uid = typeof z.user_id === 'string' && MUSTER.uuid.test(z.user_id) ? z.user_id.toLowerCase() : null;
    if (uid) {
      const konto = typeof z.email === 'string' && MUSTER.email.test(z.email) ? z.email : null;
      const a = await kuendige(k, { uid, email: konto, weg: 'formular', eingabe, vorgang: Number(z.vorgang) });
      log(`abo-beenden formular treffer status=${a.status}`);
    } else {
      log('abo-beenden formular ohne_vertrag');
    }
    return antwort(200, { art: 'kuendigung', eingang: new Date(t).toISOString(), erklaerung });
  }

  if (d.aktion === 'link_kuendigen') {
    const token = typeof d.token === 'string' ? d.token.trim().toLowerCase() : '';
    if (!MUSTER.token.test(token)) return fehler(400, 'eingabe');
    const hash = await sha256hex(token);
    const r = await rpc(f, basis, dienst, 'abo_link_pruefen', { p_hash: hash });
    if (!r.ok) return fehler(503, 'server');
    const z = Array.isArray(r.wert) ? r.wert[0] : null;
    const uid = z && typeof z.user_id === 'string' && MUSTER.uuid.test(z.user_id) ? z.user_id.toLowerCase() : null;
    const email = z && typeof z.email === 'string' && MUSTER.email.test(z.email) ? z.email : null;
    if (!uid) return fehler(410, 'link_ungueltig');
    const a = await kuendige(k, { uid, email, weg: 'link', eingabe });
    if (a.status === 200) {
      const v = await rpc(f, basis, dienst, 'abo_link_verbrauchen', { p_hash: hash });
      if (!v.ok) log('abo-beenden link_nicht_verbraucht');
    }
    return a;
  }

  const jwt = bearer(autorisierung);
  if (!jwt) return fehler(401, 'anmeldung');
  const u = await angemeldet(f, basis, oeffentlich, jwt);
  if (!u.ok) return u.status === 401 ? fehler(401, 'anmeldung') : fehler(503, 'server');
  if (d.aktion === 'kuendigen') return kuendige(k, { uid: u.uid, email: u.email, weg: 'angemeldet', eingabe });
  return widerrufe(k, { uid: u.uid, email: u.email });
}
