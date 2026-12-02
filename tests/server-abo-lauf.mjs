// Codex 8eb2bf68 (02.12.2026), Befunde 1, 5, 7 und 9 bis 13: abo-beenden.js gegen die ECHTE SQL (PGlite), mit nachgebautem
// Stripe und Mailversand. Kern: Kuendigen, Ruecknehmen, Widerrufen und Mailabschluss desselben Abos, an JEDEM Aufruf
// angehalten und von einem zweiten Lauf ueberholt. Kein Netz. Laeuft im CI-Job "sql" ueber server-abo-sql.test.mjs oder
// einzeln:  node tests/server-abo-lauf.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { verarbeite, TAG_MS, WIDERRUF_MS, KULANZ_MS, zeitText } from '../supabase/functions/_gemeinsam/abo-beenden.js';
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
  const NACH = args.has('abo_nachhol_nehmen');

  // Eine Welt: ein Konto, ein Abo bei "Stripe". startVor: Vertragsbeginn vor so vielen ms
  async function welt({ startVor = 3 * TAG_MS, dauerTage = 27 } = {}) {
    await db.exec(`truncate public.abo_vorgaenge, public.abo_ruecknahmen, public.abo_versand, public.abo_erstattungen, public.abo_kuendigungs_links restart identity cascade; delete from public.abos; delete from auth.users;`);
    await db.exec('delete from public.stripe_ereignisse');
    if (NEU) await db.exec('truncate public.abo_laeufe');
    if (NACH) await db.exec('truncate public.abo_meldungen, public.abo_nachhol_token');
    const START = Math.floor((Date.now() - startVor) / 1000);
    const ENDE = Math.floor(Date.now() / 1000) + Math.round(dauerTage * 86400);
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [UID, MAIL]);
    await db.query(`insert into public.abos (user_id, status, abo_id, kunde_id, quelle, gueltig_bis) values ($1, 'aktiv', 'sub_Lauf1', 'cus_Lauf1', 'stripe', to_timestamp($2))`, [UID, ENDE]);
    const s = { START, ENDE, sub: { id: 'sub_Lauf1', customer: 'cus_Lauf1', status: 'active', start_date: START, cancel_at: null, cancel_at_period_end: false, canceled_at: null, ended_at: null },
      uhr: START + 100, keys: new Map(), posts: [], mails: [], refunds: 0, gezahlt: new Set() };
    const sub = () => ({ ...s.sub, items: { data: [{ current_period_start: s.ohneStart ? undefined : s.START2 || START, current_period_end: s.ENDE2 || ENDE }] } });
    async function stripeAufruf(url, opt) {
      if (url.includes('/v1/subscriptions/')) {
        if (opt.method === 'DELETE') { Object.assign(s.sub, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) }); return ant(200, sub()); }
        if (opt.method === 'POST') {
          const key = opt.headers['Idempotency-Key'];
          if (s.keys.has(key)) return ant(200, s.keys.get(key));
          if (s.sub.status === 'canceled') return ant(400, { error: { code: 'resource_missing' } });
          const p = new URLSearchParams(opt.body);
          const ende = p.get('cancel_at_period_end') === 'true';
          for (const [n, v] of p) if (n.startsWith('metadata[')) s.sub.metadata = { ...s.sub.metadata, [n.slice(9, -1)]: v };
          Object.assign(s.sub, { cancel_at_period_end: ende, cancel_at: ende ? s.ENDE2 || ENDE : Number(p.get('cancel_at')) || null });
          s.sub.canceled_at = s.sub.cancel_at ? ++s.uhr : null;
          s.posts.push({ key, body: opt.body });
          s.keys.set(key, sub());
          return ant(200, sub());
        }
        return ant(200, sub());
      }
      if (url.includes('/v1/charges?')) return ant(200, { data: [{ id: 'ch_Lauf1', paid: true, status: 'succeeded', amount: 3000, amount_refunded: 0, created: s.START2 || START + 5, subscription: 'sub_Lauf1', invoice: 'in_Lauf1' }], has_more: false });
      if (url.includes('/v1/charges/')) return ant(200, { id: 'ch_Lauf1', amount: 3000, amount_refunded: s.zurueck || 0 });
      if (url.includes('/v1/invoices/')) return ant(200, { id: 'in_Lauf1', parent: { subscription_details: { subscription: 'sub_Lauf1' } } });
      if (url.includes('/v1/refunds?')) return ant(200, { data: s.refundListe || [], has_more: false });
      if (url.endsWith('/v1/refunds') && s.gezahlt.has(opt.headers['Idempotency-Key'])) return ant(200, { id: 're_Lauf1', status: 'succeeded' });
      if (url.endsWith('/v1/refunds')) { s.gezahlt.add(opt.headers['Idempotency-Key']); s.refunds++; s.zurueck = Number(new URLSearchParams(opt.body).get('amount')); s.refundListe = [{ id: 're_Lauf1', status: 'succeeded', amount: s.zurueck, metadata: { grund: 'widerruf' } }]; }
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
        if (url.includes('art=eq.widerruf')) return ant(200, await zeilen(`select id, erstattet_cent, erstellt_am::text from public.abo_vorgaenge where art = 'widerruf' and stand = 'eingegangen' and abo_id = 'sub_Lauf1' order by id`));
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
        { fetch: f, protokoll: (x) => { zeilenLog.push(x); if (protokoll) protokoll(x); }, warte: warte || (async () => {}), hintergrund: (p) => teile.push(p), stripeMs, schreibMs });
      await Promise.all(teile);
      return { status: e.status, ...JSON.parse(e.koerper) };
    };
    const zeilenLog = [];
    const vorgaenge = () => zeilen('select * from public.abo_vorgaenge order by id');
    // Formular-Kuendigung, liefert den Token aus der Mail
    const formular = async (extra = {}) => {
      const r = await lauf({ aktion: 'formular_kuendigen', email: MAIL, ...extra });
      const m = [...s.mails].reverse().find((x) => TOKEN.test(x.text));
      return { r, token: m ? TOKEN.exec(m.text)[1] : null };
    };
    return { s, lauf, vorgaenge, protokoll: zeilenLog, formular, zurueck: (token, o) => lauf({ aktion: 'formular_zuruecknehmen', token }, o) };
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
    pruefe('8eb-1: Stripe nicht lesbar -> 200 nur gespeichert, Eingang mit Serverzeit gesichert', a.status === 200 && a.hand === true && v && v.art === 'widerruf' && v.stand === 'eingegangen', { a, v });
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
    pruefe('8eb-1: war das Abo schon vor dem Eingang beendet, gibt es keinen Schein-Widerruf (409 kein_abo, nur die Eingangsmail)', d1.hand === true && d2.fehler === 'kein_abo' && w3.s.mails.filter((m) => m.to[0] === MAIL).length === 1
      && (await w3.vorgaenge())[0]?.pruefgrund === 'kein_abo', { d1, d2 });
    const w4 = await welt();
    w4.s.sub.start_date = null;
    const e1 = await w4.lauf({ aktion: 'widerrufen' });
    pruefe('8eb-1: Vertragsbeginn nicht lesbar -> nur gespeichert, bleibt eingegangen', e1.hand === true && (await w4.vorgaenge())[0]?.stand === 'eingegangen', e1);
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
    ...Object.fromEntries([['spaet/naechster', 45, 0], ['naechster/spaet', 0, 45], ['spaet/spaeter', 45, 75], ['spaeter/spaet', 75, 45]].map(([n, x, y]) => [`Kuendigen/Kuendigen ${n}`, { kk: true,
      a: (w, o) => w.lauf({ aktion: 'kuendigen', zeitpunkt: x ? tagIn(x) : 'naechster' }, o), b: (w) => w.lauf({ aktion: 'kuendigen', zeitpunkt: y ? tagIn(y) : 'naechster' }) }])),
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
            if (abgelaufen) { await ablaufen(); if (/_(pruefen|gilt|darf)$/.test(url)) await pause(90); }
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
          const zum = [a, b].filter((r) => r.status === 200 && r.wirksam_zum).map((r) => Date.parse(r.wirksam_zum) / 1000);
          if (p.kk && zum.length && !(zum.includes(c) && zum.every((x) => c <= x))) fehler.push(`Ende ${c}, bestaetigt ${zum}`);
          if (p.kk && !a.hand && !b.hand && zum.length < 2) fehler.push('weder bestaetigt noch Handpruefung');
          for (const [r, wer] of [[a, 'A'], [b, 'B']]) {
            if (!p.kk && r.art === 'kuendigung' && r.status === 200 && r.wirksam_zum && !tot && c !== Date.parse(r.wirksam_zum) / 1000) fehler.push(`${wer}: bestaetigte Kuendigung gilt nicht`);
            if (r.art === 'widerruf' && r.status === 200 && !r.hand && !tot) fehler.push(`${wer}: bestaetigter Widerruf gilt nicht`);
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

  // ---- B9: gespeicherte, nicht ausgefuehrte Erklaerungen (Nachreview 1afe4989)
  {
    const AUS = /danach wird nichts mehr abgebucht|Das Abo ist beendet|wirkt mindestens|Wirksam zum: (Ende|\d)/;
    const anKunde = (w) => w.s.mails.filter((m) => m.to[0] === MAIL);
    const anBetreiber = (w) => w.s.mails.filter((m) => m.to[0] === 'kontakt@crownmate.example');
    const delWeg = async (n, u, o, ph) => (o.method === 'DELETE' && ph === 'vor' && u.includes('api.stripe.com') ? 'fehler' : null);
    const postWeg = async (n, u, o, ph) => (ph === 'nach' && istPost(u, o) ? 'verloren' : null);
    const abgestuerzt = (art) => db.exec(`insert into public.abo_laeufe values ('sub_Lauf1', gen_random_uuid(), '${art}', clock_timestamp() + interval '2 minutes')`);
    const faelle = [['Widerruf, Stripe unlesbar', 'widerrufen', { tor: ohneStripe }], ['Widerruf, DELETE scheitert', 'widerrufen', { tor: delWeg }],
      ['Widerruf, fremde Widerruf-Sperre', 'widerrufen', {}, 'widerruf'], ['Widerruf, Ausnahme', 'widerrufen', { tor: async (n, u, o, ph) => { if (u.includes('abo_erstattung_offen') && ph === 'vor') return 'fehler'; if (u.includes('abo_lauf_nehmen')) return 'fehler'; } }],
      ['Kuendigung, Stripe unlesbar', 'kuendigen', { tor: ohneStripe }], ['Kuendigung, Sperre besetzt', 'kuendigen', {}, 'kuendigung'],
      ['Kuendigung, Sperre nicht abfragbar', 'kuendigen', { tor: async (n, u) => (u.includes('abo_lauf_nehmen') ? 'fehler' : null) }],
      ['Kuendigung, beide Antworten verloren (W5)', 'kuendigen', { tor: postWeg }]];
    for (const [name, aktion, o, sperre] of faelle) {
      const w = await welt();
      if (sperre) await abgestuerzt(sperre);
      const a = await w.lauf({ aktion }, o);
      const v = (await w.vorgaenge())[0] || {};
      pruefe(`N1 ${name}: 200 nur gespeichert, eingegangen, pruefgrund, Kunde und Betreiber je eine Mail, keine Zusage`, a.status === 200 && a.hand === true && !a.wirksam_zum && v.stand === 'eingegangen'
        && !!v.pruefgrund && anKunde(w).length === 1 && anBetreiber(w).length === 1 && !anKunde(w).some((m) => AUS.test(m.text)) && /gespeichert/.test(anKunde(w)[0].text)
        && !w.s.mails.some((m) => m.to[0] !== MAIL && m.text.includes(MAIL)) && !AUS.test(a.erklaerung || ''), { a, v, m: w.s.mails });
      await w.lauf({ aktion }, o);
      pruefe(`N1 ${name}: zweiter Klick meldet denselben Vorgang nicht doppelt`, new Set(anBetreiber(w).map((m) => m.subject)).size === anBetreiber(w).length, anBetreiber(w).map((m) => m.subject));
    }
    {
      const w = await welt();
      const { r } = await (async () => ({ r: await w.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { tor: ohneStripe }) }))();
      const v = (await w.vorgaenge())[0] || {};
      pruefe('N1 Formular, Stripe unlesbar: eingegangen mit Grund, Kunde und Betreiber', r.status === 200 && v.stand === 'eingegangen' && v.pruefgrund === 'stripe_unlesbar' && anKunde(w).length === 1 && anBetreiber(w).length === 1, { v, m: w.s.mails });
      await w.formular();
      pruefe('N1 Formular: ein neuer Versuch wird nicht 24 Stunden gesperrt und wirkt', w.s.sub.cancel_at === w.s.ENDE, await w.vorgaenge());
      const x = await welt();
      await x.lauf({ aktion: 'formular_kuendigen', email: 'fremd@example.invalid' });
      pruefe('N1 Formular ohne Konto: offen, gemeldet', anBetreiber(x).length === 1 && anKunde(x).length === 0, x.s.mails);
      await x.formular();
      await x.formular();
      const [, , y] = await x.vorgaenge();
      pruefe('N1 Formular, Bremse: pruefgrund und Meldung', y && !y.freigegeben && !!y.pruefgrund && anBetreiber(x).length === 2, { y, m: x.s.mails });
      for (let i = 0; i < 40; i++) await x.lauf({ aktion: 'formular_kuendigen', email: `fremd${i}@example.invalid` });
      const z = await x.lauf({ aktion: 'kuendigen' }, { tor: ohneStripe });
      const letzter = (await x.vorgaenge()).at(-1).id;
      pruefe('Meldungen: Flut fremder Formulare begrenzt (eine Sammelmeldung) und verdraengt die echte nie', z.hand === true && anBetreiber(x).length <= 8 && anBetreiber(x).filter((m) => /Sammel/.test(m.subject)).length === 1
        && anBetreiber(x).some((m) => m.subject.includes(String(letzter))), anBetreiber(x).map((m) => m.subject));
      const q = await welt();
      const nix = await q.lauf({ aktion: 'kuendigen' }, { tor: async (n, u) => (u.includes('abo_kuendigung_eingang') ? 'fehler' : null) });
      const nix2 = await q.lauf({ aktion: 'widerrufen' }, { tor: async (n, u) => (u.includes('abo_widerruf_eingang') ? 'fehler' : null) });
      pruefe('Auflage 2: nicht gespeichert -> 503, nie hand', nix.status === 503 && nix2.status === 503 && !nix.hand && !nix2.hand && (await q.vorgaenge()).length === 0, { nix, nix2 });
      const u = await welt();
      await u.lauf({ aktion: 'kuendigen' }, { tor: async (n, url) => (url.includes('api.stripe.com') ? 'fehler' : url === RESEND_API ? 'fehler' : null) });
      await u.lauf({ aktion: 'kuendigen' }, { tor: ohneStripe });
      pruefe('Meldung nicht zustellbar: sie bleibt offen', NACH && (await zeilen('select 1 from public.abo_meldungen where vorgang = 1 and offen_ab is not null')).length === 1);
    }
    // W1, W2
    {
      const w = await welt();
      const { token } = await w.formular();
      await w.formular({ zeitpunkt: 'naechster' });
      const r = await w.zurueck(token);
      const v = await w.vorgaenge();
      pruefe('W1: nicht freigegebene Formularzeile sperrt die Ruecknahme nicht, bleibt als neben_ruecknahme sichtbar und gemeldet', r.status === 200 && w.s.sub.cancel_at === null && v[0].stand === 'zurueckgenommen'
        && v[1].pruefgrund === 'neben_ruecknahme' && anBetreiber(w).some((m) => /Rücknahme|neben/.test(m.text)), { r, v, m: anBetreiber(w) });
      const x = await welt({ startVor: 30 * TAG_MS });
      const f = await x.formular();
      const ab = await x.lauf({ aktion: 'widerrufen' });
      pruefe('W2: abgelehnter Widerruf sperrt die Ruecknahme nicht', ab.fehler === 'frist_vorbei' && (await x.zurueck(f.token)).status === 200 && x.s.sub.cancel_at === null);
      const y = await welt();
      const g = await y.formular();
      await y.lauf({ aktion: 'kuendigen' }, { tor: ohneStripe });
      pruefe('W1/W2: eine echte offene Erklaerung sperrt weiter', (await y.zurueck(g.token)).fehler === 'ruecknahme_neuer' && y.s.sub.cancel_at === y.s.ENDE);
    }
    // W3, W4
    {
      const w = await welt();
      const alt = { ...w.s.sub };
      Object.assign(w.s.sub, { status: 'incomplete_expired' });
      await w.lauf({ aktion: 'widerrufen' });
      Object.assign(w.s.sub, alt);
      const r = await w.lauf({ aktion: 'widerrufen' });
      const v = await w.vorgaenge();
      pruefe('W3: nach einer Ablehnung eine neue Zeile, der Nachweis steht auf ausgefuehrt', r.status === 200 && v.length === 2 && v[0].stand === 'fehlgeschlagen' && v[1].stand === 'ausgefuehrt', v);
      const x = await welt();
      x.s.sub.customer = 'cus_Fremd';
      const f = await x.lauf({ aktion: 'widerrufen' });
      const u = (await x.vorgaenge())[0];
      pruefe('W4: fremder Kunde -> kein_abo mit pruefgrund', f.fehler === 'kein_abo' && u.stand === 'fehlgeschlagen' && u.pruefgrund === 'kein_abo', u);
    }
    // W6
    for (const umgekehrt of [false, true]) {
      const w = await welt();
      const spaet = tagIn(45);
      let b = null;
      const a = await w.lauf({ aktion: 'kuendigen', zeitpunkt: umgekehrt ? 'naechster' : spaet }, { tor: halteBei(istRpc('abo_lauf_nehmen'), 'vor', async () => { b = await w.lauf({ aktion: 'kuendigen', zeitpunkt: umgekehrt ? spaet : 'naechster' }); }) });
      pruefe(`W6${umgekehrt ? ' umgekehrt' : ''}: die bestaetigte Kuendigung gilt; die fruehere meldet denselben Termin oder kommt zur Handpruefung`, b.status === 200 && Date.parse(b.wirksam_zum) / 1000 === w.s.sub.cancel_at
        && a.status === 200 && (umgekehrt ? a.wirksam_zum === b.wirksam_zum : a.hand === true && !a.wirksam_zum), { a, b, c: w.s.sub.cancel_at });
    }
    // B11: ein bestaetigtes Ende rutscht nie nach hinten
    {
      const w = await welt();
      const a = await w.lauf({ aktion: 'kuendigen' });
      const p0 = w.s.posts.length;
      const b = await w.lauf({ aktion: 'kuendigen', zeitpunkt: tagIn(45) });
      const v = (await w.vorgaenge())[1];
      const m = anKunde(w).at(-1).text;
      pruefe('B11: spaeterer Wunschtag nach bestaetigter Kuendigung -> Handpruefung, Ende bleibt, kein POST', a.status === 200 && b.status === 200 && b.hand === true && !b.wirksam_zum && w.s.sub.cancel_at === w.s.ENDE && w.s.posts.length === p0
        && v.stand === 'eingegangen' && v.pruefgrund === 'wunschtag_pruefen' && v.nachhol_ab === null && anBetreiber(w).length === 1, { b, v });
      pruefe('B11: der Kunde liest, dass sein bisheriges Ende bleibt und der Wunschtag nicht ausgefuehrt ist', /bisherige Kündigung bleibt bestehen/.test(m) && /noch nicht ausgeführt/.test(m) && /nicht nach hinten/.test(m), m);
      const g = await welt();
      await g.lauf({ aktion: 'kuendigen' });
      g.s.sub.cancel_at_period_end = false;
      g.s.sub.cancel_at = g.s.ENDE - 5 * 86400;
      const r = await g.lauf({ aktion: 'kuendigen' });
      pruefe('B11: steht schon ein frueheres Ende, schiebt auch eine Kuendigung ohne Wunschtag es nicht nach hinten', r.status === 200 && g.s.posts.length === 1 && Date.parse(r.wirksam_zum) / 1000 === g.s.ENDE - 5 * 86400 && g.s.sub.cancel_at === g.s.ENDE - 5 * 86400, r);
      const c = await w.lauf({ aktion: 'kuendigen', zeitpunkt: tagIn(5) });
      pruefe('B11: ein frueherer Wunschtag bleibt wie bisher', c.status === 200 && !c.hand && w.s.sub.cancel_at <= w.s.ENDE, c);
      const x = await welt();
      const d = await x.lauf({ aktion: 'kuendigen', zeitpunkt: tagIn(75) });
      const e = await x.lauf({ aktion: 'kuendigen', zeitpunkt: tagIn(45) });
      pruefe('B11: nach vorne geht es weiter automatisch', d.status === 200 && e.status === 200 && !e.hand && x.s.sub.cancel_at === Date.parse(e.wirksam_zum) / 1000 && e.wirksam_zum < d.wirksam_zum, { d, e });
    }
    // Widerruf wartet nicht auf einen abgestuerzten Kuendigungslauf
    {
      const w = await welt();
      await abgestuerzt('kuendigung');
      const a = await w.lauf({ aktion: 'widerrufen' });
      pruefe('Widerruf nimmt einem Kuendigungslauf die Sperre ab', a.status === 200 && !a.hand && w.s.sub.status === 'canceled', a);
      const x = await welt();
      let wi = null;
      const k = await x.lauf({ aktion: 'kuendigen' }, { tor: halteBei(istRpc('abo_lauf_'), 'vor', async () => {}) });
      const y = await welt();
      const k2 = await y.lauf({ aktion: 'kuendigen' }, { tor: halteBei((u, o) => u.includes('/subscriptions/') && o.method === 'GET', 'nach', async () => { wi = await y.lauf({ aktion: 'widerrufen' }); }) });
      pruefe('Widerruf mitten im Kuendigungslauf: dieser verliert die Kennung und schreibt nichts', k.status === 200 && wi.status === 200 && y.s.posts.length === 0 && y.s.sub.status === 'canceled' && !k2.wirksam_zum, { k2, wi });
    }
    // Wiederholer
    if (!NACH) pruefe('Wiederholer (abo_nachhol_nehmen) vorhanden', false);
    else {
      const faellig = () => db.exec("update public.abo_vorgaenge set nachhol_ab = now() - interval '1 minute' where nachhol_ab is not null");
      let nr = 0;
      const token = async () => { const tk = String(++nr).padStart(64, '0'); await db.query("insert into public.abo_nachhol_token (hash, ablauf) values (encode(sha256(convert_to($1, 'utf8')), 'hex'), now() + interval '5 minutes')", [tk]); return tk; };
      const nach = async (w, o) => { await faellig(); return w.lauf({ aktion: 'nachholen', token: await token() }, o); };
      const offen = async (aktion = 'kuendigen', o = {}, welt0 = {}) => { const w = await welt(welt0); await w.lauf({ aktion, ...o }, { tor: ohneStripe }); return w; };
      {
        const w = await offen();
        const r = await nach(w);
        const v = (await w.vorgaenge())[0];
        pruefe('Wiederholer: Kuendigung gelesen, gesetzt, abgeschlossen, bestaetigt, Grund weg', r.status === 200 && w.s.sub.cancel_at === w.s.ENDE && v.stand === 'ausgefuehrt' && v.pruefgrund === null && anKunde(w).length === 2 && v.mail_gesendet, { r, v });
        const n = w.s.posts.length;
        await nach(w);
        pruefe('Wiederholer: ein zweiter Lauf tut nichts mehr', w.s.posts.length === n && anKunde(w).length === 2);
        const x = await welt();
        await x.lauf({ aktion: 'kuendigen' }, { tor: postWeg });
        await ablaufen();
        await nach(x);
        pruefe('Wiederholer W5: schon bei Stripe gekuendigt -> nur abschliessen, kein zweiter POST', x.s.posts.length === 1 && (await x.vorgaenge())[0].stand === 'ausgefuehrt' && x.s.sub.cancel_at === x.s.ENDE, await x.vorgaenge());
        const y = await offen('widerrufen', {}, { startVor: WIDERRUF_MS + KULANZ_MS - 2000 });
        await pause(2500);
        await nach(y);
        const vy = (await y.vorgaenge())[0];
        pruefe('Wiederholer: Widerruf nach Fristende mit gespeichertem Eingang: DELETE, einmal erstattet, bestaetigt', y.s.sub.status === 'canceled' && vy.stand === 'ausgefuehrt' && vy.erstattet_cent > 0 && y.s.refunds === 1 && anKunde(y).length === 2, { vy, r: y.s.refunds });
        await nach(y);
        pruefe('Wiederholer: nie doppelt erstattet', y.s.refunds === 1);
        const z = await offen('kuendigen', { zeitpunkt: tagIn(45) });
        z.s.sub.cancel_at = z.s.ENDE;
        await nach(z);
        pruefe('Wiederholer: schiebt ein frueheres Ende nie nach hinten, Handpruefung', z.s.sub.cancel_at === z.s.ENDE && z.s.posts.length === 0 && (await z.vorgaenge())[0].pruefgrund === 'wunschtag_pruefen', await z.vorgaenge());
        const f = await welt();
        await f.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { tor: ohneStripe });
        await nach(f);
        pruefe('Wiederholer: freigegebene Formular-Kuendigung', f.s.sub.cancel_at === f.s.ENDE && (await f.vorgaenge())[0].stand === 'ausgefuehrt', await f.vorgaenge());
        const h = await welt();
        await h.formular({ zeitpunkt: tagIn(45) });
        await nach(h);
        pruefe('Wiederholer: Handpruefungs-Formular nie', h.s.sub.cancel_at === null && h.s.posts.length === 0, await h.vorgaenge());
      }
      {
        const w = await offen();
        await faellig();
        const tk = await token();
        const [a, b] = await Promise.all([w.lauf({ aktion: 'nachholen', token: tk }), w.lauf({ aktion: 'nachholen', token: await token() })]);
        pruefe('Wiederholer: zwei zugleich -> ein POST, eine Bestaetigung', a.status === 200 && b.status === 200 && w.s.posts.length === 1 && anKunde(w).length === 2, { p: w.s.posts.length, m: anKunde(w).length });
        const r = await w.lauf({ aktion: 'nachholen', token: tk });
        const alt = await token();
        await db.exec("update public.abo_nachhol_token set ablauf = now() - interval '1 second'");
        pruefe('Einmal-Token: benutzt, falsch, abgelaufen, fehlend -> abgewiesen', r.status === 401 && (await w.lauf({ aktion: 'nachholen', token: 'f'.repeat(64) })).status === 401
          && (await w.lauf({ aktion: 'nachholen', token: alt })).status === 401 && (await w.lauf({ aktion: 'nachholen' })).status === 400);
        for (const aktion of ['widerrufen', 'kuendigen']) {
          const x = await offen(aktion);
          await faellig();
          const [p, q] = await Promise.all([x.lauf({ aktion: 'nachholen', token: await token() }), x.lauf({ aktion })]);
          pruefe(`Wiederholer und Kunde zugleich (${aktion}): einmal gewirkt`, p.status === 200 && q.status === 200 && (aktion === 'kuendigen' ? x.s.sub.cancel_at === x.s.ENDE : x.s.sub.status === 'canceled' && x.s.refunds === 1), { q, v: await x.vorgaenge(), r: x.s.refunds });
        }
      }
      {
        const w = await offen();
        await faellig();
        await w.lauf({ aktion: 'nachholen', token: await token() }, { tor: async (n, u, o, ph) => (u.includes('/rest/v1/abos?') ? 'fehler' : null) });
        const v = (await w.vorgaenge())[0];
        pruefe('Wiederholer: Absturz zwischen Zaehler und Lauf -> gezaehlt, spaeter erneut faellig, nicht sofort', v.nachhol_versuche === 1 && v.nachhol_ab > new Date(Date.now() + 10 * 60000), v);
        const p0 = w.s.posts.length;
        await w.lauf({ aktion: 'nachholen', token: await token() });
        pruefe('Wiederholer: vor der Wartezeit passiert nichts', w.s.posts.length === p0);
        for (let i = 0; i < 8; i++) await nach(w, { tor: ohneStripe });
        const x = (await w.vorgaenge())[0];
        pruefe('Wiederholer: nach 7 Versuchen aufgegeben, zweite Betreibermeldung, dann Ruhe', x.pruefgrund === 'wiederholer_aufgegeben' && x.nachhol_ab === null && x.stand === 'eingegangen' && x.nachhol_versuche === 7 && anBetreiber(w).length === 2, { x, m: anBetreiber(w).map((m) => m.subject) });
        pruefe('Wiederholer: dem Kunden schreibt er bei Fehlversuchen nichts', anKunde(w).length === 1);
      }
      {
        const w = await offen();
        await w.lauf({ aktion: 'kuendigen' });
        let stripe = 0;
        await nach(w, { tor: async (n, u) => { if (u.includes('api.stripe.com')) stripe++; } });
        const v = (await w.vorgaenge())[0];
        pruefe('Wiederholer: gibt es eine spaetere Erklaerung, laeuft gar nichts, nur Pruefgrund und Meldung', stripe === 0 && v.nachhol_versuche === 0 && v.nachhol_ab === null && v.pruefgrund === 'spaetere_erklaerung'
          && anBetreiber(w).some((m) => /spaeter/.test(m.subject)), { v, stripe });
      }
      // B11: Erstattung nach beendetem Widerruf, nicht zugestellte Meldung
      {
        const keinRefund = async (n, u, o, ph) => (u.includes('/refunds') && o.method === 'POST' && ph === 'vor' ? 'fehler' : null);
        const eFaellig = () => db.exec("update public.abo_erstattungen set nachhol_ab = now() - interval '1 minute' where nachhol_ab is not null");
        const order = async () => (await zeilen('select * from public.abo_erstattungen'))[0];
        const w = await welt();
        const a = await w.lauf({ aktion: 'widerrufen' }, { tor: keinRefund });
        const e0 = await order();
        pruefe('Erstattung offen: Abo beendet, Auftrag eingeplant, Betreiber gemeldet, Kunde ohne falschen Betrag', a.status === 200 && a.erstattet_cent === null && w.s.sub.status === 'canceled' && e0.stand === 'offen' && e0.nachhol_ab > new Date()
          && anBetreiber(w).length === 1, { a, e0 });
        await w.lauf({ aktion: 'nachholen', token: await token() });
        pruefe('Erstattung: vor der Wartezeit nichts', w.s.refunds === 0);
        await eFaellig();
        await Promise.all([w.lauf({ aktion: 'nachholen', token: await token() }), w.lauf({ aktion: 'nachholen', token: await token() })]);
        const e1 = await order();
        pruefe('Erstattung: Wiederholer zahlt genau einmal, auch zu zweit', w.s.refunds === 1 && e1.stand === 'erledigt', e1);
        await eFaellig();
        await w.lauf({ aktion: 'nachholen', token: await token() });
        pruefe('Erstattung: danach Ruhe', w.s.refunds === 1);
        const h = await welt();
        await h.lauf({ aktion: 'widerrufen' }, { tor: keinRefund });
        await db.exec("update public.abo_erstattungen set lauf_bis = null");
        await db.query("select public.abo_erstattung_von_hand('sub_Lauf1')");
        await eFaellig();
        await h.lauf({ aktion: 'nachholen', token: await token() });
        pruefe('Erstattung: hat Flo uebernommen, zahlt der Wiederholer nie und fasst ihn nicht an', h.s.refunds === 0 && (await order()).stand === 'hand' && (await order()).nachhol_versuche === 0);
        const o = await welt();
        await o.lauf({ aktion: 'widerrufen' }, { tor: delWeg });
        await db.exec("update public.abo_erstattungen set nachhol_ab = now() - interval '1 minute'");
        await o.lauf({ aktion: 'nachholen', token: await token() });
        pruefe('Erstattung: nie, solange der Widerruf nicht ausgefuehrt ist', o.s.refunds === 0 && o.s.sub.status === 'active');
        const g = await welt();
        await g.lauf({ aktion: 'widerrufen' }, { tor: keinRefund });
        await eFaellig();
        await g.lauf({ aktion: 'nachholen', token: await token() }, { tor: keinRefund });
        await g.lauf({ aktion: 'nachholen', token: await token() }, { tor: keinRefund });
        pruefe('Erstattung: nach einem Fehlversuch erst die Wartezeit', (await order()).nachhol_versuche === 1, await order());
        for (let i = 0; i < 9; i++) { await eFaellig(); await g.lauf({ aktion: 'nachholen', token: await token() }, { tor: keinRefund }); }
        const eg = await order();
        pruefe('Erstattung: nach 7 Versuchen aufgegeben, zweite Meldung, Auftrag bleibt offen', eg.nachhol_versuche === 7 && eg.nachhol_ab === null && eg.stand === 'offen' && anBetreiber(g).length === 2 && g.s.refunds === 0, { eg, m: anBetreiber(g).map((m) => m.subject) });
        const u = await welt();
        await u.lauf({ aktion: 'widerrufen' }, { tor: keinRefund });
        await db.exec("update public.abo_erstattungen set nachhol_ab = now() - interval '61 minutes'");
        pruefe('Erstattung: liegt sie ueber 60 Minuten, wird die Probe rot', (await eine('select public.abo_nachhol_ueberfaellig() x')).x === true);

        const keineMeldung = async (n, u2, opt) => (u2.includes('api.stripe.com') || (u2 === RESEND_API && String(opt.body).includes('kontakt@crownmate.example"]')) ? 'fehler' : null);
        const mFaellig = () => db.exec("update public.abo_meldungen set offen_ab = now() - interval '1 minute' where offen_ab is not null");
        const x = await welt();
        await x.lauf({ aktion: 'kuendigen' }, { tor: keineMeldung });
        pruefe('Meldung: nicht zugestellt, nichts angekommen', anBetreiber(x).length === 0);
        await db.exec('update public.abo_vorgaenge set nachhol_ab = null');
        await mFaellig();
        await Promise.all([x.lauf({ aktion: 'nachholen', token: await token() }), x.lauf({ aktion: 'nachholen', token: await token() })]);
        pruefe('Meldung: der Wiederholer holt sie genau einmal nach, ohne Kundendaten', anBetreiber(x).length === 1 && !anBetreiber(x)[0].text.includes(MAIL) && (await zeilen('select 1 from public.abo_meldungen where offen_ab is not null')).length === 0, anBetreiber(x));
        const y = await welt();
        await y.lauf({ aktion: 'kuendigen' }, { tor: ohneStripe });
        pruefe('Meldung: zugestellt heisst erledigt', anBetreiber(y).length === 1 && (await zeilen('select 1 from public.abo_meldungen where offen_ab is not null')).length === 0);
        const z = await welt();
        await z.lauf({ aktion: 'kuendigen' }, { tor: async (n, u2) => (u2.includes('api.stripe.com') || u2.includes('abo_meldung_fertig') || u2.includes('abo_meldung_zurueck') || u2 === RESEND_API ? 'fehler' : null) });
        pruefe('Meldung: Absturz zwischen Anspruch und Versand bleibt offen', (await zeilen('select 1 from public.abo_meldungen where offen_ab is not null')).length === 1);
        await db.exec("update public.abo_vorgaenge set nachhol_ab = null; update public.abo_meldungen set offen_ab = now() - interval '61 minutes'");
        pruefe('Meldung: liegt sie ueber 60 Minuten, wird die Probe rot', (await eine('select public.abo_nachhol_ueberfaellig() x')).x === true);
        for (let i = 0; i < 9; i++) { await mFaellig(); await z.lauf({ aktion: 'nachholen', token: await token() }, { tor: async (n, u2) => (u2 === RESEND_API ? 'fehler' : null) }); }
        pruefe('Meldung: nach 7 Versuchen Schluss, sie bleibt als offen sichtbar', (await eine('select versuche, offen_ab from public.abo_meldungen')).versuche === 7 && (await eine('select offen_ab from public.abo_meldungen')).offen_ab !== null);
      }
      {
        const w = await offen('widerrufen');
        const k = await w.lauf({ aktion: 'kuendigen' });
        const v = await w.vorgaenge();
        pruefe('a) offener Widerruf, dann Kuendigung: Kuendigung wirkt, Widerruf zur Handpruefung, Betreiber sofort', k.status === 200 && !k.hand && w.s.sub.cancel_at === w.s.ENDE && v[0].pruefgrund === 'spaetere_erklaerung' && v[0].stand === 'eingegangen' && anBetreiber(w).length === 2, { k, v });
        await nach(w);
        pruefe('a) der Wiederholer beendet dann nichts', w.s.sub.status === 'active' && w.s.refunds === 0);
        for (const [aktion, spaeter] of [['kuendigen', 'kuendigen'], ['widerrufen', 'kuendigen'], ['kuendigen', 'widerrufen']]) {
          for (const stelle of ['abo_lauf_nehmen', 'abo_lauf_darf']) {
            const x = await offen(aktion);
            await faellig();
            let an = true;
            await x.lauf({ aktion: 'nachholen', token: await token() }, { tor: async (n, u, o, ph) => {
              if (!an || ph !== 'vor' || !u.includes(stelle)) return null;
              an = false;
              await ablaufen();
              await x.lauf({ aktion: spaeter }, { tor: spaeter === 'kuendigen' ? ohneStripe : null });
              await ablaufen();
              return null;
            } });
            const xv = await x.vorgaenge();
            pruefe(`Wiederholer ${aktion}: spaetere Erklaerung (${spaeter}) waehrend des Laufs vor ${stelle} -> schreibt nichts`, !an && x.s.posts.length === 0 && xv.length === 2 && xv[0].stand !== 'ausgefuehrt'
              && (spaeter === 'widerrufen' ? x.s.sub.status === 'canceled' : x.s.sub.status === 'active'), xv);
          }
        }
      }
      {
        const w = await offen();
        await faellig();
        await w.lauf({ aktion: 'nachholen', token: await token() }, { tor: halteBei(istRpc('abo_nachhol_nehmen'), 'nach', () => db.exec("update public.abos set abo_id = 'sub_Neu2', kunde_id = 'cus_Neu2'")) });
        pruefe('Wiederholer: Webhook dazwischen (neues Abo) -> nichts geschrieben, Handpruefung, gemeldet', w.s.posts.length === 0 && (await w.vorgaenge())[0].pruefgrund === 'anderes_abo' && anBetreiber(w).length === 2, await w.vorgaenge());
        const x = await offen('widerrufen');
        await faellig();
        await x.lauf({ aktion: 'nachholen', token: await token() }, { tor: halteBei((u, o) => o.method === 'DELETE', 'vor', async () => { Object.assign(x.s.sub, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) }); await db.exec("update public.abos set status = 'abgelaufen'"); }) });
        pruefe('Wiederholer: Webhook dazwischen (Abo beendet) -> einmal erstattet, abgeschlossen', x.s.refunds === 1 && (await x.vorgaenge())[0].stand === 'ausgefuehrt', await x.vorgaenge());
        const y = await offen();
        await faellig();
        await y.lauf({ aktion: 'nachholen', token: await token() }, { tor: halteBei((u, o) => u.includes('/subscriptions/') && o.method === 'GET', 'vor', async () => { Object.assign(y.s.sub, { status: 'canceled' }); }) });
        pruefe('Wiederholer: Abo inzwischen beendet -> kein_abo, gemeldet (der Kunde weiss noch nichts)', (await y.vorgaenge())[0].pruefgrund === 'kein_abo' && anBetreiber(y).length === 2, await y.vorgaenge());
      }
      {
        const w = await offen();
        const ueber = async () => (await eine('select public.abo_nachhol_ueberfaellig() u')).u;
        pruefe('Probe: frisch nicht ueberfaellig', (await ueber()) === false);
        await db.exec("update public.abo_vorgaenge set nachhol_ab = now() - interval '61 minutes'");
        pruefe('Probe: faellig seit ueber 60 Minuten -> true, nur ein Wahrheitswert', (await ueber()) === true);
        await db.exec("update public.abo_vorgaenge set nachhol_ab = null");
        pruefe('Alte und Rueckweg-Zeilen (ohne nachhol_ab) fasst der Wiederholer nie an', (await ueber()) === false && (await nach(w)).status === 200 && w.s.posts.length === 0);
        const vorgabe = await zeilen("select table_name from information_schema.columns where table_schema = 'public' and column_name in ('nachhol_ab', 'offen_ab') and column_default is not null");
        pruefe('Spalten ohne Vorgabewert: alte Zeilen werden beim Einspielen nie faellig', vorgabe.length === 0, vorgabe);
        const recht = (f, r) => eine(`select has_function_privilege('${r}', '${f}', 'execute') g`).then((x) => x.g);
        const innen = ['public.abo_nachhol_token_nehmen(text)', 'public.abo_nachhol_nehmen(integer)', 'public.abo_meldung_nehmen(bigint,text,text)', 'public.abo_meldung_zurueck(bigint,text)', 'public.abo_lauf_darf(text,uuid,integer,bigint,boolean)', 'public.abo_meldung_fertig(bigint, text)', 'public.abo_meldung_offen()', 'public.abo_nachhol_erstattung()'];
        if (args.has('abo_kuendigung_aufgehoben')) innen.push('public.abo_kuendigung_aufgehoben(text,bigint,timestamptz,bigint,boolean)');
        else pruefe('B15-Funktion vorhanden', false);
        if (args.has('abo_kuendigung_verlaengert')) innen.push('public.abo_kuendigung_verlaengert(text,bigint,timestamptz)', 'public.abo_kuendigung_verlaengert_fertig(bigint,uuid,timestamptz,timestamptz,text,text)');
        else pruefe('B13-Funktionen vorhanden', false);
        const g = [];
        for (const f of innen) g.push(await recht(f, 'anon') === false && await recht(f, 'authenticated') === false && await recht(f, 'service_role') === true);
        pruefe('Auflage 4: Wiederholer-Funktionen nur service_role; Anstoss niemand; Probe fuer alle', g.every(Boolean) && (await recht('public.abo_nachhol_anstoss()', 'service_role')) === false && (await recht('public.abo_nachhol_anstoss()', 'anon')) === false && (await recht('public.abo_nachhol_ueberfaellig()', 'anon')) === true, g);
        const tab = await eine("select has_table_privilege('anon', 'public.abo_nachhol_token', 'select') a, has_table_privilege('service_role', 'public.abo_nachhol_token', 'select') s, has_table_privilege('authenticated', 'public.abo_meldungen', 'select') m");
        pruefe('Auflage 4: Tabellen zu', tab.a === false && tab.s === false && tab.m === false, tab);
        const x = await offen();
        await faellig();
        pruefe('Anstoss ohne pg_net oder Adresse: laut, kein Token', (await eine('select public.abo_nachhol_anstoss() e')).e === 'nicht_eingerichtet' && (await zeilen('select 1 from public.abo_nachhol_token')).length === 0);
        await db.exec("create schema net; create table net.post (url text, body jsonb, headers jsonb); create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as $$ insert into net.post values (url, body, headers); select 1::bigint $$; update public.abo_nachhol_ziel set url = 'https://probe.supabase.example/functions/v1/abo-beenden'");
        const e = (await eine('select public.abo_nachhol_anstoss() e')).e;
        const post = await eine('select * from net.post');
        const db1 = await eine('select hash from public.abo_nachhol_token');
        pruefe('Anstoss: ruft die Function mit Einmal-Token, gespeichert ist nur der Hash', e === 'gesendet' && post.body.aktion === 'nachholen' && /^[0-9a-f]{64}$/.test(post.body.token) && db1.hash !== post.body.token, { e, post });
        const r = await x.lauf(post.body);
        pruefe('Anstoss: das Token wirkt genau einmal', r.status === 200 && x.s.sub.cancel_at === x.s.ENDE && (await x.lauf(post.body)).status === 401, r);
        pruefe('Anstoss: nichts faellig -> kein Aufruf', (await eine('select public.abo_nachhol_anstoss() e')).e === 'nichts' && (await zeilen('select 1 from net.post')).length === 1);
        const rw = await offen();
        await faellig();
        pruefe('Rueckweg-Modus: nachholen abgewiesen, nichts bei Stripe', (await rw.lauf({ aktion: 'nachholen', token: await token() }, { umgebung: { ...UMG, ABO_RUECKWEG: '1' } })).status === 503 && rw.s.posts.length === 0);
        await db.exec("update public.abo_nachhol_ziel set url = null; drop schema net cascade");
      }
      // B13 (N2): Periode beginnt nach dem Eingang -> sofort beenden, Erstattung von Hand, ehrliche Mail
      {
        const VG = 'verlaengert_nach_eingang';
        const verlaengere = async (w) => {
          await db.exec("update public.abo_vorgaenge set erstellt_am = erstellt_am - interval '2 days'");
          w.s.START2 = Math.floor(Date.now() / 1000) - 86400;
          w.s.ENDE2 = w.s.START2 + 30 * 86400;
          await db.query('update public.abos set gueltig_bis = to_timestamp($1)', [w.s.ENDE2]);
        };
        const neuesEnde = (w) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(w.s.ENDE2 * 1000 - 1000));
        const gut = async (w) => {
          const v = (await w.vorgaenge())[0];
          const m = anKunde(w).filter((x) => /gilt zum Eingang/.test(x.text));
          const b = anBetreiber(w).filter((x) => /verlaengert/.test(x.subject));
          return { ok: w.s.sub.status === 'canceled' && w.s.posts.length === 0 && w.s.refunds === 0 && v.stand === 'ausgefuehrt' && v.pruefgrund === VG && v.nachhol_ab === null
            && Math.abs(v.wirksam_zum - v.erstellt_am) < 1000 && m.length === 1 && /erstatten/.test(m[0].text) && !/Bis dahin kannst du/.test(m[0].text) && !m[0].text.includes(neuesEnde(w))
            && b.length === 1 && /von Hand/.test(b[0].text) && !b[0].text.includes(MAIL) && /Vorgang 1 /.test(b[0].text) && b[0].text.includes('Abo sub_Lauf1') && b[0].text.includes('ch_Lauf1 30,00 €')
            && b[0].text.includes(zeitText(+v.wirksam_zum)) && b[0].text.includes(zeitText(w.s.START2 * 1000)) && !w.protokoll.some((x) => x.includes(MAIL)), v, m: w.s.mails };
        };
        for (const weg of ['angemeldet']) {
          const d = { aktion: 'kuendigen' };
          const neu = async () => { const w = await welt(); await w.lauf(d, { tor: ohneStripe }); await verlaengere(w); return w; };
          const w = await neu();
          await nach(w);
          let g = await gut(w);
          pruefe(`N2 ${weg}: Periode nach dem Eingang -> sofort beendet, Grund, Betreiber, ehrliche Mail, kein Geld`, g.ok, g);
          const n = w.s.mails.length;
          await nach(w);
          const u = await neu();
          await nach(u, { tor: async (q, x, p) => (x.includes('/v1/charges') ? 'fehler' : x === RESEND_API && String(p.body).includes('kontakt@crownmate.example"]') ? 'fehler' : null) });
          await db.exec("update public.abo_meldungen set offen_ab = now() - interval '1 minute' where offen_ab is not null");
          await u.lauf({ aktion: 'nachholen', token: await token() });
          const ub = anBetreiber(u).filter((x) => /verlaengert/.test(x.subject));
          pruefe(`N2 ${weg}: Zahlungen nicht lesbar und Meldung erst spaeter zugestellt -> beendet, Meldung nennt alles und sagt es`, u.s.sub.status === 'canceled' && ub.length === 1 && /nicht lesbar/.test(ub[0].text) && ub[0].text.includes('Abo sub_Lauf1') && ub[0].text.includes(zeitText(u.s.START2 * 1000)), ub);
          pruefe(`N2 ${weg}: danach Ruhe`, w.s.mails.length === n && w.s.refunds === 0);
          const z = await neu();
          const a = await z.lauf(d);
          const vz = await z.vorgaenge();
          pruefe(`N2 ${weg}: zweiter Versuch des Kunden nach der Verlaengerung -> beide Vorgaenge zu, ein Handfall`, z.s.sub.status === 'canceled' && z.s.posts.length === 0 && vz.length === 2 && vz.every((x) => x.stand === 'ausgefuehrt' && x.pruefgrund === VG && x.nachhol_ab === null)
            && vz.every((x) => Math.abs(x.wirksam_zum - vz[0].erstellt_am) < 1000) && anBetreiber(z).filter((x) => /verlaengert/.test(x.subject)).length === 1 && anKunde(z).filter((x) => /gilt zum Eingang/.test(x.text)).length === 1
            && Date.parse(a.wirksam_zum) < z.s.START2 * 1000 && !TOKEN.test(JSON.stringify(z.s.mails)), { a, vz, m: z.s.mails });
          for (const [name, o] of [['DELETE-Antwort verloren', { tor: async (q, u, p, ph) => (ph === 'nach' && p.method === 'DELETE' ? 'verloren' : null) }],
            ['Absturz vor dem Abschluss', { tor: async (q, u, p, ph) => (u.includes('abo_kuendigung_verlaengert_fertig') && ph === 'vor' ? 'fehler' : null) }],
            ['DELETE kam nie an', { tor: delWeg }], ['Abschluss-Antwort verloren', { tor: async (q, u, p, ph) => (u.includes('abo_kuendigung_verlaengert_fertig') && ph === 'nach' ? 'verloren' : null) }]]) {
            const x = await neu();
            await nach(x, o);
            await ablaufen();
            await nach(x);
            g = await gut(x);
            pruefe(`N2 ${weg}: ${name} -> am Ende genau ein Abschluss, eine Mail, eine Meldung`, g.ok, g);
          }
          const y = await neu();
          await nach(y, { tor: async (q, u, p, ph) => (u.includes('abo_kuendigung_verlaengert') && !u.includes('fertig') && ph === 'vor' ? 'fehler' : null) });
          pruefe(`N2 ${weg}: Eingang nicht lesbar -> nichts geschrieben, bleibt offen`, y.s.sub.status === 'active' && y.s.posts.length === 0 && (await y.vorgaenge())[0].stand === 'eingegangen');
          const q = await neu();
          q.s.START2 = Math.floor((Date.now() - 3 * TAG_MS) / 1000);
          await nach(q);
          pruefe(`N2 ${weg}: Periode vor dem Eingang -> wie bisher zum Periodenende`, q.s.sub.status === 'active' && q.s.sub.cancel_at === q.s.ENDE2 && (await q.vorgaenge())[0].pruefgrund === null);
        }
        // B14: Das Formular kann jeder abschicken -> nie sofort beenden, nur zum Periodenende, umkehrbar, Erstattung von Hand
        {
          const F = { aktion: 'formular_kuendigen', email: MAIL };
          const neu = async (d = F) => { const w = await welt(); await w.lauf(d, { tor: ohneStripe }); await verlaengere(w); return w; };
          const sanft = async (w, i = 0) => {
            const v = (await w.vorgaenge())[i];
            const m = anKunde(w).filter((x) => /Wurde dir der Zeitraum nach dem Eingang/.test(x.text));
            const b = anBetreiber(w).filter((x) => /verlaengert/.test(x.subject));
            return { ok: w.s.sub.status === 'active' && w.s.sub.cancel_at === w.s.ENDE2 && w.s.refunds === 0 && v.stand === 'ausgefuehrt' && v.pruefgrund === VG && +v.wirksam_zum === w.s.ENDE2 * 1000 && v.nachhol_ab === null
              && m.length === 1 && /Bis dahin kannst du/.test(m[0].text) && b.length === 1 && /von Hand/.test(b[0].text) && /zurueckgenommen/.test(b[0].text) && b[0].text.includes('ch_Lauf1 30,00 €') && !b[0].text.includes(MAIL), v, m: w.s.mails };
          };
          const w = await neu();
          await nach(w);
          let g = await sanft(w);
          const tk = w.s.mails.map((m) => TOKEN.exec(m.text)).filter(Boolean)[0];
          pruefe('B14 Formular, Wiederholer: Periodenende statt sofort, Grund, Meldung, Ruecknahme-Link', g.ok && !!tk, g);
          if (tk) await w.zurueck(tk[1]);
          pruefe('B14 Formular: die Ruecknahme wirkt', w.s.sub.status === 'active' && w.s.sub.cancel_at === null && (await w.vorgaenge())[0].stand === 'zurueckgenommen', await w.vorgaenge());
          const z = await neu();
          await z.lauf(F);
          g = await sanft(z, 1);
          pruefe('B14 Formular, zweiter Versuch: beide zu, ein Handfall, Link', g.ok && (await z.vorgaenge()).every((x) => x.stand === 'ausgefuehrt' && x.pruefgrund === VG) && z.s.mails.some((m) => TOKEN.test(m.text)), { g, v: await z.vorgaenge() });
          const a = await neu();
          await a.lauf({ aktion: 'kuendigen' });
          g = await sanft(a, 1);
          pruefe('B14 Formular offen, dann angemeldet: ein fremder Eingang beendet nie sofort', g.ok, { g, v: await a.vorgaenge() });
          const f = await neu({ aktion: 'kuendigen' });
          await f.lauf(F);
          const vf = await f.vorgaenge();
          pruefe('B14 angemeldet offen, dann Formular: nicht sofort, der angemeldete Vorgang bleibt offen', f.s.sub.status === 'active' && f.s.sub.cancel_at === f.s.ENDE2 && vf[0].stand === 'eingegangen' && vf[1].pruefgrund === VG, vf);
          await nach(f);
          pruefe('B14 ... und kommt zur Handpruefung', f.s.sub.status === 'active' && (await f.vorgaenge())[0].pruefgrund === 'spaetere_erklaerung' && anBetreiber(f).some((m) => /spaeter/.test(m.subject)), await f.vorgaenge());
          const c = await neu();
          await nach(c, { tor: async (q, u, o, ph) => (ph === 'nach' && u.includes('abo_kuendigung_verlaengert_fertig') ? 'verloren' : null) });
          g = await sanft(c);
          pruefe('B14 Formular: Abschluss-Antwort verloren -> Stand gelesen, eine Mail, eine Meldung', g.ok, g);
          const dd = await neu();
          await nach(dd, { tor: async (q, u, o, ph) => (ph === 'vor' && u.includes('abo_kuendigung_verlaengert_fertig') ? 'fehler' : null) });
          await ablaufen();
          await nach(dd);
          g = await sanft(dd);
          pruefe('B14 Formular: Absturz vor dem Abschluss -> der naechste Lauf schliesst ab', g.v.stand === 'ausgefuehrt' && g.v.pruefgrund === VG && dd.s.sub.status === 'active' && dd.s.sub.cancel_at === dd.s.ENDE2 && dd.s.posts.length === 1, g);
          const fertig = await neu();
          await nach(fertig, { tor: halteBei((u, o) => u.includes('/subscriptions/') && o.method === 'GET', 'vor', async () => { Object.assign(fertig.s.sub, { status: 'canceled' }); }) });
          pruefe('B14 Formular: Abo schon beendet -> kein_abo wie bisher', (await fertig.vorgaenge())[0].pruefgrund === 'kein_abo');
          // (4) Periodenbeginn fehlt: nichts schreiben, Betreiber melden
          for (const [name, e] of [['angemeldet', { aktion: 'kuendigen' }], ['Formular', F]]) {
            const o = await welt();
            o.s.ohneStart = true;
            await o.lauf(e);
            const v = (await o.vorgaenge())[0];
            pruefe(`B14 ohne Periodenbeginn, ${name}: nichts geschrieben, gespeichert, gemeldet`, o.s.posts.length === 0 && o.s.sub.status === 'active' && v.stand === 'eingegangen' && v.pruefgrund === 'periode_unlesbar' && anBetreiber(o).length === 1 && anKunde(o).length === 1 && /noch nicht ausgeführt/.test(anKunde(o)[0].text), { v, m: o.s.mails });
            const q = await neu(e);
            q.s.ohneStart = true;
            const n0 = anBetreiber(q).length;
            await nach(q);
            pruefe(`B14 ohne Periodenbeginn, ${name}, Wiederholer: nichts geschrieben, gemeldet, Handarbeit`, q.s.posts.length === 0 && q.s.sub.status === 'active' && (await q.vorgaenge())[0].pruefgrund === 'periode_unlesbar' && (await q.vorgaenge())[0].nachhol_ab === null && anBetreiber(q).length === n0 + 1, await q.vorgaenge());
          }
        }
        // B15 (S2): Der Kunde nimmt die Kuendigung im Stripe-Portal zurueck, waehrend unser Vorgang noch offen ist
        {
          const K = { aktion: 'kuendigen' }, F = { aktion: 'formular_kuendigen', email: MAIL };
          let nr = 0;
          const ereignis = (w, status, sek, typ = 'customer.subscription.updated') => db.query(`insert into public.stripe_ereignisse (id, typ, erstellt, kunde_id, abo_id, status, gueltig_bis) values ($1, $2, to_timestamp($3), 'cus_Lauf1', 'sub_Lauf1', $4, now())`, [`evt_B15x${++nr}`, typ, sek, status]);
          const imPortalZurueck = (w) => Object.assign(w.s.sub, { cancel_at: null, cancel_at_period_end: false, canceled_at: null });
          const abschlussWeg = { tor: async (q, u) => (u.includes('abo_kuendigung_abschliessen') || u.includes('abo_vorgang_pruefen') ? 'fehler' : null) };
          const halb = async (d) => { const w = await welt(); await w.lauf(d, abschlussWeg); return w; };
          const hand = async (w) => { const v = (await w.vorgaenge())[0]; return { ok: w.s.sub.status === 'active' && w.s.sub.cancel_at === null && w.s.refunds === 0 && v.stand === 'eingegangen' && v.pruefgrund === 'ende_aufgehoben' && v.nachhol_ab === null && anBetreiber(w).some((m) => /aufgehoben/.test(m.subject + m.text)), v, sub: w.s.sub, m: w.s.mails }; };
          for (const [name, d] of [['angemeldet', K], ['Formular', F]]) {
            const w = await halb(d);
            pruefe(`B15 ${name}: Ausgangslage, bei Stripe gekuendigt, Vorgang offen`, w.s.posts.length === 1 && w.s.sub.cancel_at === w.s.ENDE && (await w.vorgaenge())[0].stand === 'eingegangen');
            imPortalZurueck(w);
            await verlaengere(w);
            await nach(w);
            let g = await hand(w);
            pruefe(`B15 ${name}: im Portal zurueckgenommen, dann verlaengert -> nicht beenden, Handpruefung, Meldung`, g.ok, g);
            await ablaufen(); await nach(w);
            g = await hand(w);
            pruefe(`B15 ${name}: danach Ruhe`, g.ok && w.s.posts.length === 1, g);
            const x = await halb(d);
            imPortalZurueck(x);
            await nach(x);
            g = await hand(x);
            pruefe(`B15 ${name}: im Portal zurueckgenommen, noch nicht verlaengert -> nicht erneut kuendigen`, g.ok && x.s.posts.length === 1, g);
            const y = await halb(d);
            imPortalZurueck(y);
            await verlaengere(y);
            await y.lauf(K);
            const v = await y.vorgaenge();
            pruefe(`B15 ${name}: Kunde kuendigt danach neu -> Periodenende statt sofort, der alte Vorgang bleibt offen`, y.s.sub.status === 'active' && y.s.sub.cancel_at === y.s.ENDE2 && v[0].stand === 'eingegangen' && v[1].stand === 'ausgefuehrt' && v[1].pruefgrund === null && +v[1].wirksam_zum === y.s.ENDE2 * 1000, v);
            // Stripe war nicht lesbar, der Kunde hat selbst im Portal gekuendigt und das zurueckgenommen: nur die Ereignisse zeigen es
            const e = await welt();
            await e.lauf(d, { tor: ohneStripe });
            await verlaengere(e);
            const ein = +(await e.vorgaenge())[0].erstellt_am / 1000;
            await ereignis(e, 'gekuendigt', ein + 60); await ereignis(e, 'aktiv', ein + 120); await ereignis(e, 'aktiv', e.s.START2, 'invoice.paid');
            await nach(e);
            g = await hand(e);
            pruefe(`B15 ${name}: im Portal gekuendigt und zurueckgenommen (Ereignisse) -> Handpruefung`, g.ok && e.s.posts.length === 0, g);
          }
          const faelle15 = [
            ['schon gekuendigt beim Eingang, spaeter zurueckgenommen', true, async (w, ein) => { await ereignis(w, 'gekuendigt', ein - 500); await ereignis(w, 'aktiv', ein - 100, 'invoice.paid'); }],
            ['gekuendigt in derselben Sekunde wie der Eingang', true, async (w, ein) => { await ereignis(w, 'gekuendigt', Math.floor(ein)); }],
            ['vor dem Eingang gekuendigt UND zurueckgenommen', false, async (w, ein) => { await ereignis(w, 'gekuendigt', ein - 500); await ereignis(w, 'aktiv', ein - 400); }],
            ['nur gewoehnliche Ereignisse', false, async (w, ein) => { await ereignis(w, 'aktiv', ein - 400); await ereignis(w, 'aktiv', w.s.START2); }],
            ['Ereignis eines anderen Abos', false, async (w, ein) => { await ereignis(w, 'gekuendigt', ein + 60); await db.exec(`update public.stripe_ereignisse set abo_id = 'sub_Anderes'`); }],
            ['Kuendigung erst nach der Verlaengerung, noch gesetzt', false, async (w) => { await ereignis(w, 'gekuendigt', w.s.START2 + 50); Object.assign(w.s.sub, { cancel_at: w.s.ENDE2, cancel_at_period_end: true, canceled_at: w.s.START2 + 50 }); }],
            ['ein Wunschtag steht noch (B18 P3)', false, async (w, ein) => { await ereignis(w, 'gekuendigt', ein - 500); Object.assign(w.s.sub, { cancel_at: w.s.ENDE2 + 30 * 86400, canceled_at: w.s.START - 500 }); }],
            ['Kuendigung erst nach der Verlaengerung, zurueckgenommen', true, async (w) => { await ereignis(w, 'gekuendigt', w.s.START2 + 50); await ereignis(w, 'aktiv', w.s.START2 + 60); }],
          ];
          for (const [name, zweifel, tu] of faelle15) {
            const w = await welt();
            await w.lauf(K, { tor: ohneStripe });
            await verlaengere(w);
            await tu(w, +(await w.vorgaenge())[0].erstellt_am / 1000);
            await nach(w);
            const g = await hand(w);
            pruefe(`B15: ${name} -> ${zweifel ? 'Handpruefung' : 'sofort beendet wie bisher'}`, zweifel ? g.ok : w.s.sub.status === 'canceled' && g.v.pruefgrund === VG, g);
          }
          // B18: P1 neue Kuendigung nach der Verlaengerung, erst der Wiederholer fuehrt sie aus; P2 alter Vorgang nie Anlass fuer DELETE
          for (const [name, d] of [['angemeldet', K], ['Formular', F]]) {
            const w = await halb(K);
            imPortalZurueck(w);
            await verlaengere(w);
            await w.lauf(d, { tor: ohneStripe });
            await db.exec("update public.abo_vorgaenge set nachhol_ab = null where id = 1");
            await nach(w);
            const v = await w.vorgaenge();
            pruefe(`B18 P1 ${name}: nach der Verlaengerung neu erklaert, Wiederholer -> Periodenende, haengt nicht`, w.s.sub.status === 'active' && w.s.sub.cancel_at === w.s.ENDE2 && v[1].stand === 'ausgefuehrt' && v[1].pruefgrund === null && v[0].stand === 'eingegangen', v);
          }
          const p1 = await halb(K);
          imPortalZurueck(p1);
          await verlaengere(p1);
          await p1.lauf(K, abschlussWeg);
          imPortalZurueck(p1);
          await db.exec("update public.abo_vorgaenge set nachhol_ab = null where id = 1");
          await nach(p1);
          const vp1 = await p1.vorgaenge();
          pruefe('B18 P1: die neue hat selbst gewirkt und wurde aufgehoben -> Hand', p1.s.sub.cancel_at === null && p1.s.sub.status === 'active' && vp1[1].pruefgrund === 'ende_aufgehoben', vp1);
          const p2 = await welt();
          await p2.lauf(K, { tor: ohneStripe });
          await verlaengere(p2);
          const ein2 = +(await p2.vorgaenge())[0].erstellt_am / 1000;
          await ereignis(p2, 'gekuendigt', ein2 + 60); await ereignis(p2, 'aktiv', ein2 + 120);
          await nach(p2);
          await db.exec('delete from public.stripe_ereignisse');
          await p2.lauf(K);
          const vp2 = await p2.vorgaenge();
          pruefe('B18 P2: Hand-Vorgang ende_aufgehoben, Spuren weg, neue Kuendigung -> Periodenende statt sofort', p2.s.sub.status === 'active' && p2.s.sub.cancel_at === p2.s.ENDE2 && vp2[0].stand === 'eingegangen' && vp2[0].pruefgrund === 'ende_aufgehoben' && vp2[1].stand === 'ausgefuehrt', vp2);
          const p5 = await halb(F);
          imPortalZurueck(p5);
          await p5.lauf(K, { tor: ohneStripe });
          await verlaengere(p5);
          await nach(p5); await ablaufen(); await nach(p5);
          const m5 = anBetreiber(p5).filter((m) => /nachholen/.test(m.subject) && /Vorgang 2 /.test(m.subject));
          pruefe('B18 P5: Formular aufgehoben, danach echte Kuendigung -> Hand, die Meldung sagt es richtig', p5.s.sub.status === 'active' && (await p5.vorgaenge())[1].pruefgrund === 'ende_aufgehoben' && m5.length === 1
            && /frühere/.test(m5[0].text) && /Formular/.test(m5[0].text) && /Reihenfolge/.test(m5[0].text), { m5, v: await p5.vorgaenge() });
          const u = await welt();
          await u.lauf(K, { tor: ohneStripe });
          await verlaengere(u);
          await nach(u, { tor: async (q, url) => (url.includes('abo_kuendigung_aufgehoben') ? 'fehler' : null) });
          pruefe('B15: Pruefung nicht lesbar -> nichts geschrieben, bleibt offen', u.s.sub.status === 'active' && u.s.posts.length === 0 && (await u.vorgaenge())[0].stand === 'eingegangen', await u.vorgaenge());
          const rb = await welt();
          await rb.lauf(K, { tor: ohneStripe });
          await verlaengere(rb);
          await nach(rb);
          pruefe('B15 (S1): die Meldung nennt Entwurfsrechnungen und den zweiten Blick am naechsten Tag', anBetreiber(rb).some((m) => /Entwurf/.test(m.text) && /nächsten Tag noch einmal/.test(m.text)), rb.s.mails);
        }
        const ww = await welt({ dauerTage: 1 });
        await ww.lauf({ aktion: 'kuendigen', zeitpunkt: tagIn(45) }, { tor: ohneStripe });
        await verlaengere(ww);
        await nach(ww);
        pruefe('N2: Wunschtag nach der Verlaengerung -> nicht sofort beenden', ww.s.sub.status === 'active');
        const rn = await welt();
        await rn.lauf({ aktion: 'kuendigen' }, { tor: ohneStripe });
        await verlaengere(rn);
        await db.query(`insert into public.abo_ruecknahmen (hash, vorgang, user_id, abo_id, ende, gesetzt, ablauf, verbraucht_am) values (repeat('a', 64), 999, $1, 'sub_Lauf1', 1, 1, now(), now() - interval '1 day')`, [UID]);
        await rn.lauf({ aktion: 'kuendigen' });
        pruefe('N2: eine Ruecknahme danach hebt den alten Eingang auf (normales Periodenende)', rn.s.sub.status === 'active' && rn.s.sub.cancel_at === rn.s.ENDE2, await rn.vorgaenge());
        const fr = await welt();
        await fr.lauf({ aktion: 'formular_kuendigen', email: MAIL }, { tor: ohneStripe });
        await db.exec('update public.abo_vorgaenge set freigegeben = false');
        await verlaengere(fr);
        await fr.lauf({ aktion: 'kuendigen' });
        pruefe('N2: ein nicht freigegebenes Formular zaehlt nicht als Eingang', fr.s.sub.status === 'active' && fr.s.sub.cancel_at === fr.s.ENDE2, await fr.vorgaenge());
        const sp = await welt();
        await sp.lauf({ aktion: 'kuendigen' }, { tor: ohneStripe });
        await verlaengere(sp);
        await faellig();
        await sp.lauf({ aktion: 'nachholen', token: await token() }, { tor: halteBei(istRpc('abo_lauf_darf'), 'vor', async () => { await ablaufen(); await sp.lauf({ aktion: 'widerrufen' }, { tor: ohneStripe }); }) });
        pruefe('N2: verlorene Sperre oder spaetere Erklaerung -> nicht beendet', sp.s.sub.status === 'active', await sp.vorgaenge());
      }
      // B13 W1: Absturz direkt nach dem Nehmen -> die Meldung steht schon und wird nachgesendet
      {
        const offene = () => zeilen('select art from public.abo_meldungen where offen_ab <= clock_timestamp()').then((x) => x.map((y) => y.art).join());
        const w = await offen();
        await db.exec("delete from public.abo_meldungen; update public.abo_vorgaenge set nachhol_versuche = 7, nachhol_ab = now() - interval '1 minute'");
        await db.query('select * from public.abo_nachhol_nehmen(1)');
        pruefe('W1 aufgegeben: Meldung in derselben Transaktion', (await offene()) === 'aufgegeben');
        const n = anBetreiber(w).length;
        await w.lauf({ aktion: 'nachholen', token: await token() });
        pruefe('W1: der naechste Lauf sendet sie genau einmal', anBetreiber(w).length === n + 1 && (await offene()) === '');
        const x = await offen();
        await x.lauf({ aktion: 'kuendigen' });
        await db.exec('delete from public.abo_meldungen');
        await faellig();
        await db.query('select * from public.abo_nachhol_nehmen(1)');
        pruefe('W1 spaeter: Meldung in derselben Transaktion', (await offene()) === 'spaeter');
        const y = await welt();
        await y.lauf({ aktion: 'widerrufen' }, { tor: async (q, u, o, ph) => (u.includes('/refunds') && o.method === 'POST' && ph === 'vor' ? 'fehler' : null) });
        await db.exec("delete from public.abo_meldungen; update public.abo_erstattungen set nachhol_versuche = 7, nachhol_ab = now() - interval '1 minute'");
        await db.query('select * from public.abo_nachhol_erstattung()');
        pruefe('W1 Erstattung aufgegeben: Meldung in derselben Transaktion', (await offene()) === 'erstattung_aufgegeben');
      }
      // B13 W2 und W3: erst den Stand lesen, dann melden
      {
        const verliere = (wo, kann = () => true) => { let an = true; return async (q, u, o, ph) => { if (an && ph === 'nach' && u.includes(wo) && kann(o)) { an = false; return 'verloren'; } return null; }; };
        const fertig = (o) => JSON.parse(o.body).p_stand === 'ausgefuehrt';
        for (const weg of ['angemeldet', 'formular']) {
          const w = await welt();
          const a = await w.lauf(weg === 'formular' ? { aktion: 'formular_kuendigen', email: MAIL } : { aktion: 'kuendigen' }, { tor: verliere('abo_kuendigung_abschliessen', fertig) });
          pruefe(`W2 ${weg}: Abschluss-Antwort verloren, Stand ausgefuehrt -> keine Meldung, normale Bestaetigung`, a.status === 200 && !a.hand && anBetreiber(w).length === 0 && anKunde(w).length === 1 && /Bis dahin kannst du/.test(anKunde(w)[0].text)
            && (weg === 'angemeldet' || TOKEN.test(anKunde(w)[0].text)) && (await w.vorgaenge())[0].stand === 'ausgefuehrt', { a, m: w.s.mails });
        }
        const x = await welt();
        await x.lauf({ aktion: 'kuendigen' }, { tor: async (q, u, o, ph) => (ph === 'vor' && u.includes('abo_kuendigung_abschliessen') && fertig(o) ? 'fehler' : null) });
        pruefe('W2: Abschluss kam nie an -> Meldung bleibt', anBetreiber(x).length === 1 && (await x.vorgaenge())[0].stand === 'eingegangen');
        const y = await welt();
        const b = await y.lauf({ aktion: 'kuendigen' }, { tor: halteBei(istRpc('abo_lauf_nehmen'), 'vor', async () => {
          await db.query("update public.abo_vorgaenge set stand = 'ausgefuehrt', nachhol_ab = null, wirksam_zum = to_timestamp($1), erklaerung = 'Wirksam zum: Probe' where id = 1", [y.s.ENDE]);
          await abgestuerzt('kuendigung');
        }) });
        pruefe('W3: ein anderer Lauf hat sie schon ausgefuehrt -> Antwort und Mail sagen das', b.status === 200 && !b.hand && Date.parse(b.wirksam_zum) === y.s.ENDE * 1000 && b.erklaerung === 'Wirksam zum: Probe'
          && anKunde(y).length === 1 && !/noch nicht ausgeführt/.test(anKunde(y)[0].text) && anBetreiber(y).length === 0, { b, m: y.s.mails });
        const z = await offen();
        await faellig();
        const n = anBetreiber(z).length;
        await z.lauf({ aktion: 'nachholen', token: await token() }, { tor: verliere('abo_kuendigung_abschliessen', fertig) });
        pruefe('W2 Wiederholer: Antwort verloren -> bestaetigt, keine Falschmeldung', anBetreiber(z).length === n && anKunde(z).length === 2 && (await z.vorgaenge())[0].stand === 'ausgefuehrt' && (await z.vorgaenge())[0].pruefgrund === null, z.s.mails);
      }
      // B13: nachgeholte Erstattung -> Betrag im Vorgang, zweite Kundenmail
      {
        const keinRefund = async (q, u, o, ph) => (u.includes('/refunds') && o.method === 'POST' && ph === 'vor' ? 'fehler' : null);
        const eFaellig = () => db.exec("update public.abo_erstattungen set nachhol_ab = now() - interval '1 minute' where nachhol_ab is not null");
        const mFaellig = () => db.exec("update public.abo_meldungen set offen_ab = now() - interval '1 minute' where offen_ab is not null");
        const erst = (w) => anKunde(w).filter((m) => /Erstattung/.test(m.subject));
        for (const [name, tor] of [['glatt', null], ['Mail scheitert zuerst', async (q, u) => (u === RESEND_API ? 'fehler' : null)], ['Absturz nach dem Refund', async (q, u, o, ph) => (u.includes('abo_erstattung_erledigt') && ph === 'nach' ? 'verloren' : null)]]) {
          const w = await welt();
          await w.lauf({ aktion: 'widerrufen' }, { tor: keinRefund });
          await eFaellig();
          await w.lauf({ aktion: 'nachholen', token: await token() }, { tor });
          await mFaellig();
          await w.lauf({ aktion: 'nachholen', token: await token() });
          await mFaellig();
          await w.lauf({ aktion: 'nachholen', token: await token() });
          const v = (await w.vorgaenge())[0];
          const e = (await zeilen('select * from public.abo_erstattungen'))[0];
          pruefe(`Nachgeholte Erstattung (${name}): Betrag im Vorgang, genau eine zweite Mail, nur einmal gezahlt`, w.s.refunds === 1 && v.erstattet_cent === e.betrag_cent && erst(w).length === 1 && erst(w)[0].text.includes((e.betrag_cent / 100).toFixed(2).replace('.', ',')), { v, m: w.s.mails.map((m) => m.subject) });
        }
        const x = await welt();
        await x.lauf({ aktion: 'widerrufen' });
        await mFaellig();
        await x.lauf({ aktion: 'nachholen', token: await token() });
        pruefe('Erstattung sofort geklappt: keine zweite Mail', erst(x).length === 0 && anKunde(x).length === 1);
      }
      // Nachholen an jeder Stelle angehalten, Kunde kuendigt oder widerruft dazwischen
      for (const aktion of ['kuendigen', 'widerrufen']) {
        for (const spaeter of ['kuendigen', 'widerrufen']) {
          const schlecht = [];
          let haltepunkte = 0;
          for (const phase of ['vor', 'nach']) {
            for (let stelle = 0; stelle < 60; stelle++) {
              const w = await offen(aktion);
              await faellig();
              const tk = await token();
              let b = null;
              await w.lauf({ aktion: 'nachholen', token: tk }, { tor: async (n, u, o, ph) => { if (!b && n === stelle && ph === phase) { b = {}; b = await w.lauf({ aktion: spaeter }); } } });
              if (!b) break;
              haltepunkte++;
              await ablaufen();
              const v = await w.vorgaenge();
              const c = w.s.sub.cancel_at;
              const tot = w.s.sub.status === 'canceled';
              if (b.status === 200 && b.wirksam_zum && !tot && c !== Date.parse(b.wirksam_zum) / 1000) schlecht.push(`${phase} ${stelle} Kuendigung gilt nicht`);
              if (b.art === 'widerruf' && b.status === 200 && !b.hand && !tot) schlecht.push(`${phase} ${stelle} Widerruf gilt nicht`);
              if (w.s.refunds > 1) schlecht.push(`${phase} ${stelle} doppelt erstattet`);
              for (const x of v) if (x.stand === 'eingegangen' && !x.pruefgrund) schlecht.push(`${phase} ${stelle} Vorgang ${x.id} ohne Grund`);
              if (w.s.sqlFehler) schlecht.push('SQL ' + w.s.sqlFehler);
            }
          }
          pruefe(`Verschraenkung Nachholen ${aktion}/${spaeter}: ${haltepunkte} Haltepunkte`, haltepunkte > 10 && !schlecht.length, schlecht.slice(0, 4));
        }
      }
    }
  }

  // Auflage 3: Probe rot, wenn eine faellige Erklaerung ueber 60 Minuten liegt, und bei jeder unklaren Antwort
  {
    const probe = await import('../werkzeuge/abo-nachhol-probe.mjs');
    const st = async (status, w, netz) => probe.ausgang(await probe.nachholStand(BASIS, 'k', async () => { if (netz) throw new Error('netz'); return { ok: status === 200, status, json: async () => w }; }));
    const ist = [await st(200, true), await st(200, false), await st(200, null), await st(500, {}), await st(404, { code: 'PGRST202' }), await st(404, {}), await st(200, 'false'), await st(0, 0, true)];
    pruefe('Probe Wiederholer: nur false und "nicht eingespielt" sind gruen', ist.join() === '1,0,1,1,0,1,1,1', ist);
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
