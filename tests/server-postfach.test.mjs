// Postfach (T-029, supabase/postfach-schema.sql, noch nicht eingespielt): fuehrt die echten Schemata in PGlite aus (ohne
// Netz, ohne Supabase). Briefe entstehen nur auf dem Server (Begruessung beim Profil und einmal fuer Bestandskonten,
// Aufstieg aus liga_belohnungen 'aufstieg-banner'), der Client kann keine anlegen, aendern oder loeschen und sieht nur
// eigene. Abholen genau einmal: zweiter Aufruf 'schon_abgeholt', fremder Brief 'nicht_gefunden', Premium ohne Abo
// 'premium'. Wiederholtes Einspielen legt nichts doppelt an, der Rueckweg nimmt alles heraus.
// Lokal nur mit PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
//   node tests/server-postfach.test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = (d) => readFileSync(path.join(WURZEL, d), 'utf8');
let ok = 0;
let gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + info : ''));
}

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch (e) {
  console.log('FEHLER PGlite fehlt (nur im CI-Job "sql" installiert): ' + e.message);
  process.exit(1);
}

const ATTRAPPE = `
create schema if not exists auth;
create table auth.users (id uuid primary key, email text, created_at timestamptz not null default now(),
  last_sign_in_at timestamptz, raw_app_meta_data jsonb not null default '{}', raw_user_meta_data jsonb not null default '{}');
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid;
$$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;
// dieselbe Kette wie tests/server-benutzername-bestaetigt.test.mjs (profile, abos, liga_belohnungen mit Spalte liga), dazu die
// Karten-Dateien bis karte-besitz-sicht-schema.sql (live seit 02.12.2026)
const SCHEMATA = ['schema', 'online-schema', 'freunde-schema', 'abo-schema', 'werkstatt-schema', 'pionier-schema',
  'coach-schema', 'schule-schema', 'kronen-schema', 'zaehler-schema', 'karte-schema', 'raetsel-duell-schema',
  'liga-bild-schema', 'zwei-ligen-schema', 'karte-elo-schema', 'karte-sondertitel-schema', 'karte-besitz-schema',
  'karte-titel-schema', 'daten-schema', 'verwaltung-schema', 'benutzername-sperre-schema', 'karte-besitz-sicht-schema'];

const A = 'a1000000-0000-4000-8000-0000000000a1';   // Bestandskonto vor dem Einspielen
const B = 'b2000000-0000-4000-8000-0000000000b2';   // Bestandskonto vor dem Einspielen
const C = 'c3000000-0000-4000-8000-0000000000c3';   // legt sein Profil nach dem Einspielen an
const ALS = (uid) => `select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', false); set role authenticated;`;
const ANON = `select set_config('request.jwt.claims', '{"role":"anon"}', false); set role anon;`;
const BESITZER = `reset role; select set_config('request.jwt.claims', '', false);`;

async function versuch(db, sql) {
  try { await db.exec(sql); return null; } catch (e) { return e; } finally { try { await db.exec(BESITZER); } catch (e) { /* egal */ } }
}
async function wert(db, wer, sql) {
  await db.exec(wer);
  try { return { w: (await db.query(sql)).rows }; } catch (e) { return { e }; } finally { await db.exec(BESITZER); }
}
async function briefe(db, uid) {
  await db.exec(BESITZER);
  return (await db.query(`select id, art, schluessel, stueck_id, stueck_art, premium, abgeholt_am, inhalt
    from public.postfach_briefe where user_id = '${uid}' order by erstellt_am, schluessel`)).rows;
}
const abholen = (db, uid, id) => wert(db, uid ? ALS(uid) : ANON, `select public.postfach_abholen('${id}') as r`);

const db = new PGlite();
await db.exec(ATTRAPPE);
for (const s of SCHEMATA) await db.exec(lies(`supabase/${s}.sql`));
await db.exec(`insert into auth.users (id, email) values ('${A}', 'a@example.invalid'), ('${B}', 'b@example.invalid'), ('${C}', 'c@example.invalid');
  insert into public.profile (user_id, benutzername) values ('${A}', 'postfach_a'), ('${B}', 'postfach_b');`);
const SCHEMA = lies('supabase/postfach-schema.sql');
await db.exec(SCHEMA);
// Das Geschenk steht nur in postfach_konstanten(): die Tests gelten auch, wenn Flo ein anderes Brett waehlt
const G = (await db.query(`select public.postfach_konstanten() -> 'begruessung' as g`)).rows[0].g;

// ---------- Erzeugen nur auf dem Server ----------
let a = await briefe(db, A);
pruefe('Bestandskonto bekommt beim Einspielen genau einen Begruessungsbrief', a.length === 1 && a[0].art === 'begruessung', JSON.stringify(a));
pruefe('Begruessung schenkt das Brett aus postfach_konstanten', a[0] && a[0].stueck_id === G.stueck_id && a[0].stueck_art === G.stueck_art && !a[0].abgeholt_am, JSON.stringify(a[0]));
await db.exec(`insert into public.profile (user_id, benutzername) values ('${C}', 'postfach_c');`);
const c = await briefe(db, C);
pruefe('neues Profil bekommt per Trigger den Begruessungsbrief', c.length === 1 && c[0].art === 'begruessung', JSON.stringify(c));
await db.exec(SCHEMA);
pruefe('erneutes Einspielen legt nichts doppelt an', (await briefe(db, A)).length === 1 && (await briefe(db, C)).length === 1);

// Aufstieg nur aus dem Beleg des Servers
await db.exec(`insert into public.liga_belohnungen (user_id, woche, stufe, platz, art, menge, liga)
  values ('${A}', '2026-11-23', 3, 1, 'aufstieg-banner', 1, 'online'),
         ('${A}', '2026-11-23', 2, 1, 'banner', 1, 'online');`);
a = await briefe(db, A);
const auf = a.filter((x) => x.art === 'aufstieg');
pruefe('aufstieg-banner erzeugt genau einen Aufstiegsbrief, banner keinen', auf.length === 1 && auf[0].schluessel === 'aufstieg:online:3', JSON.stringify(a));
pruefe('Aufstiegsbrief traegt Liga und Stufe', auf[0] && auf[0].inhalt.liga === 'online' && auf[0].inhalt.stufe === 3, JSON.stringify(auf[0]));
await db.exec(`insert into public.liga_belohnungen (user_id, woche, stufe, platz, art, menge, liga)
  values ('${A}', '2026-11-30', 3, 2, 'aufstieg-banner', 1, 'online');`);
pruefe('derselbe Aufstieg zweimal ergibt keinen zweiten Brief', (await briefe(db, A)).filter((x) => x.art === 'aufstieg').length === 1);

// Echter Lauf: liga_abrechnen zweimal fuer dieselbe Woche (Auftrag abo-sql 28.11.), D steigt in der Raetsel-Liga (Duell) von Stufe 2 auf 3
const D = 'd4000000-0000-4000-8000-0000000000d4';
await db.exec(`insert into auth.users (id, email) values ('${D}', 'd@example.invalid');
  select public.kronen_einfach_buchen('${D}', 'duell', 'postfach-d', 'sieg');
  update public.raetsel_stand set stufe = 2 where user_id = '${D}';
  update public.liga_gruppen g set stufe = 2 where exists (select 1 from public.liga_mitglieder m where m.gruppe = g.id and m.user_id = '${D}');
  update public.liga_gruppen set woche = woche - 7 where not abgerechnet;
  update public.liga_mitglieder set woche = woche - 7, kronen = kronen + 1000 where user_id = '${D}';
  select public.liga_abrechnen(); select public.liga_abrechnen();`);
const dAuf = (await briefe(db, D)).filter((x) => x.art === 'aufstieg');
const dStufe = (await db.query(`select stufe from public.raetsel_stand where user_id = '${D}'`)).rows[0];
pruefe('liga_abrechnen zweimal: Aufstieg auf 3 ergibt genau einen Brief', dAuf.length === 1 && dStufe && dStufe.stufe === 3 && dAuf[0].inhalt.stufe === 3,
  JSON.stringify({ dAuf, dStufe }));

// ---------- Client: nur lesen, nur eigene ----------
const sicht = await wert(db, ALS(A), 'select user_id from public.postfach_briefe');
pruefe('Spieler sieht nur eigene Briefe', !sicht.e && sicht.w.length === 2 && sicht.w.every((r) => r.user_id === A), sicht.e ? sicht.e.message : JSON.stringify(sicht.w));
const anonSicht = await wert(db, ANON, 'select count(*)::int as n from public.postfach_briefe');
pruefe('anon sieht keine Briefe', !!anonSicht.e || anonSicht.w[0].n === 0, anonSicht.e ? anonSicht.e.message : JSON.stringify(anonSicht.w));
const bId = (await briefe(db, B))[0].id;
for (const [name, sql] of [
  ['insert', `insert into public.postfach_briefe (user_id, art, schluessel, stueck_id, stueck_art) values ('${A}', 'begruessung', 'x-geschenk', 'fremdes-stueck', 'brett')`],
  ['update eigener Brief', `update public.postfach_briefe set stueck_id = 'fremdes-stueck' where user_id = '${A}'`],
  ['update abgeholt_am', `update public.postfach_briefe set abgeholt_am = null where user_id = '${A}'`],
  ['delete', `delete from public.postfach_briefe where user_id = '${A}'`],
  ['Begruessung selbst anlegen', `select public.postfach_begruessung_anlegen('${A}')`],
]) {
  const f = await versuch(db, ALS(A) + sql);
  pruefe(`Client darf nicht: ${name}`, !!f, 'ging durch');
}
const unveraendert = await briefe(db, A);
pruefe('nach den Versuchen sind die Briefe unveraendert', unveraendert.length === 2 && unveraendert.every((x) => x.stueck_id !== 'fremdes-stueck'), JSON.stringify(unveraendert));

// ---------- Abholen genau einmal ----------
const begr = unveraendert.find((x) => x.art === 'begruessung');
let r = await abholen(db, A, begr.id);
pruefe('eigenen Brief abholen: ok mit Stueck', !r.e && r.w[0].r.ok === true && r.w[0].r.stueck_id === G.stueck_id && r.w[0].r.stueck_art === G.stueck_art, r.e ? r.e.message : JSON.stringify(r.w));
r = await abholen(db, A, begr.id);
pruefe('zweites Abholen: schon_abgeholt', !r.e && r.w[0].r.ok === false && r.w[0].r.grund === 'schon_abgeholt', r.e ? r.e.message : JSON.stringify(r.w));
pruefe('abgeholt_am ist gesetzt', !!(await briefe(db, A)).find((x) => x.id === begr.id).abgeholt_am);
r = await abholen(db, A, bId);
pruefe('fremder Brief: nicht_gefunden', !r.e && r.w[0].r.grund === 'nicht_gefunden', r.e ? r.e.message : JSON.stringify(r.w));
pruefe('fremder Brief bleibt unabgeholt', !(await briefe(db, B))[0].abgeholt_am);
r = await abholen(db, A, '00000000-0000-4000-8000-000000000000');
pruefe('unbekannter Brief: nicht_gefunden', !r.e && r.w[0].r.grund === 'nicht_gefunden');
r = await abholen(db, null, begr.id);
pruefe('anon kann nicht abholen', !!r.e, JSON.stringify(r.w));

// Premium: verschlossen sichtbar, abholbar erst mit Abo
await db.exec(`insert into public.postfach_briefe (user_id, art, schluessel, stueck_id, stueck_art, premium)
  values ('${B}', 'aufstieg', 'aufstieg:online:6', 'mitternacht', 'brett', true);`);
const prem = (await briefe(db, B)).find((x) => x.premium);
const premSicht = await wert(db, ALS(B), `select premium from public.postfach_briefe where id = '${prem.id}'`);
pruefe('Premium-Brief ist sichtbar', !premSicht.e && premSicht.w.length === 1 && premSicht.w[0].premium === true);
r = await abholen(db, B, prem.id);
pruefe('Premium ohne Abo: premium, bleibt offen', !r.e && r.w[0].r.grund === 'premium' && !(await briefe(db, B)).find((x) => x.premium).abgeholt_am, JSON.stringify(r.w));
await db.exec(`insert into public.abos (user_id, status, gueltig_bis) values ('${B}', 'aktiv', now() + interval '30 days');`);
r = await abholen(db, B, prem.id);
pruefe('Premium mit Abo: ok', !r.e && r.w[0].r.ok === true && r.w[0].r.stueck_id === 'mitternacht', r.e ? r.e.message : JSON.stringify(r.w));

// ---------- Konto weg, Briefe weg ----------
await db.exec(`delete from auth.users where id = '${C}';`);
pruefe('geloeschtes Konto nimmt seine Briefe mit', (await briefe(db, C)).length === 0);

// ---------- Datenauskunft (Art. 15 DSGVO): meine_daten() liefert die eigenen Briefe, nie fremde ----------
const auskunft = async (uid) => { const x = await wert(db, ALS(uid), 'select public.meine_daten() as d'); return x.e ? { fehler: x.e.message } : x.w[0].d; };
let ausA = await auskunft(A);
const aBriefe = await briefe(db, A);
pruefe('meine_daten() liefert die eigenen Briefe (Art, Schluessel, Geschenk, abgeholt)', Array.isArray(ausA.postfach)
  && ausA.postfach.length === aBriefe.length && aBriefe.length === 2
  && aBriefe.every((b) => ausA.postfach.some((x) => x.id === b.id && x.schluessel === b.schluessel && x.stueck_id === b.stueck_id
    && (x.abgeholt_am === null) === (b.abgeholt_am === null))), JSON.stringify(ausA.postfach || ausA.fehler));
pruefe('meine_daten(): kein fremder Brief und keine user_id im Postfach', Array.isArray(ausA.postfach) && !ausA.postfach.some((x) => 'user_id' in x)
  && !(await briefe(db, B)).some((b) => ausA.postfach.some((x) => x.id === b.id)), JSON.stringify(ausA.postfach));
const meineDaten = (d) => { const s = lies(`supabase/${d}.sql`); const i = s.indexOf('create or replace function public.meine_daten()'); return i < 0 ? null : s.slice(i, s.indexOf('\n$$;', i)); };
const kopien = ['daten-schema', 'saison-schema', 'weltrang-schema', 'postfach-schema'].map(meineDaten);
pruefe('meine_daten() in postfach-, daten-, saison- und weltrang-schema.sql zeichengleich (egal, welche zuletzt laeuft)',
  kopien.every((k) => k && k === kopien[0]) && kopien[0].includes("'postfach', postfach"), kopien.map((k) => k?.length).join(', '));
pruefe('Rueckwege der Datenauskunft (daten-verwaltung-, saison-zurueck.sql) behalten den Postfach-Block',
  ['daten-verwaltung-zurueck', 'saison-zurueck'].every((d) => (meineDaten(d) || '').includes("to_regclass('public.postfach_briefe')")));

// ---------- W1 (R4, 02.12.2026): ein Postfach-Fehler laesst Profil und Liga-Abrechnung stehen, aber nicht still ----------
const warnungen = async (sql) => {
  const liste = [];
  let fehler = null;
  try { await db.exec(sql, { onNotice: (n) => liste.push(`${n.severity}: ${n.message}`) }); } catch (e) { fehler = e; await db.exec('rollback'); }
  return { liste, fehler, text: JSON.stringify(liste) + (fehler ? ' ' + fehler.message : '') };
};
const F = 'f6000000-0000-4000-8000-0000000000f6';
await db.exec(`insert into auth.users (id, email) values ('${F}', 'f@example.invalid');
  create function public.probe_kaputt() returns trigger language plpgsql as $$ begin raise exception 'PROBE_POSTFACH_KAPUTT'; end; $$;
  create trigger probe_kaputt before insert on public.postfach_briefe for each row execute function public.probe_kaputt();`);
let k = await warnungen(`insert into public.profile (user_id, benutzername) values ('${F}', 'postfach_f');`);
pruefe('Postfach kaputt: Profil entsteht trotzdem', !k.fehler
  && (await db.query(`select 1 from public.profile where user_id = '${F}'`)).rows.length === 1, k.text);
pruefe('Postfach kaputt: Profil-Anlage warnt sichtbar mit Grund', k.liste.some((m) => /^WARNING: POSTFACH_BEGRUESSUNG .*PROBE_POSTFACH_KAPUTT/.test(m)), k.text);
k = await warnungen(`insert into public.liga_belohnungen (user_id, woche, stufe, platz, art, menge, liga)
  values ('${F}', '2026-12-07', 9, 1, 'aufstieg-banner', 1, 'online');`);
pruefe('Postfach kaputt: Liga-Beleg entsteht trotzdem', !k.fehler
  && (await db.query(`select 1 from public.liga_belohnungen where user_id = '${F}'`)).rows.length === 1, k.text);
pruefe('Postfach kaputt: Liga-Beleg warnt sichtbar mit Grund', k.liste.some((m) => /^WARNING: POSTFACH_AUFSTIEG .*PROBE_POSTFACH_KAPUTT/.test(m)), k.text);
// echter Lauf: liga_abrechnen geht durch, obwohl kein Brief entstehen kann
await db.exec(`select public.kronen_einfach_buchen('${F}', 'duell', 'postfach-f', 'sieg');
  update public.raetsel_stand set stufe = 2 where user_id = '${F}';
  update public.liga_gruppen g set stufe = 2 where not abgerechnet and exists (select 1 from public.liga_mitglieder m where m.gruppe = g.id and m.user_id = '${F}');
  update public.liga_gruppen set woche = woche - 7 where not abgerechnet;
  update public.liga_mitglieder set woche = woche - 7, kronen = kronen + 1000 where user_id = '${F}';`);
k = await warnungen('select public.liga_abrechnen();');
const fStufe = (await db.query(`select stufe from public.raetsel_stand where user_id = '${F}'`)).rows[0];
pruefe('Postfach kaputt: liga_abrechnen laeuft durch und der Aufstieg zaehlt', !k.fehler && fStufe && fStufe.stufe === 3, k.text + JSON.stringify(fStufe));
await db.exec('drop trigger probe_kaputt on public.postfach_briefe; drop function public.probe_kaputt();');
// nur der Postfach-Insert ist abgesichert: ein Fehler des Profils selbst bleibt ein Fehler
k = await warnungen(`insert into public.profile (user_id, benutzername) values ('${F}', 'postfach_f2');`);
pruefe('Fehler am Profil selbst (doppelt) wird nicht verschluckt', !!k.fehler, k.text);
await db.exec(SCHEMA);
pruefe('erneutes Einspielen traegt den verlorenen Begruessungsbrief nach', (await briefe(db, F)).filter((x) => x.art === 'begruessung').length === 1);

// Konstante wird beim Einspielen geprueft: falsche Angabe bricht die ganze Datei ab, die alte Konstante bleibt
for (const [name, von, nach] of [['stueck_id mit Leerzeichen', `'stueck_id', '${G.stueck_id}'`, `'stueck_id', 'Sand Stein'`],
  ['stueck_id leer', `'stueck_id', '${G.stueck_id}'`, `'stueck_id', null`],
  ['unbekannte stueck_art', `'stueck_art', '${G.stueck_art}'`, `'stueck_art', 'hut'`],
  ['Schluessel begruessung fehlt', `jsonb_build_object('begruessung',`, `jsonb_build_object('gruss',`]]) {
  if (!SCHEMA.includes(von)) { pruefe(`Konstante: ${name}`, false, 'Stelle nicht gefunden'); continue; }
  k = await warnungen(SCHEMA.replace(von, nach));
  const noch = (await db.query(`select public.postfach_konstanten() -> 'begruessung' as g`)).rows[0].g;
  pruefe(`Konstante falsch (${name}): Datei bricht mit POSTFACH_KONSTANTE ab, alte bleibt`,
    !!k.fehler && /POSTFACH_KONSTANTE/.test(k.fehler.message) && JSON.stringify(noch) === JSON.stringify(G), k.text + JSON.stringify(noch));
  await db.exec(SCHEMA);
}

// W4: ohne abo-schema geht normales Abholen, Premium bleibt zu
await db.exec('alter function public.ist_premium_von(uuid) rename to ist_premium_von_weg;');
const fBrief = (await briefe(db, F)).find((x) => x.art === 'begruessung');
r = await abholen(db, F, fBrief.id);
pruefe('ohne abo-schema: normaler Brief abholbar', !r.e && r.w[0].r.ok === true, r.e ? r.e.message : JSON.stringify(r.w));
await db.exec(`insert into public.postfach_briefe (user_id, art, schluessel, premium) values ('${F}', 'aufstieg', 'aufstieg:online:12', true);`);
r = await abholen(db, F, (await briefe(db, F)).find((x) => x.premium).id);
pruefe('ohne abo-schema: Premium-Brief bleibt zu', !r.e && r.w[0].r.grund === 'premium', r.e ? r.e.message : JSON.stringify(r.w));
await db.exec('alter function public.ist_premium_von_weg(uuid) rename to ist_premium_von;');

// W3: der RLS-Test gilt fuer jedes Geschenk, rollt alles zurueck; W2: der Rueckweg sagt, was verloren geht
for (const stueck of [G.stueck_id, 'mitternacht']) {
  await db.exec(SCHEMA.replace(`'stueck_id', '${G.stueck_id}'`, `'stueck_id', '${stueck}'`));
  const vorher = (await db.query('select md5(string_agg(x::text, chr(10) order by x::text)) as m from public.postfach_briefe x')).rows[0].m;
  k = await warnungen(lies('supabase/postfach-rls-test.sql'));
  const nachher = (await db.query('select md5(string_agg(x::text, chr(10) order by x::text)) as m from public.postfach_briefe x')).rows[0].m;
  pruefe(`RLS-Test besteht mit Geschenk ${stueck} und hinterlaesst nichts`, !k.fehler && vorher === nachher, k.text);
}
await db.exec(SCHEMA);
const kopfZurueck = lies('supabase/postfach-zurueck.sql').split('\ndo $$')[0];
pruefe('Rueckweg-Kopf nennt Sicherung, erneute Abholung und verlorene Aufstiegsbriefe', /SICHERN/.test(kopfZurueck) && /erneut abholbar/.test(kopfZurueck) && /Aufstiegsbriefe/.test(kopfZurueck));
// Auftrag E2: Der Kopf nennt den Loeschbefehl der Sicherung nach dem Zurueckspielen und dass sie geloeschte Konten enthaelt;
// ausgefuehrt wird er vom Skript nie (nur Kommentar).
const anleitung = kopfZurueck.split('\n').filter((z) => /^-- {3}(create|alter|revoke|update|insert|drop) /.test(z)).map((z) => z.slice(5).split(' ')[0]);
pruefe('Rueckweg-Kopf: sichern, zurueckspielen, zuletzt Sicherung loeschen', anleitung.join(',') === 'create,alter,revoke,update,insert,drop'
  && /^-- {3}drop table public\.postfach_briefe_sicherung;$/m.test(kopfZurueck), anleitung);
pruefe('Rueckweg-Kopf: Sicherung behaelt geloeschte Konten', /behaelt auch die Briefe inzwischen geloeschter Konten/.test(kopfZurueck));
pruefe('Rueckweg: Loeschbefehl der Sicherung steht nur im Kommentar',
  !/postfach_briefe_sicherung/.test(lies('supabase/postfach-zurueck.sql').replace(/^\s*--.*$/gm, '')));

// Auftrag E2: der alte Rueckweg der Datenauskunft kennt das Postfach nicht und muss abbrechen, solange die Tabelle besteht.
// Geprueft an der Sperre allein (erster do-Block); Saison und Weltrangliste sind hier ausgeblendet.
const SPERRE = lies('supabase/daten-auskunft-zurueck.sql').match(/do \$\$[\s\S]*?\$\$;/)[0]
  .replaceAll('public.saison_abzeichen', 'public.gibt_es_nicht').replaceAll('public.weltrang_teilnahme', 'public.gibt_es_nicht');
const sperre = async () => { try { await db.exec(SPERRE); return ''; } catch (e) { return e.message; } };
pruefe('daten-auskunft-zurueck.sql bricht ab, solange das Postfach besteht', /ZUERST supabase\/postfach-zurueck\.sql/.test(await sperre()));

// ---------- Rueckweg ----------
await db.exec(lies('supabase/postfach-zurueck.sql'));
{ const m = await sperre(); pruefe('daten-auskunft-zurueck.sql: nach postfach-zurueck.sql ist die Postfach-Sperre frei', !/postfach/.test(m), m); }
await db.exec('create table public.duell_gesehen (user_id uuid)');
pruefe('daten-auskunft-zurueck.sql bricht ab, solange duell_gesehen besteht', /ZUERST ueber public\.duell_gesehen entscheiden/.test(await sperre()));
await db.exec('drop table public.duell_gesehen');
ausA = await auskunft(A);
pruefe('nach dem Rueckweg laeuft meine_daten() weiter, das Postfach ist leer', !ausA.fehler && Array.isArray(ausA.postfach) && ausA.postfach.length === 0,
  JSON.stringify(ausA.fehler || ausA.postfach));
const weg = (await db.query(`select to_regclass('public.postfach_briefe') as t,
  to_regprocedure('public.postfach_abholen(uuid)') as f,
  (select count(*)::int from pg_trigger where tgname in ('postfach_profil_neu', 'postfach_aufstieg')) as trig`)).rows[0];
pruefe('Rueckweg nimmt Tabelle, Funktion und Trigger heraus', !weg.t && !weg.f && weg.trig === 0, JSON.stringify(weg));
const f2 = await versuch(db, `insert into auth.users (id, email) values ('e5000000-0000-4000-8000-0000000000e5', 'e@example.invalid');
  insert into public.profile (user_id, benutzername) values ('e5000000-0000-4000-8000-0000000000e5', 'postfach_e');
  insert into public.liga_belohnungen (user_id, woche, stufe, platz, art, menge, liga) values ('${A}', '2026-12-07', 6, 1, 'aufstieg-banner', 1, 'online');`);
pruefe('nach dem Rueckweg gehen Profil und Liga-Abrechnung wie vorher', !f2, f2 && f2.message);
await db.exec(lies('supabase/postfach-zurueck.sql'));
await db.exec(SCHEMA);
pruefe('Rueckweg wiederholbar, danach wieder einspielbar', (await briefe(db, A)).length === 1);

console.log(`\n${ok}/${gesamt} bestanden`);
process.exitCode = ok === gesamt ? 0 : 1;
