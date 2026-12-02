// Datenschutz, Abschnitt "Visitenkarte, Erfolge und Taler" (R15, 13.11.2026): Der Gegner derselben Online-Partie sieht
// in gewerteten Partien auch deine Online-Elo (supabase/karte-elo-schema.sql, Freundespartien ohne Elo). Besondere Titel
// wie "Erfinder" oder "Pionier" sieht der Gegner nur bei vom Server bestaetigtem Besitz (geplant: karte-sondertitel-schema.sql,
// Zweig so/R15-online-suche); ohne diese SQL gehen sie nie an den Server (js/karte.js SERVER_TITEL). Der Satz stimmt vorher
// und nachher.
// Die Wochen-Gruppe der Liga sieht deine Elo weiterhin nicht. Rein, ohne Browser.
//   node tests/datenschutz-karte.test.mjs
import { readFileSync, readdirSync } from 'node:fs';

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
      /Brett, Klänge und Sieg-Effekt sieht er nicht/, /nur, was du von anderen siehst/, /sobald du eine Online-Partie öffnest, in der beide Spieler feststehen/, /Dein Gegner kann deine Karte auch nach dem Ende der Partie sehen, solange diese Partie gespeichert ist, etwa in seinem Verlauf, und zwar so, wie sie dann aussieht\./, /Abrufen kann dein Gegner sie auch nach dem Ende der Partie/, /noch nicht enthalten/],
    ligaOhneElo: /Mehr sehen sie nicht, insbesondere nicht[^.]*deine Elo/ },
  { sprache: 'en', datei: 'datenschutz-en.html', karte: 'Player card, achievements and thalers', liga: 'League with crowns and weekly groups',
    elo: /in rated games, your online Elo/, freunde: /[Gg]ames with friends[^.]*without Elo/,
    titel: /Special titles such as "Creator" or "Pioneer" \(with a number\) are seen only by your opponent in a shared online game, and only if the server confirms that you own them; otherwise the app shows them only on your own card\./,
    gegner: [/your pieces, your move animation and your finisher/, /only those the server confirms you own; otherwise they see the default/,
      /we store the three selected IDs and the time/, /even if the server does not confirm that you own them/,
      /do not see your board, sounds or victory effect/, /only what you see of others/, /as soon as you open an online game in which both players are known/, /Your opponent can see your card also after the game has ended for as long as that game is stored, for example in their history, as it looks at that time\./, /can retrieve them also after the game has ended/, /not yet included/],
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
// Grundlage "sobald du eine Online-Partie oeffnest": die Meldung laeuft nur in holeGegnerFx, erst wenn beide Seiten besetzt sind
const onl = readFileSync(new URL('../js/ui/online.js', import.meta.url), 'utf8').replace(/\r/g, '');
const hole = (onl.match(/function holeGegnerFx\(\) \{([\s\S]*?)\n  \}/) || [])[1] || '';
pruefe('online.js: meldeEffekte genau einmal, in holeGegnerFx, nur mit beiden Spielern, auch nach Partie-Ende',
  (onl.match(/meldeEffekte\(/g) || []).length === 1 && /meldeEffekte\(app\.einstellungen\(\)\)/.test(hole)
  && /^\s*if \(!p \|\| p\.status === 'offen' \|\| !p\.weiss \|\| !p\.schwarz \|\| gegnerFxFuer === p\.id\) return;/.test(hole), hole.slice(0, 200));
// Grundlage "auch nach dem Ende" und "wie sie dann aussieht": beide Funktionen pruefen nur die Teilnahme, nie den Status, und
// lesen Karte und Wahl frisch; der Verlauf ruft die Karte ab
for (const [datei, name] of [['karte-elo-schema.sql', 'karte_der_partie'], ['gegner-effekte-schema.sql', 'effekte_der_partie']]) {
  const s = readFileSync(new URL('../supabase/' + datei, import.meta.url), 'utf8').replace(/\r/g, '');
  const f = (s.match(new RegExp(`function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`)) || [])[0] || '';
  pruefe(`${name}: nur Teilnahme, kein Status, Stand von jetzt`, /p\.weiss is distinct from uid and p\.schwarz is distinct from uid/.test(f)
    && !/status/.test(f) && /_von\(p\.weiss\)/.test(f) && /_von\(p\.schwarz\)/.test(f), f.slice(0, 120));
}
pruefe('verlauf.js holt die Karte im Verlauf', /karteDerPartie\(/.test(readFileSync(new URL('../js/ui/verlauf.js', import.meta.url), 'utf8')));
const daten = readFileSync(new URL('../supabase/daten-schema.sql', import.meta.url), 'utf8');
pruefe('Auskunft: karte_effekte fehlt dort noch (kommt es dazu: Satz "noch nicht enthalten" streichen)', !/karte_effekte/.test(daten));

// Abschnitt 4: was "Abmelden" vom Geraet entfernt, gegen js/konto.js meldeLokalAb (C13). Ein neuer Eintrag dort macht das rot.
const kontoJs = readFileSync(new URL('../js/konto.js', import.meta.url), 'utf8').replace(/\r/g, '');
const ab = (kontoJs.match(/function meldeLokalAb\(\) \{([\s\S]*?)\n\}/) || [])[1] || '';
const weg = [...ab.matchAll(/removeItem\(([^)]+)\)/g)].map((m) => m[1]).join();
pruefe('meldeLokalAb entfernt genau Sitzung, Abgleich-Merker, Name und Kaufbesitz (sonst Text in Abschnitt 4 anpassen)',
  weg === "SITZUNG_SCHLUESSEL,ABGEGLICHEN_SCHLUESSEL,NAME_SCHLUESSEL,'schach-arena:konto:kaufbesitz'", weg);
// C30: abo:stand entfernt abmelden() zusaetzlich; den ganzen Speicher vorher/nachher vergleicht tests/konto.test.mjs.
// Die Pakete abo und schule sind aus; sie raeumten sonst beim Start ohne Anmeldung weitere Eintraege auf.
const quelle = (d) => readFileSync(new URL('../' + d, import.meta.url), 'utf8').replace(/\r/g, '');
const { PAKETE } = await import('../js/erweiterungen.js');
pruefe('Pakete abo und schule sind aus (sonst Abschnitt 4 anpassen)', Array.isArray(PAKETE) && !PAKETE.some((x) => /^pakete\/(abo|schule)\//.test(x)));
// Was die Pakete aufraeumen, sobald sie wieder geladen sind (C14, wieder aufgenommen C31)
for (const [datei, soll] of [['js/abo.js', 'STAND_SCHLUESSEL, ALTER_SCHLUESSEL, KAUF_SCHLUESSEL'],
  ['js/schule.js', 'STAND_SCHLUESSEL, OFFEN_SCHLUESSEL, GEMELDET_SCHLUESSEL, RAETSEL_SCHLUESSEL']]) {
  const rumpf = (quelle(datei).match(/export function aufraeumen\(\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  pruefe(`${datei} aufraeumen: nur ohne Anmeldung, genau ${soll}`, /^\s*if \(nutzerId\(\)\) return false;/.test(rumpf) && (rumpf.match(/of \[([^\]]*)\]/) || [])[1] === soll, rumpf);
}
for (const d of ['js/pakete/abo/index.js', 'js/pakete/schule/index.js']) {
  pruefe(`${d}: aufraeumen beim App-Start und beim Abmelden in den Einstellungen`,
    /hoere\('app:bereit',[\s\S]{0,60}aufraeumen\(\)/.test(quelle(d)) && /if \(!jetzt\) aufraeumen\(\);/.test(quelle(d)));
}
// Bestand: jeder Schluessel zu Konto, Abo, Schule, Daten und Einladung. Kommt einer dazu, Abschnitt 4 pruefen und hier nachtragen.
const BESTAND = ['abo:alter', 'abo:kauf', 'abo:produkt', 'abo:stand', 'daten:warteschlange', 'daten:widerruf', 'daten:zustimmung',
  'konto:abgeglichen', 'konto:abgleich-stand', 'konto:freund-einladung', 'konto:geladen', 'konto:geparkt:', 'konto:hinweis', 'konto:kaufbesitz',
  'konto:nach-laden', 'konto:name', 'konto:rueckfall', 'konto:sichtbar', 'konto:sitzung', 'konto:sonderstuecke', 'konto:tausch',
  'konto:verdraengt', 'konto:wochenwertung', 'online:einladung', 'schule:gemeldet', 'schule:offen', 'schule:raetsel', 'schule:stand'];
const js = readdirSync(new URL('../js/', import.meta.url), { recursive: true }).map(String).filter((x) => x.endsWith('.js')).map((x) => x.replace(/\\/g, '/'));
const gefunden = [...new Set(js.flatMap((x) => [...quelle('js/' + x).matchAll(/'schach-arena:((?:konto|abo|schule|daten):[a-z-]+:?|online:einladung)'/g)].map((m) => m[1])))].sort();
pruefe('Bestand der Konto-Schluessel unveraendert', gefunden.join() === BESTAND.join(), { neu: gefunden.filter((x) => !BESTAND.includes(x)), weg: BESTAND.filter((x) => !gefunden.includes(x)) });
for (const [datei, muster] of [
  ['datenschutz.html', [/eine Kopie deines Benutzernamens und der Kennungen deiner gekauften und besonderen Stücke/, /den Stand deines Abos, deine Altersangabe und einen offenen Kauf/, /im Schulmodus eine Kopie deiner Klassen, den zuletzt gemeldeten und noch nicht gemeldeten Fortschritt und deine gelösten Rätsel/, /Wechselst du das Konto, bleibt auch der Spielstand des vorherigen Kontos als Kopie auf dem Gerät/, /„Abmelden“ entfernt die Anmeldung, den Abgleich-Merker, die Kopie deines Benutzernamens, die Kennungen deiner gekauften Stücke und, wenn dasselbe Konto beim Abmelden dort noch angemeldet ist, den Stand deines Abos aus diesem Browser/, /die Anmeldung schon ungültig war, oder ist inzwischen ein anderes Konto angemeldet, bleibt der Stand deines Abos stehen/, /Alles andere hier Genannte bleibt nach dem Abmelden in diesem Browser, auch die Altersangabe, ein offener Kauf und die Einträge des Schulmodus/, /entfernt die App nur die Anmeldung und den Abgleich-Merker/, /keine feste Frist/]],
  ['datenschutz-en.html', [/a copy of your username and of the IDs of your purchased and special items/, /the status of your subscription, your age statement and a pending purchase/, /in school mode a copy of your classes, the progress last reported and not yet reported and the puzzles you solved/, /If you switch accounts, the progress of the previous account also remains on the device as a copy/, /“Sign out” removes the sign-in, the sync marker, the copy of your username, the IDs of your purchased items and, if the same account is still signed in there when you sign out, the status of your subscription from this browser/, /the sign-in was already invalid, or if another account has been signed in in the meantime, the status of your subscription stays/, /Everything else listed here remains in this browser after you sign out, including the age statement, a pending purchase and the school mode entries/, /the app removes only the sign-in and the sync marker/, /no fixed period/]]]) {
  const text = ohneTags(readFileSync(new URL('../' + datei, import.meta.url), 'utf8'));
  for (const x of muster) pruefe(`${datei} Abschnitt 4: ${x.source.slice(0, 60)}`, x.test(text));
}

console.log(`\n${ok}/${gesamt} Pruefungen bestanden`);
process.exit(ok === gesamt ? 0 : 1);
