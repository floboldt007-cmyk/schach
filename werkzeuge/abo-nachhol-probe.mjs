// Steht der Wiederholer fuer gespeicherte Kuendigungen und Widerrufe (abo_nachhol_anstoss, pg_cron)? Taeglich in
// server-probe.yml. Fragt nur einen Wahrheitswert ab (abo_nachhol_ueberfaellig, oeffentlicher Schluessel), nie Kundendaten.
// Rot (1): eine faellige Erklaerung liegt ueber 60 Minuten, oder die Antwort ist unklar. Gruen: alles angefasst, oder die
// Funktion ist noch nicht eingespielt (dann gibt es auch keine Automatik; ob sie fehlen darf, sagt rpc-probe.mjs).
import { pathToFileURL } from 'node:url';

export async function nachholStand(url, schluessel, holen = fetch) {
  try {
    const r = await holen(`${url}/rest/v1/rpc/abo_nachhol_ueberfaellig`, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { apikey: schluessel, Authorization: `Bearer ${schluessel}`, 'Content-Type': 'application/json' }, body: '{}' });
    const w = await r.json().catch(() => null);
    if (r.ok) return w === false ? 'ok' : w === true ? 'ueberfaellig' : 'unklar';
    return r.status === 404 && w && w.code === 'PGRST202' ? 'nicht_eingespielt' : 'unklar';
  } catch (e) {
    return 'unklar';
  }
}
export const ausgang = (stand) => (['ok', 'nicht_eingespielt'].includes(stand) ? 0 : 1);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { SUPABASE_URL, SUPABASE_KEY } = await import('../js/konto-config.js');
  const stand = await nachholStand(SUPABASE_URL, SUPABASE_KEY);
  console.log(`Wiederholer: ${stand}`);
  process.exitCode = ausgang(stand);
}
