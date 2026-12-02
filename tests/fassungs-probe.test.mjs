// Fassungs-Probe (werkzeuge/fassungs-probe.mjs, supabase/fassungs-probe.sql): erkennt sie, welche Fassung live laeuft?
// Rot-Probe des Anlasses vom 02.12.2026: nach zwei-ligen-schema.sql laeuft online-schema.sql noch einmal. Dann muss die
// Probe online_haengt als ALT melden (live aus online-schema, Soll aus zwei-ligen-schema) und zwei-ligen-schema.sql samt
// der Dateien, die es zuruecksetzt, in die Einspiel-Liste schreiben. Laeuft in PGlite, ohne Netz, ohne Supabase.
// Lokal nur mit PGlite in node_modules (npm install --no-save --ignore-scripts @electric-sql/pglite@0.5.11).
import {
  ORDNUNG, ABFRAGE, ABFRAGE_RECHTE, bauGeschichte, vergleiche, vergleicheRechte, liesLive, liesRechte, pruefeKopfzeilen,
  sollDateien, ladePGlite,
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
// Nicht-main-Fassung (Anlass 02.12.2026: die Einspiel-Liste haette live neuere Abo-, Freunde- und Raetsel-Fassungen aus
// offenen PRs zurueckgesetzt): gekennzeichnet in der Zeile, in der Liste und bei jeder Datei, die sie zuruecksetzt
pruefe('Nicht-main: weltrang_liste traegt nicht_main', wl && wl.nicht_main === true, JSON.stringify(wl));
pruefe('Nicht-main: jede Datei der Liste steht NUR wegen der Nicht-main-Fassung', v.einspielen.length > 0 && v.einspielen.every((x) => x.nur_wegen_nicht_main === true),
  JSON.stringify(v.einspielen));
pruefe('Nicht-main: weltrang-schema meldet, dass es weltrang_liste zuruecksetzt',
  v.einspielen.some((x) => x.datei === 'supabase/weltrang-schema.sql' && (x.setzt_nicht_main_zurueck || []).some((s) => s.startsWith('weltrang_liste'))), JSON.stringify(v.einspielen));
// gemischt: echter Fehler (online-schema erneut) UND Nicht-main-Fassung: nur die Dateien des echten Fehlers ohne Marke
v = vergleiche(g, await liveNach(await lies('online-schema'), await lies('weltrang-karte-schema')));
{
  const ohne = v.einspielen.filter((x) => !x.nur_wegen_nicht_main).map((x) => x.datei.replace(/^supabase\/|\.sql$/g, ''));
  const mit = v.einspielen.filter((x) => x.nur_wegen_nicht_main).map((x) => x.datei.replace(/^supabase\/|\.sql$/g, ''));
  pruefe('Gemischt: zwei-ligen-schema ohne Marke, weltrang-schema mit Marke', ohne.includes('zwei-ligen-schema') && mit.includes('weltrang-schema') && !ohne.includes('weltrang-schema'),
    JSON.stringify({ ohne, mit }));
}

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

// 9. Rechte und Policies (supabase/fassungs-probe-rechte.sql, gleicher Weg ueber PGlite)
async function rechteNach(...nachher) {
  const db = new PGlite();
  await db.exec((await import('../werkzeuge/fassungs-probe.mjs')).ATTRAPPE_FUER_TEST);
  for (const d of SOLL_SQL) await db.exec(d.sql);
  for (const s of nachher) await db.exec(s);
  const w = (await db.query(ABFRAGE_RECHTE)).rows[0].fassungs_rechte;
  await db.close();
  return typeof w === 'string' ? JSON.parse(w) : w;
}
const rs = (zeilen, k) => zeilen.find((z) => z.eintrag === k);
let r = vergleicheRechte(g, await rechteNach());
pruefe(`Rechte Gleichstand: alle ${r.length} Eintraege GLEICH (Funktionen, Tabellen, Policies)`,
  r.length > 250 && r.every((z) => z.ergebnis === 'GLEICH') && ['f:', 't:', 'p:'].every((p) => r.some((z) => z.eintrag.startsWith(p))),
  JSON.stringify(r.filter((z) => z.ergebnis !== 'GLEICH').slice(0, 3)));
r = vergleicheRechte(g, await rechteNach(await lies('online-schema')));
pruefe('Rechte nach erneutem online-schema.sql: unveraendert (gemessen 02.12.2026, alle GLEICH)', r.every((z) => z.ergebnis === 'GLEICH'),
  JSON.stringify(r.filter((z) => z.ergebnis !== 'GLEICH').slice(0, 3)));
r = vergleicheRechte(g, await rechteNach(
  'grant execute on function public.online_haengt(public.partien_online) to anon;',
  'alter table public.abos disable row level security;',
  'drop policy "Eigenes Abo lesen" on public.abos;',
  'create policy "probe_extra" on public.abos for select to anon using (true);'));
pruefe('Rechte ABWEICHEND: Funktion fuer anon freigegeben', rs(r, 'f:online_haengt(p partien_online)')?.ergebnis === 'ABWEICHEND'
  && /anon=1/.test(rs(r, 'f:online_haengt(p partien_online)')?.live_wert), JSON.stringify(rs(r, 'f:online_haengt(p partien_online)')));
pruefe('Rechte ABWEICHEND: RLS abgeschaltet', rs(r, 't:abos')?.ergebnis === 'ABWEICHEND' && /^rls=0/.test(rs(r, 't:abos')?.live_wert), JSON.stringify(rs(r, 't:abos')));
pruefe('Rechte FEHLT: Policy live geloescht', rs(r, 'p:abos.Eigenes Abo lesen')?.ergebnis === 'FEHLT', JSON.stringify(rs(r, 'p:abos.Eigenes Abo lesen')));
pruefe('Rechte NUR-LIVE: Policy nur live', rs(r, 'p:abos.probe_extra')?.ergebnis === 'NUR-LIVE', JSON.stringify(rs(r, 'p:abos.probe_extra')));
// ALT braucht einen Wert, den eine fruehere Datei hergestellt hat. Keine Datei von main setzt beim erneuten Lauf Rechte
// zurueck (gemessen fuer die ersten 14 Dateien), darum hier mit einer gebauten Geschichte:
{
  const k = 'f:x(integer)';
  const gg = { rechte: new Map([[k, [{ v: 'anon=1', datei: 'a-schema', rolle: 'soll' }, { v: 'anon=0', datei: 'b-schema', rolle: 'soll' }, { v: 'anon=2', datei: 'pr-schema', rolle: 'zusatz' }]]]),
    rechteSoll: new Map([[k, { v: 'anon=0', datei: 'b-schema' }]]) };
  const z1 = rs(vergleicheRechte(gg, [{ k, v: 'anon=1' }]), k);
  pruefe('Rechte ALT: frueherer Wert, Herkunft genannt', z1?.ergebnis === 'ALT' && z1.live === 'a-schema', JSON.stringify(z1));
  const z2 = rs(vergleicheRechte(gg, [{ k, v: 'anon=2' }]), k);
  pruefe('Rechte ALT: Wert aus einer Nicht-main-Datei ist gekennzeichnet', z2?.ergebnis === 'ALT' && z2.live === 'pr-schema (nicht main)', JSON.stringify(z2));
  const z3 = rs(vergleicheRechte(gg, [{ k, v: 'anon=9' }]), k);
  pruefe('Rechte ABWEICHEND: Wert, den keine Datei hergestellt hat', z3?.ergebnis === 'ABWEICHEND' && z3.live === undefined, JSON.stringify(z3));
}
pruefe('Rechte-Datei: Zeile {fassungs_rechte: "[...]"} wird gelesen', liesRechte(JSON.stringify([{ fassungs_rechte: JSON.stringify([{ k: 'f:x()', v: 'a' }]) }]))[0].k === 'f:x()');
wurf = null; try { liesRechte(JSON.stringify(roh)); } catch (e) { wurf = e; }
pruefe('Rechte-Datei: Funktions-Probe statt Rechte wird abgelehnt', wurf !== null);

console.log(`\n${ok}/${gesamt} bestanden`);
process.exit(ok === gesamt ? 0 : 1);
