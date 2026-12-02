// Spieler melden (T-012 Teil B, R34 01.12.2026; ENTSCHEIDUNGEN 30.10.2026 "Spieler melden"). Server:
// supabase/melden-schema.sql (melde_stand, melde_spieler). Nur fetch, Sitzung aus konto.js. Ohne DOM, in Node testbar.
//
// Der Schalter: meldenBereit() fragt melde_stand. Ist die SQL-Datei nicht eingespielt (PostgREST 404 / PGRST202), ist
// niemand angemeldet oder das Netz weg, kommt null, und die App zeigt keinen Melde-Knopf. Ohne SQL bleibt die App also
// unveraendert. Ein 404 merkt sich die Datei bis zum Neuladen, damit nicht jedes Profil-Blatt erneut fragt.
//
//   GRUENDE                  ['name', 'verhalten', 'sonstiges'] wie melden_konstanten
//   NOTIZ_MAX                300
//   meldenBereit() -> Promise<{ max, rest, notizMax } | null>
//   meldeSpieler({ name, partie, grund, notiz }) -> Promise<ergebnis>
//       'ok' | 'schon' | 'grenze' | 'unbekannt' | 'selbst' | 'ungueltig' | 'abgemeldet' | 'offline' | 'fehlt' | 'server'
//       partie (Kennung der Online-Partie) geht vor name: dann bestimmt der Server den Gegner selbst.
//       'ungueltig' ohne Serveranfrage, wenn Grund, Text oder Name nicht passen koennen.
//   setzeMeldenFetch(fn), vergissMeldenStand()    nur fuer Tests
import { SUPABASE_URL, SUPABASE_KEY } from './konto-config.js';
import { sitzung, aktiveSitzung } from './konto.js';

export const GRUENDE = ['name', 'verhalten', 'sonstiges'];
export const NOTIZ_MAX = 300;
const NAME = /^[A-Za-z0-9_]{3,20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FEHLER = { MELDEN_GRENZE: 'grenze', MELDEN_UNBEKANNT: 'unbekannt', MELDEN_SELBST: 'selbst', MELDEN_UNGUELTIG: 'ungueltig',
  MELDEN_ANMELDEN: 'abgemeldet' };

let fetchFn = (...a) => fetch(...a);
let fehlt = false;
export function setzeMeldenFetch(fn) { fetchFn = fn || ((...a) => fetch(...a)); }
export function vergissMeldenStand() { fehlt = false; }

// Antwort { ergebnis, daten }: ergebnis 'ok' oder ein Grund
async function rpc(name, daten) {
  if (fehlt) return { ergebnis: 'fehlt' };
  if (!sitzung()?.access_token) return { ergebnis: 'abgemeldet' };
  let s;
  try { s = await aktiveSitzung(); } catch (e) { return { ergebnis: 'abgemeldet' }; }
  if (!s?.access_token) return { ergebnis: 'abgemeldet' };
  let r;
  try {
    r = await fetchFn(`${SUPABASE_URL}/rest/v1/rpc/${name}`, { method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(daten) });
  } catch (e) { return { ergebnis: 'offline' }; }
  let d = null;
  try { d = await r.json(); } catch (e) { /* leere Antwort */ }
  // Funktion unbekannt (Schema nicht eingespielt): PostgREST meldet 404 bzw. PGRST202
  if (r.status === 404 || d?.code === 'PGRST202') { fehlt = true; return { ergebnis: 'fehlt' }; }
  if (r.status === 401) return { ergebnis: 'abgemeldet' };
  if (!r.ok || !d || typeof d !== 'object') return { ergebnis: 'server' };
  if (typeof d.fehler === 'string') return { ergebnis: FEHLER[d.fehler] || 'server' };
  return { ergebnis: 'ok', daten: d };
}

export async function meldenBereit() {
  const { ergebnis, daten } = await rpc('melde_stand', {});
  if (ergebnis !== 'ok' || !Number.isInteger(daten.max) || !Number.isInteger(daten.rest)) return null;
  return { max: daten.max, rest: daten.rest, notizMax: Number.isInteger(daten.notiz_max) ? daten.notiz_max : NOTIZ_MAX };
}

export async function meldeSpieler({ name = null, partie = null, grund, notiz = '' } = {}) {
  if (!GRUENDE.includes(grund)) return 'ungueltig';
  const text = String(notiz ?? '').trim();
  if (text.length > NOTIZ_MAX) return 'ungueltig';
  const p = partie && UUID.test(String(partie)) ? String(partie) : null;
  const n = String(name ?? '').trim();
  if (!p && !NAME.test(n)) return 'ungueltig';
  const { ergebnis, daten } = await rpc('melde_spieler', { name: p ? null : n, grund, notiz: text || null, partie: p });
  if (ergebnis !== 'ok') return ergebnis;
  if (daten.schon === true) return 'schon';
  return daten.ok === true ? 'ok' : 'server';
}
