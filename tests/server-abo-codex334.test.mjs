// Codex-Pruefung des Sammel-Abos #334 (02.12.2026, Kopf cb6ef00b): je Befund ein Test, der den Ausloeser nachstellt.
// Erst rot gegen den alten Stand, dann gruen nach dem Fix (T-063). Die Datenbank-Befunde (1 SQL-Teil, 4, 5, 6) stehen in
// tests/server-abo-sql.test.mjs (PGlite). Laeuft ohne Netz, ohne Deno:
//   node tests/server-abo-codex334.test.mjs
import { verarbeite as kasse } from '../supabase/functions/_gemeinsam/abo-kasse.js';
import { verarbeite as webhook, auswerten } from '../supabase/functions/_gemeinsam/stripe.js';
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
const RK = ['rk', 'test', 'ProbeCodex3340001'].join('_');
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJwcm9iZSJ9', 'probe-signatur-nicht-echt'].join('.');
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const MAIL = 'probe.kunde@example.invalid';
const antwortVon = (status, daten) => ({ ok: status >= 200 && status < 300, status, async json() { if (daten === undefined) throw new SyntaxError('Unexpected end of JSON input'); return daten; } });
const json = (e) => { try { return JSON.parse(e.koerper); } catch (x) { return null; } };

// ---------------------------------------------------------------------------
// Befund 1: zwei Kassen in zwei Zeitfenstern (12:09:59 und 12:10:01) -> eine Bezahlseite, nicht zwei
// ---------------------------------------------------------------------------
{
  const UMG = { SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe', SUPABASE_ANON_KEY: 'anon', ABO_STRIPE_RK: RK,
    ABO_STRIPE_PREIS: 'price_Trainer1', ABO_RUECKKEHR: 'https://crownmate.example/' };
  let gemerkt = null;      // Attrappe der Tabelle abo_kassen
  let nr = 0;
  const angelegt = [];
  const abgelaufen = [];
  const f = async (url, opt = {}) => {
    if (url === `${BASIS}/auth/v1/user`) return antwortVon(200, { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' });
    if (url === `${BASIS}/rest/v1/rpc/verkauf_freigegeben`) return antwortVon(200, true);
    if (url.startsWith(`${BASIS}/rest/v1/produkte?`)) return antwortVon(200, [{ aktiv: true, kauf_link: 'https://buy.stripe.com/test_x' }]);
    if (url === `${BASIS}/rest/v1/rpc/ist_premium_von`) return antwortVon(200, false);
    if (url.startsWith(`${BASIS}/rest/v1/abos?`)) return antwortVon(200, []);
    if (url === `${BASIS}/rest/v1/rpc/abo_kasse_offen`) {
      const jetzt = opt.jetzt;
      return antwortVon(200, gemerkt && Date.parse(gemerkt.ablauf) > (globalThis.__t || 0) + 120000 ? [gemerkt] : []);
    }
    if (url === `${BASIS}/rest/v1/rpc/abo_kasse_merken`) {
      const d = JSON.parse(opt.body);
      if (!gemerkt || Date.parse(gemerkt.ablauf) <= (globalThis.__t || 0)) gemerkt = { sitzung_id: d.p_sitzung, kassen_url: d.p_url, ablauf: d.p_ablauf };
      return antwortVon(200, gemerkt.kassen_url);
    }
    if (url === 'https://api.stripe.com/v1/checkout/sessions') {
      nr++;
      angelegt.push(opt.headers['Idempotency-Key']);
      return antwortVon(200, { id: `cs_test_Probe${nr}`, url: `https://checkout.stripe.com/c/pay/cs_test_Probe${nr}` });
    }
    if (/^https:\/\/api\.stripe\.com\/v1\/checkout\/sessions\/cs_test_\w+\/expire$/.test(url)) { abgelaufen.push(url); return antwortVon(200, {}); }
    return antwortVon(404, {});
  };
  const t1 = Date.UTC(2026, 11, 2, 11, 9, 59);
  const t2 = Date.UTC(2026, 11, 2, 11, 10, 1);
  globalThis.__t = t1;
  const a = json(await kasse({ methode: 'POST', koerper: '{}', autorisierung: `Bearer ${JWT}` }, UMG, { fetch: f, jetzt: t1 }));
  globalThis.__t = t2;
  const b = json(await kasse({ methode: 'POST', koerper: '{}', autorisierung: `Bearer ${JWT}` }, UMG, { fetch: f, jetzt: t2 }));
  pruefe('Befund 1: zweite Kasse 2 s spaeter im naechsten Fenster bekommt DIESELBE Bezahlseite (kein zweites Abo moeglich)',
    a && b && a.kassen_url && a.kassen_url === b.kassen_url && angelegt.length === 1, { a, b, angelegt });
  // Gleichzeitiger Wettlauf: beide legen an, der zweite verliert beim Merken -> seine Seite wird sofort beendet
  gemerkt = null; nr = 10; angelegt.length = 0;
  const f2 = async (url, opt = {}) => (url === `${BASIS}/rest/v1/rpc/abo_kasse_offen` ? antwortVon(200, []) : f(url, opt));
  globalThis.__t = t1;
  const c = json(await kasse({ methode: 'POST', koerper: '{}', autorisierung: `Bearer ${JWT}` }, UMG, { fetch: f2, jetzt: t1 }));
  globalThis.__t = t2;
  const d = json(await kasse({ methode: 'POST', koerper: '{}', autorisierung: `Bearer ${JWT}` }, UMG, { fetch: f2, jetzt: t2 }));
  pruefe('Befund 1: Wettlauf zweier Kassen -> beide bekommen die zuerst gemerkte Seite, die zweite Seite wird bei Stripe beendet',
    c && d && c.kassen_url === d.kassen_url && abgelaufen.length === 1 && abgelaufen[0].includes('cs_test_Probe12'), { c, d, abgelaufen });
  delete globalThis.__t;
}

// ---------------------------------------------------------------------------
// Befund 2: Erstattung einer Zahlung des ALTEN Abos. Die Charge traegt nur customer und payment_intent (API basil),
// das Abo kommt erst ueber invoice_payments -> Rechnung. Ohne Abo-ID verbucht die Datenbank sie auf das neue Abo.
// ---------------------------------------------------------------------------
const GEHEIM = ['whsec', 'ProbeCodex334'].join('_');
const signiere = (k, t) => `t=${Math.floor(t / 1000)},v1=${createHmac('sha256', GEHEIM).update(`${Math.floor(t / 1000)}.${k}`).digest('hex')}`;
const T0 = Date.UTC(2026, 11, 2, 12);
const ereignis = (type, object, id = 'evt_Codex1') => ({ id, type, created: Math.floor(T0 / 1000), data: { object } });
const WEBHOOK_UMG = { STRIPE_WEBHOOK_SECRET: GEHEIM, SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe',
  ABO_STRIPE_PREIS: 'price_Trainer1', ABO_STRIPE_RK: RK };
const RECHNUNG_ALT = { id: 'in_Alt1', object: 'invoice', customer: 'cus_Probe1', parent: { subscription_details: { subscription: 'sub_Alt1' } } };
function stripeNetz(extra = {}) {
  const aufrufe = [];
  const f = async (url, opt = {}) => {
    aufrufe.push({ url, ...opt });
    if (extra[url]) return extra[url](opt);
    if (url === 'https://api.stripe.com/v1/invoice_payments?payment%5Btype%5D=payment_intent&payment%5Bpayment_intent%5D=pi_Alt1&limit=1')
      return antwortVon(200, { data: [{ id: 'inpay_1', invoice: 'in_Alt1', payment: { type: 'payment_intent', payment_intent: 'pi_Alt1' } }] });
    if (url === 'https://api.stripe.com/v1/invoice_payments?payment%5Btype%5D=payment_intent&payment%5Bpayment_intent%5D=pi_Neu1&limit=1')
      return antwortVon(200, { data: [{ id: 'inpay_2', invoice: 'in_Neu1', payment: { type: 'payment_intent', payment_intent: 'pi_Neu1' } }] });
    if (url === 'https://api.stripe.com/v1/invoice_payments?payment%5Btype%5D=payment_intent&payment%5Bpayment_intent%5D=pi_Ohne1&limit=1')
      return antwortVon(200, { data: [] });
    if (url === 'https://api.stripe.com/v1/invoices/in_Alt1') return antwortVon(200, RECHNUNG_ALT);
    if (url === 'https://api.stripe.com/v1/invoices/in_Neu1') return antwortVon(200, { ...RECHNUNG_ALT, id: 'in_Neu1', parent: { subscription_details: { subscription: 'sub_Neu1' } } });
    if (url.startsWith(`${BASIS}/rest/v1/rpc/abo_stripe_`)) return antwortVon(200, 'neu');
    return antwortVon(404, {});
  };
  return { f, aufrufe, rpc: () => aufrufe.filter((a) => a.url.includes('/rpc/abo_stripe_')).map((a) => JSON.parse(a.body)) };
}
{
  const charge = { id: 'ch_Alt1', object: 'charge', amount: 399, amount_refunded: 399, refunded: true, customer: 'cus_Probe1',
    payment_intent: 'pi_Alt1', metadata: {} };
  const n = stripeNetz();
  const k = JSON.stringify(ereignis('charge.refunded', charge));
  const r = await webhook({ methode: 'POST', koerper: k, signatur: signiere(k, T0) }, WEBHOOK_UMG, { fetch: n.f, jetzt: Math.floor(T0 / 1000) });
  const d = n.rpc()[0];
  pruefe('Befund 2: Erstattung einer Altabo-Zahlung (API basil) wird dem ALTEN Abo zugeordnet (Charge -> invoice_payments -> Rechnung)',
    r.status === 200 && d && d.abo_id === 'sub_Alt1' && d.status === 'abgelaufen', { s: r.status, k: r.koerper, d });
  const n2 = stripeNetz();
  const k2 = JSON.stringify(ereignis('charge.refunded', { ...charge, payment_intent: null, invoice: 'in_Alt1' }, 'evt_Codex2'));
  await webhook({ methode: 'POST', koerper: k2, signatur: signiere(k2, T0) }, WEBHOOK_UMG, { fetch: n2.f, jetzt: Math.floor(T0 / 1000) });
  pruefe('Befund 2: alte API (invoice als ID): Rechnung wird geladen, Abo-ID gesetzt', n2.rpc()[0] && n2.rpc()[0].abo_id === 'sub_Alt1', n2.rpc());
  const n3 = stripeNetz();
  const k3 = JSON.stringify(ereignis('charge.refunded', { ...charge, payment_intent: 'pi_Ohne1' }, 'evt_Codex3'));
  const r3 = await webhook({ methode: 'POST', koerper: k3, signatur: signiere(k3, T0) }, WEBHOOK_UMG, { fetch: n3.f, jetzt: Math.floor(T0 / 1000) });
  pruefe('Befund 2: Zahlung ohne Abo-Rechnung (kein Abo zuzuordnen) nimmt KEIN Premium (ignoriert, keine Datenbank)',
    r3.status === 200 && json(r3).ignoriert === 'kein_abo' && n3.rpc().length === 0, json(r3));
  const n4 = stripeNetz({ 'https://api.stripe.com/v1/invoices/in_Alt1': () => antwortVon(503, {}) });
  const k4 = JSON.stringify(ereignis('charge.refunded', { ...charge, payment_intent: null, invoice: 'in_Alt1' }, 'evt_Codex4'));
  const r4 = await webhook({ methode: 'POST', koerper: k4, signatur: signiere(k4, T0) }, WEBHOOK_UMG, { fetch: n4.f, jetzt: Math.floor(T0 / 1000) });
  pruefe('Befund 2: Stripe beim Nachladen nicht erreichbar -> 502 (Stripe stellt erneut zu), nichts verbucht',
    r4.status === 502 && n4.rpc().length === 0, r4.status);
  pruefe('Befund 2: auswerten() allein verbucht eine Charge ohne Abo-ID nicht mehr (nie nur ueber customer)',
    auswerten(ereignis('charge.refunded', charge), ['price_Trainer1']).ignoriert === 'kein_abo');
}

// ---------------------------------------------------------------------------
// Befunde 3, 7, 8, 9, 10, 11: Kuendigen und Widerrufen
// ---------------------------------------------------------------------------
const UMG_B = Object.freeze({ SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe', SUPABASE_ANON_KEY: 'anon', ABO_STRIPE_RK: RK,
  RESEND_API_KEY: ['re', 'ProbeNurTest0001'].join('_'), ABO_MAIL_ABSENDER: 'Crownmate <kontakt@crownmate.example>' });
const START_S = Math.floor((T0 - 3 * TAG_MS) / 1000);
const ENDE_S = START_S + 30 * 86400;
const ZEILE = { status: 'aktiv', abo_id: 'sub_Neu1', kunde_id: 'cus_Probe1', quelle: 'stripe', gueltig_bis: new Date(ENDE_S * 1000).toISOString() };
const SUB = { id: 'sub_Neu1', customer: 'cus_Probe1', status: 'active', start_date: START_S,
  items: { data: [{ current_period_start: START_S, current_period_end: ENDE_S }] } };
// Neueste zuerst (wie Stripe): eine Altabo-Nachzahlung NACH dem Vertragsbeginn, davor die Zahlung des neuen Abos
const CH_ALT = { id: 'ch_Altabo1', paid: true, status: 'succeeded', refunded: false, amount: 500, amount_refunded: 0, created: START_S + 3600, payment_intent: 'pi_Alt1' };
const CH_NEU = { id: 'ch_Neu1', paid: true, status: 'succeeded', refunded: false, amount: 3000, amount_refunded: 0, created: START_S + 5, payment_intent: 'pi_Neu1' };
function beendenNetz(o = {}) {
  const s = { abo: [ZEILE], sub: { status: 200, daten: SUB }, loeschen: { status: 200, daten: { ...SUB, status: 'canceled' } },
    kuendigen: { status: 200, daten: { ...SUB, cancel_at_period_end: true, cancel_at: ENDE_S } },
    charges: { status: 200, daten: { data: [CH_ALT, CH_NEU] } }, erstattung: [{ status: 200, daten: { id: 're_1' } }],
    mail: 200, rpc: {}, ...o };
  const aufrufe = [];
  const vorgemerkt = s.vorgemerkt ? [...s.vorgemerkt] : [];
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
    if (name === 'abo_widerruf_eingang') return antwortVon(200, 11);
    if (name === 'abo_lauf_nehmen') return antwortVon(200, '3f0c1a52-7b1d-4c8e-9a64-1d2e3f405162');
    if (name === 'abo_lauf_gilt') return antwortVon(200, true);
    if (name === 'abo_kuendigung_eingang' || name === 'abo_formular_eingang') return antwortVon(200, name === 'abo_formular_eingang' ? [{ vorgang: 7, user_id: s.formularTreffer ? UID : null, email: s.formularTreffer ? MAIL : null }] : 7);
    if (name) return antwortVon(204);
    if (url === RESEND_API) return antwortVon(s.mail, { id: 'mail_x' });
    if (url === 'https://api.stripe.com/v1/subscriptions/sub_Neu1') {
      const a = opt.method === 'GET' ? s.gelesen || s.sub : opt.method === 'DELETE' ? s.loeschen : s.kuendigen;
      if (opt.method === 'POST' && a.status === 200) s.gelesen = a; // Gegenlesen (Q6)
      return antwortVon(a.status, a.daten || {});
    }
    if (url.startsWith('https://api.stripe.com/v1/charges?')) return antwortVon(s.charges.status, s.charges.daten);
    if (url.startsWith('https://api.stripe.com/v1/charges/')) return antwortVon(200, { amount: 3000, amount_refunded: 0 });
    if (url.startsWith('https://api.stripe.com/v1/refunds?')) return antwortVon(200, { data: [] });
    if (url === 'https://api.stripe.com/v1/refunds') { const a = s.erstattung.length > 1 ? s.erstattung.shift() : s.erstattung[0]; return antwortVon(a.status, a.daten); }
    if (url.includes('invoice_payments') || url.includes('/v1/invoices/')) {
      const n = stripeNetz();
      return n.f(url, opt);
    }
    return antwortVon(404, {});
  };
  return { f, aufrufe, s, vorgemerkt };
}
const lauf = (n, daten, { autorisierung = `Bearer ${JWT}`, jetzt = T0 } = {}) =>
  beenden({ methode: 'POST', koerper: JSON.stringify(daten), autorisierung }, UMG_B, { fetch: n.f, jetzt, zufall: (b) => b.fill(7) });
const zu = (n, teil) => n.aufrufe.filter((a) => a.url.includes(teil));

{
  // Befund 3: Widerruf von sub_Neu1 darf nicht ch_Altabo1 (neueste Zahlung des Kunden, anderes Abo) erstatten
  const n = beendenNetz();
  const e = await lauf(n, { aktion: 'widerrufen' });
  const r = zu(n, 'https://api.stripe.com/v1/refunds').find((a) => !a.url.includes('?'));
  pruefe('Befund 3: Widerruf erstattet die Zahlung des widerrufenen Abos (ch_Neu1), nicht die neuere Altabo-Zahlung',
    e.status === 200 && r && new URLSearchParams(r.body).get('charge') === 'ch_Neu1', { s: e.status, charge: r && new URLSearchParams(r.body).get('charge') });
}
{
  // Befund 7: Abo beendet, Erstattung scheitert mit 503 -> zweiter Widerruf holt die Erstattung nach (statt 409)
  const n = beendenNetz({ erstattung: [{ status: 503, daten: {} }, { status: 503, daten: {} }, { status: 200, daten: { id: 're_2' } }] });
  const e1 = json(await lauf(n, { aktion: 'widerrufen' }));
  n.s.sub = { status: 200, daten: { ...SUB, status: 'canceled' } };
  n.s.abo = [{ ...ZEILE, status: 'abgelaufen' }];
  const e2r = await lauf(n, { aktion: 'widerrufen' });
  const e2 = json(e2r);
  const versuche = zu(n, 'https://api.stripe.com/v1/refunds').filter((a) => !a.url.includes('?'));
  pruefe('Befund 7: erste Erstattung scheitert (offen), zweiter Widerruf holt sie nach: 200 mit erstattetem Betrag',
    e1 && e1.erstattet_cent === null && e2r.status === 200 && e2 && e2.erstattet_cent > 0 && versuche.length === 3
    && versuche.every((v) => v.headers['Idempotency-Key'] === versuche[0].headers['Idempotency-Key']), { e1, s2: e2r.status, e2, n: versuche.length });
  pruefe('Befund 7: Erstattung wird VOR dem Beenden des Abos vorgemerkt (Charge und Betrag dauerhaft)',
    n.aufrufe.findIndex((a) => a.url.endsWith('/rpc/abo_erstattung_vormerken')) > -1
    && n.aufrufe.findIndex((a) => a.url.endsWith('/rpc/abo_erstattung_vormerken')) < n.aufrufe.findIndex((a) => a.method === 'DELETE'));
}
{
  // Befund 8: Stripe meldet past_due, lokal steht 'abgelaufen' -> Kuendigen muss trotzdem gehen
  const n = beendenNetz({ abo: [{ ...ZEILE, status: 'abgelaufen' }], sub: { status: 200, daten: { ...SUB, status: 'past_due' } },
    kuendigen: { status: 200, daten: { ...SUB, status: 'past_due', cancel_at_period_end: true, cancel_at: ENDE_S } } });
  const e = await lauf(n, { aktion: 'kuendigen' });
  pruefe('Befund 8: Zahlungsrueckstand (past_due, lokal abgelaufen): Kuendigen geht an Stripe und antwortet 200',
    e.status === 200 && zu(n, 'api.stripe.com/v1/subscriptions/sub_Neu1').some((a) => a.method === 'POST'), { s: e.status, k: e.koerper });
  const n2 = beendenNetz({ abo: [{ ...ZEILE, status: 'abgelaufen' }], sub: { status: 200, daten: { ...SUB, status: 'canceled' } } });
  const e2 = await lauf(n2, { aktion: 'kuendigen' });
  pruefe('Befund 8: wirklich beendetes Abo (canceled) bleibt 409 kein_abo, kein Kuendigungsaufruf',
    e2.status === 409 && !zu(n2, 'api.stripe.com/v1/subscriptions/sub_Neu1').some((a) => a.method === 'POST'), e2.status);
}
{
  // Befund 9: ohne Anmeldung direkt kuendigen koennen (Paragraf 312k Abs. 2), ohne Umweg ueber das Postfach
  const n = beendenNetz({ formularTreffer: true });
  const e = await lauf(n, { aktion: 'formular_kuendigen', email: MAIL, name: 'Erika Probe' }, { autorisierung: '' });
  const d = json(e);
  pruefe('Befund 9: Formular ohne Anmeldung: 200, Erklaerung mit Eingang sofort auf der Seite, Kuendigung an Stripe',
    e.status === 200 && d && d.art === 'kuendigung' && typeof d.erklaerung === 'string' && /Eingegangen am/.test(d.erklaerung)
    && zu(n, 'api.stripe.com/v1/subscriptions/sub_Neu1').some((a) => a.method === 'POST'), { s: e.status, d });
  const n2 = beendenNetz({ formularTreffer: false });
  const e2 = await lauf(n2, { aktion: 'formular_kuendigen', email: 'fremd@example.invalid', name: 'Erika Probe' }, { autorisierung: '' });
  const d2 = json(e2);
  pruefe('Befund 9: Formular ohne passendes Konto: gleiche Antwortform (verraet nicht, ob ein Abo existiert), nichts an Stripe',
    e2.status === 200 && d2 && Object.keys(d2).sort().join() === Object.keys(d).sort().join() && !zu(n2, 'api.stripe.com').length, { d, d2 });
  const n3 = beendenNetz();
  const e3 = await lauf(n3, { aktion: 'formular_kuendigen', email: 'kaputt' }, { autorisierung: '' });
  pruefe('Befund 9: Formular ohne gueltige E-Mail: 400 eingabe, nichts gespeichert', e3.status === 400 && !zu(n3, '/rpc/').length, e3.status);
  const { modusFuer } = await import('../js/pakete/abo/kuendigen.js');
  pruefe('Befund 9: Blatt ohne Anmeldung und ohne Link zeigt das Kuendigungsformular, nicht "Link schicken"',
    typeof modusFuer === 'function' && modusFuer({ token: '', angemeldet: false, aktion: 'kuendigen' }) === 'formular');
}
{
  // Befund 10: Stripe kuendigt, aber Mail und beide Speicheraufrufe scheitern -> trotzdem 200 ohne Nachweis
  const kaputt = () => antwortVon(503, {});
  const n = beendenNetz({ mail: 503, rpc: { abo_kuendigung_eingang: kaputt, abo_kuendigung_eintragen: kaputt, abo_vorgang_eintragen: kaputt } });
  const e = await lauf(n, { aktion: 'kuendigen' });
  pruefe('Befund 10: Erklaerung laesst sich nicht speichern -> kein Erfolg melden und NICHTS bei Stripe kuendigen (erst sichern)',
    e.status === 503 && !zu(n, 'api.stripe.com/v1/subscriptions/sub_Neu1').some((a) => a.method === 'POST'), { s: e.status });
  const n2 = beendenNetz({ mail: 503 });
  const e2 = await lauf(n2, { aktion: 'kuendigen' });
  const ein = zu(n2, '/rpc/abo_kuendigung_eingang');
  const ab = zu(n2, '/rpc/abo_kuendigung_abschliessen');
  pruefe('Befund 10: Erklaerung wird VOR Stripe gespeichert, danach mit Mail-Status (false) abgeschlossen',
    e2.status === 200 && ein.length === 1 && ab.length === 1 && JSON.parse(ab[0].body).p_mail === false
    && n2.aufrufe.indexOf(ein[0]) < n2.aufrufe.findIndex((a) => a.url.endsWith('/subscriptions/sub_Neu1') && a.method === 'POST'), { s: e2.status });
}
{
  // Befund 11: PostgREST antwortet auf RETURNS void mit leerem 204. Das ist ein Erfolg, kein Anlass fuer einen zweiten Nachweis.
  const leer = () => new Response(null, { status: 204 });
  // Seit Codex #351 Punkt 10 gibt es keinen alten Weg mehr; der void-Aufruf ist jetzt abo_kuendigung_abschliessen.
  const n = beendenNetz({ rpc: { abo_kuendigung_abschliessen: leer } });
  const prot = [];
  const e = await beenden({ methode: 'POST', koerper: JSON.stringify({ aktion: 'kuendigen' }), autorisierung: `Bearer ${JWT}` }, UMG_B,
    { fetch: n.f, jetzt: T0, protokoll: (z) => prot.push(z) });
  pruefe('Befund 11: echte Response(204) beim Abschluss gilt als Erfolg: kein zweiter Nachweis, kein Fehler im Protokoll',
    e.status === 200 && zu(n, '/rpc/abo_kuendigung_abschliessen').map((a) => JSON.parse(a.body).p_stand).join() === 'ausgefuehrt,' && zu(n, '/rpc/abo_vorgang_eintragen').length === 0
    && !prot.some((z) => /abschluss_fehlt|nachweis/.test(z)), { s: e.status, prot });
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
