// Verkaufsriegel (B6/B8, 02.12.2026, supabase/verkauf-schema.sql): vor JEDEM Weg in eine Bezahlseite fragen, auch vor einer
// schon gemerkten. 'offen' = frei, 'test' = nur mit Stripe-Testschluessel (art aus stripeArt, der Schluessel selbst wird nie
// ausgegeben), alles andere (fehlend, unlesbar, Fehler, Netz weg) = zu.
import { dienstKopf } from './stripe.js';

// Kennung auf OPTIONS: an ihr sieht die Server-Probe (werkzeuge/verkauf-pruefung.mjs), dass die Kasse MIT Riegel laeuft
export const RIEGEL_KOPF = Object.freeze({ 'x-verkaufsriegel': '1' });

// null = zu, sonst die Stufe 'offen' oder 'test'
export async function verkaufStufe(holen, basis, dienst, art) {
  try {
    const r = await holen(`${basis}/rest/v1/rpc/verkauf_stand`, { method: 'POST', headers: dienstKopf(dienst), body: '{}' });
    if (!r || !r.ok) return null;
    const stand = await r.json();
    return stand === 'offen' || (stand === 'test' && art === 'test') ? stand : null;
  } catch (e) {
    return null;
  }
}

// Eine gemerkte Bezahlseite kann aus einer Zeit mit echtem Schluessel stammen: in der Stufe test nur Testsitzungen ausgeben
export const seiteErlaubt = (stufe, url) => stufe === 'offen' || (stufe === 'test' && /\/cs_test_/.test(String(url || '')));
