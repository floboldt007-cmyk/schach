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
//   formular_zuruecknehmen  OHNE Anmeldung, { token } aus der Bestaetigungsmail einer Formular-Kuendigung ("Das war ich
//                   nicht"). Nimmt nur genau diese Kuendigung zurueck (nimmZurueck), einmalig, hoechstens 14 Tage.
// kuendigen und link_kuendigen nehmen seit T-068 (§ 312k Abs. 2) freiwillig { art, grund, name, zeitpunkt, email }:
//   art 'ordentlich' (Vorgabe) | 'ausserordentlich', grund (bis 500 Zeichen), name (bis 200), zeitpunkt 'naechster'
//   (Vorgabe, fruehestmoeglich) | 'JJJJ-MM-TT', email = weitere Adresse fuer die Bestaetigung (die Kontoadresse bekommt
//   sie immer auch). Ein fehlender Grund fuehrt NIE zur Ablehnung (pruefung: true, wirkt mindestens ordentlich).
//   Die Antwort traegt dazu { pruefung, erklaerung }: der Text der abgegebenen Erklaerung, gespeichert ueber
//   abo_kuendigung_eintragen (abo-kuendigung-312k-schema.sql; fehlt sie, Nachweis wie bisher ohne die Angaben).
// Nach jedem Vorgang: Eintrag in abo_vorgaenge (Nachweis) und Bestaetigung per Mail mit Inhalt, Datum und Uhrzeit.
// Den Abo-Stand in abos setzt wie bisher der Stripe-Webhook (stripe.js wertet cancel_at_period_end und deleted aus).
//
// Codex 8eb2bf68: je Abo schreibt hoechstens ein Lauf bei Stripe (abo_laeufe, Laufkennung). Die Ruecknahme stellt nie etwas
// wieder her; bei jedem Konflikt aendert sie nichts und legt einen Pruefauftrag an (abo_vorgaenge.pruefgrund).
// Nachreview 1afe4989 (B9): Ist die Erklaerung gespeichert, aber nicht ausgefuehrt, bleibt sie nie still liegen: pruefgrund,
// Meldung an den Betreiber, Mail "gespeichert" an den Kunden, 200 mit hand: true. 503 heisst: NICHT gespeichert.
//   nachholen       { token } vom Anstoss in der Datenbank (abo_nachhol_anstoss, Einmal-Token): der Wiederholer.
// ABO_RUECKWEG=1 (nur nach abo-codex334-zurueck.sql): alles nur speichern und an den Absender melden, kein Stripe.
//
// Reines ES-Modul wie abo-kasse.js, in Node getestet (tests/server-abo-beenden.test.mjs). Huelle:
// supabase/functions/abo-beenden/index.ts. Antworten:
//   200 kuendigen/link_kuendigen { art: 'kuendigung', eingang, wirksam_zum, mail, hand? } (hand: nur gespeichert, Flo fuehrt aus)
//   200 widerrufen { art: 'widerruf', eingang, erstattet_cent, mail, erstattung_offen?, handpruefung?, hand? } (offen: alte Auftraege, Anzahl;
//       handpruefung: bei Stripe liegt schon etwas, Flo prueft, erstattet_cent null)
//   200 link_anfordern { ok: true }
//   204 OPTIONS  400/413 'eingabe'  401 'anmeldung'  405 'methode'  409 'kein_abo' | 'frist_vorbei'
//   200 formular_zuruecknehmen { art: 'ruecknahme' }  409 'ruecknahme_neuer'  410 'ruecknahme_ungueltig' | 'ruecknahme_zu_spaet'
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
// Codex d1dc4bcf Befund 1: gespeichert wird kurz NACH der Fristpruefung; so viel darf die Speicherzeit dahinter liegen
// (seit 8eb2bf68 direkt nach der Anmeldung, vor jedem Stripe-Aufruf; die Minute deckt langsame Datenbankaufrufe)
export const SPEICHER_MS = 60 * 1000;
// Codex 8eb2bf68: Jeder Aufruf nach aussen bricht nach 10 s ab. Ein Stripe-POST beginnt hoechstens 8 s nach der letzten
// Pruefung der Laufkennung (die dann noch 30 s gilt); beide Versuche sind damit vorbei, bevor die Sperre endet.
export const AUFRUF_MS = 10 * 1000;
// Wiederholer: so viele Vorgaenge je Anstoss
export const NACHHOLEN_JE_LAUF = 5;
export const SCHREIB_MS = 8 * 1000;
// So lange wartet eine Kuendigung auf einen anderen Lauf desselben Abos (je Runde eine Sekunde)
export const WARTE_RUNDEN = 15;
// Befund 2: die Sperre in abo_erstattungen (lauf_bis) haelt 15 Minuten; danach zahlt dieser Lauf sicher nicht mehr
export const ZAHL_FENSTER_MS = 10 * 60 * 1000;
// Codex #351: hoechstens so viele Seiten (je 100) Charges je Widerruf; mehr -> 503 statt einer Erstattung von null
export const MAX_SEITEN = 20;
// Codex #351: Mindestdauer der Antworten ohne Anmeldung, wenn die Laufzeit keine Hintergrund-Ausfuehrung bietet
export const MIN_DAUER_MS = 2500;
export const AKTIONEN = Object.freeze(['kuendigen', 'widerrufen', 'link_anfordern', 'link_kuendigen', 'formular_kuendigen', 'formular_zuruecknehmen', 'nachholen']);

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
  ruecknahme_ungueltig: { de: 'Der Link ist abgelaufen oder schon benutzt. Schreib uns bitte an die Adresse im Impressum.', en: 'This link has expired or was already used. Please write to the address in the legal notice.' },
  ruecknahme_zu_spaet: { de: 'Das Abo ist schon beendet, die Kündigung lässt sich nicht mehr zurücknehmen. Du kannst ein neues Abo abschließen.', en: 'The subscription has already ended, so the cancellation can no longer be withdrawn. You can start a new subscription.' },
  ruecknahme_neuer: { de: 'Zu diesem Abo gibt es eine neuere Erklärung oder einen neuen Stand. Wir haben nichts geändert. Schreib uns bitte an die Adresse im Impressum.', en: 'There is a newer statement or state for this subscription. We have not changed anything. Please write to the address in the legal notice.' },
  nicht_eingerichtet: { de: 'Kündigen ist gerade nicht eingerichtet. Schreib uns bitte an die Adresse im Impressum.', en: 'Cancelling is not set up right now. Please write to the address in the legal notice.' },
  stripe: { de: 'Stripe ist gerade nicht erreichbar. Versuch es bitte gleich noch einmal.', en: 'Stripe is not available right now. Please try again shortly.' },
  server: { de: 'Der Server ist gerade nicht erreichbar.', en: 'The server is not available right now.' },
});

// Fehler, der eine gespeicherte Erklaerung offen laesst: der Grund kommt in pruefgrund (siehe nurGespeichert)
const offenWegen = (status, kennung, grund) => ({ ...fehler(status, kennung), grund });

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

// Bricht jeden Aufruf nach ms ab, auch wenn fetch das Signal nicht beachtet. Der Ausgang ist dann unbekannt.
function mitFrist(holen, ms) {
  return (url, opt = {}) => {
    const signal = AbortSignal.timeout(ms);
    return new Promise((gut, schlecht) => {
      signal.addEventListener('abort', () => schlecht(new Error('frist')), { once: true });
      Promise.resolve().then(() => holen(url, { ...opt, signal })).then(gut, schlecht);
    });
  };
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

// ---------- Sperre je Abo (abo_laeufe) ----------
// -> { ok, id } ; ok ohne id: ein anderer Lauf haelt das Abo. frei() gibt sie zurueck, ausser der Ausgang eines POST ist
// unbekannt (unklar): dann haelt sie bis zu ihrem Ende, und der naechste Lauf liest den Stand.
async function nimmLauf(k, abo, art, runden = 0) {
  for (let i = 0; ; i++) {
    const r = await rpc(k.f, k.basis, k.dienst, 'abo_lauf_nehmen', { p_abo: abo, p_art: art });
    if (!r.ok) { k.log('abo-beenden lauf_fehlt'); return { ok: false }; }
    if (typeof r.wert === 'string' && MUSTER.uuid.test(r.wert)) return laufVon(k, abo, r.wert);
    if (i >= runden) { k.log('abo-beenden lauf_besetzt'); return { ok: true, id: null }; }
    await k.warte(1000);
  }
}
function laufVon(k, abo, id) {
  const lauf = { ok: true, id, unklar: false, bis: 0 };
  let weg = false;
  lauf.frei = async () => {
    if (weg) return;
    weg = true;
    if (lauf.unklar) { k.log('abo-beenden lauf_unklar'); return; }
    const r = await rpc(k.f, k.basis, k.dienst, 'abo_lauf_freigeben', { p_abo: abo, p_lauf: id });
    if (!r.ok) k.log('abo-beenden lauf_frei_fehlt');
  };
  return lauf;
}
// POST mit einem zweiten Versuch (gleicher Schluessel, also wirkt er hoechstens einmal). Nur bis lauf.bis.
async function schreibe(k, lauf, pfad, p, schluessel) {
  if (Date.now() > lauf.bis) return { ok: false, verpasst: true };
  const offen = (s) => !s.ok && (!s.status || s.status >= 500 || s.status === 409);
  let s = await stripe(k.f, 'POST', pfad, p, k.rk, schluessel);
  let unklar = offen(s);
  if (!s.ok && s.wiederholen && Date.now() <= lauf.bis + AUFRUF_MS) {
    s = await stripe(k.f, 'POST', pfad, p, k.rk, schluessel);
    unklar = !s.ok && (unklar || offen(s));
  }
  if (unklar) lauf.unklar = true;
  return s;
}
// Meldung an den Betreiber (nur Nummer, Art, Grund, nie Kundendaten), hoechstens einmal je Vorgang und Anlass
const betreiber = (umgebung) => { const a = String(umgebung.ABO_MAIL_ABSENDER); return (/<([^<>]+)>/.exec(a) || [null, a.trim()])[1]; };
// Nicht zugestellt (auch Absturz dazwischen): die Meldung bleibt offen (abo_meldungen.offen_ab), der Wiederholer sendet sie nach
async function melde(k, id, anlass, text, klasse = 'konto') {
  const r = await rpc(k.f, k.basis, k.dienst, 'abo_meldung_nehmen', { p_vorgang: id, p_art: anlass, p_klasse: klasse });
  if (!r.ok) k.log('abo-beenden meldung_fehlt');
  if (!r.ok || !['einzeln', 'sammel'].includes(r.wert)) return;
  const sammel = r.wert === 'sammel';
  const m = await sendeMail(k.f, k.umgebung, { an: betreiber(k.umgebung),
    betreff: sammel ? `Abo: Sammelmeldung, viele offene Vorgänge (zuletzt ${id})` : `Abo prüfen: Vorgang ${id} (${anlass})`,
    text: sammel ? 'In dieser Stunde sind viele Vorgänge offen geblieben. Bitte die Liste in abo_vorgaenge ansehen; weitere Einzelmeldungen dieser Art kommen in dieser Stunde nicht.'
      : `Vorgang ${id} in abo_vorgaenge: ${text}`,
    idempotenz: `meldung-${anlass}-${id}` });
  if (m.ok) {
    await rpc(k.f, k.basis, k.dienst, 'abo_meldung_fertig', { p_vorgang: id, p_art: anlass });
    return;
  }
  k.log('abo-beenden meldung_nicht_zugestellt');
  await rpc(k.f, k.basis, k.dienst, 'abo_meldung_zurueck', { p_vorgang: id, p_art: anlass });
}
// Gespeichert, aber nicht ausgefuehrt: Grund, Meldung. W2 (B13): Hat ein Lauf sie doch ausgefuehrt (zum Beispiel nur die
// Antwort verloren), keine Meldung. -> der gelesene Vorgang { stand, wirksam, erklaerung, grund } oder null (unbekannt)
async function bleibtOffen(k, id, grund, klasse) {
  const pr = await pruefauftrag(k, id, grund);
  if (!pr.ok) k.log('abo-beenden pruefauftrag_fehlt');
  if (pr.ok && pr.wert && ['ausgefuehrt', 'zurueckgenommen'].includes(pr.wert.stand)) return pr.wert;
  await melde(k, id, 'offen', `gespeichert, noch nicht ausgeführt (${grund}).`, klasse);
  return (pr.ok && pr.wert) || null;
}
const pruefauftrag = (k, id, grund, fehlt = false) => rpc(k.f, k.basis, k.dienst, 'abo_vorgang_pruefen', { p_id: id, p_grund: grund, p_fehlt: fehlt });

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
// Nach dem Ende heisst: an einem spaeteren Berliner Kalendertag (W8: der Tag des Periodenendes IST das Periodenende)
const tagVon = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const nachEnde = (zeitpunkt, tag, ende) => Number.isFinite(zeitpunkt) && Number.isFinite(ende) && zeitpunkt > ende && tag !== tagVon(ende);

export function kuendigungsParameter({ art, grund, zeitpunkt, tag = null, laeuftBis = null }) {
  const p = new URLSearchParams();
  const spaeter = nachEnde(zeitpunkt, tag, laeuftBis);
  if (spaeter) p.append('cancel_at', String(Math.floor(zeitpunkt / 1000)));
  else p.append('cancel_at_period_end', 'true');
  const notiz = [];
  if (art === 'ausserordentlich') notiz.push(`ausserordentlich: ${grund || 'kein Grund angegeben'}`);
  if (!spaeter && tag) notiz.push(`Wunschtermin ${tag}`);
  if (notiz.length) p.append('cancellation_details[comment]', notiz.join('; ').slice(0, 500));
  return p;
}

// Text der abgegebenen Erklaerung (Abs. 4): so gespeichert, so auf der Seite, so in der Mail
// verlaengert: Eingang (ms), zu dem die Kuendigung gilt, weil sich das Abo danach noch verlaengert hat (B13)
export function erklaerungText({ art, grund, name, tag, eingang, wirksam, pruefung, weg, verlaengert = null }) {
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
  z.push(verlaengert ? `Wirksam zum Eingang der Kündigung: ${datumText(verlaengert)}` : wirksam ? `Wirksam zum: ${datumText(wirksam - 1000)}` : 'Wirksam zum: noch nicht bestätigt');
  if (pruefung) {
    z.push(`Hinweis: ${art === 'ausserordentlich' ? 'Über die außerordentliche Kündigung' : weg === 'formular' ? 'Über den gewünschten Zeitpunkt' : 'Über den früheren Zeitpunkt'} entscheiden wir`
      + ' und melden uns per E-Mail.' + (wirksam ? ` Die Kündigung wirkt mindestens ordentlich zum frühestmöglichen Zeitpunkt, also spätestens zum ${datumText(wirksam - 1000)}.` : ''));
  }
  return z.join('\n') + '\n';
}

// offen: nur gespeichert (nie eine Wirkung behaupten)
const NUR_GESPEICHERT = 'Sie ist gespeichert, aber noch nicht ausgeführt. Wir kümmern uns darum und melden uns per E-Mail.';
// verlaengert (B13): das Abo begann nach dem Eingang eine neue Periode und ist jetzt sofort beendet. Keine Zusage zu Betrag
// oder Termin, die Erstattung ist Handarbeit.
const VERLAENGERT = 'Das Abo hatte sich verlängert, bevor wir deine Kündigung ausführen konnten. Das geht nicht zu deinen Lasten: Deine Kündigung gilt zum Eingang, das Abo ist jetzt beendet. Wurde dir danach noch etwas abgebucht, erstatten wir es dir über deine Zahlungsart. Das prüfen wir von Hand und melden uns per E-Mail.';
// zurueck: Link "Das war ich nicht" (nur Formular ohne Anmeldung, P6)
function mailKuendigung({ erklaerung, offen = false, zurueck = null, bisher = null, verlaengert = false, extra = false }) {
  return {
    betreff: offen ? 'Deine Kündigung ist eingegangen: Crownmate Premium' : 'Bestätigung deiner Kündigung: Crownmate Premium',
    text: [
      'Hallo,',
      '',
      'deine Kündigung ist bei uns eingegangen. So haben wir deine Erklärung gespeichert:',
      '',
      erklaerung.trim(),
      '',
      offen ? NUR_GESPEICHERT : verlaengert ? VERLAENGERT : 'Bis dahin kannst du Premium weiter nutzen, danach wird nichts mehr abgebucht.',
      ...(extra ? ['Wurde dir der Zeitraum nach dem Eingang deiner Kündigung noch abgebucht, erstatten wir ihn dir über deine Zahlungsart. Das prüfen wir von Hand und melden uns per E-Mail.'] : []),
      ...(bisher ? [`Deine bisherige Kündigung bleibt bestehen (Ende ${datumText(bisher * 1000 - 1000)}). Ein schon bestätigtes Ende verschieben wir nicht nach hinten. Willst du länger bleiben, nimm zuerst die Kündigung zurück; schreib uns dafür.`] : []),
      'Das Spiel selbst bleibt für dich gratis.',
      ...(zurueck ? ['', `Das war ich nicht, rückgängig machen: ${zurueck}`, 'Der Link gilt einmal, bis zum Ende der bezahlten Zeit und höchstens 14 Tage. Er öffnet eine Seite, erst der Knopf dort nimmt die Kündigung zurück.'] : []),
      '',
      'Crownmate',
    ].join('\n'),
  };
}

// Zweite Kundenmail: der Wiederholer hat die Erstattung eines Widerrufs nachgeholt (B13)
const mailErstattet = (cent) => ({
  betreff: 'Erstattung zu deinem Widerruf: Crownmate Premium',
  text: ['Hallo,', '', `wir haben die Erstattung zu deinem Widerruf veranlasst: ${euro(cent)} über deine Zahlungsart.`, '', 'Crownmate'].join('\n'),
});

function mailWiderruf({ eingang, erstattet, altOffen = 0, offen = false }) {
  return {
    betreff: 'Eingangsbestätigung deines Widerrufs: Crownmate Premium',
    text: [
      'Hallo,',
      '',
      'dein Widerruf ist bei uns eingegangen.',
      '',
      'Inhalt: Widerruf des Vertrags über das Abo „Crownmate Premium“',
      `Eingegangen am: ${zeitText(eingang)}`,
      offen ? NUR_GESPEICHERT.replace(/^Sie/, 'Er') : 'Das Abo ist beendet, es wird nichts mehr abgebucht.',
      ...(offen ? [] : [erstattet != null
        ? `Erstattung: ${euro(erstattet)} über deine Zahlungsart. Für die Tage bis zum Eingang bleibt ein anteiliger Betrag (§ 357a Abs. 2 BGB).`
        : 'Den Betrag abzüglich eines anteiligen Betrags für die Tage bis zum Eingang (§ 357a Abs. 2 BGB) erstatten wir über deine Zahlungsart, spätestens 14 Tage nach dem Eingang. Haben wir dir zu dieser Zahlung schon etwas erstattet, rechnen wir es an.']),
      ...(altOffen ? ['Eine frühere Erstattung steht noch aus. Sie ist bei uns vorgemerkt; frag uns gern, wenn sie nicht ankommt.'] : []),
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

// P6 (Flo, 02.12.2026): Wer ohne Anmeldung fuer eine fremde Adresse kuendigt, soll dem Konto nicht schaden. Die Mail ans
// Konto traegt darum einen Link. Gespeichert wird nur der Hash, dazu der Stand bei Stripe nach unserer Kuendigung (Ende und
// canceled_at): stimmt er spaeter nicht mehr, hat jemand anders neu gekuendigt, und der Link tut nichts. -> Adresse | null
async function ruecknahmeLink(k, vorgang, sub, vorher) {
  const rueckkehr = rueckkehrAus(k.umgebung.ABO_RUECKKEHR);
  const ende = Number(sub.cancel_at) || periode(sub).ende;
  const gesetzt = Number(sub.canceled_at);
  if (!rueckkehr || !ende || !gesetzt) { k.log('abo-beenden ruecknahme_ohne_link'); return null; }
  const token = neuesToken(k.zufall);
  const r = await rpc(k.f, k.basis, k.dienst, 'abo_ruecknahme_anlegen', { p_hash: await sha256hex(token), p_vorgang: vorgang, p_ende: ende, p_gesetzt: gesetzt, p_vorher: vorher });
  if (!r.ok || r.wert !== true) { k.log('abo-beenden ruecknahme_ohne_link'); return null; }
  return `${rueckkehr}#kuendigung-zuruecknehmen=${token}`;
}

// Nimmt genau die Kuendigung dieses Vorgangs zurueck. Jede spaetere Erklaerung zu diesem Abo (egal auf welchem Weg) und
// jeder fremde Stand bei Stripe sperren. Stellt NIE etwas wieder her: bei einem Konflikt bleibt alles, wie es ist, und der
// Vorgang bekommt einen Pruefauftrag (abo_ruecknahme_abschliessen).
const RUECKNAHME_FEHLER = { ungueltig: [410, 'ruecknahme_ungueltig'], benutzt: [410, 'ruecknahme_ungueltig'], zu_spaet: [410, 'ruecknahme_zu_spaet'],
  neuer: [409, 'ruecknahme_neuer'], konflikt: [409, 'ruecknahme_neuer'] };
async function nimmZurueck(k, token) {
  const p_hash = await sha256hex(token);
  const r = await rpc(k.f, k.basis, k.dienst, 'abo_ruecknahme_greifen', { p_hash });
  const z = r.ok && Array.isArray(r.wert) ? r.wert[0] : null;
  if (!z) return fehler(503, 'server');
  if (RUECKNAHME_FEHLER[z.grund]) return fehler(...RUECKNAHME_FEHLER[z.grund]);
  if (z.grund !== 'ok' || typeof z.lauf !== 'string' || !MUSTER.uuid.test(z.lauf)) return fehler(503, 'server');
  const lauf = laufVon(k, z.abo_id, z.lauf);
  const e = await nimmZurueckMitLauf(k, p_hash, z, lauf); // wirft er, bleibt die Sperre bis zu ihrem Ende
  await lauf.frei();
  return e;
}
async function nimmZurueckMitLauf(k, p_hash, z, lauf) {
  const { f, basis, dienst, rk, log } = k;
  const uid = typeof z.user_id === 'string' && MUSTER.uuid.test(z.user_id) ? z.user_id.toLowerCase() : null;
  const ende = Number(z.ende);
  const vorher = Number(z.vorher) || null;
  if (!uid || !MUSTER.sub.test(String(z.abo_id || '')) || !(ende > 0)) return fehler(503, 'server');
  if (k.t >= ende * 1000) return fehler(410, 'ruecknahme_zu_spaet');
  const a = await aboZeile(f, basis, dienst, uid);
  if (!a.ok) return fehler(503, 'server');
  if (!a.zeile || a.zeile.abo !== z.abo_id) return fehler(409, 'ruecknahme_neuer');
  const pfad = `/subscriptions/${z.abo_id}`;
  const lies = async () => {
    const g = await stripe(f, 'GET', pfad, null, rk);
    if (!g.ok) return { fehler: g.status === 404 ? fehler(410, 'ruecknahme_zu_spaet') : fehler(503, 'stripe') };
    const d = g.daten || {};
    if (d.customer !== a.zeile.kunde) return { fehler: fehler(409, 'ruecknahme_neuer') };
    if (['canceled', 'incomplete_expired'].includes(d.status)) return { fehler: fehler(410, 'ruecknahme_zu_spaet') };
    return { zum: Number(d.cancel_at) || (d.cancel_at_period_end ? periode(d).ende : null), gesetzt: Number(d.canceled_at) };
  };
  const jetzt = await lies();
  if (jetzt.fehler) return jetzt.fehler;
  // Steht der Zielstand schon (Antwort eines frueheren Versuchs verloren), nur noch abschliessen
  if (jetzt.zum !== vorher) {
    if (jetzt.zum !== ende || jetzt.gesetzt !== Number(z.gesetzt)) return fehler(409, 'ruecknahme_neuer');
    const p = new URLSearchParams();
    if (vorher) p.append('cancel_at', String(vorher)); else p.append('cancel_at_period_end', 'false');
    // Unmittelbar vor dem POST: Sperre, neuere Erklaerung und Periodenende noch einmal (Befunde 9, 10, 13)
    lauf.bis = Date.now() + k.schreibMs;
    const darf = await rpc(f, basis, dienst, 'abo_ruecknahme_pruefen', { p_hash, p_lauf: lauf.id });
    if (!darf.ok) return fehler(503, 'server');
    if (darf.wert === 'benutzt') return antwort(200, { art: 'ruecknahme' });
    if (RUECKNAHME_FEHLER[darf.wert]) return fehler(...RUECKNAHME_FEHLER[darf.wert]);
    if (darf.wert !== 'ok') return fehler(503, 'server');
    const s = await schreibe(k, lauf, pfad, p, `crownmate-ruecknahme-v${Number(z.vorgang)}-l${lauf.id}`);
    if (!s.ok) { log(`abo-beenden ruecknahme_stripe vorgang=${Number(z.vorgang)}`); return fehler(503, 'stripe'); }
    const danach = await lies();
    if (danach.fehler || danach.zum !== vorher) { log('abo-beenden ruecknahme_nicht_bestaetigt'); return danach.fehler || fehler(503, 'stripe'); }
  }
  const fertig = await rpc(f, basis, dienst, 'abo_ruecknahme_abschliessen', { p_hash, p_lauf: lauf.id });
  if (!fertig.ok) { log('abo-beenden ruecknahme_abschluss_fehlt'); return fehler(503, 'server'); }
  log(`abo-beenden ruecknahme vorgang=${Number(z.vorgang)} ${fertig.wert}`);
  if (fertig.wert === 'fertig_neben') {
    await melde(k, Number(z.vorgang), 'neben_ruecknahme', 'Rücknahme ausgeführt, daneben liegt eine nicht ausgeführte Formular-Kündigung (pruefgrund neben_ruecknahme).');
    return antwort(200, { art: 'ruecknahme' });
  }
  if (fertig.wert === 'fertig' || fertig.wert === 'schon_fertig') return antwort(200, { art: 'ruecknahme' });
  return RUECKNAHME_FEHLER[fertig.wert] ? fehler(...RUECKNAHME_FEHLER[fertig.wert]) : fehler(503, 'server');
}

// Kuendigung ausfuehren. vorgang: die Erklaerung steht schon in abo_vorgaenge (Formular, abo_formular_eingang), sonst
// legt kuendige() sie selbst an. Codex #334 Befund 10: Die Erklaerung wird VOR dem Stripe-Aufruf gespeichert; laesst sie
// sich nicht speichern, wird nichts gekuendigt und kein Erfolg gemeldet. Danach wird der Vorgang abgeschlossen
// (ausgefuehrt mit Wirksamkeit und Mail-Status, oder fehlgeschlagen). Codex #351 Punkt 10: Es gibt keinen Rueckfall
// mehr auf den alten Ablauf (erst Stripe, dann Nachweis). Fehlt abo-codex334-schema.sql (404), antwortet kuendigen 503.
// mailFrei false (Formular, Mailbremse): gekuendigt wird, nur die Mail entfaellt.
// nachholen (Wiederholer): { abo } des gespeicherten Vorgangs; k.t ist dann sein Eingang
async function kuendige(k, { uid, email, weg, eingabe, vorgang = null, mailFrei = true, nachholen = null }) {
  const { f, basis, dienst, rk, t, log, umgebung } = k;
  const z = await aboZeile(f, basis, dienst, uid);
  if (!z.ok || !z.zeile) {
    if (vorgang != null && !nachholen) {
      if (z.ok) await pruefauftrag(k, vorgang, 'kein_abo', true);
      else { await bleibtOffen(k, vorgang, 'server'); return { status: 0, hand: true, stand: 'eingegangen' }; }
    }
    return z.ok ? fehler(409, 'kein_abo') : offenWegen(503, 'server', 'server');
  }
  if (nachholen && z.zeile.abo !== nachholen.abo) return { status: 0, hand: true, grund: 'anderes_abo' };
  const ein = eingabe || pruefeEingabe({}, t);
  const art = ein.art;
  const grund = art === 'ausserordentlich' ? ein.grund : '';
  const p = kuendigungsParameter({ art, grund, zeitpunkt: ein.zeitpunkt, tag: ein.tag, laeuftBis: z.zeile.bis });
  const spaeter = p.has('cancel_at');
  const pruefung = art === 'ausserordentlich' || (!!ein.tag && !spaeter && !(z.zeile.bis && ein.tag === tagVon(z.zeile.bis)));
  let zweit = ein.email && (!email || ein.email.toLowerCase() !== email.toLowerCase()) ? ein.email : null;
  if (zweit) {
    const bremse = z.zeile.status === 'gekuendigt' ? 'schon_gekuendigt'
      : (await zweitMailsHeute(f, basis, dienst, uid, t)) >= MAX_ZWEIT_TAG ? 'tageslimit' : null;
    if (bremse) { log(`abo-beenden zweitadresse_gebremst ${bremse}`); zweit = null; }
  }

  // Erst sichern (Befund 10). Die vorlaeufige Erklaerung nennt noch keinen Wirksamkeitstag, abschliessen ersetzt sie.
  let id = vorgang;
  const vorlaeufig = erklaerungText({ art, grund, name: ein.name, tag: ein.tag, eingang: t, wirksam: null, pruefung, weg });
  if (id == null) {
    const ein1 = await rpc(f, basis, dienst, 'abo_kuendigung_eingang', {
      p_user: uid, p_weg: weg, p_abo: z.zeile.abo, p_kuendigung_art: art, p_grund: grund || null, p_name: ein.name || null,
      p_wunsch_zum: ein.tag, p_bestaetigung_an: zweit, p_pruefung: pruefung, p_erklaerung: vorlaeufig,
    });
    if (ein1.ok && Number.isSafeInteger(Number(ein1.wert)) && Number(ein1.wert) > 0) id = Number(ein1.wert);
    else { log(ein1.fehlt ? 'abo-beenden eingang_ohne_codex334' : 'abo-beenden eingang_fehlt'); return fehler(503, 'server'); }
    // Offener Widerruf und jetzt eine Kuendigung: die Kuendigung laeuft, der Widerruf kommt sofort zur Handpruefung
    const w = await offenerWiderruf(k, uid, z.zeile.abo);
    if (w.zeile && Number(w.zeile.id) < id) {
      await pruefauftrag(k, Number(w.zeile.id), 'spaetere_erklaerung');
      await melde(k, Number(w.zeile.id), 'spaeter', 'offener Widerruf, danach hat der Kunde gekündigt. Bitte sofort ansehen.');
    }
  }
  // Bestaetigung an die eingetragene Adresse UND an die Kontoadresse (Schutz vor einer fremden Kuendigung), jede einmal.
  // Kaltreview #296: Die Zweitadresse bekommt nur bei der ERSTEN Kuendigung eines Abos Post und hoechstens
  // MAX_ZWEIT_TAG-mal je Konto in 24 Stunden; sonst geht die Bestaetigung nur an die Kontoadresse (nie eine Ablehnung).
  const an = [];
  for (const a of [zweit, email]) if (a && !an.some((x) => x.toLowerCase() === a.toLowerCase())) an.push(a);
  // Nur gespeichert: ein anderer Lauf haelt das Abo (oder dieser hat die Sperre verloren). Nie ablehnen, nie verlieren.
  const nurGespeichert = async (grundHand, bisher = null) => {
    log(`abo-beenden kuendigung_offen vorgang=${id} ${grundHand}`);
    if (nachholen) {
      const pr = await pruefauftrag(k, id, grundHand);
      if (pr.ok && pr.wert && ['ausgefuehrt', 'zurueckgenommen'].includes(pr.wert.stand)) return { status: 0 };
      return { status: 0, hand: true, grund: grundHand };
    }
    // W3 (B13): Ein anderer Lauf (meist der Wiederholer) hat sie inzwischen ausgefuehrt: das sagen, nicht "nur gespeichert"
    const v = await bleibtOffen(k, id, grundHand);
    if (v && v.stand === 'ausgefuehrt') {
      const text = v.erklaerung || vorlaeufig;
      const laeuft = Date.parse(v.wirksam) > Date.now();
      let gesendet = false;
      for (const [i, adresse] of (mailFrei ? an : []).entries()) {
        const m = mailKuendigung({ erklaerung: adresse === zweit || weg === 'formular' ? ohneLinks(text) : text, verlaengert: v.grund === VERLAENGERT_GRUND && !laeuft, extra: v.grund === VERLAENGERT_GRUND && laeuft });
        gesendet = (await sendeMail(f, umgebung, { an: adresse, betreff: m.betreff, text: m.text, idempotenz: `kuendigung-v${id}-${i}` })).ok || gesendet;
      }
      if (gesendet) await rpc(f, basis, dienst, 'abo_kuendigung_abschliessen', { p_id: id, p_stand: null, p_wirksam: null, p_mail: true, p_erklaerung: null, p_lauf: null });
      return antwort(200, { art: 'kuendigung', eingang: new Date(t).toISOString(), wirksam_zum: v.wirksam ? new Date(v.wirksam).toISOString() : null, mail: gesendet, pruefung, erklaerung: text });
    }
    if (weg === 'formular') return { status: 0, hand: true, stand: 'eingegangen' };
    let mail = false;
    for (const [i, adresse] of an.entries()) {
      const m = mailKuendigung({ erklaerung: adresse === zweit ? ohneLinks(vorlaeufig) : vorlaeufig, offen: true, bisher });
      mail = (await sendeMail(f, umgebung, { an: adresse, betreff: m.betreff, text: m.text, idempotenz: `kuendigung-offen-v${id}-${i}` })).ok || mail;
    }
    await rpc(f, basis, dienst, 'abo_kuendigung_abschliessen', { p_id: id, p_stand: 'eingegangen', p_wirksam: null, p_mail: mail, p_erklaerung: null, p_lauf: null });
    return { ...antwort(200, { art: 'kuendigung', eingang: new Date(t).toISOString(), wirksam_zum: null, mail, pruefung, hand: true, erklaerung: vorlaeufig }), offen: true };
  };
  const lauf = await nimmLauf(k, z.zeile.abo, 'kuendigung', nachholen ? 0 : WARTE_RUNDEN);
  if (!lauf.ok) return nurGespeichert('lauf_fehlt');
  if (!lauf.id) return nurGespeichert('lauf_besetzt');
  let fertig;
  try {
    fertig = await kuendigeMitLauf(k, { z, weg, ein, art, grund, p, spaeter, pruefung, zweit, an, id, lauf, mailFrei, nurGespeichert, nachholen });
  } catch (e) {
    log('abo-beenden kuendigung_absturz'); // die Sperre bleibt bis zu ihrem Ende
    return nurGespeichert('absturz');
  }
  await lauf.frei();
  // Jeder Ausgang, der die Erklaerung offen laesst (503, 502): nie still liegen lassen
  return fertig.status >= 500 ? nurGespeichert(fertig.grund || 'stripe') : fertig;
}
// Fuer die Handerstattung: Zahlungen dieses Abos nach dem Eingang. Nur lesen; Nummern und Betraege, keine Kundendaten.
async function zahlungenNach(k, z, eingang) {
  const c = await stripe(k.f, 'GET', `/charges?customer=${encodeURIComponent(z.kunde)}&limit=100&created%5Bgte%5D=${Math.floor(eingang / 1000)}`, null, k.rk);
  if (!c.ok || !c.daten || !Array.isArray(c.daten.data) || c.daten.has_more) return 'nicht lesbar, bitte im Dashboard nachsehen';
  const aus = [];
  for (const x of c.daten.data.filter((y) => y && y.paid === true && y.status === 'succeeded' && MUSTER.ch.test(String(y.id || ''))).slice(0, 10)) {
    const a = await aboDerZahlung(x, k.rk, k.f);
    if (a.fehler) aus.push(`${x.id} (Abo nicht lesbar, bitte prüfen)`);
    else if (a.abo === z.abo) aus.push(`${x.id} ${euro(Number(x.amount) || 0)}, davon schon erstattet ${euro(Number(x.amount_refunded) || 0)}`);
  }
  return aus.join('; ') || 'keine bei Stripe gefunden, bitte offene Rechnungen ansehen';
}
const MARKE = 'crownmate_kuendigung';
const VERLAENGERT_GRUND = 'verlaengert_nach_eingang';
async function kuendigeMitLauf(k, { z, weg, ein, art, grund, p, spaeter, pruefung, zweit, an, id, lauf, mailFrei, nurGespeichert, nachholen }) {
  const { f, basis, dienst, rk, t, log, umgebung } = k;
  const abschliessen = async (stand, wirksamIso, mail, text) => {
    if (id == null) return;
    const a = await rpc(f, basis, dienst, 'abo_kuendigung_abschliessen', { p_id: id, p_stand: stand, p_wirksam: wirksamIso, p_mail: mail, p_erklaerung: text, p_lauf: lauf.id });
    if (!a.ok) log('abo-beenden abschluss_fehlt ' + stand);
    return a;
  };
  const keinAbo = async () => { await pruefauftrag(k, id, 'kein_abo', true); return fehler(409, 'kein_abo'); };
  // Immer zuerst lesen: der Ausgang eines frueheren Laufs kann unbekannt sein (8eb2bf68). Codex #334 Befund 8: lokal
  // 'abgelaufen' heisst nicht beendet (past_due), Stripe entscheidet. Kaltreview #354 K1: Das Formular ohne Anmeldung kann
  // jeder abschicken, es darf ein Ende nie nach hinten schieben; nicht lesbar -> nichts senden, Handpruefung. Sonst bleibt
  // die Erklaerung bei unbekanntem Stand 'eingegangen'.
  let g0 = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
  if (!g0.ok && g0.wiederholen) g0 = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
  if (!g0.ok) {
    if (g0.status === 404) return keinAbo();
    if (g0.status === 401 || g0.status === 403) { log('abo-beenden nicht_eingerichtet stripe ' + g0.status); return offenWegen(503, 'nicht_eingerichtet', 'nicht_eingerichtet'); }
    return offenWegen(503, 'stripe', 'stripe_unlesbar');
  }
  if (!g0.daten) return offenWegen(503, 'stripe', 'stripe_unlesbar');
  const sub = g0.daten;
  if (sub.customer !== z.zeile.kunde) { log('abo-beenden fremdes_abo'); return keinAbo(); }
  // B13 (N2): Begann die laufende Periode NACH dem Eingang dieser oder einer frueheren offenen Kuendigung, hat der Kunde
  // rechtzeitig gekuendigt: sofort beenden, kein weiterer Monat. Die Erstattung ist ein Handfall, nie automatisch. Auch, wenn
  // das Abo schon beendet ist (der Lauf davor kann nach dem DELETE abgebrochen sein).
  // B14: Das Formular kann jeder abschicken. Sofort (unumkehrbar) nur, wenn dieser Vorgang UND ein rechtzeitiger Eingang
  // angemeldet oder per Link erklaert sind; sonst Periodenende, umkehrbar, mit demselben Handfall.
  const start = periode(sub).start;
  if (!start) return nurGespeichert('periode_unlesbar');
  const startIso = new Date(start * 1000).toISOString();
  const alt = await rpc(f, basis, dienst, 'abo_kuendigung_verlaengert', { p_abo: z.zeile.abo, p_vorgang: id, p_start: startIso });
  if (!alt.ok) return offenWegen(503, 'server', 'server');
  let seit = Date.parse((alt.wert && alt.wert.eingang) || '') || null;
  const meldungText = async (stand) => `Das Abo hat sich nach dem Eingang der Kündigung verlängert und ${stand} Abo ${z.zeile.abo}. Eingang ${zeitText(seit)}. Beginn der neuen Periode ${zeitText(start * 1000)}. `
    + `Zahlungen nach dem Eingang: ${await zahlungenNach(k, z.zeile, seit)}. Bitte von Hand bei Stripe erstatten und offene Rechnungen stornieren (ANLEITUNG 5b, verlaengert_nach_eingang). Auch Rechnungen im Entwurf prüfen und am nächsten Tag noch einmal nachsehen.`;
  // B15 (S2): Hat der Kunde eine schon gesetzte Kuendigung selbst aufgehoben (Stripe-Portal), will er bleiben. Spuren: die Marke
  // aus unserem POST und die Abo-Ereignisse. Im Zweifel beendet und kuendigt der Wiederholer nicht (Handpruefung); eine neue
  // Erklaerung des Kunden (auch nachgeholt, wenn sie nach Periodenbeginn kam und nicht selbst schon wirkte) gilt zum Periodenende,
  // die alte bleibt offen.
  const beendet = ['canceled', 'incomplete_expired'].includes(sub.status);
  const steht = Number(sub.cancel_at) > 0 || sub.cancel_at_period_end === true;
  const marke = Number(sub.metadata && sub.metadata[MARKE]) || 0;
  let aufgehoben = !!nachholen && !beendet && !steht && marke === id;
  if (seit && !beendet && !aufgehoben) {
    const a = await rpc(f, basis, dienst, 'abo_kuendigung_aufgehoben', { p_abo: z.zeile.abo, p_vorgang: id, p_start: startIso, p_marke: marke, p_steht: steht });
    if (!a.ok || typeof a.wert !== 'boolean') return offenWegen(503, 'server', 'server');
    aufgehoben = a.wert;
  }
  if (aufgehoben && (!nachholen || (t >= start * 1000 && marke !== id))) { seit = null; aufgehoben = false; }
  if (aufgehoben && !(seit && alt.wert.sofort === true) && !steht) return nurGespeichert('ende_aufgehoben');
  if (seit && alt.wert.sofort === true) return beendeVerlaengert();
  if (['canceled', 'incomplete_expired'].includes(sub.status)) return keinAbo();

  async function beendeVerlaengert() {
    if (!['canceled', 'incomplete_expired'].includes(sub.status)) {
      lauf.bis = Date.now() + k.schreibMs;
      const darf = await rpc(f, basis, dienst, 'abo_lauf_darf', { p_abo: z.zeile.abo, p_lauf: lauf.id, p_sekunden: 30, p_vorgang: id, p_nachholen: !!nachholen });
      if (darf.ok && darf.wert === 'erledigt') return { status: 0 };
      if (darf.ok && ['spaeter', 'ausgefuehrt'].includes(darf.wert)) return nurGespeichert('spaetere_erklaerung');
      if (!darf.ok || darf.wert !== 'ok' || Date.now() > lauf.bis) return nurGespeichert('lauf_abgelaufen');
      if (aufgehoben) return nurGespeichert('ende_aufgehoben');
      // Ohne Parameter: Stripe rechnet nichts anteilig ab und schreibt nichts gut
      const del = await stripe(f, 'DELETE', `/subscriptions/${z.zeile.abo}`, null, rk);
      if (!(del.ok && del.daten && del.daten.status === 'canceled')) {
        const g = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
        if (!(g.ok && g.daten && g.daten.status === 'canceled')) {
          log(`abo-beenden verlaengert_nicht_bestaetigt ${del.status || 'netz'}`);
          if (del.status === 401 || del.status === 403) return offenWegen(503, 'nicht_eingerichtet', 'nicht_eingerichtet');
          return offenWegen(503, 'stripe', 'ausgang_unbekannt');
        }
      }
    }
    const text = erklaerungText({ art, grund, name: ein.name, tag: ein.tag, eingang: t, wirksam: null, pruefung, weg, verlaengert: seit });
    const meldung = await meldungText('ist jetzt beendet.');
    const ab = await rpc(f, basis, dienst, 'abo_kuendigung_verlaengert_fertig', { p_id: id, p_lauf: lauf.id, p_start: startIso, p_wirksam: null, p_erklaerung: text, p_meldung: meldung });
    if (ab.ok && ab.wert !== true) return nurGespeichert('lauf_abgelaufen');
    if (!ab.ok) {
      const pr = await pruefauftrag(k, id, 'lauf_abgelaufen');
      if (!(pr.ok && pr.wert && pr.wert.stand === 'ausgefuehrt')) return nurGespeichert('lauf_abgelaufen');
    }
    await lauf.frei();
    await melde(k, id, 'verlaengert', meldung);
    let mail = false;
    if (mailFrei) {
      for (const [i, adresse] of an.entries()) {
        const m = mailKuendigung({ erklaerung: adresse === zweit || weg === 'formular' ? ohneLinks(text) : text, verlaengert: true });
        mail = (await sendeMail(f, umgebung, { an: adresse, betreff: m.betreff, text: m.text, idempotenz: `kuendigung-v${id}-${i}` })).ok || mail;
      }
    }
    if (mail) await abschliessen(null, null, true, null);
    log(`abo-beenden kuendigung ${weg} verlaengert mail=${mail}`);
    return antwort(200, { art: 'kuendigung', eingang: new Date(t).toISOString(), wirksam_zum: new Date(seit).toISOString(), mail, pruefung, erklaerung: text });
  }

  let d = null;
  let vorher = null;
  const ende0 = periode(sub).ende;
  const bisher = Number(sub.cancel_at) || (sub.cancel_at_period_end ? ende0 : null);
  if (weg !== 'formular' && bisher) {
    // Steht schon ein Ende, rutscht es nie nach hinten: spaeterer Wunschtag = Handpruefung (wer laenger bleiben will, nimmt
    // zuerst die Kuendigung zurueck); ohne Wunschtag = nur lesen. Gleicher Termin: der Wiederholer liest nur, sonst wird
    // weiter geschrieben (neues canceled_at bei Stripe, zweite Sperre gegen einen alten Ruecknahme-Link).
    const neu = spaeter ? Number(p.get('cancel_at')) : ende0;
    if (!neu || (spaeter && neu > bisher)) return nurGespeichert('wunschtag_pruefen', bisher);
    if (neu > bisher || (nachholen && neu === bisher)) d = { ...sub, cancel_at: bisher };
  }
  if (weg === 'formular') {
    const ende = ende0;
    vorher = bisher;
    const neu = spaeter ? Number(p.get('cancel_at')) : ende;
    if (!sub.cancel_at_period_end && bisher && !neu) return { status: 0, hand: true }; // W9: nicht vergleichbar
    if (sub.cancel_at_period_end || (bisher && !(neu < bisher))) { d = { ...sub, cancel_at: bisher }; log('abo-beenden formular schon_gekuendigt'); }
    // Ein spaeterer Wunschtag ohne Anmeldung wird nie automatisch ausgefuehrt (Kaltreview W6/W7)
    else if (ein.tag && (spaeter || !ende || nachEnde(ein.zeitpunkt, ein.tag, ende * 1000))) return { status: 0, hand: true };
  }
  // Schluessel je gespeicherter Erklaerung (Kaltreview #354): Stripe merkt sich einen Key mindestens einen Tag. Hinge er
  // nur an den Angaben, bekaeme eine Kuendigung nach einer Ruecknahme die alte Antwort, ohne zu wirken.
  const schluessel = `crownmate-kuendigen-${z.zeile.abo}-v${id}-l${lauf.id}`;
  let s = { ok: true, daten: d };
  if (!d) {
    lauf.bis = Date.now() + k.schreibMs;
    const darf = await rpc(f, basis, dienst, 'abo_lauf_darf', { p_abo: z.zeile.abo, p_lauf: lauf.id, p_sekunden: 30, p_vorgang: id, p_nachholen: !!nachholen });
    if (darf.ok && darf.wert === 'erledigt') return { status: 0 };
    if (darf.ok && (darf.wert === 'spaeter' || (darf.wert === 'ausgefuehrt' && !bisher))) return nurGespeichert('spaetere_erklaerung');
    // W6: eine spaeter erklaerte Kuendigung wirkt schon. Ihr Ende gilt, diese hier meldet dasselbe.
    if (darf.ok && darf.wert === 'ausgefuehrt') { d = { ...sub, cancel_at: bisher }; s = { ok: true, daten: d }; log('abo-beenden kuendigung_spaetere_gilt'); }
    else {
      if (!darf.ok || darf.wert !== 'ok') return nurGespeichert('lauf_abgelaufen');
      p.set(`metadata[${MARKE}]`, String(id)); // im selben Aufruf: zeigt spaeter, dass DIESE Kuendigung gewirkt hat
      s = await schreibe(k, lauf, `/subscriptions/${z.zeile.abo}`, p, schluessel);
      if (s.verpasst) return nurGespeichert('lauf_abgelaufen');
    }
  }
  if (!s.ok) {
    log(`abo-beenden stripe ${s.status || 'netz'} ${s.code || '-'}`);
    if (lauf.unklar) return offenWegen(503, 'stripe', 'ausgang_unbekannt'); // W5: kann gewirkt haben, der naechste Lauf liest
    if (s.status === 401 || s.status === 403) return offenWegen(503, 'nicht_eingerichtet', 'nicht_eingerichtet');
    if (s.status === 404 || (s.status === 400 && /resource_missing|subscription/.test(s.code || ''))) return keinAbo();
    return offenWegen(503, 'stripe', s.wiederholen ? 'stripe' : 'stripe_abgelehnt');
  }
  const gelesen = !!d;
  d = s.daten || {};
  if (d.customer !== z.zeile.kunde) { log('abo-beenden fremdes_abo'); return keinAbo(); }
  // Gegenlesen: "gekuendigt" nur melden, wenn der Stand bei Stripe es zeigt (nicht lesbar = nicht ausgefuehrt)
  if (!gelesen) {
    let g = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
    if (!g.ok && g.wiederholen) g = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
    d = g.ok && g.daten ? g.daten : {};
    const c = Number(d.cancel_at);
    const ende = periode(d).ende;
    const steht = d.customer === z.zeile.kunde && (d.status === 'canceled'
      || (spaeter ? c === Number(p.get('cancel_at')) : d.cancel_at_period_end === true || (c > 0 && ende && c <= ende)));
    if (!steht) {
      log(`abo-beenden kuendigung_nicht_bestaetigt ${g.ok ? 'stand' : g.status || 'netz'}`);
      return offenWegen(503, 'stripe', 'ausgang_unbekannt');
    }
  }
  const bis = Number(d.cancel_at) || periode(d).ende;
  const wirksam = bis ? bis * 1000 : null;
  const erklaerung = erklaerungText({ art, grund, name: ein.name, tag: ein.tag, eingang: t, wirksam, pruefung, weg });
  const wirksamIso = wirksam ? new Date(wirksam).toISOString() : null;
  // Erst abschliessen (nur mit gueltiger Laufkennung), dann Sperre frei, dann die Mail: eine langsame Mailantwort haelt weder
  // das Abo fest noch ueberschreibt sie spaeter etwas (Befund 12). Scheitert der Abschluss, bleibt 'eingegangen' stehen.
  const meldung = seit ? await meldungText('läuft bis zum Periodenende weiter, weil das Formular niemanden ausweist. Steht der Vorgang inzwischen auf zurueckgenommen, nichts erstatten.') : null;
  const ab = seit ? await rpc(f, basis, dienst, 'abo_kuendigung_verlaengert_fertig', { p_id: id, p_lauf: lauf.id, p_start: startIso, p_wirksam: wirksamIso, p_erklaerung: erklaerung, p_meldung: meldung })
    : await abschliessen('ausgefuehrt', wirksamIso, false, erklaerung);
  if (!ab.ok) {
    const v = await bleibtOffen(k, id, 'lauf_abgelaufen');
    if (nachholen && !(v && v.stand === 'ausgefuehrt')) return { status: 0, hand: true, grund: 'lauf_abgelaufen' };
  }
  if (ab.ok && ab.wert === false) return nurGespeichert('lauf_abgelaufen');
  // Nur wenn DIESER Vorgang die Kuendigung gesetzt hat (nicht schon_gekuendigt) und sie noch laeuft
  const zurueck = an.length && mailFrei && weg === 'formular' && !gelesen && d.status !== 'canceled' ? await ruecknahmeLink(k, id, d, vorher) : null;
  await lauf.frei();
  if (seit) await melde(k, id, 'verlaengert', meldung);
  let mail = false;
  if (!mailFrei) log('abo-beenden mail_gebremst');
  if (an.length && mailFrei) {
    const m = mailKuendigung({ erklaerung, extra: !!seit });
    const mZweit = mailKuendigung({ erklaerung: ohneLinks(erklaerung), zurueck, extra: !!seit });
    for (const [i, adresse] of an.entries()) {
      // P6 (#354): Das Formular kann jeder fuer eine fremde Adresse abschicken, sein Freitext geht darum ohne Links in
      // die Mail. Auf der Seite und in abo_vorgaenge steht die Erklaerung woertlich.
      const text = adresse === zweit || weg === 'formular' ? mZweit.text : m.text;
      const r = await sendeMail(f, umgebung, { an: adresse, betreff: m.betreff, text, idempotenz: `kuendigung-v${id}-${i}` });
      mail = mail || r.ok;
    }
  }
  if (mail) await abschliessen(null, null, true, null);
  log(`abo-beenden kuendigung ${weg} ${art} pruefung=${pruefung} mail=${mail}`);
  return antwort(200, { art: 'kuendigung', eingang: new Date(t).toISOString(), wirksam_zum: wirksamIso, mail, pruefung, erklaerung });
}

// Erstattung (Codex #334 Befund 7): je Abo immer mit DEMSELBEN Idempotency-Key, damit ein Nachholen nie doppelt
// erstattet. Erfolgreich -> der Auftrag wird als erledigt markiert.
// Nie direkt aufrufen, immer ueber sicherErstatten (liest vorher die vorhandenen Refunds).
async function erstatte(k, abo, charge, betrag, nach, bis) {
  const { f, basis, dienst, rk, log } = k;
  const schluessel = `crownmate-widerruf-erstattung-${abo}` + (nach ? `-nach-${nach}` : '');
  const p = new URLSearchParams();
  p.append('charge', charge);
  p.append('amount', String(betrag));
  p.append('reason', 'requested_by_customer');
  p.append('metadata[grund]', 'widerruf');
  p.append('expand[]', 'charge');
  if (Date.now() > bis) { log(`abo-beenden erstattung_fenster abo=${abo}`); return 'offen'; }
  let r = await stripe(f, 'POST', '/refunds', p, rk, schluessel);
  if (!r.ok && r.wiederholen && Date.now() <= bis) r = await stripe(f, 'POST', '/refunds', p, rk, schluessel);
  if (r.ok && r.daten && ['pending', 'requires_action', 'failed', 'canceled'].includes(r.daten.status)) {
    log(`abo-beenden erstattung_handpruefung abo=${abo} ${r.daten.status}`);
    return 'hand';
  }
  if (r.ok) {
    const refund = r.daten && typeof r.daten.id === 'string' ? r.daten.id.slice(0, 255) : null;
    // Restfenster: Stripe kennt keine Sperre. Wer ohne abo_erstattung_von_hand im Dashboard erstattet, kann genau zwischen
    // letztem Lesen und Refund liegen. Verhindern laesst sich das nicht, also sichtbar machen statt still 'erledigt'.
    if (r.daten && r.daten.charge && Number(r.daten.charge.amount_refunded) > betrag) {
      log(`abo-beenden erstattung_doppelt_pruefen abo=${abo}`);
      const e = await rpc(f, basis, dienst, 'abo_erstattung_pruefen', { p_abo: abo, p_refund: refund });
      if (!e.ok) log('abo-beenden erstattung_pruefen_fehlt');
      return 'hand';
    }
    const e = await rpc(f, basis, dienst, 'abo_erstattung_erledigt', { p_abo: abo, p_refund: refund });
    if (!e.ok) log('abo-beenden erstattung_erledigt_fehlt');
    return 'ok';
  }
  log(`abo-beenden erstattung_offen ${r.status || 'netz'}`);
  return r.wiederholen ? 'offen' : 'hand';
}

// Geldregel (Kaltreview #354, fuer Nachholen UND laufenden Widerruf): vor jeder Erstattung die Refunds der Charge lesen.
// Keiner da (failed/canceled zaehlt nicht) -> erstatten; unserer mit genau dem Betrag und succeeded -> erledigt; alles
// andere -> nichts zahlen, Auftrag bleibt offen, Flo prueft. Der Idempotency-Key bleibt zusaetzlich (gleichzeitige
// Aufrufe); nach einem gescheiterten Refund traegt er dessen ID, sonst kaeme nur der gescheiterte zurueck.
// Codex d1dc4bcf Befund 2: zuerst die Sperre des Auftrags (abo_erstattung_beanspruchen). Hat Flo ihn mit
// abo_erstattung_von_hand uebernommen, zahlt die Automatik nie; solange sie laeuft, sagt jene 'warten'. Direkt vor dem
// Refund wird die Charge neu gelesen: schon etwas zurueck oder Auftrag groesser als der Rest -> nichts zahlen.
// -> 'ok' | 'offen' (Stripe nicht erreichbar, erneut versuchen) | 'hand'
async function sicherErstatten(k, abo, charge, betrag) {
  const bis = Date.now() + ZAHL_FENSTER_MS;
  const sperre = await rpc(k.f, k.basis, k.dienst, 'abo_erstattung_beanspruchen', { p_abo: abo });
  if (!sperre.ok) { k.log(`abo-beenden erstattung_sperre_fehlt abo=${abo}`); return 'offen'; }
  if (sperre.wert !== true) { k.log(`abo-beenden erstattung_handpruefung abo=${abo} in_hand`); return 'hand'; }
  const g = await stripe(k.f, 'GET', `/refunds?charge=${charge}&limit=100`, null, k.rk);
  const alle = g.ok && g.daten && Array.isArray(g.daten.data) && g.daten.has_more !== true ? g.daten.data : null;
  const weg = (e) => e && ['failed', 'canceled'].includes(e.status);
  const da = alle && alle.filter((e) => !weg(e));
  if (da && !da.length) {
    const c = await stripe(k.f, 'GET', `/charges/${charge}`, null, k.rk);
    const rest = c.ok && c.daten ? Number(c.daten.amount) - Number(c.daten.amount_refunded) : NaN;
    if (!(Number(c.daten && c.daten.amount_refunded) === 0 && betrag <= rest)) {
      k.log(`abo-beenden erstattung_handpruefung abo=${abo} ${c.ok ? 'rest' : c.status || 'netz'}`);
      return 'hand';
    }
    return erstatte(k, abo, charge, betrag, alle.length ? String(alle[0].id) : null, bis);
  }
  const unser = da && da.find((e) => e && e.status === 'succeeded' && Number(e.amount) === betrag && e.metadata && e.metadata.grund === 'widerruf');
  if (!unser) {
    k.log(`abo-beenden erstattung_handpruefung abo=${abo} ${alle ? 'vorhanden' : g.ok ? 'liste' : g.status || 'netz'}`);
    return 'hand';
  }
  const e = await rpc(k.f, k.basis, k.dienst, 'abo_erstattung_erledigt', { p_abo: abo, p_refund: String(unser.id).slice(0, 255) });
  k.log(e.ok ? 'abo-beenden erstattung_schon_da' : 'abo-beenden erstattung_erledigt_fehlt');
  return 'ok';
}

// Codex #351 Punkt 7: alle offenen Erstattungsauftraege des Kontos abarbeiten, unabhaengig von der aktuellen Abo-ID
// (ausser: das laufende Abo, dessen Widerruf selbst erstattet). -> { ok, fehlt?, anzahl, offen, summe, abos }
async function erstattungenNachholen(k, { uid, ausser = null }) {
  const { f, basis, dienst } = k;
  const o = await rpc(f, basis, dienst, 'abo_erstattung_offen', { p_user: uid });
  if (!o.ok) return { ok: false, fehlt: !!o.fehlt };
  const auftraege = (Array.isArray(o.wert) ? o.wert : []).filter((x) => x && ['offen', 'hand'].includes(x.stand) && x.abo_id !== ausser
    && MUSTER.sub.test(String(x.abo_id || '')) && MUSTER.ch.test(String(x.charge_id || '')) && Number(x.betrag_cent) > 0);
  let summe = 0;
  let offen = 0;
  let hand = 0;
  for (const x of auftraege) {
    const s = await sicherErstatten(k, x.abo_id, x.charge_id, Number(x.betrag_cent));
    if (s === 'ok') summe += Number(x.betrag_cent);
    else { offen++; if (s === 'hand') hand++; }
  }
  const eigen = !!ausser && Array.isArray(o.wert) && o.wert.some((x) => x && x.abo_id === ausser && ['offen', 'hand'].includes(x.stand));
  return { ok: true, eigen, anzahl: auftraege.length, offen, hand, summe, abos: auftraege.map((x) => x.abo_id) };
}

// Gesicherte, noch nicht abgeschlossene Widerrufserklaerung dieses Abos -> { ok, zeile? }
async function offenerWiderruf(k, uid, abo) {
  try {
    const r = await k.f(`${k.basis}/rest/v1/abo_vorgaenge?select=id,erstattet_cent,erstellt_am&art=eq.widerruf&stand=eq.eingegangen&user_id=eq.${encodeURIComponent(uid)}&abo_id=eq.${encodeURIComponent(abo)}`,
      { method: 'GET', headers: dienstKopf(k.dienst) });
    const d = r && r.ok ? await r.json() : null;
    return Array.isArray(d) ? { ok: true, zeile: d[0] || null } : { ok: false };
  } catch (e) {
    return { ok: false };
  }
}
async function widerrufAbschliessen(k, id, erstattet, mail) {
  const e = await rpc(k.f, k.basis, k.dienst, 'abo_widerruf_abschliessen', { p_id: id, p_wirksam: new Date(k.t).toISOString(), p_erstattet: erstattet, p_mail: mail });
  if (!e.ok) k.log('abo-beenden nachweis_fehlt widerruf');
}

async function widerrufe(k, { uid, email, nachholen = null }) {
  const { f, basis, dienst, rk, t, log, umgebung } = k;
  const z = await aboZeile(f, basis, dienst, uid);
  if (!z.ok) return offenWegen(503, 'server', 'server');
  if (!z.zeile) return fehler(409, 'kein_abo');
  if (nachholen && z.zeile.abo !== nachholen.abo) return { status: 0, hand: true, grund: 'anderes_abo' };
  // W11 und Codex 8eb2bf68 Befund 1: Erklaerung mit Serverzeit sichern, VOR dem ersten Stripe-Aufruf. Massgeblich fuer die
  // Frist ist dieser Eingang, nicht der Zeitpunkt eines erneuten Versuchs. Nicht speicherbar -> nichts beenden.
  const w = await offenerWiderruf(k, uid, z.zeile.abo);
  if (!w.ok) return fehler(503, 'server');
  if (nachholen && !(w.zeile && Number(w.zeile.id) === nachholen.id)) return { status: 0 }; // inzwischen erledigt
  const offene = w.zeile;
  const eingang = (offene && Date.parse(offene.erstellt_am)) || t;
  const sichere = async (nichts) => {
    const v = await rpc(f, basis, dienst, 'abo_widerruf_eingang', { p_user: uid, p_abo: z.zeile.abo, p_erstattet: nichts ? 0 : null });
    const id = v.ok ? Number(v.wert) : 0;
    if (Number.isSafeInteger(id) && id > 0) return id;
    log('abo-beenden widerruf_eingang_fehlt');
    return 0;
  };
  const vorgang = offene ? Number(offene.id) : await sichere(false);
  if (!vorgang) return fehler(503, 'server');
  // Ab hier ist die Erklaerung gespeichert: kein Ausgang laesst sie still liegen (N1)
  const merk = { abgelehnt: false };
  let e;
  try {
    e = await widerrufeGespeichert(k, { uid, email, z, offene, eingang, vorgang, sichere, merk, nachholen });
  } catch (x) {
    log('abo-beenden widerruf_absturz');
    e = offenWegen(503, 'server', 'absturz');
  }
  if (e.status < 500 || merk.abgelehnt) return e;
  const grund = e.grund || JSON.parse(e.koerper).fehler;
  log(`abo-beenden widerruf_offen vorgang=${vorgang} ${grund}`);
  if (nachholen) {
    await pruefauftrag(k, vorgang, grund);
    return { status: 0, hand: true, grund };
  }
  await bleibtOffen(k, vorgang, grund);
  let mail = false;
  if (email) {
    const m = mailWiderruf({ eingang, erstattet: null, offen: true });
    mail = (await sendeMail(f, umgebung, { an: email, betreff: m.betreff, text: m.text, idempotenz: `widerruf-offen-v${vorgang}` })).ok;
  }
  return antwort(200, { art: 'widerruf', eingang: new Date(eingang).toISOString(), erstattet_cent: null, mail, handpruefung: true, hand: true });
}
async function widerrufeGespeichert(k, { uid, email, z, offene: gespeichert, eingang, vorgang, sichere, merk, nachholen }) {
  const { f, basis, dienst, rk, t, log, umgebung } = k;
  let offene = gespeichert;
  // Ablehnen nur nach gelesenem Stand; der Eingang bleibt als Nachweis stehen (fehlgeschlagen, Grund). Ist der Stand
  // unbekannt, bleibt er 'eingegangen', und der naechste Widerruf oder der Wiederholer setzt ihn fort.
  const abgelehnt = async (grund) => {
    merk.abgelehnt = true;
    const r = await pruefauftrag(k, vorgang, grund, true);
    if (!r.ok) log('abo-beenden widerruf_grund_fehlt');
    return fehler(409, grund);
  };
  let g = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
  if (!g.ok && g.wiederholen) g = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
  if (!g.ok && g.status !== 404) {
    if (g.status === 401 || g.status === 403) return fehler(503, 'nicht_eingerichtet');
    return offenWegen(503, 'stripe', 'stripe_unlesbar');
  }
  const sub = g.ok && g.daten ? g.daten : {};
  if (g.ok && sub.customer !== z.zeile.kunde) return abgelehnt('kein_abo');
  const beendet = !g.ok || sub.status === 'canceled' || sub.status === 'incomplete_expired';
  const start = Number(sub.start_date) * 1000;
  const zuSpaet = start > 0 && eingang > start + WIDERRUF_MS + KULANZ_MS + (offene ? SPEICHER_MS : 0);
  // War das Abo schon vor dem Eingang beendet, gibt es nichts zu widerrufen. Eine offene Erklaerung holt sonst nach, was
  // nach dem DELETE fehlte (W11: DELETE wirkte, Antwort war 503).
  if (beendet && offene && (zuSpaet || (Number(sub.ended_at) > 0 && Number(sub.ended_at) * 1000 < eingang - SPEICHER_MS))) offene = null;
  if (!g.ok && !offene) return abgelehnt('kein_abo');

  // Codex #351 Punkt 7: offene Erstattungen ALLER Abos dieses Kontos nachholen, auch die eines alten Abos nach einem
  // Neukauf. Das laufende Abo nur, wenn es schon beendet ist (sonst erstattet unten der Widerruf selbst).
  const n = await erstattungenNachholen(k, { uid, ausser: beendet ? null : z.zeile.abo });
  // Codex #354 Punkt 9: Es gibt keinen Automatismus, der sie spaeter nachholt (nur der naechste Widerruf). Darum sichtbar
  // machen: Protokoll, Antwort und Mail; der Auftrag bleibt 'offen' in abo_erstattungen.
  const altOffen = n.ok ? n.offen : 0;
  if (altOffen) log(`abo-beenden erstattung_alt_offen anzahl=${altOffen}`);
  else if (!n.ok) log('abo-beenden erstattung_alt_unbekannt');
  if (beendet) {
    if (!n.ok) return n.fehlt ? abgelehnt('kein_abo') : fehler(503, 'server');
    if (!offene) {
      const ab = await abgelehnt(zuSpaet ? 'frist_vorbei' : 'kein_abo');
      if (!n.anzahl) return ab;
    }
    log(`abo-beenden widerruf_nachgeholt anzahl=${n.anzahl} offen=${n.offen}`);
    // Erneut versuchen hilft nur, wenn Stripe nicht erreichbar war. Handpruefung: 200, sonst liefe der Kunde im Kreis.
    if (n.offen > n.hand) return fehler(503, 'stripe');
    let mail = false;
    // Kein Auftrag mehr offen: 0 nur, wenn schon beim Eingang feststand, dass nichts zu erstatten ist; sonst prueft Flo
    const erstattet = n.summe || (n.hand || (offene && offene.erstattet_cent !== 0) ? null : 0);
    const hand = !!n.hand || erstattet === null;
    if (email && (n.summe || offene)) {
      const m = mailWiderruf({ eingang, erstattet, altOffen });
      mail = (await sendeMail(f, umgebung, { an: email, betreff: m.betreff, text: m.text, idempotenz: offene ? `widerruf-${z.zeile.abo}` : `widerruf-erstattung-${n.abos.join('-')}` })).ok;
    }
    if (offene) await widerrufAbschliessen(k, Number(offene.id), erstattet, mail);
    return antwort(200, { art: 'widerruf', eingang: new Date(eingang).toISOString(), erstattet_cent: erstattet, mail, ...(n.hand ? { erstattung_offen: n.offen } : {}), ...(hand ? { handpruefung: true } : {}) });
  }
  if (!start) { log('abo-beenden widerruf_ohne_start'); return fehler(503, 'stripe'); }
  if (zuSpaet) return abgelehnt('frist_vorbei');

  // Zahlung DIESES Abos seit Vertragsbeginn (Codex #334 Befund 3: nicht einfach die neueste des Kunden, die kann zu einem
  // alten Abo gehoeren). Das Abo einer Charge steht nur in ihrer Rechnung (aboDerZahlung). Codex #351: alle Charges seit
  // Vertragsbeginn, vollstaendig paginiert (vorher nur die neuesten zehn). Kann das vor dem Beenden nicht geklaert
  // werden, wird nichts beendet (503, der Kunde versucht es erneut).
  let zahlung = null;
  let zurueck = false; // eine Zahlung dieses Abos ist schon (teilweise) erstattet (nicht zuordenbar: im Zweifel ja)
  // Fortgesetzter Widerruf: nach dem Eingang wurde noch abgebucht. Das steht voll dem Kunden zu, Flo erstattet von Hand
  // (der Auftrag merkt nur EINE Zahlung je Abo).
  let folge = false;
  const ab = Math.floor((start - 60 * 60 * 1000) / 1000);
  let nach = null;
  let fertig = false;
  for (let seite = 0; seite < MAX_SEITEN && !fertig; seite++) {
    const c = await stripe(f, 'GET', `/charges?customer=${encodeURIComponent(z.zeile.kunde)}&limit=100&created%5Bgte%5D=${ab}`
      + (nach ? `&starting_after=${encodeURIComponent(nach)}` : ''), null, rk);
    if (!c.ok || !c.daten || !Array.isArray(c.daten.data)) { log(`abo-beenden widerruf charges ${c.status || 'netz'}`); return fehler(503, 'stripe'); }
    for (const x of c.daten.data) {
      if (!x || x.paid !== true || x.status !== 'succeeded' || !MUSTER.ch.test(String(x.id || ''))
        || Number(x.created) * 1000 < start - 60 * 60 * 1000) continue;
      const a = await aboDerZahlung(x, rk, f);
      if (x.refunded) { if (a.fehler || a.abo === z.zeile.abo) zurueck = true; continue; }
      if (a.fehler) { log(`abo-beenden widerruf zahlung_abo ${a.fehler}`); return fehler(503, 'stripe'); }
      if (a.abo !== z.zeile.abo) continue;
      if (offene && Number(x.created) * 1000 > eingang) { folge = true; continue; }
      zahlung = x;
      break;
    }
    if (zahlung || !c.daten.has_more) { fertig = true; break; }
    const letzte = c.daten.data[c.daten.data.length - 1];
    nach = letzte && MUSTER.ch.test(String(letzte.id || '')) ? letzte.id : null;
    if (!nach) { log('abo-beenden widerruf charges seite'); return fehler(503, 'stripe'); }
  }
  if (!fertig) { log('abo-beenden widerruf charges zu_viele'); return fehler(503, 'stripe'); }

  // Betrag rechnen und VOR dem Beenden vormerken (Befund 7): scheitert die Erstattung danach, holt ein zweiter Widerruf
  // sie nach. Ohne abo-codex334-schema.sql (404) wie bisher ohne Vormerkung.
  let betrag = 0;
  if (zahlung) {
    const pr = periode(sub);
    betrag = erstattungCent({
      bezahlt: Number(zahlung.amount) || 0, schonErstattet: Number(zahlung.amount_refunded) || 0,
      periodeStart: pr.start || start / 1000, periodeEnde: pr.ende || start / 1000 + 30 * 86400, jetztS: eingang / 1000,
    });
    // Periode schon gewechselt und nichts vorgemerkt: der Anteil der alten Periode ist nicht mehr lesbar -> Flo rechnet
    if (pr.start * 1000 > eingang && pr.start * 1000 > start && !n.eigen) { betrag = 0; folge = true; }
  }
  let erstattungCharge = zahlung ? zahlung.id : null;
  let schonErledigt = false;
  if (betrag > 0) {
    const v = await rpc(f, basis, dienst, 'abo_erstattung_vormerken', { p_user: uid, p_abo: z.zeile.abo, p_charge: zahlung.id, p_betrag: betrag });
    if (!v.ok) { log(v.fehlt ? 'abo-beenden erstattung_vormerken_ohne_codex334' : 'abo-beenden erstattung_vormerken_fehlt'); return fehler(503, 'server'); }
    // Schon vorgemerkt (zweiter Klick): es gilt der zuerst gemerkte Auftrag; schon erledigt wird nie ein zweites Mal erstattet
    const gemerkt = Array.isArray(v.wert) ? v.wert[0] : null;
    if (gemerkt && MUSTER.ch.test(String(gemerkt.charge_id || '')) && Number(gemerkt.betrag_cent) > 0) {
      erstattungCharge = gemerkt.charge_id;
      betrag = Number(gemerkt.betrag_cent);
      schonErledigt = gemerkt.stand === 'erledigt';
    }
  }

  // Nie einen Nullbetrag melden, wenn bei Stripe schon etwas zurueckging oder ein Auftrag offen ist: Flo prueft
  const nullPruefen = !betrag && (folge || zurueck || n.eigen || (zahlung && Number(zahlung.amount_refunded) > 0));
  if (!betrag && !nullPruefen && !(await sichere(true))) return fehler(503, 'server');

  // vor dem Beenden protokollieren: geht die Antwort verloren, kennt der naechste Aufruf die Folgezahlung nicht mehr
  if (folge) log(`abo-beenden erstattung_handpruefung abo=${z.zeile.abo} zahlung_nach_widerruf`);
  // Sperre nur um das Beenden: solange schreibt kein anderer Lauf. Das Beenden ist endgueltig, darum wird sie auch bei
  // unbekanntem Ausgang frei; besetzt -> 503, der naechste Widerruf setzt den gesicherten Eingang fort.
  const lauf = await nimmLauf(k, z.zeile.abo, 'widerruf', nachholen ? 0 : WARTE_RUNDEN);
  if (!lauf.id) return offenWegen(503, 'server', lauf.ok ? 'lauf_besetzt' : 'lauf_fehlt');
  if (nachholen) {
    const darf = await rpc(f, basis, dienst, 'abo_lauf_darf', { p_abo: z.zeile.abo, p_lauf: lauf.id, p_sekunden: 30, p_vorgang: vorgang, p_nachholen: true });
    if (!darf.ok || darf.wert !== 'ok') {
      await lauf.frei();
      if (darf.ok && darf.wert === 'erledigt') return { status: 0 };
      return darf.ok && ['spaeter', 'ausgefuehrt'].includes(darf.wert) ? offenWegen(503, 'server', 'spaetere_erklaerung') : offenWegen(503, 'server', 'lauf_abgelaufen');
    }
  }
  const del = await stripe(f, 'DELETE', `/subscriptions/${z.zeile.abo}`, null, rk);
  await lauf.frei();
  if (!del.ok && !(del.status === 404)) {
    log(`abo-beenden stripe widerruf ${del.status || 'netz'} ${del.code || '-'}`);
    return fehler(del.wiederholen ? 503 : 502, 'stripe');
  }
  // Nur "beendet" melden, wenn der Stand es zeigt (DELETE hat keinen Idempotency-Key, seine Antwort IST der Stand)
  if (!(del.ok && del.daten && del.daten.status === 'canceled')) {
    let g2 = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
    if (!g2.ok && g2.wiederholen) g2 = await stripe(f, 'GET', `/subscriptions/${z.zeile.abo}`, null, rk);
    const weg = g2.status === 404 || (g2.ok && g2.daten && ['canceled', 'incomplete_expired'].includes(g2.daten.status));
    if (!weg) { log(`abo-beenden widerruf_nicht_bestaetigt ${g2.ok ? 'stand' : g2.status || 'netz'}`); return fehler(503, 'stripe'); }
  }

  let erstattet = betrag;
  let erstattungOffen = false;
  let hand = !!(n.ok && n.hand);
  if (nullPruefen) {
    log(`abo-beenden erstattung_handpruefung abo=${z.zeile.abo} betrag_null`);
    erstattet = null;
    hand = true;
  }
  if (betrag > 0 && !schonErledigt) {
    const s = await sicherErstatten(k, z.zeile.abo, erstattungCharge, betrag);
    if (s !== 'ok') {
      erstattet = null;
      erstattungOffen = true;
    }
    if (s === 'hand') hand = true;
  }
  if (folge) {
    erstattet = null;
    hand = true;
  }

  let mail = false;
  if (email) {
    const m = mailWiderruf({ eingang, erstattet, altOffen });
    mail = (await sendeMail(f, umgebung, { an: email, betreff: m.betreff, text: m.text, idempotenz: `widerruf-${z.zeile.abo}` })).ok;
  }
  await widerrufAbschliessen(k, vorgang, erstattet, mail); // plant eine offene Erstattung fuer den Wiederholer ein
  if (erstattungOffen) await melde(k, vorgang, 'erstattung', 'Widerruf ausgeführt, die Erstattung ist noch nicht bestätigt. Der Wiederholer versucht es weiter; bitte ansehen.');
  log(`abo-beenden widerruf mail=${mail} erstattung=${erstattet == null ? 'offen' : 'ok'}`);
  return antwort(200, { art: 'widerruf', eingang: new Date(eingang).toISOString(), erstattet_cent: erstattet, mail, ...(altOffen ? { erstattung_offen: altOffen } : {}), ...(hand ? { handpruefung: true } : {}) });
}

// Codex #351: Wege ohne Anmeldung (Formular, Link anfordern) duerfen an der Laufzeit nicht verraten, ob die Adresse ein
// Abo hat. Die Arbeit nach dem Treffer (Stripe, Mail) laeuft darum entkoppelt: mit hintergrund (Supabase:
// EdgeRuntime.waitUntil) nach der Antwort, sonst neben einer festen Wartezeit. Bei einem Nicht-Treffer
// laeuft derselbe Ablauf mit leerer Arbeit.
async function gleichfoermig({ hintergrund, warte, log }, arbeit) {
  const sicher = () => Promise.resolve().then(arbeit).catch(() => log('abo-beenden hintergrund_fehler'));
  if (typeof hintergrund === 'function') {
    // Erst im naechsten Takt beginnen: vor der Antwort laeuft so bei Treffer und Nicht-Treffer kein einziger Aufruf mehr
    const spaeter = new Promise((weiter) => setTimeout(weiter, 0)).then(sicher);
    try { hintergrund(spaeter); return; } catch (e) { log('abo-beenden hintergrund_nicht_moeglich'); }
  } else {
    sicher();
  }
  // Codex #354 (P8): Die Antwort kommt zu einem festen Zeitpunkt und wartet NIE auf die Arbeit, sonst verraet ein
  // langsamer Maildienst den Treffer. Die Arbeit laeuft weiter; bricht die Umgebung sie ab, steht die Erklaerung schon
  // als 'eingegangen' in abo_vorgaenge.
  await warte(MIN_DAUER_MS);
}
const schlafe = (ms) => new Promise((fertig) => setTimeout(fertig, ms));

// Wiederholer: holt faellige, gespeicherte Erklaerungen nach. Jede wird einzeln genommen (Zaehler vor dem Lauf); ein Fehler
// laesst sie offen bis zum naechsten Termin. Kunde: nur die Bestaetigung nach der Ausfuehrung. Betreiber: beim Aufgeben, bei
// einer spaeteren Erklaerung, bei jeder Handpruefung und bei jeder Ablehnung (der Kunde weiss davon noch nichts).
async function holeNach(k) {
  await holeVorgaengeNach(k);
  for (let i = 0; i < NACHHOLEN_JE_LAUF; i++) {
    const r = await rpc(k.f, k.basis, k.dienst, 'abo_nachhol_erstattung', {});
    const v = r.ok && Array.isArray(r.wert) ? r.wert[0] : null;
    if (!r.ok) k.log('abo-beenden nachholen_erstattung_fehlt');
    if (!v || !MUSTER.sub.test(String(v.abo_id || ''))) break;
    if (v.was !== 'laufen') {
      await melde(k, Number(v.vorgang), 'erstattung_aufgegeben', 'die Erstattung des Widerrufs ist nach 7 Versuchen noch offen. Bitte von Hand erstatten (abo_erstattungen, ANLEITUNG 5b).');
      continue;
    }
    if (!MUSTER.ch.test(String(v.charge_id || '')) || !(Number(v.betrag_cent) > 0)) continue;
    const s = await sicherErstatten(k, v.abo_id, v.charge_id, Number(v.betrag_cent)).catch(() => 'absturz');
    k.log(`abo-beenden nachholen erstattung vorgang=${Number(v.vorgang)} ${s}`);
  }
  for (let i = 0; i < NACHHOLEN_JE_LAUF; i++) {
    const r = await rpc(k.f, k.basis, k.dienst, 'abo_meldung_offen', {});
    const v = r.ok && Array.isArray(r.wert) ? r.wert[0] : null;
    if (!r.ok) k.log('abo-beenden nachholen_meldung_fehlt');
    if (!v) break;
    const id = Number(v.vorgang);
    if (v.art === 'kunde_erstattet') {
      const text = Number(v.cent) > 0 ? mailErstattet(Number(v.cent)) : null;
      const an = typeof v.email === 'string' && MUSTER.email.test(v.email) ? v.email : null;
      // Schluessel ohne Versuchsnummer: eine zweite Zustellung unterdrueckt der Maildienst
      const e = text && an ? await sendeMail(k.f, k.umgebung, { an, ...text, idempotenz: `erstattet-v${id}` }) : { ok: true };
      if (!text || !an) k.log(`abo-beenden erstattung_mail_ohne_adresse vorgang=${id}`);
      if (e.ok) await rpc(k.f, k.basis, k.dienst, 'abo_meldung_fertig', { p_vorgang: id, p_art: v.art });
      else k.log('abo-beenden erstattung_mail_nicht_zugestellt');
      continue;
    }
    const m = await sendeMail(k.f, k.umgebung, { an: betreiber(k.umgebung), betreff: `Abo prüfen: Vorgang ${id} (${v.art}, nachgesendet)`,
      text: v.meldung ? `Vorgang ${id} in abo_vorgaenge: ${v.meldung}` : `Vorgang ${id} in abo_vorgaenge: Diese Meldung (${v.art}) konnte zuerst nicht zugestellt werden. Bitte den Vorgang und seinen pruefgrund ansehen.`,
      idempotenz: `meldung-${v.art}-${id}-n${Number(v.versuch)}` });
    if (m.ok) await rpc(k.f, k.basis, k.dienst, 'abo_meldung_fertig', { p_vorgang: id, p_art: v.art });
    else k.log('abo-beenden meldung_nicht_zugestellt');
  }
}
async function holeVorgaengeNach(k) {
  for (let i = 0; i < NACHHOLEN_JE_LAUF; i++) {
    const r = await rpc(k.f, k.basis, k.dienst, 'abo_nachhol_nehmen', { p_anzahl: 1 });
    const v = r.ok && Array.isArray(r.wert) ? r.wert[0] : null;
    if (!r.ok) k.log('abo-beenden nachholen_fehlt');
    if (!v) return;
    const id = Number(v.vorgang);
    if (v.was !== 'laufen') {
      await melde(k, id, v.was === 'spaeter' ? 'spaeter' : 'aufgegeben', v.was === 'spaeter' ? 'offen, aber es gibt eine spätere Erklärung. Bitte ansehen.' : 'der Wiederholer hat nach 7 Versuchen aufgegeben. Bitte von Hand ausführen.');
      continue;
    }
    let e = null;
    try {
      const uid = typeof v.user_id === 'string' && MUSTER.uuid.test(v.user_id) ? v.user_id.toLowerCase() : null;
      const email = typeof v.email === 'string' && MUSTER.email.test(v.email) ? v.email : null;
      if (!uid || !MUSTER.sub.test(String(v.abo_id || ''))) e = { status: 0, hand: true, grund: 'ohne_konto' };
      else if (v.art === 'widerruf') e = await widerrufe(k, { uid, email, nachholen: { id, abo: v.abo_id } });
      else {
        const tag = v.wunsch_zum || null;
        const eingabe = { art: ARTEN.includes(v.kuendigung_art) ? v.kuendigung_art : 'ordentlich', grund: v.grund || '', name: v.name || '',
          email: v.weg !== 'formular' && MUSTER.email.test(String(v.bestaetigung_an || '')) ? v.bestaetigung_an : null, zeitpunkt: tag ? tagesEnde(tag) : 'naechster', tag };
        e = await kuendige({ ...k, t: Date.parse(v.erstellt_am) || k.t }, { uid, email, weg: v.weg, eingabe, vorgang: id, nachholen: { abo: v.abo_id } });
      }
    } catch (x) {
      k.log('abo-beenden nachholen_absturz');
    }
    const st = e ? e.status : 'absturz';
    k.log(`abo-beenden nachholen vorgang=${id} ${st} ${(e && e.grund) || ''}`.trim());
    if (e && e.hand && ['anderes_abo', 'ohne_konto'].includes(e.grund)) await pruefauftrag(k, id, e.grund);
    if (e && e.hand && !e.grund) await pruefauftrag(k, id, 'formular_handpruefung');
    if (e && (e.status === 409 || (e.hand && !TECHNISCH.has(e.grund)))) {
      await melde(k, id, 'nachholen', e.grund === 'ende_aufgehoben' ? 'nicht ausgeführt (ende_aufgehoben). Bei Stripe war eine Kündigung gesetzt und ist wieder weg. Das kann diese oder eine frühere gewesen sein, auch ein Formular, das jeder abschicken kann. Reihenfolge der Vorgänge ansehen und den Kunden fragen: Eine echte Kündigung danach gilt. Der Kunde hat nur die Eingangsmail.' : `beim Nachholen nicht ausführbar (${e.grund || (e.status === 409 ? 'abgelehnt' : 'Handprüfung')}). Der Kunde hat nur die Eingangsmail.`);
    }
  }
}
// wie abo_grund_technisch: der Wiederholer versucht es noch einmal
const TECHNISCH = new Set(['stripe_unlesbar', 'stripe', 'server', 'nicht_eingerichtet', 'lauf_besetzt', 'lauf_abgelaufen', 'lauf_fehlt', 'ausgang_unbekannt', 'absturz']);

// ABO_RUECKWEG=1 (Codex 8eb2bf68 Befund 5): Das Schema ist zurueckgebaut, die App sendet aber weiter das aktuelle Formular.
// Jede Erklaerung wird nur gespeichert (abo_vorgaenge) und dem Betreiber gemeldet; er fuehrt sie von Hand bei Stripe aus.
export const MELDUNGEN_STUNDE = 20;
async function nurSpeichern(k, { art, weg, uid = null, email = null, eingabe = null }) {
  const { f, basis, dienst, t, log, umgebung } = k;
  let abo = null;
  if (uid) {
    const z = await aboZeile(f, basis, dienst, uid);
    if (!z.ok) return fehler(503, 'server');
    if (!z.zeile) return fehler(409, 'kein_abo');
    abo = z.zeile.abo;
  }
  const zeile = { user_id: uid, art, weg, abo_id: abo, mail_gesendet: false, stand: 'eingegangen' };
  let erklaerung = null;
  if (art === 'kuendigung') {
    const grund = eingabe.art === 'ausserordentlich' ? eingabe.grund : '';
    const pruefung = eingabe.art === 'ausserordentlich' || !!eingabe.tag;
    erklaerung = erklaerungText({ art: eingabe.art, grund, name: eingabe.name, tag: eingabe.tag, eingang: t, wirksam: null, pruefung, weg });
    Object.assign(zeile, { kuendigung_art: eingabe.art, grund: grund || null, name: eingabe.name || null, wunsch_zum: eingabe.tag, bestaetigung_an: eingabe.email, pruefung, erklaerung });
  }
  let da = null;
  try {
    const r = await f(`${basis}/rest/v1/abo_vorgaenge?select=id`, { method: 'POST', headers: { ...dienstKopf(dienst), Prefer: 'return=representation' }, body: JSON.stringify(zeile) });
    if (r && r.ok) da = await r.json();
  } catch (e) { /* unten 503 */ }
  const id = Array.isArray(da) && da[0] ? Number(da[0].id) : 0;
  if (!(id > 0)) { log('abo-beenden rueckweg_eingang_fehlt'); return fehler(503, 'server'); }
  let viele = false;
  try {
    const r = await f(`${basis}/rest/v1/abo_vorgaenge?select=id&erstellt_am=gte.${encodeURIComponent(new Date(t - 60 * 60 * 1000).toISOString())}&limit=${MELDUNGEN_STUNDE + 1}`, { method: 'GET', headers: dienstKopf(dienst) });
    const d = r && r.ok ? await r.json() : null;
    viele = Array.isArray(d) && d.length > MELDUNGEN_STUNDE;
  } catch (e) { /* lieber melden */ }
  const meldung = viele ? { ok: false } : await sendeMail(f, umgebung, { an: betreiber(umgebung), betreff: `Abo von Hand bearbeiten: ${art} ${id}`,
    text: `Neuer Vorgang ${id} (${art}, ${weg}) in abo_vorgaenge, stand eingegangen. Rückweg-Modus: bitte bei Stripe ausführen und dem Kunden bestätigen.`, idempotenz: `rueckweg-meldung-${id}` });
  log(`abo-beenden rueckweg vorgang=${id} ${art} gemeldet=${meldung.ok}`);
  let mail = false;
  if (email) {
    const m = art === 'widerruf' ? mailWiderruf({ eingang: t, erstattet: null, offen: true }) : mailKuendigung({ erklaerung, offen: true });
    mail = (await sendeMail(f, umgebung, { an: email, betreff: m.betreff, text: m.text, idempotenz: `rueckweg-${id}` })).ok;
  }
  const eingang = new Date(t).toISOString();
  if (weg === 'formular') return antwort(200, { art, eingang, erklaerung });
  return antwort(200, art === 'widerruf' ? { art, eingang, erstattet_cent: null, mail, handpruefung: true, hand: true }
    : { art, eingang, wirksam_zum: null, mail, hand: true, erklaerung });
}

export async function verarbeite({ methode, koerper, autorisierung } = {}, umgebung = {}, { fetch: holen, jetzt, protokoll, zufall, hintergrund, warte = schlafe, stripeMs = AUFRUF_MS, schreibMs = SCHREIB_MS } = {}) {
  const log = (zeile) => { try { if (typeof protokoll === 'function') protokoll(zeile); } catch (e) { /* egal */ } };
  const takt = { hintergrund, warte, log };
  if (methode === 'OPTIONS') return { status: 204, kopf: { ...KOPF }, koerper: '' };
  if (methode !== 'POST') return fehler(405, 'methode');
  if (typeof koerper !== 'string' || koerper.length > MAX_KOERPER) return fehler(typeof koerper === 'string' ? 413 : 400, 'eingabe');
  let d;
  try { d = JSON.parse(koerper); } catch (e) { return fehler(400, 'eingabe'); }
  if (!d || typeof d !== 'object' || Array.isArray(d) || !AKTIONEN.includes(d.aktion)) return fehler(400, 'eingabe');

  if (['formular_zuruecknehmen', 'nachholen'].includes(d.aktion) && !(typeof d.token === 'string' && MUSTER.token.test(d.token))) return fehler(400, 'eingabe');

  const basis = String(umgebung.SUPABASE_URL || '').replace(/\/+$/, '');
  const dienst = umgebung.SUPABASE_SERVICE_ROLE_KEY;
  const oeffentlich = umgebung.SUPABASE_ANON_KEY || dienst;
  const rk = String(umgebung.ABO_STRIPE_RK || '').trim();
  const art = stripeArt(rk);
  if (!basis || !dienst || (art !== 'test' && art !== 'live') || !mailBereit(umgebung)) {
    log('abo-beenden nicht_eingerichtet ' + (!basis || !dienst ? 'supabase' : art !== 'test' && art !== 'live' ? 'ABO_STRIPE_RK' : 'mail'));
    return fehler(503, 'nicht_eingerichtet');
  }
  const f = mitFrist(holen || globalThis.fetch, stripeMs);
  const t = Number.isFinite(jetzt) ? jetzt : Date.now();
  const k = { f, basis, dienst, rk, t, log, umgebung, zufall, warte, schreibMs };
  const rueckweg = String(umgebung.ABO_RUECKWEG || '').trim() === '1';

  if (d.aktion === 'nachholen') {
    if (rueckweg) return fehler(503, 'nicht_eingerichtet');
    const r = await rpc(f, basis, dienst, 'abo_nachhol_token_nehmen', { p_hash: await sha256hex(d.token) });
    if (!r.ok) return fehler(503, 'server');
    if (r.wert !== true) return fehler(401, 'anmeldung');
    const arbeit = holeNach(k).catch(() => log('abo-beenden hintergrund_fehler'));
    if (typeof hintergrund === 'function') { try { hintergrund(arbeit); return antwort(200, { ok: true }); } catch (e) { /* dann warten */ } }
    await arbeit;
    return antwort(200, { ok: true });
  }

  if (d.aktion === 'link_anfordern') {
    const email = typeof d.email === 'string' ? d.email.trim() : '';
    if (!MUSTER.email.test(email)) return fehler(400, 'eingabe');
    const rueckkehr = rueckkehrAus(umgebung.ABO_RUECKKEHR);
    if (!rueckkehr) { log('abo-beenden nicht_eingerichtet ABO_RUECKKEHR'); return fehler(503, 'nicht_eingerichtet'); }
    const token = neuesToken(zufall);
    const hash = await sha256hex(token);
    const r = await rpc(f, basis, dienst, 'abo_link_anlegen', { p_email: email.toLowerCase(), p_hash: hash, p_ablauf: new Date(t + LINK_GUELTIG_MS).toISOString() });
    if (!r.ok) return fehler(503, 'server');
    const treffer = r.wert === true;
    await gleichfoermig(takt, async () => {
      if (!treffer) return;
      const link = `${rueckkehr}#kuendigen=${token}`;
      const m = await sendeMail(f, umgebung, {
        an: email,
        betreff: 'Dein Link zum Kündigen: Crownmate Premium',
        text: ['Hallo,', '', 'du hast einen Link zum Kündigen deines Abos „Crownmate Premium“ angefordert.', '',
          `Hier kündigen: ${link}`, '', 'Der Link gilt 60 Minuten und nur einmal. Hast du ihn nicht angefordert, kannst du diese Mail ignorieren.', '', 'Crownmate'].join('\n'),
      });
      log('abo-beenden link mail=' + m.ok);
    });
    // Immer dieselbe Antwort nach derselben Zeit: ob die Adresse ein Abo hat, bleibt geheim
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
    if (rueckweg) return nurSpeichern(k, { art: 'kuendigung', weg: 'formular', eingabe });
    const art = eingabe.art;
    const grund = art === 'ausserordentlich' ? eingabe.grund : '';
    const pruefung = art === 'ausserordentlich' || !!eingabe.tag;
    const erklaerung = erklaerungText({ art, grund, name: eingabe.name, tag: eingabe.tag, eingang: t, wirksam: null, pruefung, weg: 'formular' });
    const r = await rpc(f, basis, dienst, 'abo_formular_eingang', {
      p_email: eingabe.email, p_name: eingabe.name || null, p_kuendigung_art: art, p_grund: grund || null, p_wunsch_zum: eingabe.tag, p_erklaerung: erklaerung,
    });
    if (!r.ok) { log('abo-beenden formular_eingang_fehlt'); return fehler(503, 'server'); }
    const z = Array.isArray(r.wert) ? r.wert[0] : null;
    if (!z || z.vorgang == null) { log('abo-beenden formular_eingang_leer'); return fehler(503, 'server'); }
    const uid = typeof z.user_id === 'string' && MUSTER.uuid.test(z.user_id) ? z.user_id.toLowerCase() : null;
    await gleichfoermig(takt, async () => {
      if (uid) {
        const konto = typeof z.email === 'string' && MUSTER.email.test(z.email) ? z.email : null;
        // Gespeichert ist die Erklaerung, Flo fuehrt sie von Hand aus (Bremse, oder Abo bei Stripe nicht lesbar).
        // 'fehlgeschlagen' gibt einen neuen Versuch frei (24-Stunden-Regel in abo_formular_eingang).
        const vonHand = async (stand, grund) => {
          log(`abo-beenden formular_handpruefung vorgang=${Number(z.vorgang)}`);
          if (grund) await bleibtOffen(k, Number(z.vorgang), grund, grund === 'formular_bremse' ? 'fremd' : 'konto');
          let mail = false;
          if (konto && z.mail_frei !== false) {
            const m = mailKuendigung({ erklaerung: ohneLinks(erklaerung), offen: true });
            mail = (await sendeMail(f, umgebung, { an: konto, betreff: m.betreff, text: m.text, idempotenz: `formular-${Number(z.vorgang)}` })).ok;
          } else if (stand === 'eingegangen') return;
          await rpc(f, basis, dienst, 'abo_kuendigung_abschliessen', { p_id: Number(z.vorgang), p_stand: stand, p_wirksam: null, p_mail: mail, p_erklaerung: null });
        };
        if (z.ausfuehren === false) return vonHand('eingegangen', 'formular_bremse');
        const a = await kuendige(k, { uid, email: konto, weg: 'formular', eingabe, vorgang: Number(z.vorgang), mailFrei: z.mail_frei !== false });
        log(`abo-beenden formular treffer status=${a.status}`);
        if (a.hand) return vonHand(a.stand || 'fehlgeschlagen', a.stand ? null : 'formular_handpruefung');
        // Auch ein Fehler vor Stripe gibt einen neuen Versuch frei
        if (a.status !== 200) await rpc(f, basis, dienst, 'abo_kuendigung_abschliessen', { p_id: Number(z.vorgang), p_stand: 'fehlgeschlagen', p_wirksam: null, p_mail: false, p_erklaerung: null });
      } else {
        log('abo-beenden formular ohne_vertrag');
        await melde(k, Number(z.vorgang), 'offen', 'Formular-Kündigung ohne passendes Konto.', 'fremd');
      }
    });
    return antwort(200, { art: 'kuendigung', eingang: new Date(t).toISOString(), erklaerung });
  }

  if (d.aktion === 'formular_zuruecknehmen') return rueckweg ? fehler(410, 'ruecknahme_ungueltig') : nimmZurueck(k, d.token);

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
    const a = rueckweg ? await nurSpeichern(k, { art: 'kuendigung', weg: 'link', uid, email, eingabe }) : await kuendige(k, { uid, email, weg: 'link', eingabe });
    // nur gespeichert (offen): der Link bleibt gueltig, ein neuer Versuch darf ausfuehren
    if (a.status === 200 && !a.offen) {
      const v = await rpc(f, basis, dienst, 'abo_link_verbrauchen', { p_hash: hash });
      if (!v.ok) log('abo-beenden link_nicht_verbraucht');
    }
    return a;
  }

  const jwt = bearer(autorisierung);
  if (!jwt) return fehler(401, 'anmeldung');
  const u = await angemeldet(f, basis, oeffentlich, jwt);
  if (!u.ok) return u.status === 401 ? fehler(401, 'anmeldung') : fehler(503, 'server');
  if (rueckweg) return nurSpeichern(k, { art: d.aktion === 'kuendigen' ? 'kuendigung' : 'widerruf', weg: 'angemeldet', uid: u.uid, email: u.email, eingabe });
  if (d.aktion === 'kuendigen') return kuendige(k, { uid: u.uid, email: u.email, weg: 'angemeldet', eingabe });
  return widerrufe(k, { uid: u.uid, email: u.email });
}
