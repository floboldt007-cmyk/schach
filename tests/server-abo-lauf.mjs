// Codex 8eb2bf68 (02.12.2026), Befunde 1, 5, 7 und 9 bis 13: abo-beenden.js gegen die ECHTE SQL (PGlite), mit nachgebautem
// Stripe und Mailversand. Kern: Kuendigen, Ruecknehmen, Widerrufen und Mailabschluss desselben Abos, an JEDEM Aufruf
// angehalten und von einem zweiten Lauf ueberholt. Kein Netz. Laeuft im CI-Job "sql" ueber server-abo-sql.test.mjs oder
// einzeln:  node tests/server-abo-lauf.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { verarbeite, TAG_MS, WIDERRUF_MS, KULANZ_MS } from '../supabase/functions/_gemeinsam/abo-beenden.js';
import { RESEND_API } from '../supabase/functions/_gemeinsam/mail.js';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
const BASIS = 'https://probe.supabase.example';
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJwcm9iZSJ9', 'probe-signatur-nicht-echt'].join('.');
const UID = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const MAIL = 'probe.kunde@example.invalid';
const UMG = { SUPABASE_URL: BASIS, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_probe', SUPABASE_ANON_KEY: 'anon',
  ABO_STRIPE_RK: ['rk', 'test', 'ProbeLauf0000001'].join('_'), RESEND_API_KEY: ['re', 'ProbeNurTest0001'].join('_'),
  ABO_MAIL_ABSENDER: 'Crownmate <kontakt@crownmate.example>', ABO_RUECKKEHR: 'https://crownmate.example/' };
const ATTRAPPE = `
create schema if not exists auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select null::text $$;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public, auth to anon, authenticated, service_role;`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ant = (status, daten) => ({ ok: status >= 200 && status < 300, status, json: async () => daten });
const TOKEN = /kuendigung-zuruecknehmen=([0-9a-f]{64})/;

export async function laufTests(pruefe, PGlite) {
  const db = new PGlite();
  await db.exec(ATTRAPPE);
  for (const d of ['schema', 'abo-schema', 'abo-beenden-schema', 'abo-kuendigung-312k-schema', 'abo-codex334-schema']) await db.exec(lies(`supabase/${d}.sql`));
  const zeilen = async (sql, w = []) => (await db.query(sql, w)).rows;
  const eine = async (sql, w) => (await zeilen(sql, w))[0] || {};
  const einfuegen = async (opt, s) => {
    const d = JSON.parse(opt.body);
    const k = Object.keys(d);
    try {
      return ant(201, await zeilen(`insert into public.abo_vorgaenge (${k.join(', ')}) values (${k.map((x, i) => `$${i + 1}`).join(', ')}) returning id`, k.map((x) => d[x])));
    } catch (e) { s.sqlFehler = e.message; return ant(400, {}); }
  };
  const args = new Map();
  for (const r of await zeilen(`select p.proname n, p.proretset s from pg_proc p join pg_namespace x on x.oid = p.pronamespace where x.nspname = 'public' and p.proname like 'abo\\_%'`)) args.set(r.n, r);
  const NEU = args.has('abo_lauf_nehmen');

  // Eine Welt: ein Konto, ein Abo bei "Stripe". startVor: Vertragsbeginn vor so vielen ms
  async function welt({ startVor = 3 * TAG_MS, dauerTage = 27 } = {}) {
    await db.exec(`truncate public.abo_vorgaenge, public.abo_ruecknahmen, public.abo_versand, public.abo_erstattungen, public.abo_kuendigungs_links restart identity cascade; delete from public.abos; delete from auth.users;`);
    if (NEU) await db.exec('truncate public.abo_laeufe');
    const START = Math.floor((Date.now() - startVor) / 1000);
    const ENDE = Math.floor(Date.now() / 1000) + Math.round(dauerTage * 86400);
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [UID, MAIL]);
    await db.query(`insert into public.abos (user_id, status, abo_id, kunde_id, quelle, gueltig_bis) values ($1, 'aktiv', 'sub_Lauf1', 'cus_Lauf1', 'stripe', to_timestamp($2))`, [UID, ENDE]);
    const s = { START, ENDE, sub: { id: 'sub_Lauf1', customer: 'cus_Lauf1', status: 'active', start_date: START, cancel_at: null, cancel_at_period_end: false, canceled_at: null, ended_at: null },
      uhr: START + 100, keys: new Map(), posts: [], mails: [] };
    const sub = () => ({ ...s.sub, items: { data: [{ current_period_start: START, current_period_end: ENDE }] } });
    async function stripeAufruf(url, opt) {
      if (url.includes('/v1/subscriptions/')) {
        if (opt.method === 'DELETE') { Object.assign(s.sub, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) }); return ant(200, sub()); }
        if (opt.method === 'POST') {
          const key = opt.headers['Idempotency-Key'];
          if (s.keys.has(key)) return ant(200, s.keys.get(key));
          if (s.sub.status === 'canceled') return ant(400, { error: { code: 'resource_missing' } });
          const p = new URLSearchParams(opt.body);
          const ende = p.get('cancel_at_period_end') === 'true';
          Object.assign(s.sub, { cancel_at_period_end: ende, cancel_at: ende ? ENDE : Number(p.get('cancel_at')) || null });
          s.sub.canceled_at = s.sub.cancel_at ? ++s.uhr : null;
          s.posts.push({ key, body: opt.body });
          s.keys.set(key, sub());
          return ant(200, sub());
        }
        return ant(200, sub());
      }
      if (url.includes('/v1/charges?')) return ant(200, { data: [{ id: 'ch_Lauf1', paid: true, status: 'succeeded', amount: 3000, amount_refunded: 0, created: START + 5, subscription: 'sub_Lauf1', invoice: 'in_Lauf1' }], has_more: false });
      if (url.includes('/v1/charges/')) return ant(200, { id: 'ch_Lauf1', amount: 3000, amount_refunded: 0 });
      if (url.includes('/v1/invoices/')) return ant(200, { id: 'in_Lauf1', parent: { subscription_details: { subscription: 'sub_Lauf1' } } });
      if (url.includes('/v1/refunds?')) return ant(200, { data: [], has_more: false });
      if (url.endsWith('/v1/refunds')) return ant(200, { id: 're_Lauf1', status: 'succeeded', charge: { id: 'ch_Lauf1', amount_refunded: Number(new URLSearchParams(opt.body).get('amount')) } });
      return ant(404, {});
    }
    async function netz(url, opt) {
      if (url === RESEND_API) { s.mails.push(JSON.parse(opt.body)); return ant(200, { id: 'm' }); }
      if (url === `${BASIS}/auth/v1/user`) return ant(200, { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' });
      if (url.startsWith(`${BASIS}/rest/v1/rpc/`)) {
        const name = url.split('/').pop();
        const def = args.get(name);
        if (!def) return ant(404, {});
        const d = JSON.parse(opt.body);
        const felder = Object.keys(d);
        try {
          const rows = await zeilen(`select * from public.${name}(${felder.map((f, i) => `${f} => $${i + 1}`).join(', ')})`, felder.map((f) => d[f]));
          if (def.s) return ant(200, rows);
          const w = rows[0] ? Object.values(rows[0])[0] : null;
          return w === null || w === '' ? ant(204, null) : ant(200, w);
        } catch (e) { s.sqlFehler = `${name}: ${e.message}`; return ant(400, {}); }
      }
      if (url.startsWith(`${BASIS}/rest/v1/abos?`)) return ant(200, await zeilen('select status, abo_id, kunde_id, quelle, gueltig_bis::text from public.abos where user_id = $1', [UID]));
      if (url.startsWith(`${BASIS}/rest/v1/abo_vorgaenge`)) {
        if (opt.method === 'POST') return einfuegen(opt, s);
        if (url.includes('art=eq.widerruf')) return ant(200, await zeilen(`select id, erstattet_cent, erstellt_am from public.abo_vorgaenge where art = 'widerruf' and stand = 'eingegangen' and abo_id = 'sub_Lauf1'`));
        return ant(200, []);
      }
      return stripeAufruf(url, opt);
    }
    // tor(nr, url, opt, phase): darf warten; 'fehler' = Verbindung weg, nichts gewirkt; 'verloren' = gewirkt, Antwort weg
    const lauf = async (daten, { tor, stripeMs, schreibMs, umgebung = UMG, protokoll, warte } = {}) => {
      let n = 0;
      const f = async (url, opt = {}) => {
        const nr = n++;
        const t = tor ? await tor(nr, url, opt, 'vor') : null;
        if (t === 'fehler') throw new Error('netz');
        const a = await netz(url, opt);
        if (tor && (await tor(nr, url, opt, 'nach')) === 'verloren') throw new Error('netz');
        return a;
      };
      const teile = [];
      const autorisierung = ['kuendigen', 'widerrufen'].includes(daten.aktion) ? `Bearer ${JWT}` : undefined;
      const e = await verarbeite({ methode: 'POST', koerper: JSON.stringify(daten), autorisierung }, umgebung,
        { fetch: f, protokoll, warte: warte || (async () => {}), hintergrund: (p) => teile.push(p), stripeMs, schreibMs });
      await Promise.all(teile);
      return { status: e.status, ...JSON.parse(e.koerper) };
    };
    const vorgaenge = () => zeilen('select * from public.abo_vorgaenge order by id');
    // Formular-Kuendigung, liefert den Token aus der Mail
    const formular = async (extra = {}) => {
      const r = await lauf({ aktion: 'formular_kuendigen', email: MAIL, ...extra });
      const m = [...s.mails].reverse().find((x) => TOKEN.test(x.text));
      return { r, token: m ? TOKEN.exec(m.text)[1] : null };
    };
    return { s, lauf, vorgaenge, formular, zurueck: (token, o) => lauf({ aktion: 'formular_zuruecknehmen', token }, o) };
  }
  const ablaufen = () => db.exec(`${NEU ? "update public.abo_laeufe set bis = clock_timestamp() - interval '1 second';" : ''}
    do $$ begin if exists (select 1 from information_schema.columns where table_name = 'abo_ruecknahmen' and column_name = 'lauf_bis') then update public.abo_ruecknahmen set lauf_bis = clock_timestamp() - interval '1 second'; end if; end $$;`);
  const istPost = (url, opt) => url.includes('api.stripe.com') && opt.method === 'POST' && url.includes('/subscriptions/');
  const istRpc = (teil) => (url) => url.includes(`/rpc/${teil}`);
  // Haelt EINEN Lauf an der ersten passenden Stelle an und laesst solange tu() laufen
  const halteBei = (passt, phase, tu) => { let an = true; return async (nr, url, opt, ph) => { if (an && ph === phase && passt(url, opt, nr)) { an = false; await tu(); } }; };
  const tagIn = (tage) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(Date.now() + tage * TAG_MS));
  const ohneStripe = async (n, url) => (url.includes('api.stripe.com') ? 'fehler' : null);

  // ---- Befund 1: Widerruf kurz vor Fristende, Stripe nicht lesbar
  {
    const w = await welt({ startVor: WIDERRUF_MS + KULANZ_MS - 2000 });
    const a = await w.lauf({ aktion: 'widerrufen' }, { tor: ohneStripe });
    const v = (await w.vorgaenge())[0];
    pruefe('8eb-1: Stripe nicht lesbar -> 503, Eingang trotzdem mit Serverzeit gesichert', a.status === 503 && v && v.art === 'widerruf' && v.stand === 'eingegangen', { a, v });
    await pause(2500);
    const b = await w.lauf({ aktion: 'widerrufen' });
    pruefe('8eb-1: zwei Sekunden spaeter (nach Fristende) wird der rechtzeitige Widerruf ausgefuehrt', b.status === 200 && b.art === 'widerruf' && w.s.sub.status === 'canceled' && b.erstattet_cent > 0, b);
    const w2 = await welt({ startVor: WIDERRUF_MS + KULANZ_MS + 60000 });
    const c = await w2.lauf({ aktion: 'widerrufen' });
    const c2 = await w2.lauf({ aktion: 'widerrufen' });
    const v2 = await w2.vorgaenge();
    pruefe('8eb-1: Frist vorbei -> 409, Eingang bleibt als Nachweis (fehlgeschlagen, Grund), auch beim zweiten Klick eine Zeile', c.fehler === 'frist_vorbei' && c2.fehler === 'frist_vorbei'
      && v2.length === 1 && v2[0].stand === 'fehlgeschlagen' && v2[0].pruefgrund === 'frist_vorbei' && w2.s.sub.status === 'active', { c, v2 });
    const w3 = await welt();
    Object.assign(w3.s.sub, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) - 86400 });
    const d1 = await w3.lauf({ aktion: 'widerrufen' }, { tor: ohneStripe });
    const d2 = await w3.lauf({ aktion: 'widerrufen' });
    pruefe('8eb-1: war das Abo schon vor dem Eingang beendet, gibt es keinen Schein-Widerruf (409 kein_abo, keine Mail)', d1.status === 503 && d2.fehler === 'kein_abo' && w3.s.mails.length === 0
      && (await w3.vorgaenge())[0]?.pruefgrund === 'kein_abo', { d1, d2 });
    const w4 = await welt();
    w4.s.sub.start_date = null;
    const e1 = await w4.lauf({ aktion: 'widerrufen' });
    pruefe('8eb-1: Vertragsbeginn nicht lesbar -> 503, bleibt eingegangen', e1.status === 503 && (await w4.vorgaenge())[0]?.stand === 'eingegangen', e1);
  }

  // ---- Befund 9: zwei versetzte Klicks auf denselben Link, der erste Lauf laeuft nach Ablauf seiner Sperre weiter
  {
    const w = await welt();
    const { token } = await w.formular();
    let b = null;
    const a = await w.zurueck(token, { tor: halteBei(istRpc('abo_ruecknahme_abschliessen'), 'vor', async () => { await ablaufen(); b = await w.zurueck(token); }) });
    const v = (await w.vorgaenge())[0];
    pruefe('8eb-9: zwei versetzte Klicks -> zurueckgenommen bleibt zurueckgenommen, beide 200', token && b?.status === 200 && a.status === 200 && v.stand === 'zurueckgenommen' && w.s.sub.cancel_at === null, { a, b, sub: w.s.sub, v });
  }
  // ---- Befund 10: angemeldete Kuendigung mit spaeterem Termin waehrend der Ruecknahme
  for (const abgelaufen of [false, true]) {
    const w = await welt();
    const { token } = await w.formular();
    const termin = tagIn(45);
    let los;
    const start = new Promise((r) => { los = r; });
    const b = start.then(() => w.lauf({ aktion: 'kuendigen', art: 'ordentlich', zeitpunkt: termin }, { warte: () => pause(20) }));
    const a = await w.zurueck(token, { tor: halteBei(istRpc('abo_ruecknahme_abschliessen'), 'vor', async () => { if (abgelaufen) await ablaufen(); los(); if (abgelaufen) await b; else await pause(150); }) });
    const kuendigung = await b;
    const soll = Date.parse(`${kuendigung.wirksam_zum}`) / 1000;
    pruefe(`8eb-10: neue Kuendigung zum spaeteren Termin waehrend der Ruecknahme${abgelaufen ? ' (Sperre abgelaufen)' : ''} -> der bestaetigte Termin gilt`,
      kuendigung.status === 200 && soll > w.s.ENDE && w.s.sub.cancel_at === soll && a.status === 409, { a, kuendigung, sub: w.s.sub });
    pruefe(`8eb-10: der Konflikt ist als Pruefauftrag sichtbar${abgelaufen ? ' (Sperre abgelaufen)' : ''}`, !!(await w.vorgaenge())[0].pruefgrund, await w.vorgaenge());
  }
  // ---- Befund 11: 24-Stunden-Schutz nach der Ruecknahme, unabhaengig vom Wunschtermin
  {
    const w = await welt();
    const { token } = await w.formular();
    await w.zurueck(token);
    await w.formular({ zeitpunkt: tagIn(5) });
    const v = await w.vorgaenge();
    pruefe('8eb-11: nach der Ruecknahme kuendigt auch ein anderer Wunschtermin nicht automatisch', w.s.sub.cancel_at === null && v[1].stand === 'eingegangen' && !v[1].freigegeben, v.map((x) => x.stand));
    const w2 = await welt();
    const f2 = await w2.formular();
    await db.exec("update public.abo_vorgaenge set erstellt_am = now() - interval '3 days'");
    await w2.zurueck(f2.token);
    await w2.formular();
    pruefe('8eb-11: der Schutz zaehlt ab der Ruecknahme, nicht ab der Kuendigung', w2.s.sub.cancel_at === null, w2.s.sub);
    await db.exec("update public.abo_ruecknahmen set verbraucht_am = now() - interval '25 hours'; update public.abo_vorgaenge set erstellt_am = now() - interval '3 days'");
    await w2.formular();
    pruefe('8eb-11: nach 24 Stunden wieder automatisch', w2.s.sub.cancel_at === w2.s.ENDE, w2.s.sub);
  }
  // ---- Befund 12: spaete Mailantwort
  {
    const w = await welt();
    let b = null;
    await w.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { tor: halteBei((url) => url === RESEND_API, 'nach', async () => {
      b = await w.zurueck(TOKEN.exec(w.s.mails.at(-1).text)[1]);
    }) });
    const v = (await w.vorgaenge())[0];
    pruefe('8eb-12: spaeter Mailabschluss laesst zurueckgenommen stehen, vermerkt aber die Mail', b?.status === 200 && v.stand === 'zurueckgenommen' && v.mail_gesendet === true && w.s.sub.cancel_at === null, { b, v });
  }
  // ---- Befund 13: Periodenende waehrend des Laufs
  {
    const w = await welt({ dauerTage: 1 });
    const { token } = await w.formular();
    const vorPosts = w.s.posts.length;
    const r = await w.zurueck(token, { tor: halteBei((url) => url.includes('/subscriptions/'), 'nach', async () => { await db.exec('update public.abo_ruecknahmen set ende = extract(epoch from now())::bigint + 5'); }) });
    pruefe('8eb-13: wird die Zeit vor dem POST knapp, geht kein POST mehr raus', r.fehler === 'ruecknahme_zu_spaet' && w.s.posts.length === vorPosts, r);
    const w2 = await welt({ dauerTage: 1 });
    const f2 = await w2.formular();
    const r2 = await w2.zurueck(f2.token, { tor: halteBei(istRpc('abo_ruecknahme_abschliessen'), 'vor', async () => { await db.exec('update public.abo_ruecknahmen set ende = extract(epoch from now())::bigint - 1'); }) });
    pruefe('8eb-13: Ende vor dem Abschluss erreicht -> kein Erfolg, Pruefauftrag', r2.fehler === 'ruecknahme_zu_spaet' && (await w2.vorgaenge())[0].stand === 'ausgefuehrt' && !!(await w2.vorgaenge())[0].pruefgrund, r2);
  }

  // ---- Auflage 1: Ausgang unbekannt
  if (!NEU) pruefe('Sperre je Abo (abo_laeufe) vorhanden', false);
  else {
    const w = await welt();
    const { token } = await w.formular();
    let spaet = null;
    // Der POST haengt, wird abgebrochen und landet erst danach bei Stripe
    const a = await w.zurueck(token, { stripeMs: 40, tor: async (n, url, opt, ph) => { if (ph === 'vor' && istPost(url, opt)) { await pause(200); spaet = true; } } });
    const l = await eine("select art, bis > clock_timestamp() + interval '60 seconds' haelt from public.abo_laeufe");
    pruefe('Ausgang unbekannt: 503, die Sperre bleibt bis zu ihrem Ende', a.status === 503 && l.art === 'ruecknahme' && l.haelt, { a, l });
    pruefe('Ausgang unbekannt: die Ruecknahme steht als Pruefauftrag, nicht nur im Protokoll', (await w.vorgaenge())[0].pruefgrund === 'ruecknahme_laeuft', await w.vorgaenge());
    const k1 = await w.lauf({ aktion: 'kuendigen' });
    const vk = (await w.vorgaenge())[1] || {};
    pruefe('Ausgang unbekannt: solange wartet eine neue Kuendigung (gespeichert, Pruefauftrag, Mail, kein Versprechen)',
      k1.status === 200 && k1.hand === true && k1.wirksam_zum === null && vk.stand === 'eingegangen' && vk.pruefgrund === 'lauf_besetzt' && vk.mail_gesendet, { k1, vk });
    await pause(500);
    await ablaufen();
    const w0 = w.s.posts.length;
    const gelesen = [];
    const k2 = await w.lauf({ aktion: 'kuendigen' }, { tor: async (n, url, opt, ph) => { if (ph === 'vor' && url.includes('/subscriptions/')) gelesen.push(opt.method); } });
    pruefe('Ausgang unbekannt: der naechste Lauf liest zuerst den Stand, dann gilt seine Kuendigung', spaet && k2.status === 200 && !k2.hand && gelesen[0] === 'GET' && w.s.posts.length === w0 + 1 && w.s.sub.cancel_at === w.s.ENDE, { k2, gelesen });
    const keys = w.s.posts.map((x) => x.key);
    pruefe('Idempotenzschluessel je Lauf verschieden, in einem Lauf gleich', new Set(keys).size === keys.length, keys);
    const w2 = await welt();
    let n2 = 0;
    const r2 = await w2.lauf({ aktion: 'kuendigen' }, { tor: async (n, url, opt, ph) => (ph === 'nach' && istPost(url, opt) && n2++ === 0 ? 'verloren' : null) });
    pruefe('Antwort verloren, zweiter Versuch im selben Lauf: ein POST wirkt, Sperre frei', r2.status === 200 && w2.s.posts.length === 1 && (await zeilen('select 1 from public.abo_laeufe')).length === 0, r2);
    const w3 = await welt();
    const f3 = await w3.formular();
    const r3 = await w3.zurueck(f3.token, { schreibMs: 30, tor: halteBei(istRpc('abo_ruecknahme_pruefen'), 'nach', () => pause(80)) });
    pruefe('zwischen Pruefung und POST zu lange gestanden -> kein POST', r3.status === 503 && w3.s.sub.cancel_at === w3.s.ENDE, r3);
  }

  // ---- Verschraenkung: Lauf A an JEDEM Aufruf (davor und danach) anhalten, B ganz laufen lassen, A fortsetzen; je mit
  // gehaltener und mit abgelaufener Sperre. Ausgenommen: A haengt IM Stripe-POST und seine Sperre ist dabei abgelaufen
  // (Restfenster, durch den Abbruch nach 10 s ausgeschlossen; oben eigens geprueft).
  const PAARE = {
    'Kuendigen/Ruecknehmen': { a: (w, o) => w.lauf({ aktion: 'kuendigen', zeitpunkt: w.termin }, o), b: (w) => w.zurueck(w.token), vor: true },
    'Ruecknehmen/Kuendigen': { a: (w, o) => w.zurueck(w.token, o), b: (w) => w.lauf({ aktion: 'kuendigen', zeitpunkt: w.termin }), vor: true },
    'Ruecknehmen/Ruecknehmen': { a: (w, o) => w.zurueck(w.token, o), b: (w) => w.zurueck(w.token), vor: true },
    'Mailabschluss/Ruecknehmen': { a: (w, o) => w.lauf({ aktion: 'formular_kuendigen', email: MAIL }, o), b: async (w) => { const m = w.s.mails.at(-1); const t = m && TOKEN.exec(m.text); return t ? w.zurueck(t[1]) : { status: 0 }; } },
    'Widerruf/Ruecknehmen': { a: (w, o) => w.lauf({ aktion: 'widerrufen' }, o), b: (w) => w.zurueck(w.token), vor: true },
    'Ruecknehmen/Widerruf': { a: (w, o) => w.zurueck(w.token, o), b: (w) => w.lauf({ aktion: 'widerrufen' }), vor: true },
  };
  for (const [name, p] of Object.entries(PAARE)) {
    const schlecht = [];
    let faelle = 0;
    for (const abgelaufen of [false, true]) {
      for (const phase of ['vor', 'nach']) {
        for (let stelle = 0; stelle < 60; stelle++) {
          const w = await welt();
          w.termin = tagIn(45);
          if (p.vor) w.token = (await w.formular()).token;
          let b = null;
          let erreicht = false;
          let aus = '';
          // Abgelaufen heisst: es ist Zeit vergangen, auch fuer die Schreibfrist nach der letzten Pruefung
          const a = await p.a(w, { schreibMs: abgelaufen ? 60 : undefined, tor: async (nr, url, opt, ph) => {
            if (nr !== stelle || ph !== phase || erreicht) return;
            erreicht = true;
            aus = `${opt.method} ${url.replace(/^https:\/\/[^/]+/, '').slice(0, 60)}`;
            if (abgelaufen && istPost(url, opt) && phase === 'vor') { b = 'rest'; return; }
            if (abgelaufen) { await ablaufen(); if (/_(pruefen|gilt)$/.test(url)) await pause(90); }
            b = await p.b(w);
          } });
          if (!erreicht) break;
          if (b === 'rest') continue;
          faelle++;
          const v = await w.vorgaenge();
          const c = w.s.sub.cancel_at;
          const tot = w.s.sub.status === 'canceled';
          const spaeter = (x) => v.some((y) => y.id > x.id && (y.stand === 'ausgefuehrt' || y.pruefgrund || y.stand === 'eingegangen'));
          const fehler = [];
          for (const [r, wer] of [[a, 'A'], [b, 'B']]) {
            if (r.art === 'kuendigung' && r.status === 200 && r.wirksam_zum && !tot && c !== Date.parse(r.wirksam_zum) / 1000) fehler.push(`${wer}: bestaetigte Kuendigung gilt nicht`);
            if (r.art === 'widerruf' && r.status === 200 && !tot) fehler.push(`${wer}: bestaetigter Widerruf gilt nicht`);
            if (r.art === 'ruecknahme' && r.status === 200 && c && !tot && !v.some((x) => x.id > 1 && x.stand === 'ausgefuehrt')) fehler.push(`${wer}: bestaetigte Ruecknahme gilt nicht`);
          }
          for (const x of v) {
            if (x.stand === 'zurueckgenommen' && c && !tot && !spaeter(x)) fehler.push('zurueckgenommen, aber bei Stripe gekuendigt');
            // Nichts faellt still durch: eine Erklaerung, die bei Stripe nicht wirkt, ist offen sichtbar
            if (x.art === 'kuendigung' && x.stand === 'ausgefuehrt' && !c && !tot && !x.pruefgrund && !spaeter(x)) fehler.push(`Vorgang ${x.id} ausgefuehrt ohne Wirkung und ohne Pruefauftrag`);
            if (x.stand === 'eingegangen' && x.art === 'kuendigung' && c === null && !x.pruefgrund) fehler.push(`Vorgang ${x.id} haengt ohne Pruefgrund`);
          }
          if (w.s.sqlFehler) fehler.push('SQL ' + w.s.sqlFehler);
          if (fehler.length) schlecht.push(`${abgelaufen ? 'abgelaufen ' : ''}${phase} ${stelle} ${aus}: ${fehler.join(', ')} [A ${a.status} B ${b.status}]`);
        }
      }
    }
    pruefe(`Verschraenkung ${name}: ${faelle} Haltepunkte ohne Widerspruch`, faelle > 10 && !schlecht.length, schlecht.slice(0, 4));
  }

  // ---- Befunde 5 und 7: Rueckweg (zuletzt, baut das Schema zurueck)
  {
    await welt();
    await db.query(`insert into public.abo_erstattungen (abo_id, user_id, charge_id, betrag_cent, stand) values ('sub_Hand', $1, 'ch_Hand', 500, 'hand'), ('sub_Pruef', $1, 'ch_Pruef', 500, 'pruefen'), ('sub_Fertig', $1, 'ch_Fertig', 500, 'erledigt')`, [UID]);
    await db.exec(lies('supabase/abo-codex334-zurueck.sql') + lies('supabase/abo-schema.sql') + lies('supabase/abo-beenden-schema.sql'));
    const abfrage = /^--\s+(select .*abo_rueckweg_sicherung.*;)\s*$/m.exec(lies('supabase/abo-codex334-zurueck.sql'));
    const liste = abfrage ? await zeilen(abfrage[1].replace(/;$/, '')) : [];
    pruefe('8eb-7: die Arbeitsliste nach dem Rueckweg zeigt offen, hand und pruefen, nicht erledigt', liste.map((x) => x.zeile.abo_id).sort().join() === 'sub_Hand,sub_Pruef', liste);
    const s = { mails: [], stripe: 0 };
    const f = async (url, opt = {}) => {
      if (url === RESEND_API) { s.mails.push(JSON.parse(opt.body)); return ant(200, {}); }
      if (url.includes('api.stripe.com')) { s.stripe++; return ant(500, {}); }
      if (url === `${BASIS}/auth/v1/user`) return ant(200, { id: UID, email: MAIL, email_confirmed_at: '2026-01-01T00:00:00Z' });
      if (url.includes('/rest/v1/rpc/')) return ant(404, {});
      if (url.startsWith(`${BASIS}/rest/v1/abos?`)) return ant(200, await zeilen('select status, abo_id, kunde_id, quelle, gueltig_bis::text from public.abos where user_id = $1', [UID]));
      return opt.method === 'POST' ? einfuegen(opt, s) : ant(200, []);
    };
    const rueck = async (d) => {
      const teile = [];
      const e = await verarbeite({ methode: 'POST', koerper: JSON.stringify(d), autorisierung: `Bearer ${JWT}` }, { ...UMG, ABO_RUECKWEG: '1' }, { fetch: f, warte: async () => {}, hintergrund: (p) => teile.push(p) });
      await Promise.all(teile);
      return { status: e.status, ...JSON.parse(e.koerper) };
    };
    await db.exec('delete from public.abo_vorgaenge');
    const a = await rueck({ aktion: 'formular_kuendigen', email: MAIL, art: 'ordentlich', zeitpunkt: 'naechster' });
    const b = await rueck({ aktion: 'kuendigen' });
    const c = await rueck({ aktion: 'widerrufen' });
    const v = await zeilen('select art, weg, stand, abo_id, bestaetigung_an, erklaerung from public.abo_vorgaenge order by id');
    pruefe('8eb-5: Rueckweg-Modus nimmt das aktuelle Formular auf dem zurueckgebauten Schema an (gespeichert, kein Stripe)', a.status === 200 && a.art === 'kuendigung' && /Kündigungserklärung/.test(a.erklaerung || '') && v[0]?.weg === 'formular' && v[0]?.stand === 'eingegangen' && v[0]?.bestaetigung_an === MAIL && s.stripe === 0, { a, v, sql: s.sqlFehler });
    pruefe('8eb-5: Rueckweg-Modus speichert auch angemeldete Kuendigung und Widerruf, Antwort sagt Handbearbeitung', b.status === 200 && b.hand === true && c.status === 200 && c.hand === true && v.length === 3 && v[2].art === 'widerruf' && v[1].abo_id === 'sub_Lauf1', { b, c, v });
    const anBetreiber = s.mails.filter((m) => m.to[0] === 'kontakt@crownmate.example');
    pruefe('8eb-5: Rueckweg-Modus meldet jeden Vorgang an den Betreiber (ohne Kundendaten), Bestaetigung nur ans Konto', anBetreiber.length === 3 && anBetreiber.every((m) => !m.text.includes(MAIL)) && s.mails.filter((m) => m.to[0] === MAIL).length === 2, s.mails.map((m) => m.to[0]));
  }
  await db.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  let ok = 0;
  let gesamt = 0;
  const { PGlite } = await import(process.env.PGLITE_PFAD ? pathToFileURL(path.join(process.env.PGLITE_PFAD, 'dist', 'index.js')).href : '@electric-sql/pglite');
  await laufTests((name, gut, info) => { gesamt++; if (gut) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + JSON.stringify(info).slice(0, 1500) : '')); }, PGlite);
  console.log(`\n${ok}/${gesamt} bestanden`);
  process.exitCode = ok === gesamt ? 0 : 1;
}
