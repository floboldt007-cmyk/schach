// Server-Test fuer Kuendigen und Widerrufen (supabase/functions/_gemeinsam/abo-beenden.js und mail.js) mit gefaelschtem
// fetch fuer Supabase, Stripe und Resend. Kern: Kuendigen geht angemeldet und ohne Anmeldung (Einmal-Link), die Antwort
// auf eine Link-Anfrage verraet nie, ob eine Adresse ein Abo hat, der Widerruf gilt 14 Tage (plus ein Tag Kulanz) und
// erstattet den nicht genutzten Teil. Laeuft ohne Netz und ohne Deno.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  verarbeite, erstattungCent, sha256hex, WIDERRUF_MS, KULANZ_MS, TAG_MS, LINK_GUELTIG_MS,
  pruefeEingabe, kuendigungsParameter, zeitText, datumText, ohneLinks,
} from '../supabase/functions/_gemeinsam/abo-beenden.js';
import { mailBereit, RESEND_API } from '../supabase/functions/_gemeinsam/mail.js';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');

let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info) : ''));
}

const RK = ['rk', 'test', 'ProbeAboNurTest0001'].join('_');
const RESEND = ['re', 'ProbeNurTest0001'].join('_');
const DIENST = 'sb_secret_probe';
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJwcm9iZSJ9', 'probe-signatur-nicht-echt'].join('.');
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const MAIL = 'probe.kunde@example.invalid';
const BASIS = 'https://probe.supabase.example';
const UMGEBUNG = Object.freeze({ SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: DIENST, SUPABASE_ANON_KEY: 'anon-probe',
  ABO_STRIPE_RK: RK, RESEND_API_KEY: RESEND, ABO_MAIL_ABSENDER: 'Crownmate <kontakt@crownmate.example>' });
const T0 = Date.UTC(2026, 10, 5, 12);
const START_S = Math.floor((T0 - 3 * TAG_MS) / 1000);          // Abo vor 3 Tagen abgeschlossen
const ENDE_S = START_S + 30 * 86400;
const ZEILE = [{ status: 'aktiv', abo_id: 'sub_Probe1', kunde_id: 'cus_Probe1', quelle: 'stripe', gueltig_bis: new Date((START_S + 30 * 86400) * 1000).toISOString() }];
const SUB = { id: 'sub_Probe1', customer: 'cus_Probe1', status: 'active', start_date: START_S,
  items: { data: [{ current_period_start: START_S, current_period_end: ENDE_S }] } };
const CHARGE = { id: 'ch_Probe1', paid: true, status: 'succeeded', refunded: false, amount: 3000, amount_refunded: 0, created: START_S + 5,
  invoice: 'in_Probe1' }; // Abo der Zahlung steht in der Rechnung (Codex #334 Befund 3)

function netz(o = {}) {
  const s = { user: { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' }, userStatus: 200, abo: ZEILE,
    kuendigen: { status: 200, daten: { ...SUB, cancel_at_period_end: true, cancel_at: ENDE_S } },
    sub: { status: 200, daten: SUB }, charges: { status: 200, daten: { data: [CHARGE] } },
    loeschen: { status: 200, daten: { ...SUB, status: 'canceled' } }, erstattung: { status: 200, daten: { id: 're_x' } },
    mail: 200, linkAnlegen: true, linkPruefen: [{ user_id: UID, email: MAIL }], ...o };
  const aufrufe = [];
  const antwort = (status, daten) => ({ ok: status < 400, status, async json() { return daten; } });
  const f = async (url, opt = {}) => {
    aufrufe.push({ url, ...opt });
    if (url === `${BASIS}/auth/v1/user`) return antwort(s.userStatus, s.user);
    if (url.startsWith(`${BASIS}/rest/v1/abos?`)) return antwort(200, s.abo);
    if (url.startsWith(`${BASIS}/rest/v1/abo_vorgaenge?`)) return antwort(s.zweitStatus ?? 200, s.zweitHeute ?? []);
    if (url === `${BASIS}/rest/v1/rpc/abo_widerruf_eingang`) return antwort(200, 11);
    if (url === `${BASIS}/rest/v1/rpc/abo_widerruf_abschliessen`) return antwort(204, null);
    if (url === `${BASIS}/rest/v1/rpc/abo_vorgang_eintragen`) return antwort(204, null);
    if (url === `${BASIS}/rest/v1/rpc/abo_kuendigung_eintragen`) return antwort(s.rpc312k ?? 404, null);
    // abo-codex334-schema.sql: Erklaerung erst sichern, dann abschliessen (Codex #351 Punkt 10: ohne sie kein 200)
    if (url === `${BASIS}/rest/v1/rpc/abo_lauf_nehmen`) return antwort(200, '3f0c1a52-7b1d-4c8e-9a64-1d2e3f405162');
    if (url === `${BASIS}/rest/v1/rpc/abo_lauf_darf`) return antwort(200, 'ok');
    if (url === `${BASIS}/rest/v1/rpc/abo_lauf_gilt`) return antwort(200, true);
    if (/abo_lauf_freigeben$|abo_vorgang_pruefen$|abo_kuendigung_verlaengert$/.test(url)) return antwort(204, null);
    if (url === `${BASIS}/rest/v1/rpc/abo_kuendigung_eingang`) return antwort(s.eingang ?? 200, 7);
    if (url === `${BASIS}/rest/v1/rpc/abo_kuendigung_abschliessen`) return antwort(204, null);
    if (url === `${BASIS}/rest/v1/rpc/abo_erstattung_vormerken`) return antwort(200, []);
    if (url === `${BASIS}/rest/v1/rpc/abo_erstattung_beanspruchen`) return antwort(200, true);
    if (url === `${BASIS}/rest/v1/rpc/abo_erstattung_offen`) return antwort(200, []);
    if (url === `${BASIS}/rest/v1/rpc/abo_erstattung_erledigt`) return antwort(204, null);
    if (url === `${BASIS}/rest/v1/rpc/abo_link_anlegen`) return antwort(200, s.linkAnlegen);
    if (url === `${BASIS}/rest/v1/rpc/abo_link_pruefen`) return antwort(200, s.linkPruefen);
    if (url === `${BASIS}/rest/v1/rpc/abo_link_verbrauchen`) return antwort(204, null);
    if (url === RESEND_API) return antwort(s.mail, { id: 'mail_x' });
    if (url === 'https://api.stripe.com/v1/subscriptions/sub_Probe1') {
      const a = opt.method === 'GET' ? s.gelesen || s.sub : opt.method === 'DELETE' ? s.loeschen : s.kuendigen;
      if (opt.method === 'POST' && a.status === 200) s.gelesen = a; // Gegenlesen (Q6)
      if (a.netz) throw new Error('netz');
      return antwort(a.status, a.daten || {});
    }
    if (url.startsWith('https://api.stripe.com/v1/charges?')) return antwort(s.charges.status, s.charges.daten);
    if (url.startsWith('https://api.stripe.com/v1/charges/')) return antwort(200, { amount: 3000, amount_refunded: 0 });
    if (url.startsWith('https://api.stripe.com/v1/refunds?')) return antwort(200, { data: [] });
    if (url === 'https://api.stripe.com/v1/refunds') return antwort(s.erstattung.status, s.erstattung.daten);
    if (url === 'https://api.stripe.com/v1/invoices/in_Probe1') return antwort(200, { id: 'in_Probe1', parent: { subscription_details: { subscription: 'sub_Probe1' } } });
    return antwort(404, {});
  };
  return { f, aufrufe, s };
}
const lauf = (n, daten, { autorisierung = `Bearer ${JWT}`, methode = 'POST', umgebung = UMGEBUNG, jetzt = T0, koerper } = {}) =>
  verarbeite({ methode, koerper: koerper ?? JSON.stringify(daten), autorisierung }, umgebung, { fetch: n.f, jetzt, zufall: (b) => b.fill(7) });
const json = (e) => { try { return JSON.parse(e.koerper); } catch (x) { return null; } };
const zu = (n, teil) => n.aufrufe.filter((a) => a.url.includes(teil));
const rpcDaten = (n, name) => zu(n, `/rpc/${name}`).map((a) => JSON.parse(a.body));
// Nachweis einer ausgefuehrten Kuendigung = Eingang (Angaben) + Abschluss (Wirksamkeit, Mail, endgueltige Erklaerung)
const nachweis = (n) => {
  const ein = rpcDaten(n, 'abo_kuendigung_eingang');
  // Der Mailvermerk kommt als eigener Aufruf nach dem Abschluss (8eb2bf68 Befund 12)
  const alle = rpcDaten(n, 'abo_kuendigung_abschliessen');
  return alle.map((a, i) => ({ ...a, p_mail: a.p_mail || (alle[i + 1] && alle[i + 1].p_stand === null ? alle[i + 1].p_mail : false) })).filter((a) => a.p_stand === 'ausgefuehrt')
    .map((a, i) => ({ ...ein[i], p_art: 'kuendigung', p_wirksam: a.p_wirksam, p_mail: a.p_mail, p_erklaerung: a.p_erklaerung }));
};
const mails = (n) => zu(n, RESEND_API).map((a) => JSON.parse(a.body));

// ---------------------------------------------------------------------------
// Methode, Einrichtung, Eingabe
// ---------------------------------------------------------------------------
{
  const n = netz();
  pruefe('OPTIONS: 204', (await lauf(n, {}, { methode: 'OPTIONS' })).status === 204);
  pruefe('GET: 405', (await lauf(n, {}, { methode: 'GET' })).status === 405);
  pruefe('unbekannte Aktion: 400 eingabe', json(await lauf(n, { aktion: 'loeschen' })).fehler === 'eingabe');
  pruefe('kein JSON: 400', (await lauf(n, null, { koerper: 'kaputt' })).status === 400);
  pruefe('zu gross: 413', (await lauf(n, null, { koerper: JSON.stringify({ aktion: 'kuendigen', x: 'a'.repeat(5000) }) })).status === 413);
  pruefe('ohne Resend-Schluessel: 503 nicht_eingerichtet, nichts bei Stripe',
    json(await lauf(n, { aktion: 'kuendigen' }, { umgebung: { ...UMGEBUNG, RESEND_API_KEY: '' } })).fehler === 'nicht_eingerichtet'
    && zu(n, 'api.stripe.com').length === 0);
  pruefe('voller Stripe-Secret-Key statt rk_: 503', json(await lauf(n, { aktion: 'kuendigen' },
    { umgebung: { ...UMGEBUNG, ABO_STRIPE_RK: ['sk', 'test', 'ProbeNurTest0001'].join('_') } })).fehler === 'nicht_eingerichtet');
  pruefe('mailBereit: Absender ohne Adresse zaehlt nicht', !mailBereit({ ...UMGEBUNG, ABO_MAIL_ABSENDER: 'Crownmate' }) && mailBereit(UMGEBUNG));
}

// ---------------------------------------------------------------------------
// Kuendigen (angemeldet)
// ---------------------------------------------------------------------------
{
  const n = netz();
  const e = await lauf(n, { aktion: 'kuendigen' });
  const d = json(e);
  const st = zu(n, 'api.stripe.com/v1/subscriptions/sub_Probe1').find((a) => a.method === 'POST');
  pruefe('kuendigen: 200, wirksam zum Periodenende, Mail raus', e.status === 200 && d.art === 'kuendigung'
    && d.wirksam_zum === new Date(ENDE_S * 1000).toISOString() && d.mail === true, d);
  pruefe('kuendigen: Stripe cancel_at_period_end per POST mit Idempotency-Key', st && st.method === 'POST'
    && new URLSearchParams(st.body).get('cancel_at_period_end') === 'true' && /crownmate-kuendigen-sub_Probe1/.test(st.headers['Idempotency-Key']));
  const m = mails(n)[0];
  pruefe('kuendigen: Mail an die bestaetigte Adresse mit Datum und Uhrzeit, nur Text', m && m.to[0] === MAIL
    && /Eingegangen am: 05\.11\.2026, 13:00 Uhr/.test(m.text) && /Wirksam zum: 02\.12\.2026/.test(m.text) && !('html' in m), m && m.text);
  const v = nachweis(n)[0];
  pruefe('kuendigen: Nachweis mit Art, Weg und Mail-Status', v && v.p_user === UID && v.p_art === 'kuendigung' && v.p_weg === 'angemeldet' && v.p_mail === true);
  pruefe('kuendigen: Antwort ohne Nutzer-ID, E-Mail, Stripe-Kennung', !/sub_|cus_|@|0f8b6c1e/.test(e.koerper));
  pruefe('kuendigen ohne Anmeldung: 401', (await lauf(netz(), { aktion: 'kuendigen' }, { autorisierung: '' })).status === 401);
  pruefe('kuendigen mit abgelaufenem Token: 401', (await lauf(netz({ userStatus: 401 }), { aktion: 'kuendigen' })).status === 401);
  const n1 = netz({ abo: [] });
  pruefe('kein Abo: 409 kein_abo, nichts bei Stripe', json(await lauf(n1, { aktion: 'kuendigen' })).fehler === 'kein_abo' && zu(n1, 'api.stripe.com').length === 0);
  pruefe('manuelles Abo (Testerin): 409 kein_abo', json(await lauf(netz({ abo: [{ ...ZEILE[0], quelle: 'manuell' }] }), { aktion: 'kuendigen' })).fehler === 'kein_abo');
  const n3 = netz({ kuendigen: { status: 200, daten: { ...SUB, customer: 'cus_Fremd' } } });
  const r3 = json(await lauf(n3, { aktion: 'kuendigen' }));
  pruefe('Stripe meldet anderen Kunden: 409 kein_abo, keine Mail, kein Nachweis', r3.fehler === 'kein_abo' && mails(n3).length === 0 && nachweis(n3).length === 0);
  const n4 = netz({ mail: 500 });
  const r4 = json(await lauf(n4, { aktion: 'kuendigen' }));
  pruefe('Mail scheitert: Kuendigung gilt trotzdem, mail false, Nachweis mit p_mail false', r4.art === 'kuendigung' && r4.mail === false && nachweis(n4)[0].p_mail === false);
  pruefe('Stripe nicht erreichbar: nur gespeichert (200, hand, keine Wirkung)', ((x) => x.hand === true && x.wirksam_zum === null)(json(await lauf(netz({ kuendigen: { netz: true } }), { aktion: 'kuendigen' }))));
  pruefe('Stripe-Schluessel ohne Recht: nur gespeichert (200, hand, keine Wirkung)', ((x) => x.hand === true && x.wirksam_zum === null)(json(await lauf(netz({ kuendigen: { status: 403 } }), { aktion: 'kuendigen' }))));
  const n5 = netz({ user: { id: UID, email: MAIL, email_confirmed_at: null } });
  const r5 = json(await lauf(n5, { aktion: 'kuendigen' }));
  pruefe('unbestaetigte Adresse: Kuendigung ja, aber keine Mail an sie', r5.art === 'kuendigung' && mails(n5).length === 0 && r5.mail === false);
}

// ---------------------------------------------------------------------------
// Paragraf 312k (T-068): Art, Grund, Name, Zeitpunkt, Bestaetigungsadresse, gespeicherte Erklaerung
// ---------------------------------------------------------------------------
{
  // Eingabe: alles freiwillig, Vorgabe ordentlich zum fruehestmoeglichen Zeitpunkt
  const v = pruefeEingabe({}, T0);
  pruefe('312k Eingabe: leer = ordentlich, fruehestmoeglich, ohne Grund und Name', v && v.art === 'ordentlich' && v.zeitpunkt === 'naechster'
    && v.tag === null && v.grund === '' && v.name === '' && v.email === null);
  const v2 = pruefeEingabe({ art: 'ausserordentlich', grund: ' Umzug\u0000ins Ausland ', name: '  Erika\nProbe ', zeitpunkt: '2026-12-24',
    email: ' Zweit@Example.invalid ' }, T0);
  pruefe('312k Eingabe: Steuerzeichen raus, getrimmt, Tag und Adresse uebernommen', v2 && v2.art === 'ausserordentlich'
    && v2.grund === 'Umzug ins Ausland' && v2.name === 'Erika Probe' && v2.tag === '2026-12-24' && Number.isFinite(v2.zeitpunkt)
    && v2.email === 'Zweit@Example.invalid', v2);
  pruefe('312k Eingabe: Grund und Name werden gekuerzt (500 und 200 Zeichen)', pruefeEingabe({ grund: 'g'.repeat(900), name: 'n'.repeat(900) }, T0).grund.length === 500
    && pruefeEingabe({ name: 'n'.repeat(900) }, T0).name.length === 200);
  pruefe('312k Eingabe: kaputte Form -> null (400)', pruefeEingabe({ art: 'fristlos' }, T0) === null && pruefeEingabe({ grund: 5 }, T0) === null
    && pruefeEingabe({ zeitpunkt: '2026-02-31' }, T0) === null && pruefeEingabe({ zeitpunkt: '2020-01-01' }, T0) === null
    && pruefeEingabe({ zeitpunkt: '2031-01-01' }, T0) === null && pruefeEingabe({ email: 'kein-at' }, T0) === null && pruefeEingabe([], T0) === null);
  // Stripe-Parameter
  const bis = ENDE_S * 1000;
  const spaeter = kuendigungsParameter({ art: 'ordentlich', grund: '', zeitpunkt: bis + 40 * TAG_MS, tag: '2027-01-15', laeuftBis: bis });
  pruefe('312k Stripe: Tag nach dem bezahlten Zeitraum -> cancel_at, kein cancel_at_period_end', spaeter.get('cancel_at') === String(Math.floor((bis + 40 * TAG_MS) / 1000))
    && !spaeter.has('cancel_at_period_end'));
  const frueh = kuendigungsParameter({ art: 'ordentlich', grund: '', zeitpunkt: T0 + 2 * TAG_MS, tag: '2026-11-07', laeuftBis: bis });
  pruefe('312k Stripe: frueherer Wunschtag -> cancel_at_period_end plus Wunschtermin in der Notiz', frueh.get('cancel_at_period_end') === 'true'
    && /Wunschtermin 2026-11-07/.test(frueh.get('cancellation_details[comment]') || ''));
  const ohneGrund = kuendigungsParameter({ art: 'ausserordentlich', grund: '', zeitpunkt: 'naechster', tag: null, laeuftBis: bis });
  pruefe('312k Stripe: ausserordentlich ohne Grund -> Periodenende, Notiz "kein Grund angegeben"', ohneGrund.get('cancel_at_period_end') === 'true'
    && /ausserordentlich: kein Grund angegeben/.test(ohneGrund.get('cancellation_details[comment]') || ''));

  // Ganzer Ablauf angemeldet, mit neuer RPC
  const n = netz({ rpc312k: 204 });
  const e = await lauf(n, { aktion: 'kuendigen', art: 'ausserordentlich', grund: 'Umzug', name: 'Erika Probe', zeitpunkt: 'naechster', email: 'zweit@example.invalid' });
  const d = json(e);
  pruefe('312k ausserordentlich: 200 mit pruefung true, wirksam zum Periodenende, Erklaerung in der Antwort', e.status === 200 && d.pruefung === true
    && d.wirksam_zum === new Date(ENDE_S * 1000).toISOString() && typeof d.erklaerung === 'string', d);
  const erk = d.erklaerung || '';
  pruefe('312k Erklaerung: Vertrag, Art, Grund, Name, Zeitpunkt, Eingang mit Uhrzeit, Pflichtsatz Schaltflaeche', /Crownmate/.test(erk)
    && /außerordentliche Kündigung/.test(erk) && /Grund: Umzug/.test(erk) && /Name: Erika Probe/.test(erk) && /frühestmöglich/.test(erk)
    && erk.includes(zeitText(T0)) && erk.includes('abgegeben über die Schaltfläche ‚jetzt kündigen‘') && erk.includes(datumText(ENDE_S * 1000)), erk);
  pruefe('312k Antwort: ohne Adresse, Nutzer-ID und Stripe-Kennung', !/sub_|cus_|@|0f8b6c1e/.test(e.koerper));
  const m = mails(n);
  pruefe('312k Mail: an die eingetragene UND die Kontoadresse, beide mit der vollen Erklaerung', m.length === 2
    && m.map((x) => x.to[0]).sort().join() === [MAIL, 'zweit@example.invalid'].sort().join() && m.every((x) => x.text.includes(erk.trim())), m.map((x) => x.to));
  const k = zu(n, 'api.stripe.com/v1/subscriptions/sub_Probe1').find((a) => a.method === 'POST');
  const kp = new URLSearchParams(k.body);
  pruefe('312k Stripe: Notiz mit Art und Grund, Idempotency-Key haengt am Vorgang', /ausserordentlich: Umzug/.test(kp.get('cancellation_details[comment]') || '')
    && /^crownmate-kuendigen-sub_Probe1-v\d+-l[0-9a-f-]{36}$/.test(k.headers['Idempotency-Key']));
  const r = nachweis(n)[0];
  pruefe('312k Nachweis: neue RPC mit allen Angaben und der Erklaerung, alte RPC nicht', r && r.p_user === UID && r.p_weg === 'angemeldet'
    && r.p_kuendigung_art === 'ausserordentlich' && r.p_grund === 'Umzug' && r.p_name === 'Erika Probe' && r.p_wunsch_zum === null
    && r.p_bestaetigung_an === 'zweit@example.invalid' && r.p_pruefung === true && r.p_erklaerung === erk && r.p_mail === true
    && rpcDaten(n, 'abo_vorgang_eintragen').length === 0, r);

  // E3: ausserordentlich OHNE Grund wird nie abgelehnt
  const n2 = netz({ rpc312k: 204 });
  const e2 = await lauf(n2, { aktion: 'kuendigen', art: 'ausserordentlich' });
  const d2 = json(e2);
  pruefe('312k ausserordentlich ohne Grund: 200, pruefung true, Wirkungszeitpunkt da', e2.status === 200 && d2.pruefung === true && !!d2.wirksam_zum, d2);
  pruefe('312k ohne Grund: Erklaerung und Mail sagen "kein Grund angegeben" und "mindestens ordentlich"', /Grund: kein Grund angegeben/.test(d2.erklaerung || '')
    && /mindestens ordentlich/.test(d2.erklaerung || '') && mails(n2)[0].text.includes('kein Grund angegeben'));
  pruefe('312k ohne Grund: Nachweis mit leerem Grund', nachweis(n2)[0].p_grund === null);

  // Ordentlich ohne Angaben: gleiche Adresse nur einmal, pruefung false
  const n3 = netz({ rpc312k: 204 });
  const d3 = json(await lauf(n3, { aktion: 'kuendigen', email: MAIL.toUpperCase() }));
  pruefe('312k ordentlich: pruefung false, Kontoadresse nur EINE Mail (auch in anderer Schreibweise)', d3.pruefung === false && mails(n3).length === 1);
  pruefe('312k ordentlich: Erklaerung ohne Grund- und Namenszeile', !/Grund:|Name:/.test(d3.erklaerung || '') && /ordentliche Kündigung/.test(d3.erklaerung || ''));

  // Kaltreview #296 (D): freie Zweitadresse plus freier Text war ein Mail-Relais. Bremse im eigenen Code, nie eine Ablehnung.
  const LINKS = 'Umzug, siehe https://boese.example/a?b=1 oder www.boese.example und boese.ru/pfad sowie HTTP://X.example';
  const vl = pruefeEingabe({ art: 'ausserordentlich', grund: LINKS, name: 'Erika www.boese.de' }, T0);
  pruefe('Erklaerung woertlich (§ 312k Abs. 4): Grund und Name bleiben im Original, auch mit Link', vl && vl.grund === LINKS && vl.name === 'Erika www.boese.de', vl);
  pruefe('Relais: ohneLinks ersetzt http(s)://, www., domain.tld/pfad und domain.tld', ohneLinks(LINKS) === 'Umzug, siehe [Link entfernt] oder [Link entfernt] und [Link entfernt] sowie [Link entfernt]', ohneLinks(LINKS));
  const normal = 'Umzug ins Ausland, z. B. nach Wien. Danach 3.5 Monate weg';
  pruefe('Relais: ohneLinks laesst normalen Text stehen (Abkuerzung, Zahl, Satzende)', ohneLinks(normal) === normal);
  const nl = netz({ rpc312k: 204 });
  const dl = json(await lauf(nl, { aktion: 'kuendigen', art: 'ausserordentlich', grund: LINKS, email: 'zweit@example.invalid' }));
  const anKonto = mails(nl).find((x) => x.to[0] === MAIL);
  const anZweit = mails(nl).find((x) => x.to[0] === 'zweit@example.invalid');
  pruefe('Erklaerung, Seite, Nachweis und Stripe-Notiz mit dem Grund im Original', (dl.erklaerung || '').includes(`Grund: ${LINKS}`)
    && nachweis(nl)[0].p_grund === LINKS && nachweis(nl)[0].p_erklaerung === dl.erklaerung
    && (new URLSearchParams(zu(nl, 'api.stripe.com/v1/subscriptions/sub_Probe1').find((a) => a.method === 'POST').body).get('cancellation_details[comment]') || '').includes('https://boese.example/a'), dl.erklaerung);
  pruefe('Kontoadress-Mail: volle Erklaerung mit Link (der Kunde selbst, kein Relais)', !!anKonto && anKonto.text.includes(`Grund: ${LINKS}`));
  pruefe('Relais: Zweitadress-Mail ohne jeden Link, sonst gleich', !!anZweit && !/boese|https?:|www\./i.test(anZweit.text + anZweit.subject)
    && anZweit.text.includes(`Grund: ${ohneLinks(LINKS)}`) && anZweit.subject === anKonto.subject, anZweit && anZweit.text);
  const zaehl = zu(nl, '/rest/v1/abo_vorgaenge?')[0];
  pruefe('Relais: Zaehlung je Konto ueber abo_vorgaenge.bestaetigung_an der letzten 24 Stunden', !!zaehl && zaehl.url.includes(`user_id=eq.${UID}`)
    && zaehl.url.includes('bestaetigung_an=not.is.null') && zaehl.url.includes(`erstellt_am=gte.${encodeURIComponent(new Date(T0 - TAG_MS).toISOString())}`), zaehl && zaehl.url);
  // 1. Nur die ERSTE Kuendigung eines Abos schreibt an die Zweitadresse
  const ng = netz({ rpc312k: 204, abo: [{ ...ZEILE[0], status: 'gekuendigt' }] });
  const eg = await lauf(ng, { aktion: 'kuendigen', art: 'ausserordentlich', grund: 'nochmal', email: 'zweit@example.invalid' });
  pruefe('Relais: Abo schon gekuendigt -> 200, Bestaetigung NUR an die Kontoadresse, keine Zweitadresse im Nachweis', eg.status === 200
    && mails(ng).length === 1 && mails(ng)[0].to[0] === MAIL && nachweis(ng)[0].p_bestaetigung_an === null, mails(ng).map((x) => x.to));
  // 2. Hoechstens 3 Zweitadress-Mails je Konto und Tag; die Kuendigung wirkt trotzdem
  const nz4 = netz({ rpc312k: 204, zweitHeute: [{ id: 1 }, { id: 2 }, { id: 3 }] });
  const ez4 = await lauf(nz4, { aktion: 'kuendigen', email: 'zweit@example.invalid' });
  pruefe('Relais: vierte Zweitadress-Mail am Tag -> keine, Kontoadresse ja, Kuendigung 200', ez4.status === 200 && json(ez4).wirksam_zum
    && mails(nz4).length === 1 && mails(nz4)[0].to[0] === MAIL && nachweis(nz4)[0].p_bestaetigung_an === null
    && zu(nz4, "api.stripe.com/v1/subscriptions/sub_Probe1").filter((a) => a.method === 'POST').length === 1, mails(nz4).map((x) => x.to));
  const n5b = netz({ rpc312k: 204, zweitHeute: [{ id: 1 }, { id: 2 }] });
  await lauf(n5b, { aktion: 'kuendigen', email: 'zweit@example.invalid' });
  pruefe('Relais: dritte Zweitadress-Mail am Tag geht noch raus', mails(n5b).length === 2);
  const n6b = netz({ rpc312k: 204, zweitStatus: 400 });
  const e6b = await lauf(n6b, { aktion: 'kuendigen', email: 'zweit@example.invalid' });
  pruefe('Relais: Zaehlung nicht moeglich (Schema fehlt, Netz) -> keine Zweitadress-Mail, Kuendigung 200', e6b.status === 200
    && mails(n6b).length === 1 && mails(n6b)[0].to[0] === MAIL);

  // Spaeterer Tag: cancel_at, Zeitpunkt in Erklaerung und Nachweis
  const tagMs = ENDE_S * 1000 + 45 * TAG_MS;
  const tag = new Date(tagMs).toISOString().slice(0, 10);
  const n4 = netz({ rpc312k: 204, kuendigen: { status: 200, daten: { ...SUB, cancel_at: Math.floor(Date.parse(tag + 'T23:00:00Z') / 1000) } } });
  const d4 = json(await lauf(n4, { aktion: 'kuendigen', zeitpunkt: tag }));
  pruefe('312k Wunschtag spaeter: cancel_at an Stripe, wunsch_zum im Nachweis, Tag in der Erklaerung', new URLSearchParams(zu(n4, "sub_Probe1").find((a) => a.method === "POST").body).has('cancel_at')
    && nachweis(n4)[0].p_wunsch_zum === tag && d4.pruefung === false
    && (d4.erklaerung || '').includes(datumText(Date.parse(tag + 'T12:00:00Z'))), d4);

  // Codex #351 Punkt 10: abo-codex334-schema.sql fehlt (Eingang 404) -> 503, nichts bei Stripe (kein Rueckfall mehr)
  const n5 = netz({ eingang: 404 });
  const p = [];
  const e5 = await verarbeite({ methode: 'POST', koerper: JSON.stringify({ aktion: 'kuendigen', name: 'X' }), autorisierung: `Bearer ${JWT}` }, UMGEBUNG,
    { fetch: n5.f, jetzt: T0, protokoll: (z) => p.push(z) });
  pruefe('Erklaerung nicht speicherbar: 503, nichts bei Stripe gekuendigt, Protokoll eingang_ohne_codex334', e5.status === 503
    && zu(n5, 'api.stripe.com').length === 0 && p.some((z) => /eingang_ohne_codex334/.test(z)));

  // Link-Weg (ohne Anmeldung) nimmt dieselben Angaben
  const token = '7'.repeat(64);
  const n6 = netz({ rpc312k: 204 });
  const d6 = json(await lauf(n6, { aktion: 'link_kuendigen', token, art: 'ausserordentlich', grund: 'Krankheit', name: 'Max' }, { autorisierung: '' }));
  pruefe('312k Link-Weg: Angaben kommen an, Erklaerung nennt den Link-Weg', d6.pruefung === true && nachweis(n6)[0].p_weg === 'link'
    && nachweis(n6)[0].p_grund === 'Krankheit' && /Kündigungslink/.test(d6.erklaerung || ''), d6);
  pruefe('312k Link-Weg: kaputte Angabe -> 400, Link bleibt gueltig', (await lauf(netz(), { aktion: 'link_kuendigen', token, zeitpunkt: 'morgen' }, { autorisierung: '' })).status === 400);
}

// ---------------------------------------------------------------------------
// Widerrufen
// ---------------------------------------------------------------------------
{
  const n = netz();
  const d = json(await lauf(n, { aktion: 'widerrufen' }));
  const er = zu(n, 'api.stripe.com/v1/refunds').find((a) => a.method === 'POST');
  const erwartet = Math.floor(3000 * (1 - (T0 / 1000 - START_S) / (ENDE_S - START_S)));
  pruefe('widerrufen am Tag 3: Abo sofort beendet (DELETE)', zu(n, 'subscriptions/sub_Probe1').some((a) => a.method === 'DELETE'));
  pruefe('widerrufen: Erstattung des nicht genutzten Teils (27 von 30 Tagen)', er && new URLSearchParams(er.body).get('amount') === String(erwartet)
    && d.erstattet_cent === erwartet && erwartet === 2700, { d, erwartet });
  pruefe('widerrufen: Mail nennt Betrag und § 357a', /Erstattung: 27,00 €/.test(mails(n)[0].text) && /§ 357a Abs\. 2 BGB/.test(mails(n)[0].text));
  pruefe('widerrufen: Nachweis art widerruf mit Betrag', rpcDaten(n, 'abo_widerruf_eingang')[0].p_abo === 'sub_Probe1' && rpcDaten(n, 'abo_widerruf_abschliessen')[0].p_erstattet === 2700);
  const tag14 = (START_S * 1000) + WIDERRUF_MS + KULANZ_MS - 1000;
  pruefe('widerrufen am letzten Tag der Frist (plus Kulanz): geht', json(await lauf(netz(), { aktion: 'widerrufen' }, { jetzt: tag14 })).art === 'widerruf');
  const n2 = netz();
  const zuSpaet = json(await lauf(n2, { aktion: 'widerrufen' }, { jetzt: (START_S * 1000) + WIDERRUF_MS + KULANZ_MS + 1000 }));
  pruefe('widerrufen nach der Frist: 409 frist_vorbei, nichts geloescht, nichts erstattet', zuSpaet.fehler === 'frist_vorbei'
    && !zu(n2, 'subscriptions/sub_Probe1').some((a) => a.method === 'DELETE') && zu(n2, '/refunds').length === 0);
  const n3 = netz({ charges: { status: 200, daten: { data: [] } } });
  pruefe('widerrufen ohne Zahlung (Probezeit): beendet, erstattet 0', json(await lauf(n3, { aktion: 'widerrufen' })).erstattet_cent === 0 && zu(n3, '/refunds').length === 0);
  const n4 = netz({ erstattung: { status: 500, daten: {} } });
  const r4 = json(await lauf(n4, { aktion: 'widerrufen' }));
  pruefe('Erstattung scheitert: Widerruf gilt, erstattet null, Mail verspricht Erstattung in 14 Tagen', r4.art === 'widerruf' && r4.erstattet_cent === null
    && /spätestens 14 Tage nach dem Eingang/.test(mails(n4)[0].text));
  pruefe('widerrufen ohne Anmeldung: 401', (await lauf(netz(), { aktion: 'widerrufen' }, { autorisierung: '' })).status === 401);
  const n5 = netz({ sub: { status: 200, daten: { ...SUB, customer: 'cus_Fremd' } } });
  pruefe('fremdes Abo bei Stripe: 409, nichts geloescht', json(await lauf(n5, { aktion: 'widerrufen' })).fehler === 'kein_abo'
    && !zu(n5, 'subscriptions/sub_Probe1').some((a) => a.method === 'DELETE'));
  pruefe('erstattungCent: nach voller Periode 0, vor Beginn alles, schon erstattet zaehlt ab',
    erstattungCent({ bezahlt: 3000, periodeStart: 0, periodeEnde: 100, jetztS: 100 }) === 0
    && erstattungCent({ bezahlt: 3000, periodeStart: 0, periodeEnde: 100, jetztS: -5 }) === 3000
    && erstattungCent({ bezahlt: 3000, schonErstattet: 1000, periodeStart: 0, periodeEnde: 100, jetztS: 50 }) === 1000);
}

// ---------------------------------------------------------------------------
// Kuendigen ohne Anmeldung (Link)
// ---------------------------------------------------------------------------
{
  const mit = netz();
  const ohne = netz({ linkAnlegen: false });
  const a = await lauf(mit, { aktion: 'link_anfordern', email: 'Probe.Kunde@example.invalid' }, { autorisierung: '' });
  const b = await lauf(ohne, { aktion: 'link_anfordern', email: 'niemand@example.invalid' }, { autorisierung: '' });
  pruefe('Link anfordern: mit und ohne Abo exakt dieselbe Antwort', a.status === 200 && a.status === b.status && a.koerper === b.koerper, [a.koerper, b.koerper]);
  pruefe('Link anfordern ohne Abo: keine Mail', mails(ohne).length === 0);
  const token = '07'.repeat(32);
  const m = mails(mit)[0];
  pruefe('Link-Mail: Link mit Token im Hash-Teil, 60 Minuten', m && m.text.includes(`#kuendigen=${token}`) && /60 Minuten/.test(m.text) && m.to[0] === 'Probe.Kunde@example.invalid');
  const anl = rpcDaten(mit, 'abo_link_anlegen')[0];
  pruefe('Datenbank bekommt nur den Hash, nie das Token, Adresse klein', anl.p_hash === await sha256hex(token) && !JSON.stringify(anl).includes(token)
    && anl.p_email === 'probe.kunde@example.invalid' && Date.parse(anl.p_ablauf) === T0 + LINK_GUELTIG_MS);
  pruefe('Link anfordern mit kaputter Adresse: 400', (await lauf(netz(), { aktion: 'link_anfordern', email: 'kaputt' }, { autorisierung: '' })).status === 400);

  const k = netz();
  const r = json(await lauf(k, { aktion: 'link_kuendigen', token }, { autorisierung: '' }));
  pruefe('Kuendigen per Link: 200, Nachweis Weg link, Link danach verbraucht', r.art === 'kuendigung'
    && nachweis(k)[0].p_weg === 'link' && rpcDaten(k, 'abo_link_verbrauchen').length === 1
    && rpcDaten(k, 'abo_link_pruefen')[0].p_hash === await sha256hex(token));
  pruefe('Kuendigen per Link: keine Anmeldung noetig, auth/v1/user nie gefragt', zu(k, '/auth/v1/user').length === 0);
  const alt = netz({ linkPruefen: [] });
  pruefe('abgelaufener oder benutzter Link: 410, nichts bei Stripe', json(await lauf(alt, { aktion: 'link_kuendigen', token }, { autorisierung: '' })).fehler === 'link_ungueltig'
    && zu(alt, 'api.stripe.com').length === 0);
  const sf = netz({ kuendigen: { netz: true } });
  await lauf(sf, { aktion: 'link_kuendigen', token }, { autorisierung: '' });
  pruefe('Stripe scheitert beim Link: Link bleibt gueltig (nicht verbraucht)', rpcDaten(sf, 'abo_link_verbrauchen').length === 0);
  pruefe('Token in falscher Form: 400', (await lauf(netz(), { aktion: 'link_kuendigen', token: 'abc' }, { autorisierung: '' })).status === 400);
}

// ---------------------------------------------------------------------------
// Huelle, Schema, App (nur Text)
// ---------------------------------------------------------------------------
{
  const ts = lies('supabase/functions/abo-beenden/index.ts');
  pruefe('Huelle: liest die eigenen Secrets, ruft verarbeite auf', /RESEND_API_KEY: Deno\.env\.get\('RESEND_API_KEY'\)/.test(ts)
    && /ABO_MAIL_ABSENDER: Deno\.env\.get\('ABO_MAIL_ABSENDER'\)/.test(ts) && /from '\.\.\/_gemeinsam\/abo-beenden\.js'/.test(ts));
  pruefe('Huelle: Deploy ohne JWT-Pruefung (Kuendigen ohne Anmeldung)', /functions deploy abo-beenden --no-verify-jwt/.test(ts));
  const sql = lies('supabase/abo-beenden-schema.sql');
  pruefe('Schema: RLS an, Links ohne Zugriff fuer Nutzer, Funktionen nur fuer service_role',
    /alter table public\.abo_kuendigungs_links enable row level security/.test(sql)
    && /revoke all on table public\.abo_vorgaenge, public\.abo_kuendigungs_links from anon, authenticated, public/.test(sql)
    && (sql.match(/grant execute on function public\.abo_[a-z_]+\([^)]*\) to service_role;/g) || []).length === 4
    && !/grant execute[^;]*(anon|authenticated)/.test(sql));
  pruefe('Schema: alle Funktionen mit festem search_path', (sql.match(/security definer\s+set search_path = ''/g) || []).length === 4);
}

console.log(`\n${ok}/${gesamt} bestanden`);
if (ok !== gesamt) process.exit(1);
