// Postfach (T-029, Richtung p2 Umschlag): Briefe des Kontos lesen und Geschenke abholen. Server: supabase/postfach-schema.sql
// (Tabelle postfach_briefe nur lesend und nur die eigenen Zeilen, rpc postfach_abholen). Nur fetch, ohne DOM, in Node testbar.
//
// Der Schalter: fehlt die SQL-Datei (PostgREST 404 oder PGRST205), ist niemand angemeldet oder war noch nie Netz da, ist
// postfachStand() null und die App zeigt weder Umschlag noch Zeile. Der zuletzt gelesene Stand liegt je Konto auf dem Geraet
// (offline lesen geht, abholen nicht); beim Abmelden vergisst ihn js/konto.js.
//
//   postfachStand() -> { briefe: [brief], neu } | null   synchron, gemerkter Stand des angemeldeten Kontos
//       brief { id, art: 'begruessung'|'aufstieg'|'kauf'|'abo', stueckId, stueckArt, premium, liga, stufe, am, geholt }
//       Kaeufe sind Briefe nur zum Lesen: sie kommen aus public.besitz (status aktiv), nie aus postfach_briefe.
//       Ein aktives Premium (js/abo.js, nur lesend) ist ein Brief 'abo'; er wird nie gespeichert.
//       neu: Zahl der Briefe, die man jetzt abholen kann (Premium-Briefe nur mit Premium)
//   ladePostfach() -> 'ok' | 'fehlt' | 'abgemeldet' | 'offline' | 'server'
//   holeAb(id) -> 'ok' | 'schon' | 'premium' | 'weg' | 'abgemeldet' | 'offline' | 'server'
//       Erst der Server entscheidet (genau einmal). Nach ok und schon ist der Brief auch hier abgeholt und ladeBesitz() lief.
//   pruefeGeschenke() -> Promise   ein abgeholtes Stueck fehlt im gemerkten Besitz (anderes Geraet): Besitz neu holen
//   istOffen(brief) -> boolean     abholbar
//   Ereignis 'schach:postfach' am window, wenn sich der Stand geaendert hat. setzePostfachFetch(fn) nur fuer Tests.
import { SUPABASE_URL, SUPABASE_KEY } from './konto-config.js';
import { sitzung, aktiveSitzung, userId } from './konto.js';
import { besitzQuelle, besitzt, ladeBesitz, stueck } from './ausruestung.js';
import { premiumStand } from './abo.js';

export const POSTFACH_SCHLUESSEL = 'schach-arena:konto:postfach';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARTEN = new Set(['begruessung', 'aufstieg']);
let fetchFn = (...a) => fetch(...a);
export function setzePostfachFetch(fn) { fetchFn = fn || ((...a) => fetch(...a)); }

const ichId = () => { try { const s = sitzung(); return s ? userId(s) : null; } catch (e) { return null; } };
const kopf = (s, key = SUPABASE_KEY) => ({ apikey: key, Authorization: `Bearer ${s.access_token}` });
async function leseJson(r) { try { return await r.json(); } catch (e) { return null; } }
// Tabelle oder Funktion unbekannt: das Schema ist nicht eingespielt
const schemaFehlt = (r, d) => r.status === 404 || d?.code === 'PGRST205' || d?.code === 'PGRST202' || d?.code === '42P01';

function brief(z) {
  if (!z || !UUID.test(z.id) || !ARTEN.has(z.art)) return null;
  const inhalt = z.inhalt && typeof z.inhalt === 'object' ? z.inhalt : {};
  return { id: z.id, art: z.art, stueckId: typeof z.stueck_id === 'string' ? z.stueck_id : null,
    stueckArt: typeof z.stueck_art === 'string' ? z.stueck_art : null, premium: z.premium === true,
    stufe: Number.isInteger(inhalt.stufe) ? inhalt.stufe : null, liga: typeof inhalt.liga === 'string' ? inhalt.liga : null,
    am: typeof z.erstellt_am === 'string' ? z.erstellt_am : '', geholt: !!z.abgeholt_am };
}
// ein Kauf, den diese App-Version nicht kennt, waere ein Brief ohne Namen und Bild
const kaufBrief = (z) => (z && z.status === 'aktiv' && stueck(z.produkt_id)
  ? { id: 'kauf-' + z.produkt_id, art: 'kauf', stueckId: z.produkt_id, stueckArt: null, premium: false, stufe: null, liga: null,
    am: typeof z.erworben_am === 'string' ? z.erworben_am : '', geholt: true } : null);

function merker() {
  const id = ichId();
  if (!id) return null;
  try {
    const m = JSON.parse(globalThis.localStorage.getItem(POSTFACH_SCHLUESSEL));
    return m && m.konto === id && Array.isArray(m.briefe) ? m : null;
  } catch (e) { return null; }
}
function melde() { try { globalThis.dispatchEvent?.(new CustomEvent('schach:postfach')); } catch (e) { /* ohne Fenster */ } }
function merke(konto, briefe) {
  if (ichId() !== konto) return;
  const neu = briefe ? JSON.stringify({ konto, briefe }) : null;
  try {
    if (globalThis.localStorage.getItem(POSTFACH_SCHLUESSEL) === neu) return;
    if (neu) globalThis.localStorage.setItem(POSTFACH_SCHLUESSEL, neu);
    else globalThis.localStorage.removeItem(POSTFACH_SCHLUESSEL);
  } catch (e) { return; }
  melde();
}

export function istOffen(b) {
  return !!b && !b.geholt && b.art !== 'kauf' && b.art !== 'abo' && (!b.premium || premiumStand().premium === true);
}
export function postfachStand() {
  const m = merker();
  if (!m) return null;
  const briefe = m.briefe.slice().sort((a, b) => String(b.am).localeCompare(String(a.am)));
  if (premiumStand().premium === true) {
    briefe.push({ id: 'abo', art: 'abo', stueckId: null, stueckArt: null, premium: false, stufe: null, liga: null, am: '', geholt: true });
  }
  return { briefe, neu: briefe.filter(istOffen).length };
}

let laeuft = null;   // { konto, p }: ein Kontowechsel bekommt seine eigene Ladung
let abgeholt = 0;   // zaehlt Abholungen: eine Antwort von davor zeigte den Brief sonst wieder als neu
export function ladePostfach() {
  const konto = ichId();
  if (laeuft && laeuft.konto === konto) return laeuft.p;
  const dies = { konto };
  laeuft = dies;
  dies.p = lade().finally(() => { if (laeuft === dies) laeuft = null; });
  return dies.p;
}
async function lade() {
  const konto = ichId();
  if (!konto) return 'abgemeldet';
  const vorher = abgeholt;
  let s;
  try { s = await aktiveSitzung(); } catch (e) { return 'offline'; }
  if (userId(s) !== konto) return 'abgemeldet';
  let r, k;
  try {
    [r, k] = await Promise.all([
      fetchFn(`${SUPABASE_URL}/rest/v1/postfach_briefe?select=id,art,inhalt,stueck_id,stueck_art,premium,erstellt_am,abgeholt_am`, { headers: kopf(s) }),
      fetchFn(`${SUPABASE_URL}/rest/v1/besitz?select=produkt_id,status,erworben_am`, { headers: kopf(s) }).catch(() => null)]);
  } catch (e) { return 'offline'; }
  const d = await leseJson(r);
  if (schemaFehlt(r, d)) { merke(konto, null); return 'fehlt'; }
  if (r.status === 401) return 'abgemeldet';
  if (!r.ok || !Array.isArray(d)) return 'server';
  // faellt nur der Besitz aus, bleiben die schon gemerkten Kaeufe stehen
  const kaeufe = k && k.ok ? await leseJson(k) : null;
  if (vorher !== abgeholt) return 'ok';
  const alt = merker();
  const kauf = Array.isArray(kaeufe) ? kaeufe.map(kaufBrief) : (alt ? alt.briefe.filter((b) => b.art === 'kauf') : []);
  merke(konto, [...d.map(brief), ...kauf].filter(Boolean));
  return 'ok';
}

const GRUND = { premium: 'premium', nicht_gefunden: 'weg', schon_abgeholt: 'schon' };
export async function holeAb(id) {
  const konto = ichId();
  if (!konto) return 'abgemeldet';
  if (!UUID.test(String(id))) return 'weg';
  let s, r;
  try { s = await aktiveSitzung(); } catch (e) { return 'offline'; }
  if (userId(s) !== konto) return 'abgemeldet';
  try {
    r = await fetchFn(`${SUPABASE_URL}/rest/v1/rpc/postfach_abholen`, { method: 'POST',
      headers: { ...kopf(s), 'Content-Type': 'application/json' }, body: JSON.stringify({ brief: id }) });
  } catch (e) { return 'offline'; }
  const d = await leseJson(r);
  if (r.status === 401) return 'abgemeldet';
  if (schemaFehlt(r, d) || !r.ok || !d || typeof d !== 'object') return 'server';
  const ergebnis = d.ok === true ? 'ok' : (GRUND[d.grund] || 'server');
  if (ergebnis === 'ok' || ergebnis === 'schon') {
    abgeholt++;
    const m = merker();
    if (m && m.konto === konto) merke(konto, m.briefe.map((b) => (b.id === id ? { ...b, geholt: true } : b)));
    await pruefeGeschenke();
  }
  return ergebnis;
}

export async function pruefeGeschenke() {
  const m = merker();
  if (!m || !m.briefe.some((b) => b.geholt && b.art !== 'kauf' && b.stueckId && !besitzt(b.stueckId))) return;
  await ladeBesitz();
}

// Besitz aus dem Postfach: abgeholte Stuecke gehoeren dem Konto (js/ausruestung.js fuehrt die Quellen zusammen). Ohne SQL
// eine leere Liste, sonst schriebe ladeBesitz gar keinen Merker und auch Kaeufe gaelten als unbekannt.
besitzQuelle({
  name: 'postfach',
  async lies({ sitzung: s, fetchFn: f, url, key }) {
    const r = await f(`${url}/rest/v1/postfach_briefe?select=stueck_id,abgeholt_am&abgeholt_am=not.is.null&stueck_id=not.is.null`, { headers: kopf(s, key) });
    const d = await leseJson(r);
    if (schemaFehlt(r, d)) return [];
    if (!r.ok || !Array.isArray(d)) return null;
    return d.filter((z) => z && typeof z.stueck_id === 'string' && z.abgeholt_am).map((z) => z.stueck_id);
  },
});
