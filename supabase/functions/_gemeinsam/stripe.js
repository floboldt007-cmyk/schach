// Stripe-Webhook fuer das Abo "Crownmate Trainer" (Welle B1): die ganze Logik als reines ES-Modul, damit sie in Node
// testbar ist (tests/server-abo.test.mjs). Die Edge Function supabase/functions/stripe-webhook/index.ts ist nur die
// Huelle: Anfrage lesen, verarbeite() aufrufen, Antwort schreiben. Gebraucht werden nur WebCrypto (crypto.subtle),
// TextEncoder und fetch; die gibt es in Deno und in Node ab Version 19. Keine Stripe-Bibliothek, kein Stripe-API-Schluessel:
// alles, was gebraucht wird, steht in den Ereignissen selbst.
//
// API:
//   TOLERANZ_S = 300        der Zeitstempel der Signatur darf hoechstens 5 Minuten von der Serverzeit abweichen
//   MAX_KOERPER = 524288    groessere Anfragen werden abgelehnt (ein Stripe-Ereignis hat wenige KB)
//   VORLAEUFIG_S = 86400    vorlaeufiger Stand nach einem bezahlten Kauf, bis das erste Abo-Ereignis den echten bringt
//   META_ABO_NUTZER         Metadaten-Schluessel der Kasse fuer die Nutzer-ID (nur er ordnet einen Kauf einem Konto zu)
//   TYPEN                   die verarbeiteten Ereignistypen (alles andere: 200 mit "ignoriert")
//   leseSignaturKopf(kopf) -> { t: Zahl | null, v1: [hex] }
//   hmacSha256Hex(geheimnis, text) -> Promise<hex>
//   gleichZeitkonstant(a, b) -> boolean   Vergleich ohne fruehen Abbruch (keine Zeit-Seitenkanaele)
//   pruefeSignatur(koerper, kopf, geheimnis, { jetzt, toleranz }) -> Promise<{ ok: true, t } | { ok: false, grund }>
//       grund: 'kein_geheimnis' | 'kein_kopf' | 'kein_zeitstempel' | 'keine_signatur' | 'signatur' | 'zeit'
//       Stripe signiert `${t}.${koerper}` mit HMAC-SHA256 und dem Webhook-Geheimnis (whsec_...) als Schluessel; der
//       Kopf Stripe-Signature lautet "t=<Sekunden>,v1=<hex>[,v1=<hex>][,v0=<hex>]". Gezaehlt wird nur v1.
//   auswerten(ereignis, erlaubt) -> { daten } | { ignoriert: grund }
//       daten sind genau die Parameter von public.abo_stripe_ereignis (supabase/abo-schema.sql):
//       { ereignis_id, typ, erstellt, kunde_id, abo_id, nutzer, status, gueltig_bis, plan }
//       erlaubt (Liste aus erlaubtePreise, leer oder weggelassen = keine Pruefung wie bisher): Abo-Ereignisse und
//       bezahlte Rechnungen zaehlen nur, wenn ihr Preis dazugehoert, sonst { ignoriert: 'fremdes_produkt' }.
//   erlaubtePreise(umgebung) -> [text]   Produktpruefung (Audit 09.11.2026, Befund M4): Ohne sie gaebe JEDES Abo im
//       selben Stripe-Konto Premium. ABO_STRIPE_PLAN = Lookup-Keys und/oder Preis-IDs mit Komma getrennt (z. B.
//       "trainer-monat"), dazu ABO_STRIPE_PREIS (Preis-ID price_..., derselbe Wert wie fuer die Kasse). Keine echten IDs
//       im Code: Die Werte stehen nur in den Supabase-Secrets. Sind beide leer, schaltet verarbeite() nichts frei (500, siehe
//       unten); auswerten() ohne Liste prueft nicht (nur fuer Tests).
//   preiseVonAbo(abo), preiseVonRechnung(rechnung) -> [{ id, schluessel }]   Preise eines Abos bzw. der Rechnungszeilen
//   verarbeite({ methode, koerper, signatur, zuGross }, umgebung, { fetch, jetzt }) -> Promise<{ status, kopf, koerper }>
//       zuGross: die Huelle hat beim Lesen nach MAX_KOERPER Bytes abgebrochen (leseKoerper, Codex-Pruefung 29.11.2026
//       Befund 4: vorher wurde der ganze Koerper gepuffert, bevor die Groesse zaehlte) -> 413.
//       Ohne freigegebene Preise (ABO_STRIPE_PLAN und ABO_STRIPE_PREIS leer) schaltet der Webhook nichts frei: 500,
//       Stripe wiederholt, bis Flo sie gesetzt hat (Codex-Pruefung 29.11.2026 Befund 5: vorher galt dann jedes Abo).
//       umgebung: { STRIPE_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ABO_STRIPE_PLAN und/oder ABO_STRIPE_PREIS,
//                   ABO_STRIPE_RK (nur fuer Rueckbuchungen: laedt die Charge nach, Recht "Charges: Lesen") }
//       405 kein POST, 413 zu gross, 400 Signatur oder JSON falsch (Stripe zeigt den Fehler im Dashboard),
//       200 verbucht oder bewusst ignoriert, 500 Konfiguration fehlt oder Datenbank nicht erreichbar (Stripe
//       wiederholt die Zustellung bis zu 3 Tage). Die Antwort enthaelt nie Geheimnisse oder personenbezogene Daten.

export const TOLERANZ_S = 300;
export const MAX_KOERPER = 512 * 1024;
export const VORLAEUFIG_S = 24 * 60 * 60;
// Metadaten-Schluessel der Kasse (abo-kasse.js) fuer die Nutzer-ID; Metadaten setzt nur Flos Server, nie der Kaeufer
export const META_ABO_NUTZER = 'crownmate_abo_nutzer';
export const TYPEN = Object.freeze([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
]);

const MUSTER = Object.freeze({
  evt: /^evt_[A-Za-z0-9]{1,200}$/,
  cus: /^cus_[A-Za-z0-9]{1,200}$/,
  sub: /^sub_[A-Za-z0-9]{1,200}$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  hex64: /^[0-9a-f]{64}$/,
});

// ---------------------------------------------------------------------------
// Signatur
// ---------------------------------------------------------------------------
export function leseSignaturKopf(kopf) {
  const aus = { t: null, v1: [] };
  if (typeof kopf !== 'string') return aus;
  for (const teil of kopf.split(',')) {
    const i = teil.indexOf('=');
    if (i < 1) continue;
    const k = teil.slice(0, i).trim();
    const v = teil.slice(i + 1).trim();
    if (k === 't' && /^\d{1,12}$/.test(v)) aus.t = Number(v);
    else if (k === 'v1' && MUSTER.hex64.test(v.toLowerCase())) aus.v1.push(v.toLowerCase());
  }
  return aus;
}

export async function hmacSha256Hex(geheimnis, text) {
  const kodierer = new TextEncoder();
  const schluessel = await crypto.subtle.importKey('raw', kodierer.encode(String(geheimnis)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', schluessel, kodierer.encode(String(text)));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function gleichZeitkonstant(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let unterschied = 0;
  for (let i = 0; i < a.length; i++) unterschied |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return unterschied === 0;
}

export async function pruefeSignatur(koerper, kopf, geheimnis, { jetzt, toleranz = TOLERANZ_S } = {}) {
  if (!geheimnis) return { ok: false, grund: 'kein_geheimnis' };
  if (!kopf || typeof kopf !== 'string') return { ok: false, grund: 'kein_kopf' };
  const { t, v1 } = leseSignaturKopf(kopf);
  if (t == null) return { ok: false, grund: 'kein_zeitstempel' };
  if (!v1.length) return { ok: false, grund: 'keine_signatur' };
  const soll = await hmacSha256Hex(geheimnis, `${t}.${koerper}`);
  if (!v1.some((s) => gleichZeitkonstant(s, soll))) return { ok: false, grund: 'signatur' };
  const nun = Number.isFinite(jetzt) ? jetzt : Math.floor(Date.now() / 1000);
  if (Math.abs(nun - t) > toleranz) return { ok: false, grund: 'zeit' };
  return { ok: true, t };
}

// ---------------------------------------------------------------------------
// Ereignis auswerten
// ---------------------------------------------------------------------------
// Stripe liefert Verweise als ID-Text oder (erweitert) als Objekt mit id
const idVon = (x) => (typeof x === 'string' ? x : (x && typeof x === 'object' && typeof x.id === 'string' ? x.id : null));
const MUSTER_RECHNUNG = /^in_[A-Za-z0-9]{1,200}$/;
// Stripe-Zeit (Unix-Sekunden) als Zeitstempel fuer Postgres. Ein Zeitpunkt, kein Kalendertag: toISOString ist hier richtig.
const zeitstempel = (s) => (Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : null);
const groesste = (liste) => {
  const z = (Array.isArray(liste) ? liste : []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return z.length ? Math.max(...z) : null;
};

// Ende der bezahlten Periode eines Abos. Seit der Stripe-API-Version 2025-03-31 steht current_period_end an den
// Positionen (items.data[]) statt am Abo; beide Formen werden gelesen.
function periodenEnde(abo) {
  if (Number.isFinite(abo.current_period_end)) return abo.current_period_end;
  return groesste((abo.items && Array.isArray(abo.items.data) ? abo.items.data : []).map((i) => i && i.current_period_end));
}

// Kurzer Plan-Name fuer Flos Uebersicht: lookup_key des Preises, sonst das Intervall ("monat", "jahr", "3-monat")
const INTERVALLE = Object.freeze({ day: 'tag', week: 'woche', month: 'monat', year: 'jahr' });
export function planVon(abo) {
  const preis = (abo && abo.items && Array.isArray(abo.items.data) && abo.items.data[0] && abo.items.data[0].price)
    || (abo && abo.plan) || null;
  if (!preis || typeof preis !== 'object') return null;
  if (typeof preis.lookup_key === 'string' && preis.lookup_key.trim()) return preis.lookup_key.trim().slice(0, 60);
  const intervall = (preis.recurring && preis.recurring.interval) || preis.interval;
  const anzahl = Number((preis.recurring && preis.recurring.interval_count) || preis.interval_count || 1);
  const name = INTERVALLE[intervall];
  if (!name) return null;
  return anzahl > 1 ? `${anzahl}-${name}` : name;
}

// ---------------------------------------------------------------------------
// Produktpruefung: nur der Trainer gibt Premium
// ---------------------------------------------------------------------------
const KENNUNG = /^[A-Za-z0-9_.:-]{1,200}$/;
export function erlaubtePreise(umgebung = {}) {
  const roh = [umgebung && umgebung.ABO_STRIPE_PLAN, umgebung && umgebung.ABO_STRIPE_PREIS]
    .map((x) => (typeof x === 'string' ? x : '')).join(',');
  return [...new Set(roh.split(/[\s,;]+/).map((x) => x.trim()).filter((x) => KENNUNG.test(x)))];
}
// Ein Preis als { id, schluessel }: Stripe liefert ihn als Objekt (id, lookup_key) oder nur als ID-Text
function preisAus(x) {
  if (typeof x === 'string') return x ? { id: x, schluessel: null } : null;
  if (!x || typeof x !== 'object') return null;
  const id = typeof x.id === 'string' && x.id ? x.id : null;
  const schluessel = typeof x.lookup_key === 'string' && x.lookup_key.trim() ? x.lookup_key.trim() : null;
  return id || schluessel ? { id, schluessel } : null;
}
export function preiseVonAbo(abo) {
  const pos = abo && abo.items && Array.isArray(abo.items.data) ? abo.items.data : [];
  return [...pos.map((i) => i && (preisAus(i.price) || preisAus(i.plan))), preisAus(abo && abo.plan)].filter(Boolean);
}
// Rechnungszeilen: aeltere API price/plan an der Zeile, neuere pricing.price_details.price (nur die ID, ohne Lookup-Key)
export function preiseVonRechnung(r) {
  const zeilen = r && r.lines && Array.isArray(r.lines.data) ? r.lines.data : [];
  return zeilen.map((z) => z && (preisAus(z.price) || preisAus(z.plan)
    || preisAus(z.pricing && z.pricing.price_details && z.pricing.price_details.price))).filter(Boolean);
}
// Ohne Liste keine Pruefung. Mit Liste muss mindestens ein Preis sicher dazugehoeren: Was sich nicht bestimmen laesst,
// zaehlt als fremd (eine Rechnung ohne erkennbaren Preis verlaengert dann nicht; das Abo-Ereignis derselben
// Verlaengerung bringt den Stand trotzdem).
function produktPasst(preise, erlaubt) {
  if (!Array.isArray(erlaubt) || !erlaubt.length) return true;
  return preise.some((p) => (p.id && erlaubt.includes(p.id)) || (p.schluessel && erlaubt.includes(p.schluessel)));
}

// Abo einer Rechnung: aeltere API-Versionen invoice.subscription, neuere invoice.parent.subscription_details.subscription,
// notfalls die erste Rechnungszeile mit Abo
function aboDerRechnung(r) {
  const zeilen = r.lines && Array.isArray(r.lines.data) ? r.lines.data : [];
  const ausZeile = zeilen.map((z) => z && (idVon(z.subscription)
    || idVon(z.parent && z.parent.subscription_item_details && z.parent.subscription_item_details.subscription))).find(Boolean);
  return idVon(r.subscription)
    || idVon(r.parent && r.parent.subscription_details && r.parent.subscription_details.subscription)
    || ausZeile || null;
}

// Erstattungen und Rueckbuchungen verweisen auf eine Charge. Im echten Webhook kommt sie NICHT erweitert (Kaltreview
// #334, 29.11.2026): charge.refunded traegt customer, aber keine Abo-ID (invoice nur als ID, ab API 2025-03-31 gar
// nicht), und ein Dispute nennt die Charge nur als ID. Deshalb: Die Abo-ID ist bei charge.* freiwillig, zugeordnet
// wird ueber kunde_id (abo_stripe_ereignis). Steht doch eine Abo-ID da (erweitert oder unsere Metadaten), schuetzt sie
// in abo_wende_an davor, dass die Erstattung eines ANDEREN Abos Premium nimmt ('fremdes_abo'). Die Charge eines
// Disputes laedt verarbeite() vorher nach (ladeDisputeCharge). Einmalkaeufe der Werkstatt legen keinen Stripe-Kunden
// an (Gast-Checkout), ihre Erstattung hat also keinen customer und wird hier als 'kein_kunde' ignoriert.
function zahlungsBezug(o) {
  const charge = o.object === 'charge' ? o : (o.charge && typeof o.charge === 'object' ? o.charge : o);
  const rechnung = charge.invoice && typeof charge.invoice === 'object' ? charge.invoice : null;
  const kunde = idVon(charge.customer) || idVon(o.customer) || (rechnung && idVon(rechnung.customer));
  const abo = idVon(charge.subscription) || idVon(o.subscription) || (rechnung && aboDerRechnung(rechnung))
    || idVon(charge.metadata && charge.metadata.subscription_id)
    || idVon(o.metadata && o.metadata.subscription_id);
  return { kunde, abo };
}

export function auswerten(e, erlaubt = null) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { ignoriert: 'form' };
  if (!TYPEN.includes(e.type)) return { ignoriert: 'typ' };
  if (typeof e.id !== 'string' || !MUSTER.evt.test(e.id)) return { ignoriert: 'form' };
  const erstellt = zeitstempel(e.created);
  const o = e.data && e.data.object;
  if (!erstellt || !o || typeof o !== 'object') return { ignoriert: 'form' };
  const zahlung = e.type.startsWith('charge.') ? zahlungsBezug(o) : null;
  const kunde = zahlung ? zahlung.kunde : idVon(o.customer);
  if (!kunde || !MUSTER.cus.test(kunde)) return { ignoriert: 'kein_kunde' };

  let abo = null;
  let nutzer = null;
  let status = null;
  let bis = null;
  let plan = null;
  if (e.type === 'charge.refunded') {
    if (o.refunded !== true && !(Number.isFinite(o.amount) && o.amount > 0 && o.amount_refunded >= o.amount))
      return { ignoriert: 'teil_erstattung' };
    abo = zahlung.abo;
    // Codex #334 Befund 2: nie nur ueber den Kunden. Ohne Abo-ID (verarbeite() laedt sie ueber die Rechnung nach) haengt
    // eine Erstattung womoeglich an einem ALTEN Abo und naehme dem neuen Premium.
    if (!abo) return { ignoriert: 'kein_abo' };
    status = 'abgelaufen';
    bis = erstellt;
  } else if (e.type === 'charge.dispute.created') {
    abo = zahlung.abo;
    if (!abo) return { ignoriert: 'kein_abo' };
    status = 'strittig';
    bis = erstellt;
  } else if (e.type === 'charge.dispute.closed') {
    abo = zahlung.abo;
    if (!abo) return { ignoriert: 'kein_abo' };
    if (o.status === 'won') status = 'wiederherstellen';
    else if (o.status === 'lost') status = 'abgelaufen';
    else return { ignoriert: 'streit_offen' };
    bis = erstellt;
  } else if (e.type === 'checkout.session.completed') {
    if (o.mode !== 'subscription') return { ignoriert: 'kein_abo' };
    abo = idVon(o.subscription);
    // Die Nutzer-ID steht NUR in den Metadaten, die die Edge Function abo-kasse aus der Anmeldung setzt
    // (_gemeinsam/abo-kasse.js). client_reference_id zaehlt nicht: An einen oeffentlichen Zahlungslink haengt jeder
    // jede ID (Code-Check 05.11.2026, Fund 1: so liess sich das Abo eines anderen Kontos umhaengen).
    const meta = o.metadata && typeof o.metadata === 'object' && !Array.isArray(o.metadata) ? o.metadata[META_ABO_NUTZER] : null;
    nutzer = typeof meta === 'string' && MUSTER.uuid.test(meta) ? meta.toLowerCase() : null;
    // Bezahlt (Karte): sofort Premium, vorlaeufig fuer einen Tag. Noch nicht bezahlt (z. B. Lastschrift): erst die
    // bezahlte Rechnung (invoice.paid) schaltet frei.
    const bezahlt = o.payment_status === 'paid' || o.payment_status === 'no_payment_required';
    status = bezahlt ? 'aktiv' : 'abgelaufen';
    bis = zeitstempel(e.created + (bezahlt ? VORLAEUFIG_S : 0));
  } else if (e.type === 'invoice.paid') {
    abo = aboDerRechnung(o);
    if (!abo) return { ignoriert: 'kein_abo' };
    if (!produktPasst(preiseVonRechnung(o), erlaubt)) return { ignoriert: 'fremdes_produkt' };
    // Die Zeilen tragen die bezahlte Leistungszeit (invoice.period_end waere die vorige Periode)
    const zeilen = o.lines && Array.isArray(o.lines.data) ? o.lines.data : [];
    const ende = groesste(zeilen.map((z) => z && z.period && z.period.end));
    if (!ende) return { ignoriert: 'keine_periode' };
    status = 'aktiv';
    bis = zeitstempel(ende);
  } else {
    abo = idVon(o.id);
    // Ein anderes Abo im selben Stripe-Konto gibt nie Premium (und nimmt auch keins weg)
    if (!produktPasst(preiseVonAbo(o), erlaubt)) return { ignoriert: 'fremdes_produkt' };
    plan = planVon(o);
    if (e.type === 'customer.subscription.deleted') {
      status = 'abgelaufen';
      bis = zeitstempel(groesste([o.ended_at]) || groesste([o.canceled_at]) || e.created);
    } else if (o.status === 'active' || o.status === 'trialing') {
      const kuendigung = o.cancel_at_period_end === true || (Number.isFinite(o.cancel_at) && o.cancel_at > 0);
      if (kuendigung) {
        status = 'gekuendigt';
        bis = zeitstempel(Number.isFinite(o.cancel_at) && o.cancel_at > 0 ? o.cancel_at : periodenEnde(o));
      } else {
        status = 'aktiv';
        bis = zeitstempel(periodenEnde(o));
      }
    } else {
      // past_due, unpaid, incomplete, incomplete_expired, canceled, paused: ohne Zahlung kein Premium. Kommt die
      // Zahlung doch noch, bringen invoice.paid und das naechste Abo-Ereignis es sofort zurueck.
      status = 'abgelaufen';
      bis = erstellt;
    }
  }
  if (abo != null && !MUSTER.sub.test(abo)) return { ignoriert: 'form' };
  if (!bis) return { ignoriert: 'keine_periode' };
  return {
    daten: { ereignis_id: e.id, typ: e.type, erstellt, kunde_id: kunde, abo_id: abo, nutzer, status, gueltig_bis: bis, plan,
      bezug: bezugVon(e, o) },
  };
}

// Codex #351: Bezug der Zahlung fuer abo_stripe_buchen. rechnung_id: die bezahlte bzw. erstattete Rechnung
// (Periodenentzug nach Rechnung und Leistungszeitraum), periode_ende: Ende ihres Leistungszeitraums (bei Erstattungen
// laedt verarbeite() die Rechnung nach), streit_id: die Dispute-ID (Zustand je Streit statt Zaehler). Seit #354: bezahlt_am (wann die
// Rechnung wirklich bezahlt wurde) und streit_beginn (Zuordnung zu einem Streit von vor der Migration).
const MUSTER_STREIT = /^(dp|du)_[A-Za-z0-9]{1,200}$/;
function bezugVon(e, o) {
  const b = {};
  if (e.type === 'invoice.paid') {
    if (typeof o.id === 'string' && MUSTER_RECHNUNG.test(o.id)) b.rechnung_id = o.id;
    const bezahlt = o.status_transitions && Number(o.status_transitions.paid_at);
    if (bezahlt > 0) b.bezahlt_am = zeitstempel(bezahlt);
  } else if (e.type.startsWith('charge.')) {
    if (e.type.startsWith('charge.dispute.') && typeof o.id === 'string' && MUSTER_STREIT.test(o.id)) {
      b.streit_id = o.id;
      if (Number(o.created) > 0) b.streit_beginn = zeitstempel(Number(o.created));
    }
    const charge = o.object === 'charge' ? o : (o.charge && typeof o.charge === 'object' ? o.charge : null);
    const r = charge ? idVon(charge.invoice) : null;
    if (r && MUSTER_RECHNUNG.test(r)) b.rechnung_id = r;
    const ende = charge && charge.invoice && typeof charge.invoice === 'object' ? periodeDerRechnung(charge.invoice) : null;
    if (ende) b.periode_ende = zeitstempel(ende);
  }
  return Object.keys(b).length ? b : null;
}
// Ende des Leistungszeitraums einer Rechnung (wie gueltig_bis bei invoice.paid: die Zeilen tragen ihn)
function periodeDerRechnung(r) {
  const zeilen = r && r.lines && Array.isArray(r.lines.data) ? r.lines.data : [];
  return groesste(zeilen.map((z) => z && z.period && z.period.end));
}

// Ein Dispute nennt seine Charge nur als ID. Mit dem eingeschraenkten Schluessel der Kasse (Recht "Charges: Lesen")
// wird sie nachgeladen und ins Ereignis gesetzt; erst dann kennt auswerten() den Kunden.
// -> { ereignis } | { antwort } (Fehler: Stripe wiederholt die Zustellung)
export const MUSTER_CHARGE = /^(ch|py)_[A-Za-z0-9]{1,200}$/;
export async function ladeDisputeCharge(ereignis, rk, f) {
  const o = ereignis && ereignis.data && ereignis.data.object;
  if (!ereignis || typeof ereignis.type !== 'string' || !ereignis.type.startsWith('charge.dispute.')
    || !o || typeof o.charge !== 'string') return { ereignis };
  if (!MUSTER_CHARGE.test(o.charge)) return { ereignis };
  if (!/^rk_(test|live)_[A-Za-z0-9]{1,300}$/.test(String(rk || '').trim()))
    return { antwort: antwort(500, { fehler: 'Konfiguration unvollstaendig', grund: 'stripe_schluessel' }) };
  let r = null;
  try {
    r = await f('https://api.stripe.com/v1/charges/' + o.charge, { method: 'GET', headers: { Authorization: 'Bearer ' + String(rk).trim() } });
  } catch (fehler) {
    return { antwort: antwort(502, { fehler: 'Stripe nicht erreichbar' }) };
  }
  if (!r || !r.ok) return { antwort: antwort(502, { fehler: 'Stripe-Fehler', status: r ? r.status : null }) };
  let c = null;
  try { c = await r.json(); } catch (fehler) { /* unten */ }
  if (!c || typeof c !== 'object' || c.id !== o.charge) return { antwort: antwort(502, { fehler: 'Stripe-Antwort unklar' }) };
  return { ereignis: { ...ereignis, data: { ...ereignis.data, object: { ...o, charge: c } } } };
}

// Abo einer Zahlung (Codex #334 Befunde 2 und 3). Die Charge im Webhook und in der Charge-Liste nennt ihr Abo nicht:
// aeltere API-Versionen tragen charge.invoice (ID), ab 2025-03-31 (basil) nur noch payment_intent, die Rechnung dazu
// liefert /v1/invoice_payments. Die Rechnung nennt dann das Abo (aboDerRechnung). Braucht beim eingeschraenkten
// Schluessel die Rechte "Invoices: Lesen" (Rechnungen und Rechnungszahlungen).
// -> { abo: 'sub_...' } | { abo: null } (sicher keine Abo-Zahlung) | { fehler: status|'netz' } (nicht entscheidbar)
const MUSTER_PI = /^pi_[A-Za-z0-9]{1,200}$/;
export async function aboDerZahlung(charge, rk, f) {
  if (!charge || typeof charge !== 'object') return { abo: null };
  const direkt = zahlungsBezug(charge).abo;
  if (direkt) return { abo: direkt };
  const z = await rechnungDerZahlung(charge, rk, f);
  if (z.fehler) return { fehler: z.fehler };
  return { abo: z.abo };
}

// Rechnung einer Zahlung (Codex #351, Periodenentzug): { abo, rechnung_id, periode_ende (Unix-Sekunden) } |
// { abo: null } (keine Abo-Rechnung) | { fehler }. charge.invoice (alte API) oder payment_intent -> invoice_payments.
export async function rechnungDerZahlung(charge, rk, f) {
  if (!charge || typeof charge !== 'object') return { abo: null };
  const schluessel = String(rk || '').trim();
  if (!/^rk_(test|live)_[A-Za-z0-9]{1,300}$/.test(schluessel)) return { fehler: 'stripe_schluessel' };
  const hole = async (pfad) => {
    let r = null;
    try { r = await f('https://api.stripe.com/v1/' + pfad, { method: 'GET', headers: { Authorization: 'Bearer ' + schluessel } }); } catch (e) { return { fehler: 'netz' }; }
    if (!r || !r.ok) return { fehler: r ? r.status : 'netz' };
    try { return { daten: await r.json() }; } catch (e) { return { fehler: 'antwort' }; }
  };
  const ergebnis = (rechnung) => {
    const abo = aboDerRechnung(rechnung);
    return { abo: abo && MUSTER.sub.test(abo) ? abo : null, rechnung_id: rechnung.id, periode_ende: periodeDerRechnung(rechnung) };
  };
  if (charge.invoice && typeof charge.invoice === 'object' && MUSTER_RECHNUNG.test(String(charge.invoice.id || ''))
    && periodeDerRechnung(charge.invoice)) return ergebnis(charge.invoice);
  let rechnungId = idVon(charge.invoice);
  if (!rechnungId) {
    const pi = idVon(charge.payment_intent);
    if (!pi || !MUSTER_PI.test(pi)) return { abo: null };
    const z = await hole(`invoice_payments?payment%5Btype%5D=payment_intent&payment%5Bpayment_intent%5D=${pi}&limit=1`);
    if (z.fehler) return { fehler: z.fehler };
    const eintrag = z.daten && Array.isArray(z.daten.data) ? z.daten.data[0] : null;
    if (!eintrag) return { abo: null };
    if (eintrag.invoice && typeof eintrag.invoice === 'object' && MUSTER_RECHNUNG.test(String(eintrag.invoice.id || ''))
      && aboDerRechnung(eintrag.invoice) && periodeDerRechnung(eintrag.invoice)) return ergebnis(eintrag.invoice);
    rechnungId = idVon(eintrag.invoice);
  }
  if (!rechnungId || !MUSTER_RECHNUNG.test(rechnungId)) return { abo: null };
  const r = await hole('invoices/' + rechnungId);
  if (r.fehler) return { fehler: r.fehler };
  if (!r.daten || r.daten.id !== rechnungId) return { fehler: 'antwort' };
  return ergebnis(r.daten);
}

// Charge eines charge.*-Ereignisses (bei Disputes nach ladeDisputeCharge das geladene Objekt)
function chargeAus(ereignis) {
  const o = ereignis && ereignis.data && ereignis.data.object;
  if (!o || typeof o !== 'object') return null;
  return o.object === 'charge' ? o : (o.charge && typeof o.charge === 'object' ? o.charge : null);
}

// ---------------------------------------------------------------------------
// Anfrage verarbeiten
// ---------------------------------------------------------------------------
function antwort(status, daten) {
  return { status, kopf: { 'Content-Type': 'application/json; charset=utf-8' }, koerper: JSON.stringify(daten) };
}

// Kopf fuer PostgREST mit dem Service-Schluessel. Ein alter service_role-Schluessel ist ein JWT und darf zusaetzlich als
// Bearer stehen; ein neuer Secret Key (sb_secret_...) gehoert nur in apikey.
export function dienstKopf(schluessel) {
  const kopf = { apikey: schluessel, 'Content-Type': 'application/json' };
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(String(schluessel))) kopf.Authorization = `Bearer ${schluessel}`;
  return kopf;
}

export async function verarbeite({ methode, koerper, signatur, zuGross = false } = {}, umgebung = {}, { fetch: holen, jetzt } = {}) {
  if (methode !== 'POST') return antwort(405, { fehler: 'Nur POST' });
  if (zuGross === true) return antwort(413, { fehler: 'Anfrage zu gross' });
  const geheimnis = umgebung.STRIPE_WEBHOOK_SECRET;
  const basis = String(umgebung.SUPABASE_URL || '').replace(/\/+$/, '');
  const schluessel = umgebung.SUPABASE_SERVICE_ROLE_KEY;
  if (!geheimnis || !basis || !schluessel) return antwort(500, { fehler: 'Konfiguration unvollstaendig' });
  const erlaubt = erlaubtePreise(umgebung);
  if (!erlaubt.length) return antwort(500, { fehler: 'Konfiguration unvollstaendig', grund: 'preis' });
  if (typeof koerper !== 'string' || !koerper) return antwort(400, { fehler: 'Kein Inhalt' });
  if (koerper.length > MAX_KOERPER) return antwort(413, { fehler: 'Anfrage zu gross' });
  const sig = await pruefeSignatur(koerper, signatur, geheimnis, { jetzt });
  if (!sig.ok) return antwort(400, { fehler: 'Signatur ungueltig', grund: sig.grund });
  let ereignis = null;
  try { ereignis = JSON.parse(koerper); } catch (f) { return antwort(400, { fehler: 'Kein JSON' }); }
  const f = holen || globalThis.fetch;
  const geladen = TYPEN.includes(ereignis && ereignis.type) ? await ladeDisputeCharge(ereignis, umgebung.ABO_STRIPE_RK, f) : { ereignis };
  if (geladen.antwort) return geladen.antwort;
  let a = auswerten(geladen.ereignis, erlaubt);
  // Codex #334 Befund 2: Erstattung/Streit ohne Abo-ID -> Abo ueber die Rechnung der Zahlung nachladen
  const charge = a.ignoriert === 'kein_abo' && String(geladen.ereignis.type).startsWith('charge.') ? chargeAus(geladen.ereignis) : null;
  if (charge) {
    const z = await aboDerZahlung(charge, umgebung.ABO_STRIPE_RK, f);
    if (z.fehler === 'stripe_schluessel') return antwort(500, { fehler: 'Konfiguration unvollstaendig', grund: 'stripe_schluessel' });
    if (z.fehler) return antwort(502, { fehler: 'Stripe-Fehler', status: typeof z.fehler === 'number' ? z.fehler : null });
    if (z.abo) {
      charge.subscription = z.abo;
      a = auswerten(geladen.ereignis, erlaubt);
    }
  }
  if (!a.daten) return antwort(200, { ok: true, ignoriert: a.ignoriert });
  // Codex #351 Periodenentzug: Geld zurueck (Vollerstattung, verlorener Streit) -> Rechnung und Leistungszeitraum der
  // Zahlung nachladen. Laesst sich keine Rechnung finden, bleibt der Bezug leer (die Datenbank nimmt dann Premium).
  const zurueck = a.daten.typ === 'charge.refunded' || (a.daten.typ === 'charge.dispute.closed' && a.daten.status === 'abgelaufen');
  if (zurueck && !(a.daten.bezug && a.daten.bezug.periode_ende)) {
    const ch = chargeAus(geladen.ereignis);
    if (ch) {
      const z = await rechnungDerZahlung(ch, umgebung.ABO_STRIPE_RK, f);
      if (z.fehler === 'stripe_schluessel') return antwort(500, { fehler: 'Konfiguration unvollstaendig', grund: 'stripe_schluessel' });
      if (z.fehler) return antwort(502, { fehler: 'Stripe-Fehler', status: typeof z.fehler === 'number' ? z.fehler : null });
      if (z.rechnung_id && (!z.abo || z.abo === a.daten.abo_id)) {
        a.daten.bezug = { ...(a.daten.bezug || {}), rechnung_id: z.rechnung_id };
        if (z.periode_ende) a.daten.bezug.periode_ende = zeitstempel(z.periode_ende);
      }
    }
  }
  let r = null;
  try {
    r = await f(`${basis}/rest/v1/rpc/abo_stripe_buchen`, {
      method: 'POST', headers: dienstKopf(schluessel), body: JSON.stringify(a.daten),
    });
  } catch (fehler) {
    return antwort(500, { fehler: 'Datenbank nicht erreichbar' });
  }
  if (!r || !r.ok) return antwort(500, { fehler: 'Datenbank-Fehler', status: r ? r.status : null });
  let ergebnis = null;
  try { ergebnis = await r.json(); } catch (fehler) { /* leere Antwort */ }
  return antwort(200, { ok: true, ergebnis });
}
