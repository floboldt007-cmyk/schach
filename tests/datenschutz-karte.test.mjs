// Datenschutz, Abschnitt "Visitenkarte, Erfolge und Taler" (R15, 13.11.2026): Der Gegner derselben Online-Partie sieht
// in gewerteten Partien auch deine Online-Elo (supabase/karte-elo-schema.sql, Freundespartien ohne Elo). Besondere Titel
// wie "Erfinder" oder "Pionier" sieht der Gegner nur bei vom Server bestaetigtem Besitz (geplant: karte-sondertitel-schema.sql,
// Zweig so/R15-online-suche); ohne diese SQL gehen sie nie an den Server (js/karte.js SERVER_TITEL). Der Satz stimmt vorher
// und nachher.
// Die Wochen-Gruppe der Liga sieht deine Elo weiterhin nicht. Rein, ohne Browser.
//   node tests/datenschutz-karte.test.mjs
import { readFileSync } from 'node:fs';

let ok = 0, gesamt = 0;
function pruefe(name, gut, detail = '') {
  gesamt++; if (gut) ok++;
  console.log(`${gut ? 'OK' : 'FEHLER'} ${name}${gut ? '' : ' ' + JSON.stringify(detail)}`);
}

const ohneTags = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
function abschnitt(html, titel) {
  const start = html.indexOf(`<h3>${titel}</h3>`);
  if (start < 0) return '';
  const ende = html.indexOf('<h3>', start + 4);
  return ohneTags(html.slice(start, ende < 0 ? undefined : ende));
}

const FAELLE = [
  { sprache: 'de', datei: 'datenschutz.html', karte: 'Visitenkarte, Erfolge und Taler', liga: 'Liga mit Kronen und Wochen-Gruppen',
    elo: /in gewerteten Partien deine Online-Elo/, freunde: /Freundespartien[^.]*ohne Elo/,
    titel: /Besondere Titel wie „Erfinder“ oder „Pionier“ \(mit Nummer\) sieht nur dein Gegner in einer gemeinsamen Online-Partie, und nur, wenn der Server bestätigt, dass du sie besitzt; sonst zeigt die App sie nur auf deiner eigenen Karte\./,
    gegner: [/deine Figuren, deine Zug-Animation und deinen Finisher/, /nur solche, deren Besitz der Server bestätigt, sonst sieht er den Standard/,
      /speichern wir die drei gewählten Kennungen und den Zeitpunkt/, /auch wenn der Server ihren Besitz nicht bestätigt/,
      /Brett, Klänge und Sieg-Effekt sieht er nicht/, /nur, was du von anderen siehst/, /auch nach dem Ende der Partie/, /noch nicht enthalten/],
    ligaOhneElo: /Mehr sehen sie nicht, insbesondere nicht[^.]*deine Elo/ },
  { sprache: 'en', datei: 'datenschutz-en.html', karte: 'Player card, achievements and thalers', liga: 'League with crowns and weekly groups',
    elo: /in rated games, your online Elo/, freunde: /[Gg]ames with friends[^.]*without Elo/,
    titel: /Special titles such as "Creator" or "Pioneer" \(with a number\) are seen only by your opponent in a shared online game, and only if the server confirms that you own them; otherwise the app shows them only on your own card\./,
    gegner: [/your pieces, your move animation and your finisher/, /only those the server confirms you own; otherwise they see the default/,
      /we store the three selected IDs and the time/, /even if the server does not confirm that you own them/,
      /do not see your board, sounds or victory effect/, /only what you see of others/, /also after the game has ended/, /not yet included/],
    ligaOhneElo: /They see nothing else, in particular not[^.]*your Elo/ },
];

for (const f of FAELLE) {
  const html = readFileSync(new URL('../' + f.datei, import.meta.url), 'utf8');
  const karte = abschnitt(html, f.karte);
  pruefe(`${f.sprache}: Abschnitt Visitenkarte gefunden`, karte.length > 0, f.karte);
  pruefe(`${f.sprache}: Gegner sieht in gewerteten Partien die Online-Elo`, f.elo.test(karte), karte.slice(0, 400));
  pruefe(`${f.sprache}: Freundespartien bleiben ohne Elo`, f.freunde.test(karte), karte.slice(0, 400));
  pruefe(`${f.sprache}: Erfinder und Pionier nur auf der eigenen Karte`, f.titel.test(karte), karte.slice(0, 400));
  // karte-sondertitel-schema.sql (so/R15-online-suche) speichert den Sondertitel in karte_wahl.sondertitel: nicht aus der festen Liste
  const gespeichert = f.sprache === 'de'
    ? /Titel aus einer festen Liste oder ein besonderer Titel wie „Erfinder“ oder „Pionier“, den du besitzt/
    : /a title from a fixed list or a special title such as "Creator" or "Pioneer" that you own/;
  pruefe(`${f.sprache}: gespeicherte Karte nennt auch den besonderen Titel`, gespeichert.test(karte), karte.slice(0, 400));
  for (const g of f.gegner) pruefe(`${f.sprache}: Effekte beim Gegner: ${g.source}`, g.test(karte));
  pruefe(`${f.sprache}: Rechtsgrundlage weiter Art. 6 Abs. 1 lit. b`, /Art\. 6 Abs\. 1 lit\. b/.test(karte));
  const liga = abschnitt(html, f.liga);
  pruefe(`${f.sprache}: Liga-Abschnitt gefunden`, liga.length > 0, f.liga);
  pruefe(`${f.sprache}: Wochen-Gruppe sieht die Elo weiter nicht`, f.ligaOhneElo.test(liga), liga.slice(0, 300));
}

// Grundlage der Elo-Zeile: die Server-Funktion schickt die Elo nur in gewerteten Partien
const sql = readFileSync(new URL('../supabase/karte-elo-schema.sql', import.meta.url), 'utf8');
pruefe('karte-elo-schema.sql: elo nur bei p.gewertet', /case when p\.gewertet then jsonb_build_object\('elo'/.test(sql));
// Grundlage der Titel-Zeile: an den Server gehen nur Level-, Erfolgs- und Koennen-Titel
const karteJs = readFileSync(new URL('../js/karte.js', import.meta.url), 'utf8');
pruefe('js/karte.js: SERVER_TITEL ohne Erfinder und Pionier', /const SERVER_TITEL = \/\^\(level\|erfolg\|koennen\)-/.test(karteJs));

// Grundlage der Effekt-Saetze: genau diese drei Felder gehen an den Gegner, gespeichert mit Zeitpunkt, Loeschen mit dem Konto
const fx = readFileSync(new URL('../supabase/gegner-effekte-schema.sql', import.meta.url), 'utf8').replace(/\r/g, '');
const tab = (fx.match(/create table if not exists public\.karte_effekte \(([\s\S]*?)\n\);/) || [])[1] || '';
pruefe('karte_effekte: genau user_id, figuren, zug, finisher, aktualisiert_am (neue Spalte: Text anpassen)',
  [...tab.matchAll(/^ {2}([a-z_]+) /gm)].map((m) => m[1]).join() === 'user_id,figuren,zug,finisher,aktualisiert_am', tab);
pruefe('karte_effekte: wird mit dem Konto geloescht', /references auth\.users \(id\) on delete cascade/.test(tab));
const von = fx.slice(fx.indexOf('function public.effekte_von'), fx.indexOf('function public.effekte_der_partie'));
pruefe('effekte_von gibt genau figuren, zug, finisher, je nur mit effekte_besitzt',
  [...von.matchAll(/'(\w+)', case when public\.effekte_besitzt\(uid, '\1', e\.\1\) then e\.\1 end/g)].map((m) => m[1]).join() === 'figuren,zug,finisher');
const daten = readFileSync(new URL('../supabase/daten-schema.sql', import.meta.url), 'utf8');
pruefe('Auskunft: karte_effekte fehlt dort noch (kommt es dazu: Satz "noch nicht enthalten" streichen)', !/karte_effekte/.test(daten));

// Abschnitt 4: was "Abmelden" vom Geraet entfernt, gegen js/konto.js meldeLokalAb (C13). Ein neuer Eintrag dort macht das rot.
const kontoJs = readFileSync(new URL('../js/konto.js', import.meta.url), 'utf8').replace(/\r/g, '');
const ab = (kontoJs.match(/function meldeLokalAb\(\) \{([\s\S]*?)\n\}/) || [])[1] || '';
const weg = [...ab.matchAll(/removeItem\(([^)]+)\)/g)].map((m) => m[1]).join();
pruefe('meldeLokalAb entfernt genau Sitzung, Abgleich-Merker, Name und Kaufbesitz (sonst Text in Abschnitt 4 anpassen)',
  weg === "SITZUNG_SCHLUESSEL,ABGEGLICHEN_SCHLUESSEL,NAME_SCHLUESSEL,'schach-arena:konto:kaufbesitz'", weg);
for (const [datei, muster] of [
  ['datenschutz.html', [/eine Kopie deines Benutzernamens und der Kennungen deiner gekauften Stücke/, /„Abmelden“ entfernt die Anmeldung, den Abgleich-Merker, die Kopie deines Benutzernamens und die Kennungen deiner gekauften Stücke aus diesem Browser/]],
  ['datenschutz-en.html', [/a copy of your username and of the IDs of your purchased items/, /“Sign out” removes the sign-in, the sync marker, the copy of your username and the IDs of your purchased items from this browser/]]]) {
  const text = ohneTags(readFileSync(new URL('../' + datei, import.meta.url), 'utf8'));
  for (const x of muster) pruefe(`${datei} Abschnitt 4: ${x.source.slice(0, 60)}`, x.test(text));
}

console.log(`\n${ok}/${gesamt} Pruefungen bestanden`);
process.exit(ok === gesamt ? 0 : 1);
