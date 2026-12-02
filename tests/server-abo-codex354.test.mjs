// Codex-Proben an #354 (02.12.2026, Kopf 7d20af8e, Vault "Codex-Pruefung Abo 354"): Server-Logik der Punkte 6, 7, 9 (und Q3 C, D)
// und P6 (Freitext). Die Datenbank-Punkte stehen in tests/server-abo-sql.test.mjs ("#354-..."). Laeuft ohne Netz, ohne Deno:
//   node tests/server-abo-codex354.test.mjs
import { verarbeite as beenden, TAG_MS } from '../supabase/functions/_gemeinsam/abo-beenden.js';
import { RESEND_API } from '../supabase/functions/_gemeinsam/mail.js';

let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info) : ''));
}
const BASIS = 'https://probe.supabase.example';
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJwcm9iZSJ9', 'probe-signatur-nicht-echt'].join('.');
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const MAIL = 'probe.kunde@example.invalid';
const T0 = Date.UTC(2026, 11, 2, 12);
const UMG = { SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe', SUPABASE_ANON_KEY: 'anon',
  ABO_STRIPE_RK: ['rk', 'test', 'ProbeCodex3540001'].join('_'), RESEND_API_KEY: ['re', 'ProbeNurTest0001'].join('_'),
  ABO_MAIL_ABSENDER: 'Crownmate <kontakt@crownmate.example>', ABO_RUECKKEHR: 'https://crownmate.example/' };
const START = Math.floor((T0 - 3 * TAG_MS) / 1000);
const ENDE = START + 30 * 86400;
const ant = (status, daten) => ({ ok: status >= 200 && status < 300, status, json: async () => daten });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function netz(o = {}) {
  const s = { treffer: true, linkTreffer: true, mailFrei: true, mailDauer: 0, altFehler: false, refunds: [], subStatus: 'active', ...o };
  const auftraege = (s.vorgemerkt || []).map((x) => ({ ...x }));
  const aufrufe = [];
  const f = async (url, opt = {}) => {
    aufrufe.push({ url, methode: opt.method || 'GET', body: opt.body });
    const sub = { id: 'sub_Neu1', customer: 'cus_P1', status: s.subStatus, start_date: START,
      items: { data: [{ current_period_start: START, current_period_end: ENDE }] } };
    if (url === RESEND_API) { if (s.mailDauer) await pause(s.mailDauer); return ant(200, { id: 'mail_x' }); }
    const name = url.startsWith(`${BASIS}/rest/v1/rpc/`) ? url.split('/').pop() : null;
    const d = name ? JSON.parse(opt.body) : null;
    if (name === 'abo_formular_eingang') {
      return ant(200, [{ vorgang: 7, user_id: s.treffer ? UID : null, email: s.treffer ? MAIL : null, mail_frei: s.treffer && s.mailFrei, ausfuehren: s.treffer && s.ausfuehren !== false }]);
    }
    if (name === 'abo_link_anlegen') return ant(200, s.linkTreffer);
    if (name === 'abo_kuendigung_eingang') return ant(200, 7);
    if (name === 'abo_erstattung_offen') return ant(200, auftraege.filter((x) => x.stand === 'offen'));
    if (name === 'abo_erstattung_vormerken') {
      if (!auftraege.some((x) => x.abo_id === d.p_abo)) auftraege.push({ abo_id: d.p_abo, charge_id: d.p_charge, betrag_cent: d.p_betrag, stand: 'offen' });
      return ant(200, auftraege.filter((x) => x.abo_id === d.p_abo));
    }
    if (name === 'abo_erstattung_erledigt') { auftraege.forEach((x) => { if (x.abo_id === d.p_abo) x.stand = 'erledigt'; }); return ant(204); }
    if (name) return ant(204);
    if (url === `${BASIS}/auth/v1/user`) return ant(200, { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' });
    if (url.startsWith(`${BASIS}/rest/v1/abos?`)) {
      return ant(200, [{ status: 'aktiv', abo_id: 'sub_Neu1', kunde_id: 'cus_P1', quelle: 'stripe', gueltig_bis: new Date(ENDE * 1000).toISOString() }]);
    }
    if (url.startsWith(`${BASIS}/rest/v1/abo_vorgaenge?`)) return ant(200, []);
    if (url.includes('/v1/subscriptions/')) {
      if (opt.method === 'DELETE') { s.subStatus = 'canceled'; return ant(200, { ...sub, status: 'canceled' }); }
      return ant(200, opt.method === 'POST' ? { ...sub, cancel_at_period_end: true, cancel_at: ENDE } : sub);
    }
    if (url.includes('/v1/charges?')) {
      return ant(200, { data: [{ id: 'ch_Neu1', paid: true, status: 'succeeded', amount: 3000, amount_refunded: 0, created: START + 5, subscription: 'sub_Neu1' }], has_more: false });
    }
    if (url.includes('/v1/refunds?')) return s.refundsFehler ? ant(503, {}) : ant(200, { data: s.refunds, has_more: false });
    if (url.endsWith('/v1/refunds')) return new URLSearchParams(opt.body).get('charge') === 'ch_Alt1' && s.altFehler ? ant(503, {}) : ant(200, { id: 're_1' });
    return ant(404, {});
  };
  const log = [];
  const lauf = (daten, { anon = false, hintergrund, warte } = {}) => beenden(
    { methode: 'POST', koerper: JSON.stringify(daten), autorisierung: anon ? '' : `Bearer ${JWT}` }, UMG,
    { fetch: f, jetzt: T0, zufall: (b) => b.fill(7), hintergrund, warte, protokoll: (z) => log.push(z) });
  return { s, aufrufe, auftraege, lauf, log, mails: () => aufrufe.filter((a) => a.url === RESEND_API).map((a) => JSON.parse(a.body)),
    refunds: () => aufrufe.filter((a) => a.url.endsWith('/v1/refunds')).map((a) => new URLSearchParams(a.body).get('charge')) };
}
const json = (a) => JSON.parse(a.koerper);

// Punkt 6 (Laufzeit, P8): ohne Hintergrund dieselbe Dauer, auch wenn der Maildienst laenger braucht als die Mindestdauer
for (const [aktion, schalter] of [['link_anfordern', 'linkTreffer'], ['formular_kuendigen', 'treffer']]) {
  const dauer = {};
  for (const hit of [true, false]) {
    const n = netz({ [schalter]: hit, mailDauer: 400 });
    const start = performance.now();
    await n.lauf({ aktion, email: MAIL }, { anon: true, warte: () => pause(100) });
    dauer[hit] = performance.now() - start;
  }
  pruefe(`Punkt 6: ${aktion} ohne Hintergrund antwortet bei langsamem Maildienst mit und ohne Abo gleich schnell`,
    Math.abs(dauer.true - dauer.false) < 150, { mit: Math.round(dauer.true), ohne: Math.round(dauer.false) });
}
{
  const n = netz({ mailDauer: 150 });
  await n.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { anon: true, warte: () => pause(20) });
  await pause(400);
  pruefe('Punkt 6: die Arbeit laeuft nach der Antwort zu Ende (Stripe gekuendigt, Mail raus, Vorgang abgeschlossen)',
    n.mails().length === 1 && n.aufrufe.some((a) => a.url.endsWith('abo_kuendigung_abschliessen') && JSON.parse(a.body).p_stand === 'ausgefuehrt'));
}
// Punkt 7: Mailbremse nimmt nur die Mail, nie die Kuendigung
{
  const n = netz({ mailFrei: false });
  const aufgaben = [];
  const a = await n.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { anon: true, hintergrund: (p) => aufgaben.push(p) });
  await Promise.all(aufgaben);
  pruefe('Punkt 7: Mailbremse erreicht: Erklaerung bestaetigt (200), bei Stripe gekuendigt, nur keine weitere Mail',
    a.status === 200 && /Eingegangen am/.test(json(a).erklaerung) && n.mails().length === 0
    && n.aufrufe.some((x) => x.url.includes('/v1/subscriptions/') && x.methode === 'POST') && n.log.some((z) => /mail_gebremst/.test(z)), n.log);
}
// P6: Freitext eines Unbekannten geht ohne Link an die Kontoadresse; auf der Seite und gespeichert steht er woertlich
{
  const n = netz();
  const aufgaben = [];
  const a = await n.lauf({ aktion: 'formular_kuendigen', email: MAIL, art: 'ausserordentlich', grund: 'Siehe https://boese.example/probe', name: 'www.boese.example' },
    { anon: true, hintergrund: (p) => aufgaben.push(p) });
  await Promise.all(aufgaben);
  const text = n.mails()[0] && n.mails()[0].text;
  const gespeichert = n.aufrufe.filter((x) => x.url.endsWith('abo_kuendigung_abschliessen')).map((x) => JSON.parse(x.body).p_erklaerung).pop();
  pruefe('P6: Formular-Mail an die Kontoadresse traegt keine Links aus dem Freitext, Seite und Nachweis bleiben woertlich',
    text && !/boese\.example/.test(text) && /boese\.example\/probe/.test(json(a).erklaerung) && /boese\.example\/probe/.test(gespeichert), text);
}
// Punkt 9: Nachholung scheitert neben einem laufenden neuen Abo
{
  const ALT = { abo_id: 'sub_Alt1', charge_id: 'ch_Alt1', betrag_cent: 1200, stand: 'offen' };
  const n = netz({ vorgemerkt: [ALT], altFehler: true });
  const a = await n.lauf({ aktion: 'widerrufen' });
  pruefe('Punkt 9: Nachholung gescheitert -> 200 fuer den Widerruf, aber die offene alte Erstattung steht in Antwort und Protokoll',
    a.status === 200 && json(a).erstattung_offen === 1 && n.log.some((z) => /erstattung_alt_offen/.test(z)), { k: json(a), log: n.log });
  pruefe('Punkt 9: die Mail nennt die noch offene alte Erstattung', n.mails().some((m) => /frühere Erstattung/.test(m.text)));
  n.s.altFehler = false;
  const b = await n.lauf({ aktion: 'widerrufen' });
  pruefe('Punkt 9: naechster Widerruf holt sie nach (Abo inzwischen beendet)', b.status === 200 && n.auftraege.every((x) => x.stand === 'erledigt'), { s: b.status, au: n.auftraege });
}
// Q3 D (Fund 3): vor dem Nachholen pruefen, ob die Erstattung bei Stripe schon da ist (Idempotency-Key vergessen)
{
  const ALT = { abo_id: 'sub_Alt1', charge_id: 'ch_Alt1', betrag_cent: 1403, stand: 'offen' };
  const lauf = async (o) => { const n = netz({ vorgemerkt: [ALT], subStatus: 'canceled', ...o }); const a = await n.lauf({ aktion: 'widerrufen' }); return { n, a, po: n.refunds().length, stand: n.auftraege[0].stand }; };
  const W = { id: 're_1', status: 'succeeded', amount: 1403, metadata: { grund: 'widerruf' } };
  for (const [name, refunds] of [['mit Kennzeichen', [W]], ['von Hand, gleicher Betrag', [{ ...W, metadata: {} }]], ['in Arbeit (pending)', [{ ...W, status: 'pending' }]]]) {
    const x = await lauf({ refunds });
    pruefe(`Q3-D: Erstattung ${name} schon da -> erledigt, keine zweite`, x.a.status === 200 && x.po === 0 && x.stand === 'erledigt', x.a);
  }
  for (const [name, refunds] of [['keine', []], ['gescheitert', [{ ...W, status: 'failed' }]], ['andere Kulanz', [{ ...W, amount: 200, metadata: {} }]]]) {
    const x = await lauf({ refunds });
    pruefe(`Q3-D: vorhandene Erstattung ${name} -> genau einmal erstatten`, x.a.status === 200 && x.po === 1 && x.stand === 'erledigt', x.a);
  }
  const x = await lauf({ refundsFehler: true });
  pruefe('Q3-D: Bestand nicht pruefbar -> nichts erstattet, offen, 503', x.a.status === 503 && x.po === 0 && x.stand === 'offen', x.a);
}
// Q3 C (Fund 2): nicht ausfuehren -> gespeichert, kein Stripe, sichtbar im Protokoll, ehrliche Mail
{
  const n = netz({ ausfuehren: false });
  const aufgaben = [];
  const a = await n.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { anon: true, hintergrund: (p) => aufgaben.push(p) });
  await Promise.all(aufgaben);
  pruefe('Q3-C: Ausfuehren gebremst: 200, kein Stripe, Protokoll formular_handpruefung, Mail verspricht nichts',
    a.status === 200 && !n.aufrufe.some((x) => x.url.includes('api.stripe.com')) && n.log.some((z) => /formular_handpruefung vorgang=7/.test(z))
    && n.mails().length === 1 && !/nichts mehr abgebucht/.test(n.mails()[0].text), n.log);
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
