// Verkaufsriegel (B6, 02.12.2026, supabase/verkauf-schema.sql): vor JEDEM Weg in eine Bezahlseite fragen, auch vor einer
// schon gemerkten. Nur ein echtes true ist offen; fehlend, unlesbar, Fehler oder Netz weg = zu.
import { dienstKopf } from './stripe.js';

export async function verkaufFrei(holen, basis, dienst) {
  try {
    const r = await holen(`${basis}/rest/v1/rpc/verkauf_freigegeben`, { method: 'POST', headers: dienstKopf(dienst), body: '{}' });
    return !!(r && r.ok) && (await r.json()) === true;
  } catch (e) {
    return false;
  }
}
