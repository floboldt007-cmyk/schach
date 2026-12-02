// Codex-Pruefung von #351 (02.12.2026, Kopf d839823a, Bericht im Vault: "Codex-Pruefung Abo 351"): je Punkt ein Test,
// der den Ausloeser nachstellt. Erst rot gegen d839823a, dann gruen nach dem Fix (T-063, Zweig so/R35-abo-codex-runde2).
// Die Datenbank-Punkte (4 Bestand, 6 Streit je ID, Periodenentzug, Drossel, Rueckweg) stehen in
// tests/server-abo-sql.test.mjs (PGlite). Laeuft ohne Netz, ohne Deno:
//   node tests/server-abo-codex351.test.mjs
import { verarbeite as kasse } from '../supabase/functions/_gemeinsam/abo-kasse.js';
import { verarbeite as webhook } from '../supabase/functions/_gemeinsam/stripe.js';
import { verarbeite as beenden, TAG_MS } from '../supabase/functions/_gemeinsam/abo-beenden.js';
import { RESEND_API } from '../supabase/functions/_gemeinsam/mail.js';
import { createHmac } from 'node:crypto';

let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info) : ''));
}
const BASIS = 'https://probe.supabase.example';
const RK = ['rk', 'test', 'ProbeCodex3510001'].join('_');
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJwcm9iZSJ9', 'probe-signatur-nicht-echt'].join('.');
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const MAIL = 'probe.kunde@example.invalid';
const antwortVon = (status, daten) => ({ ok: status >= 200 && status < 300, status, async json() { if (daten === undefined) throw new SyntaxError('Unexpected end of JSON input'); return daten; } });
const json = (e) => { try { return JSON.parse(e.koerper); } catch (x) { return null; } };
const T0 = Date.UTC(2026, 11, 2, 12);

// ---------------------------------------------------------------------------
// Punkt 1: Neukauf, obwohl der alte Vertrag bei Stripe weiterlaeuft (past_due, lokal abgelaufen, Kasse abgelaufen).
// Zugleich der Ersatz fuer den entschaerften Doppelabo-Test in abo-rls-test.sql (12c): geprueft wird, dass keine
// zweite Bezahlseite entsteht, also keine Zweitbelastung moeglich ist.
// ---------------------------------------------------------------------------
{
  const UMG = { SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe', SUPABASE_ANON_KEY: 'anon', ABO_STRIPE_RK: RK,
    ABO_STRIPE_PREIS: 'price_Trainer1', ABO_RUECKKEHR: 'https://crownmate.example/' };
  const netz = (abosLaufen) => {
    const aufrufe = [];
    const f = async (url, opt = {}) => {
      aufrufe.push({ url, ...opt });
      if (url === `${BASIS}/auth/v1/user`) return antwortVon(200, { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' });
      if (url === `${BASIS}/rest/v1/rpc/verkauf_freigegeben`) return antwortVon(200, true);
      if (url.startsWith(`${BASIS}/rest/v1/produkte?`)) return antwortVon(200, [{ aktiv: true, kauf_link: 'https://buy.stripe.com/test_x' }]);
      if (url === `${BASIS}/rest/v1/rpc/ist_premium_von`) return antwortVon(200, false);
      // lokal: Abo im Zahlungsrueckstand steht als 'abgelaufen' da, das erste Abo-Ereignis ist laengst verbucht
      if (url.startsWith(`${BASIS}/rest/v1/abos?`)) return antwortVon(200, [{ kunde_id: 'cus_Alt7', abo_id: 'sub_Alt7', stand_zeit: '2026-11-20T10:00:00Z', status: 'abgelaufen' }]);
      // die offene Bezahlseite ist abgelaufen
      if (url === `${BASIS}/rest/v1/rpc/abo_kasse_offen`) return antwortVon(200, []);
      if (url === `${BASIS}/rest/v1/rpc/abo_kasse_merken`) return antwortVon(200, JSON.parse(opt.body).p_url);
      if (url.startsWith('https://api.stripe.com/v1/subscriptions?')) return abosLaufen(url);
      if (url === 'https://api.stripe.com/v1/checkout/sessions') return antwortVon(200, { id: 'cs_test_Neu7', url: 'https://checkout.stripe.com/c/pay/cs_test_Neu7' });
      return antwortVon(404, {});
    };
    return { f, aufrufe, kassen: () => aufrufe.filter((a) => a.url === 'https://api.stripe.com/v1/checkout/sessions') };
  };
  const lauf = (n) => kasse({ methode: 'POST', koerper: '{}', autorisierung: `Bearer ${JWT}` }, UMG, { fetch: n.f, jetzt: T0 });
  for (const status of ['past_due', 'active', 'unpaid', 'incomplete']) {
    const n = netz(() => antwortVon(200, { data: [{ id: 'sub_Alt7', customer: 'cus_Alt7', status }], has_more: false }));
    const e = await lauf(n);
    pruefe(`Punkt 1: Vertrag bei Stripe ${status}, lokal abgelaufen, Kasse abgelaufen -> 409, KEINE neue Bezahlseite (keine Zweitbelastung)`,
      e.status === 409 && n.kassen().length === 0, { s: e.status, k: json(e), kassen: n.kassen().length });
  }
  {
    // Der laufende Vertrag steht erst auf Seite 2 der Abo-Liste des Kunden
    const n = netz((url) => (url.includes('starting_after=sub_Seite1')
      ? antwortVon(200, { data: [{ id: 'sub_Alt7', customer: 'cus_Alt7', status: 'past_due' }], has_more: false })
      : antwortVon(200, { data: [{ id: 'sub_Seite1', customer: 'cus_Alt7', status: 'canceled' }], has_more: true })));
    const e = await lauf(n);
    pruefe('Punkt 1: laufender Vertrag auf Seite 2 der Stripe-Liste wird gefunden (vollstaendig paginiert) -> 409',
      e.status === 409 && n.kassen().length === 0, { s: e.status, kassen: n.kassen().length });
  }
  {
    const n = netz(() => antwortVon(503, {}));
    const e = await lauf(n);
    pruefe('Punkt 1: Vertragsbestand bei Stripe nicht pruefbar -> 503, keine Bezahlseite (lieber kein Kauf als ein Doppelabo)',
      e.status === 503 && n.kassen().length === 0, { s: e.status, kassen: n.kassen().length });
  }
  {
    const n = netz(() => antwortVon(200, { data: [{ id: 'sub_Alt7', customer: 'cus_Alt7', status: 'canceled' }, { id: 'sub_Alt6', customer: 'cus_Alt7', status: 'incomplete_expired' }], has_more: false }));
    const e = await lauf(n);
    pruefe('Punkt 1: alle alten Vertraege beendet (canceled, incomplete_expired) -> Neukauf geht (200, eine Bezahlseite)',
      e.status === 200 && n.kassen().length === 1, { s: e.status, k: json(e) });
  }
}

// ---------------------------------------------------------------------------
// Webhook: Bezug je Zahlung (Rechnung, Leistungszeitraum, Streit-ID) geht mit an die Datenbank (Punkte 6 und
// Periodenentzug). Neue Funktion abo_stripe_buchen, weil abo_stripe_ereignis (live) seine Signatur behaelt.
// ---------------------------------------------------------------------------
const GEHEIM = ['whsec', 'ProbeCodex351'].join('_');
const signiere = (k, t) => `t=${Math.floor(t / 1000)},v1=${createHmac('sha256', GEHEIM).update(`${Math.floor(t / 1000)}.${k}`).digest('hex')}`;
const ereignis = (type, object, id = 'evt_Codex351a') => ({ id, type, created: Math.floor(T0 / 1000), data: { object } });
const WEBHOOK_UMG = { STRIPE_WEBHOOK_SECRET: GEHEIM, SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe',
  ABO_STRIPE_PREIS: 'price_Trainer1', ABO_STRIPE_RK: RK };
const PERIODE_ALT = Math.floor(Date.UTC(2026, 10, 15) / 1000);
const RECHNUNG_ALT = { id: 'in_Vor1', object: 'invoice', customer: 'cus_Probe1', parent: { subscription_details: { subscription: 'sub_Neu1' } },
  lines: { data: [{ price: { id: 'price_Trainer1' }, period: { start: PERIODE_ALT - 30 * 86400, end: PERIODE_ALT } }] } };
function webhookNetz() {
  const aufrufe = [];
  const f = async (url, opt = {}) => {
    aufrufe.push({ url, ...opt });
    if (url === 'https://api.stripe.com/v1/invoices/in_Vor1') return antwortVon(200, RECHNUNG_ALT);
    if (url === 'https://api.stripe.com/v1/charges/ch_Streit1') return antwortVon(200, { id: 'ch_Streit1', object: 'charge', customer: 'cus_Probe1', invoice: 'in_Vor1' });
    if (url.startsWith(`${BASIS}/rest/v1/rpc/abo_stripe_`)) return antwortVon(200, 'neu');
    return antwortVon(404, {});
  };
  return { f, aufrufe, rpc: () => aufrufe.filter((a) => a.url.includes('/rpc/abo_stripe_')).map((a) => ({ url: a.url, d: JSON.parse(a.body) })) };
}
const schicke = (n, e) => { const k = JSON.stringify(e); return webhook({ methode: 'POST', koerper: k, signatur: signiere(k, T0) }, WEBHOOK_UMG, { fetch: n.f, jetzt: Math.floor(T0 / 1000) }); };
{
  const n = webhookNetz();
  const r = await schicke(n, ereignis('invoice.paid', { ...RECHNUNG_ALT, id: 'in_Neu5', lines: { data: [{ price: { id: 'price_Trainer1' }, period: { start: PERIODE_ALT, end: PERIODE_ALT + 30 * 86400 } }] } }));
  const x = n.rpc()[0];
  pruefe('Periodenentzug: invoice.paid geht an abo_stripe_buchen mit bezug.rechnung_id (Zahlung wird je Rechnung gemerkt)',
    r.status === 200 && x && x.url.endsWith('/rpc/abo_stripe_buchen') && x.d.bezug && x.d.bezug.rechnung_id === 'in_Neu5', x);
}
{
  const n = webhookNetz();
  const r = await schicke(n, ereignis('charge.refunded', { id: 'ch_Vor1', object: 'charge', amount: 399, amount_refunded: 399, refunded: true,
    customer: 'cus_Probe1', subscription: 'sub_Neu1', invoice: 'in_Vor1' }, 'evt_Codex351b'));
  const x = n.rpc()[0];
  pruefe('Periodenentzug: Erstattung traegt Rechnung UND Leistungszeitraum der erstatteten Zahlung (nicht die Ereigniszeit)',
    r.status === 200 && x && x.d.bezug && x.d.bezug.rechnung_id === 'in_Vor1'
    && x.d.bezug.periode_ende === new Date(PERIODE_ALT * 1000).toISOString(), x);
}
{
  const n = webhookNetz();
  const r = await schicke(n, ereignis('charge.dispute.closed', { id: 'dp_Codex1', object: 'dispute', status: 'won', charge: 'ch_Streit1' }, 'evt_Codex351c'));
  const x = n.rpc()[0];
  pruefe('Punkt 6: Streit geht mit seiner Dispute-ID an die Datenbank (Zustand je Streit statt Zaehler)',
    r.status === 200 && x && x.d.bezug && x.d.bezug.streit_id === 'dp_Codex1', x);
}

// ---------------------------------------------------------------------------
// Kuendigen und Widerrufen
// ---------------------------------------------------------------------------
const UMG_B = Object.freeze({ SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe', SUPABASE_ANON_KEY: 'anon', ABO_STRIPE_RK: RK,
  RESEND_API_KEY: ['re', 'ProbeNurTest0001'].join('_'), ABO_MAIL_ABSENDER: 'Crownmate <kontakt@crownmate.example>',
  ABO_RUECKKEHR: 'https://crownmate.example/' });
const START_S = Math.floor((T0 - 3 * TAG_MS) / 1000);
const ENDE_S = START_S + 30 * 86400;
const ZEILE = { status: 'aktiv', abo_id: 'sub_Neu1', kunde_id: 'cus_Probe1', quelle: 'stripe', gueltig_bis: new Date(ENDE_S * 1000).toISOString() };
const SUB = { id: 'sub_Neu1', customer: 'cus_Probe1', status: 'active', start_date: START_S,
  items: { data: [{ current_period_start: START_S, current_period_end: ENDE_S }] } };
const CH_NEU = { id: 'ch_Neu1', paid: true, status: 'succeeded', refunded: false, amount: 3000, amount_refunded: 0, created: START_S + 5, subscription: 'sub_Neu1' };
const fremd = (i) => ({ id: `ch_Fremd${i}`, paid: true, status: 'succeeded', refunded: false, amount: 100, amount_refunded: 0, created: START_S + 100 + i, subscription: 'sub_Werkstatt9' });
function beendenNetz(o = {}) {
  const s = { abo: [ZEILE], sub: { status: 200, daten: SUB }, loeschen: { status: 200, daten: { ...SUB, status: 'canceled' } },
    kuendigen: { status: 200, daten: { ...SUB, cancel_at_period_end: true, cancel_at: ENDE_S } },
    charges: () => antwortVon(200, { data: [CH_NEU], has_more: false }), mail: 200, rpc: {}, formularTreffer: false, linkTreffer: false, ...o };
  const aufrufe = [];
  const vorgemerkt = s.vorgemerkt ? s.vorgemerkt.map((v) => ({ ...v })) : [];
  const f = async (url, opt = {}) => {
    aufrufe.push({ url, ...opt });
    if (url === `${BASIS}/auth/v1/user`) return antwortVon(200, { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' });
    if (url.startsWith(`${BASIS}/rest/v1/abos?`)) return antwortVon(200, s.abo);
    if (url.startsWith(`${BASIS}/rest/v1/abo_vorgaenge?`)) return antwortVon(200, []);
    const name = url.startsWith(`${BASIS}/rest/v1/rpc/`) ? url.slice(`${BASIS}/rest/v1/rpc/`.length) : null;
    if (name && s.rpc[name]) return s.rpc[name](JSON.parse(opt.body));
    if (name === 'abo_erstattung_vormerken') {
      const d = JSON.parse(opt.body);
      if (!vorgemerkt.some((v) => v.abo_id === d.p_abo)) vorgemerkt.push({ abo_id: d.p_abo, charge_id: d.p_charge, betrag_cent: d.p_betrag, stand: 'offen' });
      return antwortVon(200, vorgemerkt.filter((v) => v.abo_id === d.p_abo));
    }
    if (name === 'abo_erstattung_beanspruchen') return antwortVon(200, vorgemerkt.some((v) => v.abo_id === JSON.parse(opt.body).p_abo && v.stand === 'offen'));
    if (name === 'abo_erstattung_offen') return antwortVon(200, vorgemerkt.filter((v) => v.stand === 'offen'));
    if (name === 'abo_erstattung_erledigt') { const d = JSON.parse(opt.body); vorgemerkt.forEach((v) => { if (v.abo_id === d.p_abo) v.stand = 'erledigt'; }); return antwortVon(204); }
    if (name === 'abo_formular_eingang') return antwortVon(200, [{ vorgang: 7, user_id: s.formularTreffer ? UID : null, email: s.formularTreffer ? MAIL : null }]);
    if (name === 'abo_widerruf_eingang') return antwortVon(200, 11);
    if (name === 'abo_lauf_nehmen') return antwortVon(200, '3f0c1a52-7b1d-4c8e-9a64-1d2e3f405162');
    if (name === 'abo_lauf_gilt') return antwortVon(200, true);
    if (name === 'abo_kuendigung_eingang') return antwortVon(200, 7);
    if (name === 'abo_link_anlegen') return antwortVon(200, s.linkTreffer);
    if (name) return antwortVon(204);
    if (url === RESEND_API) return antwortVon(s.mail, { id: 'mail_x' });
    if (url === 'https://api.stripe.com/v1/subscriptions/sub_Neu1') {
      const a = opt.method === 'GET' ? s.gelesen || s.sub : opt.method === 'DELETE' ? s.loeschen : s.kuendigen;
      if (opt.method === 'POST' && a.status === 200) s.gelesen = a; // Gegenlesen (Q6)
      return antwortVon(a.status, a.daten || {});
    }
    if (url.startsWith('https://api.stripe.com/v1/charges?')) return s.charges(url);
    if (url.startsWith('https://api.stripe.com/v1/charges/')) return antwortVon(200, { amount: 3000, amount_refunded: 0 });
    if (url.startsWith('https://api.stripe.com/v1/refunds?')) return antwortVon(200, { data: [] });
    if (url === 'https://api.stripe.com/v1/refunds') return antwortVon(200, { id: 're_' + aufrufe.length });
    return antwortVon(404, {});
  };
  return { f, aufrufe, s, vorgemerkt };
}
const lauf = (n, daten, { autorisierung = `Bearer ${JWT}`, jetzt = T0, hintergrund, warte = async () => {} } = {}) =>
  beenden({ methode: 'POST', koerper: JSON.stringify(daten), autorisierung }, UMG_B, { fetch: n.f, jetzt, zufall: (b) => b.fill(7), hintergrund, warte });
const zu = (n, teil) => n.aufrufe.filter((a) => a.url.includes(teil));
const erstattungen = (n) => zu(n, 'https://api.stripe.com/v1/refunds').filter((a) => !a.url.includes('?')).map((a) => ({ charge: new URLSearchParams(a.body).get('charge'), schluessel: a.headers['Idempotency-Key'] }));

{
  // Punkt 7: offene Erstattung des ALTEN Abos (sub_Alt9), inzwischen laeuft ein neues (sub_Neu1, schon wieder beendet)
  const ALT = { abo_id: 'sub_Alt9', charge_id: 'ch_Alt9', betrag_cent: 1200, stand: 'offen' };
  const n = beendenNetz({ vorgemerkt: [ALT], sub: { status: 200, daten: { ...SUB, status: 'canceled' } }, abo: [{ ...ZEILE, status: 'abgelaufen' }] });
  const e = await lauf(n, { aktion: 'widerrufen' });
  const r = erstattungen(n);
  pruefe('Punkt 7: Erstattung des alten Abos nach einem Neukauf wird nachgeholt (unabhaengig von der aktuellen Abo-ID)',
    e.status === 200 && r.length === 1 && r[0].charge === 'ch_Alt9' && /sub_Alt9/.test(r[0].schluessel) && n.vorgemerkt[0].stand === 'erledigt',
    { s: e.status, k: json(e), r });
  const n2 = beendenNetz({ vorgemerkt: [ALT] });
  const e2 = await lauf(n2, { aktion: 'widerrufen' });
  const r2 = erstattungen(n2);
  pruefe('Punkt 7: laufendes neues Abo wird widerrufen UND die alte offene Erstattung nachgeholt, je mit eigenem Schluessel',
    e2.status === 200 && r2.some((x) => x.charge === 'ch_Alt9' && /sub_Alt9/.test(x.schluessel))
    && r2.some((x) => x.charge === 'ch_Neu1' && /sub_Neu1/.test(x.schluessel)), { s: e2.status, r2 });
}
{
  // Neu: die Zahlung des widerrufenen Abos steht hinter zehn anderen Charges (Seite 2)
  const n = beendenNetz({ charges: (url) => (url.includes('starting_after=ch_Fremd9')
    ? antwortVon(200, { data: [CH_NEU], has_more: false })
    : antwortVon(200, { data: Array.from({ length: 10 }, (_, i) => fremd(i)), has_more: true })) });
  const e = await lauf(n, { aktion: 'widerrufen' });
  const d = json(e);
  pruefe('Neu: Widerruf findet die Zahlung auch hinter zehn anderen Charges (vollstaendig paginiert), Erstattung > 0',
    e.status === 200 && d && d.erstattet_cent > 0 && erstattungen(n).some((x) => x.charge === 'ch_Neu1'), { s: e.status, d });
}
{
  // Punkt 10: abo_kuendigung_eingang fehlt (404), Mail und alte Speicherwege scheitern -> bisher trotzdem 200
  const kaputt = () => antwortVon(503, {});
  const n = beendenNetz({ mail: 503, rpc: { abo_kuendigung_eingang: () => antwortVon(404, {}), abo_kuendigung_eintragen: kaputt, abo_vorgang_eintragen: kaputt } });
  const e = await lauf(n, { aktion: 'kuendigen' });
  pruefe('Punkt 10: Erklaerung nicht gespeichert (Eingang 404) -> kein 200 und NICHTS bei Stripe gekuendigt (kein unsicherer Rueckfall)',
    e.status === 503 && !zu(n, 'api.stripe.com/v1/subscriptions/sub_Neu1').some((a) => a.method === 'POST'), { s: e.status });
}
{
  // Neu: gleichfoermige Laufzeit. Mit Hintergrund-Ausfuehrung kehrt die Antwort bei Treffer und Nicht-Treffer nach
  // denselben Aufrufen zurueck; Stripe und Mail laufen erst danach.
  for (const [aktion, daten, treffer] of [['formular_kuendigen', { aktion: 'formular_kuendigen', email: MAIL }, 'formularTreffer'],
    ['link_anfordern', { aktion: 'link_anfordern', email: MAIL }, 'linkTreffer']]) {
    const spur = {};
    for (const hit of [true, false]) {
      const aufgaben = [];
      const n = beendenNetz({ [treffer]: hit });
      const e = await lauf(n, daten, { autorisierung: '', hintergrund: (p) => aufgaben.push(p) });
      spur[hit] = { status: e.status, vorher: n.aufrufe.map((a) => a.url.replace(BASIS, '')), aufgaben: aufgaben.length, koerper: Object.keys(json(e) || {}).sort().join() };
      await Promise.all(aufgaben);
      spur[hit].nachher = n.aufrufe.length;
    }
    pruefe(`Neu: ${aktion} antwortet bei Treffer und Nicht-Treffer nach DENSELBEN Aufrufen, Stripe/Mail erst im Hintergrund`,
      spur.true.status === 200 && spur.false.status === 200 && JSON.stringify(spur.true.vorher) === JSON.stringify(spur.false.vorher)
      && spur.true.aufgaben === 1 && spur.false.aufgaben === 1 && spur.true.koerper === spur.false.koerper
      && spur.true.nachher > spur.true.vorher.length, spur);
    // Ohne Hintergrund (Fallback): feste Mindestdauer in beiden Faellen
    const gewartet = {};
    for (const hit of [true, false]) {
      const n = beendenNetz({ [treffer]: hit });
      const w = [];
      await lauf(n, daten, { autorisierung: '', warte: async (ms) => { w.push(ms); } });
      gewartet[hit] = w;
    }
    pruefe(`Neu: ${aktion} ohne Hintergrund wartet bei Treffer UND Nicht-Treffer auf eine feste Mindestdauer`,
      gewartet.true.length === 1 && gewartet.false.length === 1 && gewartet.true[0] > 0 && gewartet.false[0] > 0, gewartet);
  }
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
