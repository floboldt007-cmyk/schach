// Codex-Proben an #354 (02.12.2026, Kopf 7d20af8e, Vault "Codex-Pruefung Abo 354"): Server-Logik der Punkte 6, 7, 9 (und Q3 C, D)
// und P6 (Freitext). Die Datenbank-Punkte stehen in tests/server-abo-sql.test.mjs ("#354-..."). Laeuft ohne Netz, ohne Deno:
//   node tests/server-abo-codex354.test.mjs
import { verarbeite as beenden, kuendigungsParameter, erstattungCent, TAG_MS } from '../supabase/functions/_gemeinsam/abo-beenden.js';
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
  const s = { treffer: true, linkTreffer: true, mailFrei: true, mailDauer: 0, altFehler: false, refunds: [], subStatus: 'active', gezahlt: new Map(), vorgang: 7, keys: new Map(), widerrufe: [], ...o };
  const auftraege = (s.vorgemerkt || []).map((x) => ({ ...x }));
  const aufrufe = [];
  const f = async (url, opt = {}) => {
    aufrufe.push({ url, methode: opt.method || 'GET', body: opt.body, headers: opt.headers || {} });
    const sub = { id: 'sub_Neu1', customer: 'cus_P1', status: s.subStatus, start_date: START,
      items: { data: s.ohnePeriode ? [] : [{ current_period_start: START, current_period_end: ENDE }] }, cancel_at: s.cancelAt || null, cancel_at_period_end: !!s.zumEnde, canceled_at: s.gekuendigtAm || null };
    if (url === RESEND_API) { if (s.mailDauer) await pause(s.mailDauer); return ant(200, { id: 'mail_x' }); }
    const name = url.startsWith(`${BASIS}/rest/v1/rpc/`) ? url.split('/').pop() : null;
    const d = name ? JSON.parse(opt.body) : null;
    if (name === 'abo_formular_eingang') {
      return ant(200, [{ vorgang: s.vorgang++, user_id: s.treffer ? UID : null, email: s.treffer ? MAIL : null, mail_frei: s.treffer && s.mailFrei, ausfuehren: s.treffer && (typeof s.ausfuehren === 'function' ? s.ausfuehren() : s.ausfuehren !== false) }]);
    }
    if (name === 'abo_link_anlegen') return ant(200, s.linkTreffer);
    if (name === 'abo_lauf_nehmen') return ant(200, s.besetzt ? null : '3f0c1a52-7b1d-4c8e-9a64-1d2e3f405162');
    if (name === 'abo_lauf_darf') return ant(200, s.gilt !== false ? 'ok' : 'abgelaufen');
    if (name === 'abo_lauf_gilt') return ant(200, s.gilt !== false);
    if (name === 'abo_kuendigung_abschliessen' && d.p_stand === 'ausgefuehrt' && s.abschlussNein) return ant(200, false);
    if (name === 'abo_kuendigung_eingang') return ant(200, s.vorgang++);
    if (name === 'abo_link_pruefen') return ant(200, [{ user_id: UID, email: MAIL }]);
    if (name === 'abo_widerruf_eingang') {
      if (s.eingangFehler) return ant(503, {});
      let w = s.widerrufe.find((x) => x.abo_id === d.p_abo);
      if (!w) { w = { id: s.vorgang++, abo_id: d.p_abo, erstattet_cent: d.p_erstattet, erstellt_am: new Date(T0 - 3600000).toISOString(), stand: 'eingegangen' }; s.widerrufe.push(w); }
      if (w.stand === 'eingegangen') w.erstattet_cent = w.erstattet_cent ?? d.p_erstattet;
      return ant(200, w.id);
    }
    if (name === 'abo_widerruf_abschliessen') { s.widerrufe.forEach((x) => { if (x.id === d.p_id) Object.assign(x, { stand: 'ausgefuehrt', erstattet_cent: d.p_erstattet, mail: d.p_mail }); }); return ant(204); }
    if (name === 'abo_erstattung_offen') return ant(200, auftraege.filter((x) => ['offen', 'hand'].includes(x.stand)));
    if (name === 'abo_erstattung_beanspruchen') {
      if (s.claimFehler) return ant(s.claimFehler, {});
      const x = auftraege.find((y) => y.abo_id === d.p_abo && y.stand === 'offen');
      if (x) x.lauf = true;
      return ant(200, !!x);
    }
    if (name === 'abo_erstattung_pruefen') { auftraege.forEach((x) => { if (x.abo_id === d.p_abo) x.stand = 'pruefen'; }); return ant(204); }
    if (name === 'abo_erstattung_vormerken') {
      if (!auftraege.some((x) => x.abo_id === d.p_abo)) auftraege.push({ abo_id: d.p_abo, charge_id: d.p_charge, betrag_cent: d.p_betrag, stand: 'offen' });
      return ant(200, auftraege.filter((x) => x.abo_id === d.p_abo));
    }
    if (name === 'abo_erstattung_erledigt') { auftraege.forEach((x) => { if (x.abo_id === d.p_abo) x.stand = 'erledigt'; }); return ant(204); }
    if (name === 'abo_ruecknahme_anlegen') {
      if (s.ruecknahmeFehler) return ant(503, {});
      s.ruecknahme = { hash: d.p_hash, vorgang: d.p_vorgang, ende: d.p_ende, gesetzt: d.p_gesetzt, vorher: d.p_vorher, ablauf: d.p_ablauf };
      return ant(200, true);
    }
    if (name === 'abo_ruecknahme_greifen') {
      const r = s.ruecknahme;
      const grund = s.ruecknahmeGrund || (!r || r.hash !== d.p_hash ? 'ungueltig' : r.benutzt ? 'benutzt' : 'ok');
      return ant(200, [grund === 'ok' ? { grund, vorgang: r.vorgang, user_id: UID, abo_id: r.abo || 'sub_Neu1', ende: r.ende, gesetzt: r.gesetzt, vorher: r.vorher, lauf: '3f0c1a52-7b1d-4c8e-9a64-1d2e3f405162' } : { grund }]);
    }
    if (name === 'abo_ruecknahme_pruefen') return ant(200, s.darf || 'ok');
    if (name === 'abo_ruecknahme_abschliessen') {
      if (s.abschlussFehler) { s.abschlussFehler--; return ant(503, {}); }
      if (s.inzwischenNeuer) return ant(200, 'konflikt');
      s.ruecknahme.benutzt = true;
      return ant(200, 'fertig');
    }
    if (name) return ant(204);
    if (url === `${BASIS}/auth/v1/user`) return ant(200, { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' });
    if (url.startsWith(`${BASIS}/rest/v1/abos?`)) {
      return ant(200, [{ status: 'aktiv', abo_id: 'sub_Neu1', kunde_id: 'cus_P1', quelle: 'stripe', gueltig_bis: new Date(s.bisDb || ENDE * 1000).toISOString() }]);
    }
    if (url.startsWith(`${BASIS}/rest/v1/abo_vorgaenge?`)) return s.lesenFehler ? ant(503, {}) : ant(200, /art=eq.widerruf/.test(url) ? s.widerrufe.filter((x) => x.stand === 'eingegangen') : []);
    if (url.includes('/v1/subscriptions/')) {
      if (opt.method === 'DELETE') { if (s.delWirktAber) { const w = s.delWirktAber; s.delWirktAber = null; s.subStatus = 'canceled'; s.subFehler = w.danach || 0; if (w.einmal) s.subEinmal = 503; return ant(w.status, {}); } if (s.delOhneWirkung) return ant(s.delOhneWirkung, sub); s.subStatus = 'canceled'; if (s.delLeer) return ant(200, {}); return ant(200, { ...sub, status: 'canceled' }); }
      if (opt.method === 'POST') {
        const p = new URLSearchParams(opt.body);
        // wie Stripe: derselbe Key liefert die alte Antwort, ohne noch einmal zu wirken
        const key = opt.headers['Idempotency-Key'];
        if (s.keys.has(key)) return ant(200, s.keys.get(key));
        if (s.postFehler) { s.postFehler--; return ant(400, { error: { code: 'x' } }); }
        s.zumEnde = p.get('cancel_at_period_end') === 'true';
        s.cancelAt = s.zumEnde ? ENDE : Number(p.get('cancel_at')) || null;
        s.zeit = (s.zeit || START + 100) + 1;
        s.gekuendigtAm = s.cancelAt ? s.zeit : null; // wie Stripe: Zeitpunkt der letzten Kuendigung
        const neu = { ...sub, cancel_at_period_end: s.zumEnde, cancel_at: s.cancelAt };
        s.keys.set(key, neu);
        if (s.postAbriss) { s.postAbriss = false; throw new Error('netz'); }
        if (s.nachPost) s.nachPost(s);
        return ant(200, neu);
      }
      if (s.subEinmal) { const x = s.subEinmal; s.subEinmal = 0; return ant(x, {}); }
      if (s.subFehler) return ant(s.subFehler, {});
      return ant(200, sub);
    }
    if (url.includes('/v1/charges?')) {
      return s.chargesFehler ? ant(503, {}) : ant(200, { data: [...(s.spaeteZahlung ? [s.spaeteZahlung] : []), { id: 'ch_Neu1', paid: true, status: 'succeeded', amount: 3000, amount_refunded: 0, ...s.zahlung, created: START + 5, subscription: 'sub_Neu1' }], has_more: false });
    }
    if (url.includes('/v1/charges/')) return s.chargeFehler ? ant(503, {}) : ant(200, { id: url.split('/').pop(), amount: s.chargeBetrag || 3000, amount_refunded: s.schonZurueck || 0 });
    if (url.includes('/v1/refunds?')) {
      if (s.refundsFehler) return ant(503, {});
      const data = [...s.refunds];
      if (s.nachListe) s.nachListe(s, auftraege);
      return ant(200, { data, has_more: !!s.mehr });
    }
    if (url.endsWith('/v1/refunds')) {
      const schluessel = opt.headers['Idempotency-Key'];
      const p = new URLSearchParams(opt.body);
      if (p.get('charge') === 'ch_Alt1' && s.altFehler) return ant(503, {});
      await pause(5);
      if (s.vorPost) s.vorPost(s);
      if (!s.gezahlt.has(schluessel)) s.gezahlt.set(schluessel, Number(p.get('amount')));
      return ant(200, { id: 're_1', status: s.neuStatus || 'succeeded',
        charge: p.get('expand[]') === 'charge' ? { id: p.get('charge'), amount_refunded: (s.schonZurueck || 0) + Number(p.get('amount')) } : p.get('charge') });
    }
    return ant(404, {});
  };
  const log = [];
  const lauf = (daten, { anon = false, hintergrund, warte, jetzt = T0 } = {}) => beenden(
    { methode: 'POST', koerper: JSON.stringify(daten), autorisierung: anon ? '' : `Bearer ${JWT}` }, UMG,
    { fetch: f, jetzt, zufall: (b) => b.fill(7), hintergrund, warte, protokoll: (z) => log.push(z) });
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
  const gespeichert = n.aufrufe.filter((x) => x.url.endsWith('abo_kuendigung_abschliessen') && JSON.parse(x.body).p_stand !== null).map((x) => JSON.parse(x.body).p_erklaerung).pop();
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
  const eins = (x) => x.n.s.gezahlt.size;
  let x = await lauf({ refunds: [W] });
  pruefe('Q4: eigener Refund, gleicher Betrag, succeeded -> erledigt, keine zweite', x.a.status === 200 && eins(x) === 0 && x.stand === 'erledigt', x.a);
  for (const [name, refunds] of [['keine', []], ['failed', [{ ...W, status: 'failed' }]], ['canceled', [{ ...W, status: 'canceled' }]]]) {
    x = await lauf({ refunds });
    pruefe(`Q4: vorhanden: ${name} -> genau einmal erstatten`, x.a.status === 200 && eins(x) === 1 && x.stand === 'erledigt', x.a);
    if (refunds.length) pruefe(`Q4: nach ${name} ein neuer Idempotency-Key (der alte liefert nur den gescheiterten Refund)`, [...x.n.s.gezahlt.keys()][0] === 'crownmate-widerruf-erstattung-sub_Alt1-nach-re_1');
  }
  // alles andere: nichts zahlen, offen, Handpruefung, kein 503 in Schleife; beim Nachholen UND beim laufenden Widerruf
  const HAND = [['pending', [{ ...W, status: 'pending' }]], ['requires_action', [{ ...W, status: 'requires_action' }]], ['Kennzeichen, 1 Cent', [{ ...W, amount: 1 }]],
    ['von Hand, gleicher Betrag', [{ ...W, metadata: {} }]], ['von Hand voll', [{ ...W, amount: 3000, metadata: {} }]],
    ['zwei Teile von Hand', [{ id: 're_a', amount: 700, status: 'succeeded' }, { id: 're_b', amount: 703, status: 'succeeded' }]]];
  const faelle = [...HAND.map(([n, refunds]) => [n, { refunds }]), ['weitere Seite', { refunds: [], mehr: true }], ['nicht lesbar', { refundsFehler: true }]];
  for (const [name, o] of faelle) {
    x = await lauf(o);
    const y = await x.n.lauf({ aktion: 'widerrufen' });
    pruefe(`Q4: Nachholen, ${name} -> nichts zahlen, offen, 200 mit Handpruefung (auch beim zweiten Mal)`,
      x.a.status === 200 && y.status === 200 && json(x.a).handpruefung === true && json(x.a).erstattet_cent === null && json(x.a).erstattung_offen === 1
      && eins(x) === 0 && x.stand === 'offen' && x.n.log.some((z) => /erstattung_handpruefung abo=sub_Alt1/.test(z)), { a: x.a, log: x.n.log });
    const n = netz(o);
    const l = await n.lauf({ aktion: 'widerrufen' });
    pruefe(`Q4: laufender Widerruf, ${name} -> Abo beendet, nichts gezahlt, 200 mit Handpruefung, Mail mit Frist`,
      l.status === 200 && json(l).handpruefung === true && json(l).erstattet_cent === null && n.s.subStatus === 'canceled' && n.s.gezahlt.size === 0
      && n.auftraege[0].stand === 'offen' && n.mails().some((m) => /spätestens 14 Tage/.test(m.text)), l);
  }
  for (const neuStatus of ['pending', 'failed']) {
    const n = netz({ neuStatus });
    const l = await n.lauf({ aktion: 'widerrufen' });
    pruefe(`Q4: Stripe nimmt die Erstattung an, aber ${neuStatus} -> nicht als erledigt melden`, l.status === 200 && json(l).erstattet_cent === null && n.auftraege[0].stand === 'offen', l);
  }
  {
    const n = netz();
    const [a, b] = await Promise.all([n.lauf({ aktion: 'widerrufen' }), n.lauf({ aktion: 'widerrufen' })]);
    pruefe('Q4: zwei gleichzeitige Widerrufe -> eine Erstattung (gleicher Idempotency-Key, gleicher Betrag)',
      a.status === 200 && b.status === 200 && n.s.gezahlt.size === 1 && n.auftraege.length === 1 && n.auftraege[0].stand === 'erledigt', { a, b, g: [...n.s.gezahlt] });
  }
  {
    const n = netz({ altFehler: true, vorgemerkt: [ALT], subStatus: 'canceled' });
    pruefe('Q4: Stripe beim Erstatten nicht erreichbar bleibt 503 (erneut versuchen hilft)', (await n.lauf({ aktion: 'widerrufen' })).status === 503);
  }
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

// Q5 K1 (7a): Das Formular ohne Anmeldung schiebt ein Kuendigungsende nie nach hinten
{
  const SPAET = '2027-06-30';
  const form = async (n, daten = {}) => {
    const aufgaben = [];
    const a = await n.lauf({ aktion: 'formular_kuendigen', email: MAIL, ...daten }, { anon: true, hintergrund: (p) => aufgaben.push(p) });
    await Promise.all(aufgaben);
    return a;
  };
  const posts = (n) => n.aufrufe.filter((x) => x.url.includes('/v1/subscriptions/') && x.methode === 'POST').length;
  const abschluss = (n) => n.aufrufe.filter((x) => x.url.endsWith('abo_kuendigung_abschliessen') && JSON.parse(x.body).p_stand !== null).map((x) => JSON.parse(x.body)).pop() || {};
  for (const [name, stand, daten] of [['zum Periodenende gekuendigt, spaeterer Wunschtag', { zumEnde: true, cancelAt: ENDE }, { zeitpunkt: SPAET }],
    ['nur cancel_at_period_end gesetzt (cancel_at leer)', { zumEnde: true }, { zeitpunkt: SPAET }],
    ['frueheres cancel_at, Formular zum Periodenende', { cancelAt: ENDE - 86400 }, {}], ['gleiches Ende', { cancelAt: ENDE }, {}]]) {
    const n = netz(stand);
    const a = await form(n, daten);
    const z = abschluss(n);
    pruefe(`Q5-K1: ${name} -> nichts an Stripe, als gekuendigt bestaetigt, bisheriges Ende in Mail und Nachweis`,
      a.status === 200 && posts(n) === 0 && z.p_stand === 'ausgefuehrt' && Date.parse(z.p_wirksam) === (stand.cancelAt || ENDE) * 1000
      && n.mails().length === 1 && n.log.some((l) => /schon_gekuendigt/.test(l)), { p: posts(n), z, l: n.log });
  }
  for (const subFehler of [500, 403]) {
    const n = netz({ subFehler });
    const a = await form(n, { zeitpunkt: SPAET });
    pruefe(`Q5-K1: Abo nicht lesbar (${subFehler}) -> nichts an Stripe, Handpruefung, Mail verspricht nichts`, a.status === 200 && posts(n) === 0
      && abschluss(n).p_stand === 'eingegangen' && n.log.some((l) => /formular_handpruefung vorgang=7/.test(l)) && n.mails().length === 1 && /noch nicht ausgeführt/.test(n.mails()[0].text), { z: abschluss(n), l: n.log });
  }
  {
    const n = netz({ cancelAt: ENDE + 60 * 86400 });
    await form(n);
    pruefe('Q5-K1: spaeteres Ende bisher, Formular frueher -> erlaubt (Periodenende)', posts(n) === 1 && n.s.zumEnde === true);
    const u = netz({ zumEnde: true, ohnePeriode: true });
    await form(u, { zeitpunkt: SPAET });
    pruefe('Q5-K1: cancel_at_period_end, Periodenende unbekannt -> nichts an Stripe', posts(u) === 0);
    const m = netz();
    await form(m, { zeitpunkt: SPAET });
    pruefe('Q6-W6: ungekuendigt, spaeterer Wunschtag ohne Anmeldung -> gespeichert, nichts an Stripe, Handpruefung', posts(m) === 0
      && m.log.some((l) => /formular_handpruefung/.test(l)) && abschluss(m).p_stand === 'fehlgeschlagen' && /noch nicht ausgeführt/.test(m.mails()[0].text) && !/frühestmöglichen/.test(m.mails()[0].text), m.mails()[0]);
    const v = netz({ ohnePeriode: true });
    await form(v, { zeitpunkt: SPAET });
    pruefe('Q6-W6: Periodenende unbekannt, Wunschtag -> nichts an Stripe', posts(v) === 0);
    const w = netz({ ohnePeriode: true, cancelAt: START + 6 * 86400 });
    await form(w);
    pruefe('Q6-W5: neues Ende unbekannt, bisheriges vorhanden -> nichts an Stripe', posts(w) === 0 && w.s.cancelAt === START + 6 * 86400);
    const vk = netz({ ohnePeriode: true });
    await form(vk, { zeitpunkt: new Date(T0 + 5 * TAG_MS).toISOString().slice(0, 10) });
    pruefe('Q6-W6: Periodenende unbekannt, auch frueher Wunschtag -> nichts an Stripe', posts(vk) === 0);
    const st = netz({ bisDb: ENDE * 1000 + 400 * TAG_MS });
    await form(st, { zeitpunkt: SPAET });
    pruefe('Q6-W6: Laufzeit in der Datenbank veraltet -> Stripe-Periodenende zaehlt, nichts an Stripe', posts(st) === 0);
    const fr = netz();
    await form(fr, { zeitpunkt: new Date(T0 + 5 * TAG_MS).toISOString().slice(0, 10) });
    pruefe('Q6-W6: Wunschtag vor dem Periodenende -> weiter automatisch zum Periodenende', posts(fr) === 1 && fr.s.zumEnde);
    const o = netz({ zumEnde: true, cancelAt: ENDE });
    await o.lauf({ aktion: 'kuendigen', zeitpunkt: SPAET });
    pruefe('Q5-K1 (B11): auch angemeldet schiebt ein Wunschtag das Ende nie nach hinten', posts(o) === 0 && o.s.cancelAt === ENDE);
  }
  {
    // Wettlauf: die Datenbank gibt je Abo nur EIN Formular frei (abo_formular_eingang, Test Q3-C/Q4 in server-abo-sql)
    let frei = 1;
    const n = netz({ ausfuehren: () => frei-- > 0 });
    await Promise.all([form(n), form(n, { zeitpunkt: SPAET })]);
    pruefe('Q5-K1: zwei Formulare gleichzeitig -> ein Stripe-Aufruf, Ende bleibt Periodenende', posts(n) === 1 && n.s.zumEnde && n.s.cancelAt === ENDE, { p: posts(n), c: n.s.cancelAt });
    const m = netz({ postFehler: 1 });
    await form(m);
    await form(m);
    await form(m, { zeitpunkt: SPAET });
    pruefe('Q5-K1: Fehlversuch, dann Erfolg, dann spaeterer Wunschtag -> Ende bleibt', m.s.zumEnde && m.s.cancelAt === ENDE && posts(m) === 2, { p: posts(m), c: m.s.cancelAt });
  }
}
// Q6 (7a): Idempotency-Key je Vorgang und Gegenlesen; die Attrappe antwortet idempotent wie Stripe
{
  const TOKEN = 'a'.repeat(64);
  const SPAET = '2027-06-30';
  const WEGE = {
    angemeldet: (n, d = {}) => n.lauf({ aktion: 'kuendigen', ...d }),
    link: (n, d = {}) => n.lauf({ aktion: 'link_kuendigen', token: TOKEN, ...d }, { anon: true }),
    formular: async (n, d = {}) => {
      const auf = [];
      const a = await n.lauf({ aktion: 'formular_kuendigen', email: MAIL, ...d }, { anon: true, hintergrund: (p) => auf.push(p) });
      await Promise.all(auf);
      return a;
    },
  };
  const ab = (n) => n.aufrufe.filter((x) => x.url.endsWith('abo_kuendigung_abschliessen') && JSON.parse(x.body).p_stand !== null).map((x) => JSON.parse(x.body).p_stand);
  const keys = (n) => [...n.s.keys.keys()];
  for (const [weg, g] of Object.entries(WEGE)) {
    let n = netz();
    const a = await g(n);
    n.s.zumEnde = false; n.s.cancelAt = null;
    const b = await g(n);
    pruefe(`Q6: ${weg}: kuendigen, zuruecknehmen, kuendigen -> wirklich gekuendigt`, a.status === 200 && b.status === 200 && n.s.zumEnde === true && ab(n).join() === 'ausgefuehrt,ausgefuehrt' && keys(n).length === 2, { ab: ab(n), k: keys(n) });
    if (weg !== 'formular') {
      n = netz();
      await g(n, { zeitpunkt: SPAET });
      await g(n);
      const c = await g(n, { zeitpunkt: SPAET });
      pruefe(`Q6: ${weg}: Termin A, Periodenende, Termin A -> Handpruefung, Periodenende bleibt (B11)`, c.status === 200 && json(c).hand === true && n.s.cancelAt === ENDE && n.s.zumEnde, n.s.cancelAt);
    }
    n = netz({ postAbriss: true });
    await g(n);
    pruefe(`Q6: ${weg}: Antwort reisst ab -> Wiederholung mit gleichem Key, ausgefuehrt`, keys(n).length === 1 && n.s.zumEnde && ab(n).pop() === 'ausgefuehrt', ab(n));
    n = netz();
    const d = await Promise.all([g(n), g(n)]);
    pruefe(`Q6: ${weg}: Doppelklick -> gekuendigt, beide 200`, d.every((x) => x.status === 200) && n.s.zumEnde === true);
    for (const [name, nachPost] of [['Stand zeigt die Kuendigung nicht', (s) => { s.zumEnde = false; s.cancelAt = null; }],
      ['Gegenlesen nicht moeglich', (s) => { s.subFehler = 503; }], ['spaeteres Ende dazwischen', (s) => { s.zumEnde = false; s.cancelAt = ENDE + 9e6; }]]) {
      n = netz({ nachPost });
      const e = await g(n);
      pruefe(`Q6: ${weg}: ${name} -> nie "gekuendigt", Vorgang bleibt eingegangen`, e.status === 200 && !json(e).wirksam_zum && (weg === 'formular' || json(e).hand === true)
        && ab(n).join() === 'eingegangen' && n.mails().every((m) => !/danach wird nichts mehr abgebucht/.test(m.text))
        && !n.aufrufe.some((x) => x.url.endsWith('abo_link_verbrauchen')), { s: e.status, ab: ab(n), m: n.mails() });
    }
  }
  {
    const n = netz({ nachPost: (s) => { s.subEinmal = 503; } });
    const a = await n.lauf({ aktion: 'kuendigen' });
    pruefe('Q6: Gegenlesen hakt einmal -> zweiter Versuch, ausgefuehrt', a.status === 200 && ab(n).join() === 'ausgefuehrt', a);
  }
  for (const [name, o, status] of [['DELETE 200 ohne Wirkung', { delOhneWirkung: 200 }, 503], ['DELETE 404, Abo laeuft aber', { delOhneWirkung: 404 }, 503],
    ['DELETE 200 leer, Gegenlesen zeigt canceled', { delLeer: true }, 200]]) {
    const n = netz(o);
    const a = await n.lauf({ aktion: 'widerrufen' });
    pruefe(`Q6: Widerruf ${name} -> ${status === 200 ? 'beendet' : 'nur gespeichert'}`, a.status === 200 && (status === 200 ? !json(a).hand : json(a).hand === true && n.s.gezahlt.size === 0 && n.mails().every((m) => /noch nicht ausgeführt/.test(m.text))), a);
  }
}
// Q5 W2: schon (teilweise) erstattete Zahlung oder offener Auftrag -> nie "0,00 EUR"
{
  const EIGEN = { abo_id: 'sub_Neu1', charge_id: 'ch_Neu1', betrag_cent: 1403, stand: 'offen' };
  for (const [name, o] of [['Charge voll erstattet', { zahlung: { refunded: true, amount_refunded: 3000 } }],
    ['Charge voll erstattet, Auftrag offen', { zahlung: { refunded: true, amount_refunded: 3000 }, vorgemerkt: [EIGEN] }],
    ['Betrag 0 nach Teilerstattung', { zahlung: { amount_refunded: 2999 } }],
    ['keine Zahlung gelistet, Auftrag offen', { zahlung: { paid: false }, vorgemerkt: [EIGEN] }]]) {
    const n = netz({ refunds: [{ id: 're_h', amount: 3000, status: 'succeeded', metadata: {} }], ...o });
    const a = await n.lauf({ aktion: 'widerrufen' });
    pruefe(`Q5-W2: ${name} -> Abo beendet, erstattet null, Handpruefung, nie 0,00 in der Mail`, a.status === 200 && json(a).erstattet_cent === null
      && json(a).handpruefung === true && n.s.subStatus === 'canceled' && n.s.gezahlt.size === 0 && n.mails().length === 1 && !/0,00/.test(n.mails()[0].text), { a, m: n.mails()[0] });
  }
  const n = netz({ zahlung: { paid: false } });
  const a = await n.lauf({ aktion: 'widerrufen' });
  pruefe('Q5-W2: wirklich nichts bezahlt -> weiter 0, keine Handpruefung', json(a).erstattet_cent === 0 && !json(a).handpruefung);
}

// Q7 W8: Wunschtag am Berliner Kalendertag des Periodenendes ist das Periodenende
{
  const bis = Date.UTC(2026, 11, 29, 12);
  const p = (tag, b = bis) => kuendigungsParameter({ art: 'ordentlich', grund: '', zeitpunkt: Date.parse(tag + 'T23:00:00Z'), tag, laeuftBis: b });
  pruefe('Q7-W8: gleicher Kalendertag -> Periodenende, naechster Tag -> cancel_at', p('2026-12-29').get('cancel_at_period_end') === 'true' && p('2026-12-30').has('cancel_at'));
  pruefe('Q7-W8: Berliner Tag zaehlt, nicht UTC (23:30 UTC ist schon der 30.)', p('2026-12-30', Date.UTC(2026, 11, 29, 23, 30)).get('cancel_at_period_end') === 'true');
  const n = netz();
  const a = await n.lauf({ aktion: 'kuendigen', zeitpunkt: '2026-12-29' });
  pruefe('Q7-W8: angemeldet -> Periodenende, keine Pruefung', a.status === 200 && n.s.zumEnde && json(a).pruefung === false, a);
  const f = netz();
  const auf = [];
  await f.lauf({ aktion: 'formular_kuendigen', email: MAIL, zeitpunkt: '2026-12-29' }, { anon: true, hintergrund: (x) => auf.push(x) });
  await Promise.all(auf);
  pruefe('Q7-W8: Formular -> Periodenende automatisch', f.s.zumEnde === true && f.s.cancelAt === ENDE);
}
// Q7 W9: cancel_at gesetzt, Periodenende unbekannt, Formular "naechstmoeglich": nicht als ausgefuehrt melden
{
  const n = netz({ ohnePeriode: true, cancelAt: ENDE + 9e6 });
  const auf = [];
  await n.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { anon: true, hintergrund: (x) => auf.push(x) });
  await Promise.all(auf);
  const st = n.aufrufe.filter((x) => x.url.endsWith('abo_kuendigung_abschliessen') && JSON.parse(x.body).p_stand !== null).map((x) => JSON.parse(x.body).p_stand);
  // B14: ohne lesbare Periode bleibt die Erklaerung gespeichert (periode_unlesbar), Betreiber gemeldet
  pruefe('Q7-W9: Handpruefung, nichts an Stripe', st.join() === 'eingegangen' && n.aufrufe.some((x) => x.url.endsWith('abo_vorgang_pruefen') && JSON.parse(x.body).p_grund === 'periode_unlesbar') && n.s.keys.size === 0 && /noch nicht ausgeführt/.test(n.mails()[0].text), st);
}
// Q7 W10: zwei Kuendigungen in derselben Minute haben verschiedene Mail-Keys
{
  const n = netz();
  await n.lauf({ aktion: 'kuendigen' });
  await n.lauf({ aktion: 'kuendigen', zeitpunkt: '2027-06-30', email: 'zweit@example.invalid' });
  const k = n.aufrufe.filter((x) => x.url === RESEND_API).map((x) => x.headers['Idempotency-Key']);
  pruefe('Q7-W10: Mail-Key je Vorgang und Empfaenger', k.length === 3 && new Set(k).size === 3 && k.every((x) => /^kuendigung-(offen-)?v\d+-\d$/.test(x)), k);
}
// Q7 W11: Widerrufserklaerung VOR dem DELETE gespeichert; nach einem 503 mit wirksamem DELETE geht Nachweis und Mail raus
{
  const W = { aktion: 'widerrufen' };
  const n = netz();
  await n.lauf(W);
  const i = (x) => n.aufrufe.findIndex(x);
  pruefe('Q7-W11: Erklaerung vor DELETE gespeichert, danach abgeschlossen', i((x) => x.url.endsWith('abo_widerruf_eingang')) >= 0
    && i((x) => x.url.endsWith('abo_widerruf_eingang')) < i((x) => x.methode === 'DELETE') && n.s.widerrufe.length === 1 && n.s.widerrufe[0].stand === 'ausgefuehrt'
    && n.s.widerrufe[0].erstattet_cent === 2700 && n.s.widerrufe[0].mail === true, n.s.widerrufe);
  const e = netz({ eingangFehler: true });
  pruefe('Q7-W11: nicht speicherbar -> 503, nichts beendet', (await e.lauf(W)).status === 503 && e.s.subStatus === 'active');
  for (const [name, o] of [['DELETE 503 aber wirksam', { delWirktAber: { status: 503 } }], ['DELETE 404, Gegenlesen weg', { delWirktAber: { status: 404, danach: 503 } }],
    ['ohne Zahlung', { delWirktAber: { status: 503 }, zahlung: { paid: false } }], ['danach 404', { delWirktAber: { status: 503 }, spaeter: 404 }],
    ['schon von Hand erstattet', { delWirktAber: { status: 503 }, zahlung: { refunded: true, amount_refunded: 3000 } }]]) {
    const m = netz(o);
    const a = await m.lauf(W);
    m.s.subFehler = o.spaeter || 0;
    const b = await m.lauf(W);
    const c = await m.lauf(W);
    const soll = name === 'ohne Zahlung' ? 0 : name.startsWith('schon') ? null : 2700;
    pruefe(`Q7-W11: ${name} -> erst nur gespeichert, dann 200 mit Nachweis und Mail, einmal erstattet, Eingang der ersten Erklaerung`, json(a).hand === true && b.status === 200 && !json(b).hand
      && json(b).erstattet_cent === soll && (soll !== null || json(b).handpruefung === true) && m.mails().length === 2 && m.s.gezahlt.size === (soll ? 1 : 0)
      && m.s.widerrufe.length === 1 && m.s.widerrufe[0].stand === 'ausgefuehrt' && json(b).eingang === m.s.widerrufe[0].erstellt_am && c.status === 409, { a: a.status, b, c: c.status, w: m.s.widerrufe });
  }
  const h = netz({ delWirktAber: { status: 404, einmal: true } });
  pruefe('Q7-W11: Gegenlesen hakt einmal -> sofort 200', (await h.lauf(W)).status === 200);
  const v = netz({ subEinmal: 503 });
  pruefe('Q7-W11: erstes Lesen hakt einmal -> sofort 200', (await v.lauf(W)).status === 200);
  const l = netz({ delWirktAber: { status: 503 } });
  await l.lauf(W);
  l.s.lesenFehler = true;
  pruefe('Q7-W11: offene Erklaerung nicht lesbar -> 503, kein 409', (await l.lauf(W)).status === 503);
  const d = netz();
  await Promise.all([d.lauf(W), d.lauf(W)]);
  pruefe('Q7-W11/W12: zwei gleichzeitige Widerrufe -> ein Nachweis', d.s.widerrufe.length === 1);
}

// Codex d1dc4bcf Befund 1: rechtzeitig gespeicherter Widerruf wird nach Fristende weitergefuehrt (Eingang am Server zaehlt)
{
  const W = { aktion: 'widerrufen' };
  const SPAET = { jetzt: START * 1000 + 17 * TAG_MS };
  for (const status of [503, 500]) {
    const n = netz({ delOhneWirkung: status });
    const a = await n.lauf(W);
    n.s.delOhneWirkung = null;
    const b = await n.lauf(W, SPAET);
    const c = await n.lauf(W, SPAET);
    pruefe(`R3-1: rechtzeitig gespeichert, Beenden scheitert (${status}), nach Fristende -> beendet, einmal erstattet (Betrag vom Eingang), Nachweis und Mail mit Eingang`,
      json(a).hand === true && b.status === 200 && json(b).erstattet_cent === 2700 && json(b).eingang === n.s.widerrufe[0].erstellt_am && n.s.subStatus === 'canceled'
      && n.s.gezahlt.size === 1 && n.s.widerrufe.length === 1 && n.s.widerrufe[0].stand === 'ausgefuehrt' && n.mails().length === 2 && c.status === 409,
      { a: a.status, b, w: n.s.widerrufe, c: c.status });
  }
  {
    const n = netz({ chargesFehler: true });
    const a = await n.lauf(W);
    n.s.chargesFehler = false;
    const b = await n.lauf(W, SPAET);
    pruefe('R3-1: schon die Zahlung war nicht lesbar -> Erklaerung trotzdem gespeichert, nach Fristende weiter', json(a).hand === true && n.s.subStatus === 'canceled' && b.status === 200, { a, b });
    pruefe('R3-1: ohne Vormerkung zaehlt der Eingang fuer den anteiligen Betrag, nicht der zweite Klick',
      json(b).erstattet_cent === erstattungCent({ bezahlt: 3000, periodeStart: START, periodeEnde: ENDE, jetztS: (T0 - 3600000) / 1000 }), json(b));
  }
  {
    const n = netz();
    const a = await n.lauf(W, SPAET);
    pruefe('R3-1: nie erklaert, nach Fristende -> weiter 409, nichts beendet, der Eingang bleibt als Nachweis (8eb2bf68 Auflage)', a.status === 409 && json(a).fehler === 'frist_vorbei' && n.aufrufe.some((x) => x.url.endsWith('abo_vorgang_pruefen') && JSON.parse(x.body).p_grund === 'frist_vorbei' && JSON.parse(x.body).p_fehlt) && n.s.subStatus === 'active');
    const zu = netz({ widerrufe: [{ id: 3, abo_id: 'sub_Neu1', erstattet_cent: null, erstellt_am: new Date(SPAET.jetzt - 3600000).toISOString(), stand: 'eingegangen' }] });
    pruefe('R3-1: gespeichert, aber Eingang erst nach der Frist -> 409', (await zu.lauf(W, SPAET)).status === 409 && zu.s.subStatus === 'active');
    const les = netz({ lesenFehler: true });
    pruefe('R3-1: gespeicherte Erklaerung nicht lesbar -> 503 statt "Frist vorbei"', (await les.lauf(W, SPAET)).status === 503 && les.s.subStatus === 'active');
  }
  {
    // Die Frist lief am Eingang noch, die Speicherzeit der Datenbank liegt Sekunden dahinter
    const grenze = START * 1000 + 15 * TAG_MS;
    const n = netz({ widerrufe: [{ id: 3, abo_id: 'sub_Neu1', erstattet_cent: null, erstellt_am: new Date(grenze + 4000).toISOString(), stand: 'eingegangen' }] });
    pruefe('R3-1: Eingang in der letzten Sekunde, Speicherzeit knapp danach -> gilt', (await n.lauf(W, { jetzt: grenze + TAG_MS })).status === 200 && n.s.subStatus === 'canceled');
  }
  {
    const n = netz({ delOhneWirkung: 503 });
    await n.lauf(W);
    n.s.delOhneWirkung = null;
    n.s.spaeteZahlung = { id: 'ch_Folge1', paid: true, status: 'succeeded', amount: 3000, amount_refunded: 0, created: START + 31 * 86400, subscription: 'sub_Neu1' };
    const b = await n.lauf(W, { jetzt: START * 1000 + 32 * TAG_MS });
    pruefe('R3-1: nach dem Eingang wurde noch abgebucht -> erste Zahlung erstattet, Folgezahlung sichtbar zur Handpruefung, nie "fertig" gemeldet',
      b.status === 200 && json(b).handpruefung === true && json(b).erstattet_cent === null && n.refunds().join() === 'ch_Neu1' && n.s.subStatus === 'canceled'
      && n.log.some((z) => /erstattung_handpruefung abo=sub_Neu1 zahlung_nach_widerruf/.test(z)), { b, r: n.refunds(), l: n.log });
  }
}
// Codex d1dc4bcf Befund 2: Handerstattung und Automatik zahlen nie beide
{
  const W = { aktion: 'widerrufen' };
  const ALT = { abo_id: 'sub_Alt1', charge_id: 'ch_Alt1', betrag_cent: 1403, stand: 'offen' };
  // Flo haelt sich an die Anleitung: erst abo_erstattung_von_hand, zahlen nur bei 'hand'
  const vonHand = (s, au) => {
    const x = au.find((y) => y.abo_id === 'sub_Alt1');
    if (x.lauf) return;
    x.stand = 'hand';
    s.refunds.push({ id: 're_hand', amount: 1403, status: 'succeeded', metadata: {} });
    s.schonZurueck = 1403;
  };
  const summe = (n) => [...n.s.gezahlt.values()].reduce((a, b) => a + b, 0) + n.s.refunds.reduce((a, b) => a + b.amount, 0);
  {
    const n = netz({ vorgemerkt: [ALT], subStatus: 'canceled', refunds: [], nachListe: vonHand });
    const a = await n.lauf(W);
    pruefe('R3-2: Automatik hat die leere Liste gelesen, dann Handerstattung nach Anleitung -> genau einmal 1403', summe(n) === 1403 && a.status === 200, { s: summe(n), a });
  }
  {
    const n = netz({ vorgemerkt: [{ ...ALT, stand: 'hand' }], subStatus: 'canceled', refunds: [] });
    const a = await n.lauf(W);
    pruefe('R3-2: Auftrag in Flos Hand -> Automatik zahlt nie, 200 mit Handpruefung', a.status === 200 && json(a).handpruefung === true && json(a).erstattet_cent === null && n.s.gezahlt.size === 0 && n.auftraege[0].stand === 'hand', a);
  }
  {
    // Nicht nach Anleitung (Dashboard ohne Sperre) zwischen Liste und Charge: der frisch gelesene Rest bremst
    const n = netz({ vorgemerkt: [ALT], subStatus: 'canceled', refunds: [], nachListe: (s) => { s.schonZurueck = 1403; } });
    const a = await n.lauf(W);
    pruefe('R3-2: Charge direkt vor dem Refund neu gelesen, schon etwas zurueck -> nichts zahlen, Handpruefung', n.s.gezahlt.size === 0 && json(a).handpruefung === true && n.auftraege[0].stand === 'offen', a);
    const m = netz({ vorgemerkt: [ALT], subStatus: 'canceled', chargeBetrag: 1000 });
    await m.lauf(W);
    pruefe('R3-2: Auftrag groesser als der Rest der Zahlung -> nichts zahlen', m.s.gezahlt.size === 0);
    const o = netz({ vorgemerkt: [ALT], subStatus: 'canceled', chargeFehler: true });
    await o.lauf(W);
    pruefe('R3-2: Charge nicht lesbar -> nichts zahlen', o.s.gezahlt.size === 0 && o.auftraege[0].stand === 'offen');
    for (const claimFehler of [503, 404]) {
      const p = netz({ vorgemerkt: [ALT], subStatus: 'canceled', claimFehler });
      await p.lauf(W);
      pruefe(`R3-2: Sperre nicht zu bekommen (${claimFehler}) -> nichts zahlen`, p.s.gezahlt.size === 0 && p.auftraege[0].stand === 'offen');
    }
  }
  {
    // Restfenster (Stripe hat keine Sperre): Dashboard ohne Sperre zwischen letztem Lesen und Refund -> wenigstens sichtbar
    const n = netz({ vorgemerkt: [ALT], subStatus: 'canceled', vorPost: (s) => { s.schonZurueck = 1403; } });
    const a = await n.lauf(W);
    pruefe('R3-2: Restfenster getroffen -> nicht still erledigt, sondern stand pruefen, Protokoll, Handpruefung', n.auftraege[0].stand === 'pruefen'
      && json(a).handpruefung === true && n.log.some((z) => /erstattung_doppelt_pruefen abo=sub_Alt1/.test(z)), { a, au: n.auftraege, l: n.log });
  }
  {
    const n = netz();
    await n.lauf(W);
    const i = (re, m) => n.aufrufe.findIndex((x) => re.test(x.url) && (!m || x.methode === m));
    pruefe('R3-2: Reihenfolge Sperre, Refund-Liste, Charge, Refund', i(/beanspruchen$/) > 0 && i(/beanspruchen$/) < i(/v1\/refunds\?/)
      && i(/v1\/refunds\?/) < i(/v1\/charges\/ch_/) && i(/v1\/charges\/ch_/) < i(/v1\/refunds$/, 'POST'));
  }
}

// P6 (Flo, 02.12.): Kuendigung ohne Anmeldung zum Ende der bezahlten Zeit, Mail mit Link "Das war ich nicht"
{
  const F = { aktion: 'formular_kuendigen', email: MAIL };
  const sofort = { warte: async () => {} };
  const TOKEN = '07'.repeat(32);
  const R = { aktion: 'formular_zuruecknehmen', token: TOKEN };
  const stripePosts = (n) => n.aufrufe.filter((a) => a.methode === 'POST' && a.url.includes('/v1/subscriptions/'));
  const warten = async (n) => { const a = await n.lauf(F, { anon: true, ...sofort }); await pause(60); return a; };
  {
    const n = netz();
    await warten(n);
    const m = n.mails();
    pruefe('P6: gekuendigt zum Periodenende, Mail traegt den Link "Das war ich nicht, rückgängig machen"', n.s.zumEnde === true && m.length === 1
      && m[0].text.includes('Das war ich nicht, rückgängig machen: ') && m[0].text.includes(`#kuendigung-zuruecknehmen=${TOKEN}`), m[0] && m[0].text);
    pruefe('P6: gespeichert ist nur der Hash, nie die Kennung', /^[0-9a-f]{64}$/.test(n.s.ruecknahme?.hash || '') && n.s.ruecknahme.hash !== TOKEN
      && !n.aufrufe.filter((a) => a.url.startsWith(BASIS)).some((a) => String(a.body || '').includes(TOKEN)) && !n.log.join().includes(TOKEN), n.s.ruecknahme);
    const vorPosts = stripePosts(n).length;
    const a = await n.lauf(R, { anon: true });
    const b = await n.lauf(R, { anon: true });
    pruefe('P6: Ruecknahme hebt genau diese Kuendigung auf, ein zweites Mal geht nicht (410, kein Stripe-Aufruf)', a.status === 200 && json(a).art === 'ruecknahme'
      && !n.s.zumEnde && !n.s.cancelAt && b.status === 410 && json(b).fehler === 'ruecknahme_ungueltig' && stripePosts(n).length === vorPosts + 1, { a, b });
    pruefe('P6: Antwort der Ruecknahme verraet keine Kennung', !/sub_|cus_|@|[0-9a-f]{8}-/.test(a.koerper));
  }
  for (const [name, o] of [['Mailbremse', { mailFrei: false }], ['nicht speicherbar', { ruecknahmeFehler: true }], ['schon gekuendigt', { cancelAt: ENDE, zumEnde: true, gekuendigtAm: START + 50 }],
    ['Handpruefung', { ausfuehren: false }], ['kein Treffer', { treffer: false }]]) {
    const n = netz(o);
    await warten(n);
    pruefe(`P6: ${name} -> kein Link in der Mail, nichts zurueckzunehmen`, !n.mails().some((m) => m.text.includes('kuendigung-zuruecknehmen')) && !n.s.ruecknahme);
  }
  {
    const n = netz();
    await n.lauf({ aktion: 'kuendigen' });
    pruefe('P6: angemeldete Kuendigung bekommt nie einen Ruecknahme-Link', n.s.zumEnde && !n.s.ruecknahme && !n.mails().some((m) => m.text.includes('kuendigung-zuruecknehmen')));
    const z = netz();
    await z.lauf({ ...F, zeitpunkt: new Date(T0 + 400 * TAG_MS).toISOString().slice(0, 10) }, { anon: true, ...sofort }); await pause(60);
    pruefe('P6: spaeter Wunschtag bleibt Handpruefung ohne Link', stripePosts(z).length === 0 && !z.s.ruecknahme);
  }
  {
    const n = netz();
    await warten(n);
    await n.lauf({ aktion: 'kuendigen' });
    const a = await n.lauf(R, { anon: true });
    pruefe('P6: danach angemeldet gekuendigt (neuer Stand bei Stripe) -> Link nimmt sie nie zurueck, 409', a.status === 409 && json(a).fehler === 'ruecknahme_neuer' && n.s.zumEnde === true, a);
  }
  {
    const n = netz({ inzwischenNeuer: true });
    await warten(n);
    const a = await n.lauf(R, { anon: true });
    pruefe('P6: neue Erklaerung WAEHREND der Ruecknahme -> 409, nichts wird von selbst wieder gesetzt (8eb2bf68 Befund 10)', a.status === 409 && n.s.zumEnde === false, a);
  }
  for (const [grund, status, code] of [['ungueltig', 410, 'ruecknahme_ungueltig'], ['benutzt', 410, 'ruecknahme_ungueltig'], ['zu_spaet', 410, 'ruecknahme_zu_spaet'], ['neuer', 409, 'ruecknahme_neuer'], ['laeuft', 503, 'server'], ['quatsch', 503, 'server']]) {
    const n = netz();
    await warten(n);
    n.s.ruecknahmeGrund = grund;
    const vor = stripePosts(n).length;
    const a = await n.lauf(R, { anon: true });
    pruefe(`P6: Datenbank sagt ${grund} -> ${status} ${code}, kein Stripe-Aufruf`, a.status === status && json(a).fehler === code && stripePosts(n).length === vor && n.s.zumEnde, a);
  }
  {
    const n = netz();
    await warten(n);
    const a = await n.lauf(R, { anon: true, jetzt: ENDE * 1000 + 1000 });
    pruefe('P6: nach dem Periodenende wirkungslos mit klarer Meldung', a.status === 410 && json(a).fehler === 'ruecknahme_zu_spaet' && n.s.zumEnde, a);
    n.s.subStatus = 'canceled';
    const b = await n.lauf(R, { anon: true });
    pruefe('P6: Abo bei Stripe schon beendet -> zu spaet', b.status === 410 && json(b).fehler === 'ruecknahme_zu_spaet', b);
  }
  {
    const n = netz();
    await warten(n);
    n.s.ruecknahme.abo = 'sub_Anders';
    const a = await n.lauf(R, { anon: true });
    pruefe('P6: Konto hat inzwischen ein anderes Abo -> nichts angefasst', a.status === 409 && n.s.zumEnde, a);
  }
  {
    const n = netz();
    await warten(n);
    n.s.postAbriss = true;
    n.s.abschlussFehler = 1;
    const a = await n.lauf(R, { anon: true });
    const b = await n.lauf(R, { anon: true });
    pruefe('P6: Antwort verloren und Abschluss gestoert -> 503, zweiter Versuch schliesst ab', a.status === 503 && b.status === 200 && !n.s.zumEnde && n.s.ruecknahme.benutzt, { a, b });
    const l = netz();
    await warten(l);
    l.s.subFehler = 503;
    pruefe('P6: Stripe nicht lesbar -> 503, nichts geaendert', (await l.lauf(R, { anon: true })).status === 503 && l.s.zumEnde);
  }
  {
    // unlesbare Antwort der letzten Pruefung -> kein POST
    const n = netz();
    await warten(n);
    n.s.darf = 'abgelaufen';
    const a = await n.lauf(R, { anon: true });
    pruefe('8eb-10: Laufkennung vor dem POST abgelaufen -> 503, nichts geaendert', a.status === 503 && n.s.zumEnde, a);
  }
  for (const [name, o] of [['Laufkennung vor dem POST abgelaufen', { gilt: false }], ['Abschluss lehnt die Laufkennung ab', { abschlussNein: true }], ['anderer Lauf haelt das Abo', { besetzt: true }]]) {
    const n = netz(o);
    const a = await n.lauf({ aktion: 'kuendigen' }, { warte: async () => {} });
    const p = n.aufrufe.some((x) => x.url.endsWith('abo_vorgang_pruefen') && JSON.parse(x.body).p_fehlt === false);
    pruefe(`8eb-10: kuendigen, ${name} -> nur gespeichert, kein Versprechen, Pruefauftrag`, a.status === 200 && json(a).hand === true && json(a).wirksam_zum === null && p
      && (o.abschlussNein || !n.s.zumEnde), a);
    const l = netz(o);
    await l.lauf({ aktion: 'link_kuendigen', token: 'a'.repeat(64) }, { anon: true, warte: async () => {} });
    pruefe(`8eb-10: Link, ${name} -> der Link bleibt gueltig`, !l.aufrufe.some((x) => x.url.endsWith('abo_link_verbrauchen')));
  }
  {
    const n = netz({ cancelAt: ENDE + 40 * 86400, gekuendigtAm: START + 50 });
    await warten(n);
    const vorher = n.s.ruecknahme?.vorher;
    const a = await n.lauf(R, { anon: true });
    pruefe('P6: vorher stand schon eine spaetere Kuendigung -> Ruecknahme stellt genau die wieder her', vorher === ENDE + 40 * 86400 && a.status === 200 && n.s.cancelAt === vorher && !n.s.zumEnde, { vorher, a });
  }
  for (const token of ['', 'abc', TOKEN + '0', 7, null]) {
    const n = netz();
    pruefe(`P6: ungueltige Kennung ${JSON.stringify(token).slice(0, 12)} -> 400 ohne Netz`, (await n.lauf({ ...R, token }, { anon: true })).status === 400 && n.aufrufe.length === 0);
  }
}

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
