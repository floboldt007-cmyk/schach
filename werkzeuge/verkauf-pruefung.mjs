// Verkauf-Pruefung (B6, 02.12.2026): rot, solange Rechtstexte noch Entwurf-Kasten oder Platzhalter tragen UND der Verkauf
// auf dem Server frei ist (oder sich das nicht klaeren laesst). Bewertet keinen Text rechtlich.
//   node werkzeuge/verkauf-pruefung.mjs                 fragt den Server (oeffentlicher Schluessel, nur lesen)
//   node werkzeuge/verkauf-pruefung.mjs --stand frei    ohne Netz, so tun als ob (frei | test | zu | unklar), z. B. vor dem Oeffnen
// Ausgang 0 = ok, 1 = rot. Laeuft taeglich in .github/workflows/server-probe.yml.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BASIS, oeffentlicherSchluessel } from './rpc-probe.mjs';

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SEITEN = ['agb.html', 'agb-en.html', 'widerruf.html', 'datenschutz.html', 'datenschutz-en.html', 'impressum.html', 'impressum-en.html'];

// { datei: text oder null }
export function lade(wurzel = WURZEL) {
  return Object.fromEntries(SEITEN.map((s) => { try { return [s, readFileSync(join(wurzel, s), 'utf8')]; } catch (e) { return [s, null]; } }));
}

export function funde(texte) {
  const aus = [];
  for (const [datei, text] of Object.entries(texte)) {
    if (!text || !text.trim()) { aus.push(`${datei}: fehlt oder leer`); continue; }
    const html = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '');
    const klasse = (k) => (html.match(new RegExp(`class\\s*=\\s*(?:"[^"]*\\b${k}\\b|'[^']*\\b${k}\\b|${k}\\b)`, 'gi')) || []).length;
    let kaputt = false; // ungueltige Zeichennummer: fromCodePoint wirft, hier zaehlt sie als Fund
    const zeichen = (z) => { try { return String.fromCodePoint(z); } catch (e) { kaputt = true; return '\uFFFD'; } };
    const klar = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => zeichen(parseInt(h, 16))).replace(/&#(\d+);/g, (_, z) => zeichen(Number(z))).replace(/&hellip;/g, '…').replace(/&nbsp;/g, ' ');
    const sicht = klar(html.replace(/<[^>]+>/g, ' '));
    // Zeichenauszeichnung innerhalb eines Worts zaehlt nicht als Trennung
    const eng = klar(html.replace(/<\/?(b|i|em|strong|span|u|mark|a|small|wbr)\b[^>]*>/gi, '').replace(/<[^>]+>/g, ' '));
    const kasten = klasse('entwurf');
    const platz = klasse('platz');
    const klammern = sicht.match(/\[[A-Za-zÄÖÜäöü][^\]]{2,}\]|\[\s*(?:\.{2,}|…)\s*\]|\{\{[^}]*\}\}|_{3,}|\bX{1,3}[.,]X{2}\b/gi) || [];
    if (kaputt) aus.push(`${datei}: ungueltiges Zeichen`);
    if (kasten) aus.push(`${datei}: Entwurf-Kasten`);
    if (platz || klammern.length) aus.push(`${datei}: ${Math.max(platz, klammern.length)} Platzhalter`);
    if ([sicht, eng].some((s) => /(?<![\p{L}])(Entwurf|Draft\b|TODO\b)/iu.test(s))) aus.push(`${datei}: nennt sich Entwurf oder TODO`);
  }
  return aus;
}

// Laufen die Kassen MIT Riegel (Kennung auf OPTIONS, verkauf.js)? 'ok' (alle mit Kennung oder nicht bereitgestellt) | 'alt' | 'unklar'
export async function kassenFassung(basis, holen = fetch) {
  let alt = false;
  for (const name of ['abo-kasse', 'werkstatt-kasse']) {
    try {
      const r = await holen(`${basis}/functions/v1/${name}`, { method: 'OPTIONS', signal: AbortSignal.timeout(10000) });
      if (r.status === 404) continue;
      if (!r.ok) return 'unklar';
      if (r.headers.get('x-verkaufsriegel') !== '1') alt = true;
    } catch (e) {
      return 'unklar';
    }
  }
  return alt ? 'alt' : 'ok';
}

// Eine alte Kasse fragt weder Riegel noch aktiv: sichtbar kaeuflich = frei, sonst unklar (inaktive Produkte sieht die Probe nicht)
export async function verkaufsStand(basis, schluessel, holen = fetch) {
  const stand = await schalterStand(basis, schluessel, holen);
  if (stand !== 'zu' && stand !== 'test') return stand;
  const fassung = await kassenFassung(basis, holen);
  if (fassung === 'ok') return stand;
  if (fassung === 'unklar') return 'unklar';
  try {
    const p = await holen(`${basis}/rest/v1/produkte?select=kauf_link&kauf_link=not.is.null`, { method: 'GET', headers: { apikey: schluessel }, signal: AbortSignal.timeout(10000) });
    const d = p.ok ? await p.json() : null;
    return Array.isArray(d) && d.length ? 'frei' : 'unklar';
  } catch (e) {
    return 'unklar';
  }
}

// 'frei' | 'test' | 'zu' | 'unklar'. Stufe test ist nur dann harmlos, wenn kein Produkt mit echtem Kauf-Link aktiv ist. Ist der Riegel nicht eingespielt, zaehlt, ob ein Produkt kaeuflich ist (die alte Kasse verkauft dann)
async function schalterStand(basis, schluessel, holen) {
  try {
    const kopf = { apikey: schluessel };
    const r = await holen(`${basis}/rest/v1/rpc/verkauf_stand`, { method: 'GET', headers: kopf, signal: AbortSignal.timeout(10000) });
    const w = await r.json();
    const test = r.ok && w === 'test';
    if (r.ok && !test) return w === 'offen' ? 'frei' : w === 'zu' ? 'zu' : 'unklar';
    if (!test && (r.status !== 404 || !w || w.code !== 'PGRST202')) return 'unklar';
    const p = await holen(`${basis}/rest/v1/produkte?select=kauf_link&aktiv=eq.true&kauf_link=not.is.null`, { method: 'GET', headers: kopf, signal: AbortSignal.timeout(10000) });
    const d = p.ok ? await p.json() : null;
    if (!Array.isArray(d)) return 'unklar';
    if (test) return d.every((x) => /^https:\/\/buy\.stripe\.com\/test_/.test(String(x && x.kauf_link))) ? 'test' : 'frei';
    return d.length ? 'frei' : 'zu';
  } catch (e) {
    return 'unklar';
  }
}

export const urteil = (stand, liste) => (liste.length && !['zu', 'test'].includes(stand) ? 1 : 0);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--stand');
  const vorgabe = i > 0 ? process.argv[i + 1] : null;
  if (i > 0 && !['frei', 'test', 'zu', 'unklar'].includes(vorgabe)) { console.error('--stand frei | test | zu | unklar'); process.exitCode = 2; } else {
    const stand = vorgabe || await verkaufsStand(BASIS, oeffentlicherSchluessel());
    const liste = funde(lade());
    process.exitCode = urteil(stand, liste);
    console.log(`Verkauf: ${stand}. Rechtstexte: ${liste.length ? 'noch nicht fertig' : 'ohne Entwurf und Platzhalter'}.`);
    for (const f of liste) console.log('  ' + f);
    console.log(process.exitCode ? 'ROT: Verkauf schliessen oder Texte fertigstellen.' : 'ok');
  }
}
