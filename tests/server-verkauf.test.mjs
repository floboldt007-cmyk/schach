// Verkaufsriegel auf dem Server (B6, 02.12.2026), nur Node, nur Attrappen:  node tests/server-verkauf.test.mjs
//  1) Abo-Kasse: produkte.aktiv=false und der Schalter verkauf_stand (zu / test / offen) schliessen JEDEN Weg in eine Bezahlseite
//  2) Werkstatt-Kasse: derselbe Schalter
//  3) SQL: Standard AUS, nur der Betreiber (SQL Editor) oeffnet, Rueckweg (PGlite, im CI-Job "sql")
//  4) werkzeuge/verkauf-pruefung.mjs: rot, solange Rechtstexte Entwurf sind UND der Verkauf frei (oder unklar) ist
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => { try { return readFileSync(path.join(WURZEL, d), 'utf8'); } catch (e) { return ''; } };
let ok = 0;
let gesamt = 0;
function pruefe(name, gut, info) {
  gesamt++;
  if (gut) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + String(JSON.stringify(info)).slice(0, 600) : ''));
}

const BASIS = 'https://probe.supabase.example';
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const RES = '5e7a1c2b-3d4e-4f50-8a1b-2c3d4e5f6a7b';
const RK = ['rk', 'test', 'ProbeNurTest01'].join('_');
const BEARER = 'Bearer ' + ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJwcm9iZSJ9', 'probe-signatur-nicht-echt'].join('.'); // erfunden
const T0 = Date.UTC(2026, 11, 2, 12, 0, 0);
const UMGEBUNG = { SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe', SUPABASE_ANON_KEY: 'anon', ABO_STRIPE_RK: RK, ABO_STRIPE_PREIS: 'price_Probe1', STRIPE_RK: RK };
const KASSE = 'https://checkout.stripe.com/c/pay/cs_test_Probe1#x';
const AUS = [['Schalter zu', { status: 200, wert: 'zu' }], ['Wert null', { status: 200, wert: null }], ['Wert true (alt)', { status: 200, wert: true }],
  ['Wert "OFFEN"', { status: 200, wert: 'OFFEN' }], ['Wert "live"', { status: 200, wert: 'live' }], ['Liste ["offen"]', { status: 200, wert: ['offen'] }],
  ['Funktion fehlt (404)', { status: 404, wert: {} }], ['Server 500', { status: 500, wert: 'offen' }], ['unlesbar', { status: 200, kaputt: true }], ['Netz weg', { netz: true }]];

function netz(o = {}) {
  const aufrufe = [];
  let n = 0;
  const a = (status, d) => ({ ok: status < 400, status, async json() { return d; } });
  const f = async (url, opt = {}) => {
    aufrufe.push({ url, methode: opt.method });
    if (url.endsWith('/auth/v1/user')) return a(200, { id: UID, email: 'probe@example.invalid', email_confirmed_at: '2026-01-01T00:00:00Z' });
    if (url.endsWith('/rpc/verkauf_stand')) {
      const s = typeof o.schalter === 'function' ? o.schalter(++n) : o.schalter || { status: 200, wert: 'offen' };
      if (s.netz) throw new Error('netz');
      return s.kaputt ? { ok: true, status: 200, async json() { throw new Error('kein JSON'); } } : a(s.status, s.wert);
    }
    if (url.includes('/rest/v1/produkte?')) return a(200, 'produkt' in o ? o.produkt : [{ kauf_link: 'https://buy.stripe.com/test_x', aktiv: true }]);
    if (url.endsWith('/rpc/ist_premium_von')) return a(200, false);
    if (url.includes('/rest/v1/abos?')) return a(200, []);
    if (url.endsWith('/rpc/abo_kasse_offen')) return a(200, o.offen || []);
    if (url.endsWith('/rpc/abo_kasse_merken')) return a(200, o.gemerkt || JSON.parse(opt.body).p_url);
    if (url.endsWith('/rpc/edition_reserviere')) {
      return a(200, { reservierung: RES, neu: true, produkt_id: 'probe-edition', name: 'Probe', stripe_preis: 'price_Probe1', betrag_cent: 1234, waehrung: 'eur',
        kassen_url: o.alteKasse || null, kasse_bis_s: o.alteKasse ? T0 / 1000 + 600 : null, stripe_ablauf_s: T0 / 1000 + 1900, kassenschluss_s: T0 / 1000 + 86400, verkauf_bis_s: T0 / 1000 + 90000 });
    }
    if (url.includes('/rpc/edition_')) return a(200, /setzen/.test(url) ? 'gesetzt' : 'abgebrochen');
    if (url.includes('api.stripe.com')) return a(200, { id: 'cs_test_Probe1', url: o.url || KASSE });
    return a(404, {});
  };
  return { f, aufrufe, zahl: (t) => aufrufe.filter((x) => x.url.includes(t)).length };
}
const json = (e) => JSON.parse(e.koerper);
const { verarbeite } = await import('../supabase/functions/_gemeinsam/abo-kasse.js');
const { verarbeiteKasse } = await import('../supabase/functions/_gemeinsam/werkstatt.js');
const RK_LIVE = ['rk', 'live', 'ProbeNurTest01'].join('_');
const LIVE = { produkt: [{ kauf_link: 'https://checkout.stripe.com/', aktiv: true }], url: KASSE.replace('cs_test_', 'cs_live_') };
const abo = (n, umg = {}) => verarbeite({ methode: 'POST', koerper: '{}', autorisierung: BEARER }, { ...UMGEBUNG, ...umg }, { fetch: n.f, jetzt: T0 });
const edition = (n) => verarbeiteKasse({ methode: 'POST', koerper: JSON.stringify({ produkt: 'probe-edition', textversion: 'agb-2026-11', zustimmung_sofort: true, kenntnis_widerruf: true }), autorisierung: BEARER },
  UMGEBUNG, { fetch: n.f, jetzt: T0 });

// ---------- Abo-Kasse ----------
{
  const n = netz();
  const e = await abo(n);
  pruefe('Abo: Verkauf frei und Produkt aktiv -> Bezahlseite', e.status === 200 && json(e).kassen_url === KASSE, e);
}
for (const [name, produkt] of [['aktiv=false', [{ kauf_link: 'https://buy.stripe.com/test_x', aktiv: false }]], ['aktiv fehlt', [{ kauf_link: 'https://buy.stripe.com/test_x' }]],
  ['aktiv "true" als Text', [{ kauf_link: 'https://buy.stripe.com/test_x', aktiv: 'true' }]], ['kein Produkt', []]]) {
  const n = netz({ produkt });
  const e = await abo(n);
  pruefe(`Abo: ${name} -> 503 nicht_eingerichtet, kein Stripe`, e.status === 503 && json(e).fehler === 'nicht_eingerichtet' && n.zahl('stripe.com') === 0, e);
}
{
  const n = netz({ produkt: [{ kauf_link: 'https://buy.stripe.com/test_x', aktiv: false }], offen: [{ kassen_url: KASSE }] });
  const e = await abo(n);
  pruefe('Abo: aktiv=false gibt auch eine gemerkte Bezahlseite nicht mehr heraus', e.status === 503, e);
}
for (const [name, schalter] of AUS) {
  const n = netz({ schalter, offen: [{ kassen_url: KASSE }] });
  const e = await abo(n);
  pruefe(`Abo: ${name} -> zu, weder neue noch gemerkte Bezahlseite`, e.status === 503 && json(e).fehler === 'nicht_eingerichtet' && n.zahl('stripe.com') === 0, e);
}
{
  const n = netz({ schalter: (i) => ({ status: 200, wert: i === 1 ? 'offen' : 'zu' }) });
  const e = await abo(n);
  pruefe('Abo: waehrend des Laufs geschlossen -> kein POST an Stripe', e.status === 503 && n.zahl('api.stripe.com') === 0, e);
}
// ---------- Stufe test ----------
{
  const TEST = { status: 200, wert: 'test' };
  let n = netz({ schalter: TEST });
  pruefe('test: Stripe-Testschluessel -> Bezahlseite', (await abo(n)).status === 200 && n.zahl('checkout/sessions') === 1);
  n = netz({ ...LIVE, schalter: TEST });
  let e = await abo(n, { ABO_STRIPE_RK: RK_LIVE });
  pruefe('test: echter Schluessel -> 503, kein Stripe, Schluessel nie in der Antwort', e.status === 503 && json(e).fehler === 'nicht_eingerichtet' && n.zahl('stripe.com') === 0 && !e.koerper.includes('rk_'), e);
  n = netz({ ...LIVE });
  pruefe('offen: echter Schluessel -> Bezahlseite', (await abo(n, { ABO_STRIPE_RK: RK_LIVE })).status === 200);
  n = netz({ ...LIVE, schalter: (i) => ({ status: 200, wert: i === 1 ? 'offen' : 'test' }) });
  pruefe('offen, waehrend des Laufs auf test gestellt: echter Schluessel -> kein POST', (await abo(n, { ABO_STRIPE_RK: RK_LIVE })).status === 503 && n.zahl('api.stripe.com') === 0);
  n = netz({ schalter: TEST, offen: [{ kassen_url: LIVE.url }] });
  e = await abo(n);
  pruefe('test: eine gemerkte echte Bezahlseite kommt nicht mehr heraus', !e.koerper.includes('cs_live_') && e.status === 503, e);
  n = netz({ schalter: TEST, offen: [{ kassen_url: KASSE }] });
  pruefe('test: eine gemerkte Testseite wird weiterverwendet', json(await abo(n)).kassen_url === KASSE);
  n = netz({ schalter: TEST, gemerkt: LIVE.url });
  e = await abo(n);
  pruefe('test: ein gleichzeitiger Lauf hat eine echte Seite gemerkt -> nicht ausgeben', e.status === 503 && !e.koerper.includes('cs_live_'), e);
  n = netz({ schalter: TEST });
  pruefe('test: Werkstatt (nur Testschluessel) -> Bezahlseite', (await edition(n)).status === 200);
  n = netz({ schalter: TEST, alteKasse: LIVE.url });
  e = await edition(n);
  pruefe('test: Werkstatt gibt keine gemerkte echte Bezahlseite heraus', e.status === 409 && !e.koerper.includes('cs_live_'), e);
}
// ---------- Werkstatt-Kasse ----------
{
  const n = netz();
  pruefe('Werkstatt: Verkauf frei -> Bezahlseite', (await edition(n)).status === 200);
}
for (const [name, schalter] of AUS) {
  const n = netz({ schalter, alteKasse: KASSE });
  const e = await edition(n);
  pruefe(`Werkstatt: ${name} -> gesperrt, nichts reserviert, kein Stripe`, e.status === 409 && json(e).fehler === 'gesperrt' && n.zahl('edition_reserviere') === 0 && n.zahl('stripe.com') === 0, e);
}
{
  const n = netz({ schalter: (i) => ({ status: 200, wert: i === 1 ? 'offen' : 'zu' }) });
  const e = await edition(n);
  pruefe('Werkstatt: waehrend des Laufs geschlossen -> Reservierung abgebrochen, kein POST an Stripe', e.status === 409 && n.zahl('edition_kasse_abbrechen') === 1 && n.zahl('api.stripe.com') === 0, e);
}
// ---------- Jeder Weg in eine Bezahlseite, sonst keiner ----------
{
  const g = 'supabase/functions/_gemeinsam/';
  const { readdirSync } = await import('node:fs');
  const alle = readdirSync(path.join(WURZEL, g)).filter((d) => d.endsWith('.js')).map((d) => [d, lies(g + d)]);
  const huellen = readdirSync(path.join(WURZEL, 'supabase/functions')).filter((d) => d !== '_gemeinsam').map((d) => [d, lies(`supabase/functions/${d}/index.ts`)]);
  const mit = [...alle, ...huellen].filter(([, t]) => /checkout\/sessions['`]|payment_links|billing_portal/.test(t)).map(([d]) => d).sort();
  pruefe('genau zwei Dateien legen Bezahlseiten an, beide fragen den Riegel (neuer Weg: hier eintragen)', mit.join() === 'abo-kasse.js,werkstatt.js' && mit.every((d) => /verkaufStufe\(/.test(lies(g + d))), mit);
  pruefe('Kuendigung, Widerruf, Erstattung und Webhooks haengen nicht am Riegel', ['abo-beenden.js', 'stripe.js'].every((d) => !/verkauf_stand|verkaufStufe/.test(lies(g + d)))
    && !/verkaufStufe/.test(lies(g + 'werkstatt.js').split('export async function verarbeiteWebhook')[1] || 'verkaufStufe'));
}
// ---------- SQL ----------
let PGlite = null;
try { ({ PGlite } = await import(process.env.PGLITE_PFAD ? pathToFileURL(path.join(process.env.PGLITE_PFAD, 'dist', 'index.js')).href : '@electric-sql/pglite')); } catch (e) { PGlite = null; }
if (!PGlite) pruefe('PGlite vorhanden (CI-Job sql)', false);
else {
  const db = await PGlite.create();
  const wert = async (q) => (await db.query(q)).rows[0];
  const darf = async (rolle, q) => { try { await db.exec(`set role ${rolle}; ${q}; reset role;`); return true; } catch (e) { await db.exec('reset role'); return false; } };
  // wie Supabase: neue Tabellen und Funktionen gehoeren erst einmal allen Rollen
  await db.exec(`create role anon; create role authenticated; create role service_role;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  const schema = lies('supabase/verkauf-schema.sql');
  const zurueck = lies('supabase/verkauf-zurueck.sql');
  pruefe('SQL: Schema und Rueckweg vorhanden', !!schema && !!zurueck);
  if (schema && zurueck) {
    await db.exec(schema);
    pruefe('SQL: Standard AUS', (await wert('select public.verkauf_stand() as w')).w === 'zu');
    await db.exec('update public.verkauf_schalter set stand = \'offen\'');
    await db.exec(schema);
    pruefe('SQL: erneut eingespielt aendert den Stand nicht', (await wert('select public.verkauf_stand() as w')).w === 'offen');
    for (const r of ['anon', 'authenticated', 'service_role']) {
      pruefe(`SQL: ${r} kann lesen (Funktion), aber nichts schalten`, await darf(r, 'select public.verkauf_stand()') && !(await darf(r, 'update public.verkauf_schalter set stand = \'offen\''))
        && !(await darf(r, 'insert into public.verkauf_schalter (stand) values (\'offen\')')) && !(await darf(r, 'delete from public.verkauf_schalter')));
    }
    await db.exec('update public.verkauf_schalter set stand = \'test\'');
    pruefe('SQL: Stufe test', (await wert('select public.verkauf_stand() as w')).w === 'test');
    pruefe('SQL: andere Werte abgelehnt', await db.exec('update public.verkauf_schalter set stand = \'OFFEN\'').then(() => false, () => true));
    await db.exec('delete from public.verkauf_schalter');
    pruefe('SQL: fehlende Zeile = AUS', (await wert('select public.verkauf_stand() as w')).w === 'zu');
    await db.exec('insert into public.verkauf_schalter (stand) values (\'offen\')');
    pruefe('SQL: hoechstens eine Zeile, nie null', await db.exec('insert into public.verkauf_schalter (stand) values (\'offen\')').then(() => false, () => true)
      && await db.exec('update public.verkauf_schalter set stand = null').then(() => false, () => true));
    await db.exec(zurueck);
    await db.exec(zurueck);
    pruefe('SQL: Rueckweg raeumt alles weg (wiederholbar), danach gilt AUS (Funktion fehlt)', (await wert("select to_regclass('public.verkauf_schalter') is null and to_regprocedure('public.verkauf_stand()') is null as w")).w);
    await db.exec(schema);
    pruefe('SQL: nach Rueckweg und Neu-Einspielen wieder AUS', (await wert('select public.verkauf_stand() as w')).w === 'zu');
  }
}
// ---------- Webhooks bei geschlossenem Riegel (B10 W4): Verhalten, nicht nur Quelltext ----------
{
  const { createHmac } = await import('node:crypto');
  const { verarbeite: abo_webhook, META_ABO_NUTZER } = await import('../supabase/functions/_gemeinsam/stripe.js');
  const { verarbeiteWebhook, projektKennung, META_RESERVIERUNG, META_PRODUKT, META_PROJEKT } = await import('../supabase/functions/_gemeinsam/werkstatt.js');
  const geheim = 'whsec_probe_nur_test';
  const ts = T0 / 1000;
  const unterschrift = (k) => `t=${ts},v1=${createHmac('sha256', geheim).update(`${ts}.${k}`).digest('hex')}`;
  const ereignis = (type, object) => JSON.stringify({ id: 'evt_1Riegelprobe', object: 'event', type, created: ts, livemode: false, data: { object } });
  const umg = { ...UMGEBUNG, STRIPE_WEBHOOK_SECRET: geheim, STRIPE_WERKSTATT_WEBHOOK_SECRET: geheim };
  const kauf = ereignis('checkout.session.completed', { id: 'cs_test_1', object: 'checkout.session', mode: 'subscription', payment_status: 'paid', status: 'complete',
    customer: 'cus_Probe1', subscription: 'sub_Probe1', metadata: { [META_ABO_NUTZER]: UID } });
  const ende = ereignis('customer.subscription.deleted', { id: 'sub_Probe1', object: 'subscription', customer: 'cus_Probe1', status: 'canceled', ended_at: ts,
    items: { data: [{ id: 'si_1', current_period_end: ts + 86400, price: { id: 'price_Probe1', recurring: { interval: 'month', interval_count: 1 } } }] } });
  const edi = ereignis('checkout.session.completed', { id: 'cs_test_1', object: 'checkout.session', mode: 'payment', payment_status: 'paid', status: 'complete', payment_intent: 'pi_Probe1',
    amount_total: 1234, currency: 'eur', metadata: { [META_RESERVIERUNG]: RES, [META_PRODUKT]: 'probe-edition', [META_PROJEKT]: await projektKennung(BASIS) } });
  for (const [name, schalter] of [['offen', { status: 200, wert: 'offen' }], ...AUS]) {
    for (const [was, fn, koerper, ziel] of [['Abo bezahlt', abo_webhook, kauf, '/rpc/abo_stripe_buchen'], ['Abo beendet', abo_webhook, ende, '/rpc/abo_stripe_buchen'], ['Edition bezahlt', verarbeiteWebhook, edi, '/rpc/edition_stripe_ereignis']]) {
      const n = netz({ schalter });
      const inner = n.f;
      const f = async (u, o) => { const r = await inner(u, o); return u.endsWith('/rpc/abo_stripe_buchen') ? { ok: true, status: 200, async json() { return 'gebucht'; } } : r; };
      const e = await fn({ methode: 'POST', koerper, signatur: unterschrift(koerper) }, umg, { fetch: f, jetzt: fn === abo_webhook ? ts : T0 });
      pruefe(`Webhook ${was}, Riegel ${name}: gebucht, Riegel nie gefragt`, e.status === 200 && !json(e).ignoriert && n.zahl(ziel) === 1 && n.zahl('verkauf_stand') === 0, e);
    }
  }
}
// ---------- Fassung abfragbar (B10 W1) ----------
{
  for (const [name, e] of [['abo-kasse', await verarbeite({ methode: 'OPTIONS' }, {}, {})], ['werkstatt-kasse', await verarbeiteKasse({ methode: 'OPTIONS' }, {}, {})]]) {
    pruefe(`${name}: OPTIONS nennt den Riegel, CORS bleibt`, e.status === 204 && e.kopf['x-verkaufsriegel'] === '1' && e.kopf['Access-Control-Allow-Origin'] === '*', e);
  }
  pruefe('die Kennung gibt nur verkauf.js aus (wer sie traegt, kennt den Riegel)', ['abo-kasse.js', 'werkstatt.js'].every((d) => !/x-verkaufsriegel/i.test(lies('supabase/functions/_gemeinsam/' + d))));
  for (const d of ['supabase/abo-codex334-zurueck.sql', 'supabase/ANLEITUNG.md']) {
    const text = lies(d);
    pruefe(`${d}: Rueckweg warnt vor der Kasse ohne Riegel`, /NICHT aus diesem Commit|nicht aus diesem Commit/.test(text) && /kauf_link`?\s+leeren/.test(text) && !/deploy abo-kasse\s+\(erst|erst zum Weiterverkaufen/.test(text));
  }
  for (const d of ['supabase/abo-codex334-zurueck.sql', 'supabase/ANLEITUNG.md']) pruefe(`${d}: kauf_link ist das Wirksame, aktiv nur Zusatz`, /liest\s+(?:--\s+)?nur `?kauf_link/.test(lies(d)));
  pruefe('ANLEITUNG: alte Zahlungslinks deaktivieren', /Alte Zahlungslinks gehen am Riegel vorbei/.test(lies('supabase/ANLEITUNG.md')));
}
// ---------- Pruefung Rechtstexte ----------
let V = null;
try { V = await import('../werkzeuge/verkauf-pruefung.mjs'); } catch (e) { pruefe('werkzeuge/verkauf-pruefung.mjs vorhanden', false, e.message); }
if (V) {
  const sauber = '<style>.entwurf { color: red; }</style><p>AGB von Crownmate [1]</p>';
  const f = (t) => V.funde({ 'agb.html': t });
  pruefe('Texte: sauber -> nichts (CSS-Regel und Fussnote zaehlen nicht)', f(sauber).length === 0, f(sauber));
  for (const [n, t] of [['Entwurf-Kasten', '<div class="entwurf" role="note">x</div>'], ['Platzhalter', '<span class="x platz">y</span>'], ['eckige Klammer ohne Klasse', '<p>[PREIS inkl. MwSt]</p>'],
    ['Klasse ohne Anfuehrungszeichen', '<div class=entwurf>x</div>'], ['Stand-Zeile "Entwurf, Stand"', '<p class="stand">Entwurf, Stand 26. November</p>'], ['englisch Draft', '<p>Draft, as of November</p>'], ['leer', ''],
    ['ENTWURF', '<h1>ENTWURF</h1>'], ['DRAFT', '<p>DRAFT</p>'], ['entwurf klein', '<p>(entwurf)</p>'], ['Entwurfsfassung', '<p>Entwurfsfassung vom November</p>'], ['drafted version', '<p>draft-version</p>'],
    ['TODO', '<p>todo: Preis</p>'], ['XX,XX', '<p>XX,XX EUR</p>'], ['xx.xx', '<p>EUR xx.xx</p>'], ['{{NAME}}', '<p>{{NAME}}</p>'], ['[...]', '<p>Preis [...]</p>'], ['[…]', '<p>Preis […]</p>'],
    ['____', '<p>Datum: ____</p>'], ['ueber Tags verteilt', '<p>Ent<b>wurf</b></p>'], ['Entity', '<p>Entwur&#102;</p>'], ['ungueltige Entity', '<p>&#9999999999;</p>'], ['ungueltige Hex-Entity', '<p>&#xFFFFFFFFF;</p>']]) {
    pruefe(`Texte: ${n} -> Fund`, f(t).length > 0);
  }
  pruefe('Texte: die Pflichtseiten des Repos werden gelesen, fehlende Datei ist ein Fund', V.SEITEN.length >= 7 && V.SEITEN.every((s) => lies(s)) && V.funde({ 'agb.html': null }).length > 0);
  const echt = V.funde(V.lade());
  pruefe('Texte heute: AGB und Widerruf noch Entwurf', ['agb.html', 'agb-en.html', 'widerruf.html'].every((s) => echt.some((x) => x.startsWith(s))), echt);
  pruefe('Texte heute: Datenschutz und Impressum ohne Fund', !echt.some((x) => /^(datenschutz|impressum)/.test(x)), echt);
  for (const [stand, offen, erw] of [['frei', true, 1], ['unklar', true, 1], ['test', true, 0], ['irgendwas', true, 1], ['zu', true, 0], ['frei', false, 0], ['zu', false, 0], ['unklar', false, 0]]) {
    pruefe(`Urteil: Verkauf ${stand}, Texte ${offen ? 'Entwurf' : 'fertig'} -> ${erw ? 'rot' : 'gruen'}`, V.urteil(stand, offen ? ['agb.html: Entwurf'] : []) === erw);
  }
  const stand = (o) => V.verkaufsStand('https://x.example', 'sb_publishable_x', async (url) => {
    const fu = /functions\/v1\/(.+)$/.exec(url);
    if (fu) {
      const k = (o.kasse || {})[fu[1]] || { s: 404 };
      if (k.netz) throw new Error('netz');
      return { ok: k.s < 400, status: k.s, headers: new Headers(k.kennung ? { 'x-verkaufsriegel': k.kennung } : {}), async json() { return {}; } };
    }
    if (/verkauf_stand/.test(url)) { if (o.netz) throw new Error('netz'); return { ok: o.s < 400, status: o.s, async json() { return o.w; } }; }
    return { ok: (o.ps || 200) < 400, status: o.ps || 200, async json() { return o.p; } };
  });
  pruefe('Stand: offen -> frei, zu -> zu', await stand({ s: 200, w: 'offen' }) === 'frei' && await stand({ s: 200, w: 'zu' }) === 'zu');
  const TL = [{ kauf_link: 'https://buy.stripe.com/test_x' }];
  pruefe('Stand: test, nur Test-Produkte oder keine -> test', await stand({ s: 200, w: 'test', p: TL }) === 'test' && await stand({ s: 200, w: 'test', p: [] }) === 'test');
  pruefe('Stand: test, aber ein echtes Produkt ist aktiv -> frei (Live-Weg offen)', await stand({ s: 200, w: 'test', p: [...TL, { kauf_link: 'https://checkout.stripe.com/' }] }) === 'frei');
  pruefe('Stand: test, Produkte unlesbar -> unklar', await stand({ s: 200, w: 'test', ps: 500 }) === 'unklar' && await stand({ s: 200, w: 'test', p: {} }) === 'unklar');
  pruefe('Stand: Netz weg, 500, anderer Wert -> unklar', await stand({ netz: true }) === 'unklar' && await stand({ s: 500 }) === 'unklar' && await stand({ s: 200, w: true }) === 'unklar');
  pruefe('Stand: Riegel nicht eingespielt, Produkt kaeuflich -> frei (die alte Kasse verkauft)', await stand({ s: 404, w: { code: 'PGRST202' }, p: [{ kauf_link: 'https://buy.stripe.com/test_x' }] }) === 'frei');
  pruefe('Stand: Riegel nicht eingespielt, nichts kaeuflich -> zu; Produkte unlesbar -> unklar', await stand({ s: 404, w: { code: 'PGRST202' }, p: [] }) === 'zu'
    && await stand({ s: 404, w: { code: 'PGRST202' }, ps: 500 }) === 'unklar' && await stand({ s: 404, w: {}, p: [] }) === 'unklar');
  const ZU = { s: 200, w: 'zu' };
  const ALT = { 'abo-kasse': { s: 204 } };
  const NEU = { 'abo-kasse': { s: 204, kennung: '1' }, 'werkstatt-kasse': { s: 204, kennung: '1' } };
  for (const [name, o, erw] of [['zu, beide Kassen mit Kennung', { ...ZU, kasse: NEU, p: TL }, 'zu'], ['zu, keine Kasse bereitgestellt (404)', { ...ZU, p: TL }, 'zu'],
    ['zu, ALTE Kasse, Produkt kaeuflich', { ...ZU, kasse: ALT, p: TL }, 'frei'], ['zu, ALTE Kasse, nichts sichtbar kaeuflich', { ...ZU, kasse: ALT, p: [] }, 'unklar'],
    ['zu, ALTE Kasse, Produkte unlesbar', { ...ZU, kasse: ALT, ps: 500 }, 'unklar'], ['zu, Kasse antwortet 500', { ...ZU, kasse: { 'abo-kasse': { s: 500 } }, p: TL }, 'unklar'],
    ['zu, Netz zur Kasse weg', { ...ZU, kasse: { 'abo-kasse': { netz: true } }, p: TL }, 'unklar'], ['zu, fremder Kennungswert', { ...ZU, kasse: { 'abo-kasse': { s: 204, kennung: '0' } }, p: TL }, 'frei'],
    ['zu, alte Werkstatt-Kasse', { ...ZU, kasse: { ...NEU, 'werkstatt-kasse': { s: 204 } }, p: [] }, 'unklar'],
    ['test, ALTE Kasse, Testprodukt', { s: 200, w: 'test', kasse: ALT, p: TL }, 'frei'], ['test, neue Kasse, Testprodukt', { s: 200, w: 'test', kasse: NEU, p: TL }, 'test'],
    ['offen bleibt frei', { s: 200, w: 'offen', kasse: NEU, p: TL }, 'frei']]) {
    const ist = await stand(o);
    pruefe(`Stand: ${name} -> ${erw}`, ist === erw, ist);
  }
  pruefe('laeuft taeglich (server-probe.yml)', /node werkzeuge\/verkauf-pruefung\.mjs/.test(lies('.github/workflows/server-probe.yml')));
}
console.log(`\n${ok}/${gesamt} bestanden`);
process.exitCode = ok === gesamt ? 0 : 1;
