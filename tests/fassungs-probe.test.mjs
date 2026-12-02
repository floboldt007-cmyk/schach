// Fassungs-Probe (werkzeuge/fassungs-probe.mjs, supabase/fassungs-probe.sql): erkennt sie, welche Fassung live laeuft?
// Rot-Probe des Anlasses vom 02.12.2026: nach zwei-ligen-schema.sql laeuft online-schema.sql noch einmal. Dann muss die
// Probe online_haengt als ALT melden (live aus online-schema, Soll aus zwei-ligen-schema) und zwei-ligen-schema.sql samt
// der Dateien, die es zuruecksetzt, in die Einspiel-Liste schreiben. Laeuft in PGlite, ohne Netz, ohne Supabase.
// Lokal nur mit PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
import {
  ORDNUNG, ABFRAGE, bauGeschichte, vergleiche, liesLive, pruefeKopfzeilen, sollDateien, ladePGlite,
} from '../werkzeuge/fassungs-probe.mjs';

let ok = 0, gesamt = 0;
function pruefe(name, bedingung, info) {
  gesamt++;
  if (bedingung) { ok++; console.log('ok     ' + name); } else console.log('FEHLER ' + name + (info !== undefined ? '  -> ' + info : ''));
}

let PGlite;
try { PGlite = await ladePGlite(); } catch (e) { console.log('FEHLER ' + e.message); process.exit(1); }

const dateien = sollDateien();
const g = await bauGeschichte(PGlite, dateien);
pruefe(`Soll baut in PGlite (${ORDNUNG.length} Dateien, ${g.soll.size} Funktionen)`, g.soll.size > 150, g.soll.size);
const kopf = pruefeKopfzeilen(g.definiert);
pruefe('Soll-Reihenfolge erfuellt die Kopfzeilen ("NEUESTE Fassung von ...")', kopf.length === 0, kopf.join('; '));
pruefe('Soll: online_haengt kommt aus zwei-ligen-schema', [...g.soll].some(([k, s]) => k.startsWith('online_haengt(') && s.datei === 'zwei-ligen-schema'));

// "Live" = eine zweite PGlite mit derselben Soll-Kette, danach Abweichungen wie auf dem Server
const SOLL_SQL = dateien.filter((d) => d.rolle === 'soll');
async function liveNach(...nachher) {
  const db = new PGlite();
  await db.exec((await import('../werkzeuge/fassungs-probe.mjs')).ATTRAPPE_FUER_TEST);
  for (const d of SOLL_SQL) await db.exec(d.sql);
  for (const s of nachher) await db.exec(s);
  const w = (await db.query(ABFRAGE)).rows[0].fassungs_probe;
  await db.close();
  return typeof w === 'string' ? JSON.parse(w) : w;
}
const lies = async (d) => (await import('node:fs')).readFileSync(new URL(`../supabase/${d}.sql`, import.meta.url), 'utf8');

// 1. Gleichstand
let v = vergleiche(g, await liveNach());
pruefe('Gleichstand: alles GLEICH, Einspiel-Liste leer', v.zeilen.every((z) => z.ergebnis === 'GLEICH') && v.einspielen.length === 0,
  JSON.stringify(v.zeilen.filter((z) => z.ergebnis !== 'GLEICH').slice(0, 5)));

// 2. Rot-Probe: online-schema.sql nach zwei-ligen noch einmal
v = vergleiche(g, await liveNach(await lies('online-schema')));
const alt = v.zeilen.filter((z) => z.ergebnis === 'ALT');
const haengt = alt.find((z) => z.funktion.startsWith('online_haengt('));
pruefe('Rot-Probe: online_haengt ist ALT, live aus online-schema, Soll aus zwei-ligen-schema',
  haengt && haengt.live === 'online-schema' && haengt.soll === 'zwei-ligen-schema', JSON.stringify(haengt));
const onlineNamen = g.definiert.get('online-schema');
pruefe('Rot-Probe: ALT sind nur Funktionen, die online-schema.sql definiert', alt.every((z) => onlineNamen.has(z.funktion.replace(/\(.*$/, ''))),
  alt.map((z) => z.funktion).join(', '));
pruefe('Rot-Probe: kein ABWEICHEND, kein FEHLT, kein NUR-LIVE', v.zeilen.every((z) => ['GLEICH', 'ALT'].includes(z.ergebnis)));
const liste = v.einspielen.map((x) => x.datei.replace(/^supabase\/|\.sql$/g, ''));
pruefe('Rot-Probe: Einspiel-Liste beginnt mit zwei-ligen-schema', liste[0] === 'zwei-ligen-schema', liste.join(' > '));
for (const d of ['online-elo-schema', 'saison-schema', 'karte-besitz-sicht-schema', 'raetsel-duell-ki-sofort-schema']) {
  pruefe(`Rot-Probe: ${d} muss danach erneut laufen (zwei-ligen setzt eine seiner Funktionen zurueck)`, liste.includes(d), liste.join(' > '));
}
pruefe('Rot-Probe: Einspiel-Liste in Soll-Reihenfolge', liste.every((d, i) => i === 0 || ORDNUNG.indexOf(liste[i - 1]) < ORDNUNG.indexOf(d)));
pruefe('Rot-Probe: Dateien, deren Funktionen gleich sind, fehlen in der Liste (kein Rundumschlag)', !liste.includes('schema') && !liste.includes('abo-schema'), liste.join(' > '));

// 3. Einspiel-Liste repariert wirklich: Rot-Zustand + Liste in einer dritten PGlite = Gleichstand
{
  const reparatur = [];
  for (const x of v.einspielen) reparatur.push(await lies(x.datei.replace(/^supabase\/|\.sql$/g, '')));
  const v2 = vergleiche(g, await liveNach(await lies('online-schema'), ...reparatur));
  pruefe('Einspiel-Liste stellt den Soll-Stand wieder her (danach alles GLEICH)', v2.zeilen.every((z) => z.ergebnis === 'GLEICH'),
    JSON.stringify(v2.zeilen.filter((z) => z.ergebnis !== 'GLEICH').slice(0, 5)));
}

// 4. daten-schema.sql nach saison noch einmal (ANLEITUNG verlangt das an mehreren Stellen) darf nichts zuruecksetzen:
// meine_daten steht in daten-, weltrang- und saison-schema.sql zeichengleich. Weicht eine ab, wird dieser Test rot.
v = vergleiche(g, await liveNach(await lies('daten-schema')));
pruefe('daten-schema.sql erneut einspielen: alles bleibt GLEICH (meine_daten in drei Dateien zeichengleich)',
  v.zeilen.every((z) => z.ergebnis === 'GLEICH'), JSON.stringify(v.zeilen.filter((z) => z.ergebnis !== 'GLEICH')));

// 5. ABWEICHEND, FEHLT, NUR-LIVE
v = vergleiche(g, await liveNach(
  `create or replace function public.online_haengt_probe_extra() returns int language sql as $$ select 1 $$;`,
  `drop function public.weltrang_liste;`,
  `create or replace function public.kronen_konstanten() returns jsonb language sql stable as $$ select '{}'::jsonb $$;`));
const st = (n) => v.zeilen.find((z) => z.funktion.startsWith(n + '('))?.ergebnis;
pruefe('NUR-LIVE: Funktion nur live', st('online_haengt_probe_extra') === 'NUR-LIVE', st('online_haengt_probe_extra'));
pruefe('FEHLT: Funktion live geloescht', st('weltrang_liste') === 'FEHLT', st('weltrang_liste'));
pruefe('ABWEICHEND: Rumpf von Hand geaendert', st('kronen_konstanten') === 'ABWEICHEND', st('kronen_konstanten'));

// 6. Vorschlag (weltrang-karte) live: zugeordnet, nicht unbekannt
v = vergleiche(g, await liveNach(await lies('weltrang-karte-schema')));
const wl = v.zeilen.find((z) => z.funktion.startsWith('weltrang_liste('));
pruefe('Vorschlag live: weltrang_liste ist ALT mit Herkunft weltrang-karte-schema', wl && wl.ergebnis === 'ALT' && wl.live === 'weltrang-karte-schema', JSON.stringify(wl));

// 7. Fingerabdruck: Leerraum egal, Inhalt nicht
{
  const db = new PGlite();
  await db.exec(`create function public.a1() returns int language sql as $$select   1$$;
    create function public.a2() returns int language sql as $$
      select 1
    $$;
    create function public.a3() returns int language sql as $$ select 2 $$;`);
  const r = (await db.query(ABFRAGE)).rows[0].fassungs_probe;
  const h = Object.fromEntries((typeof r === 'string' ? JSON.parse(r) : r).map((f) => [f.n, f.h]));
  await db.close();
  pruefe('Fingerabdruck: Leerraum und Zeilenumbrueche zaehlen nicht', h.a1 === h.a2, JSON.stringify(h));
  pruefe('Fingerabdruck: anderer Inhalt gibt anderen Abdruck', h.a1 !== h.a3);
}

// 8. Live-Datei aus dem SQL Editor in drei Formen
const roh = [{ n: 'x', a: '', h: 'abc', c: '' }];
pruefe('Live-Datei: reines JSON-Feld', liesLive(JSON.stringify(roh))[0].n === 'x');
pruefe('Live-Datei: Zeile {fassungs_probe: [...]}', liesLive(JSON.stringify([{ fassungs_probe: roh }]))[0].n === 'x');
pruefe('Live-Datei: Feld als Zeichenkette (Editor-Export)', liesLive(JSON.stringify([{ fassungs_probe: JSON.stringify(roh) }]))[0].n === 'x');
let wurf = null; try { liesLive('[{"name":"x"}]'); } catch (e) { wurf = e; }
pruefe('Live-Datei: falsche Form wird abgelehnt', wurf !== null);

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
