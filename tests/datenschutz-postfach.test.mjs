// Datenschutz, Abschnitt "Postfach" (T-029): nennt jedes Feld von public.postfach_briefe, Rechtsgrundlage, Dauer, Auskunft,
// und die Loeschlisten nennen das Postfach. Eine neue Spalte im Schema macht den Test rot. Rein, ohne Browser.
//   node tests/datenschutz-postfach.test.mjs
import { readFileSync } from 'node:fs';

let ok = 0, gesamt = 0;
function pruefe(name, gut, detail = '') {
  gesamt++; if (gut) ok++;
  console.log(`${gut ? 'OK' : 'FEHLER'} ${name}${gut ? '' : ' ' + JSON.stringify(detail)}`);
}
const lies = (d) => readFileSync(new URL('../' + d, import.meta.url), 'utf8').replace(/\r/g, '');
const ohneTags = (s) => s.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
function abschnitt(html, titel) {
  const start = html.indexOf(`<h3>${titel}</h3>`);
  if (start < 0) return '';
  const rest = html.slice(start + 4);
  const naechste = rest.search(/<h[23]>/);
  return ohneTags(naechste < 0 ? rest : rest.slice(0, naechste));
}

const tabelle = (lies('supabase/postfach-schema.sql').match(/create table if not exists public\.postfach_briefe \(([\s\S]*?)\n\);/) || [])[1] || '';
const spalten = [...tabelle.matchAll(/^ {2}(?!constraint\b)([a-z_]+) /gm)].map((m) => m[1]);

const FAELLE = [
  { sprache: 'de', datei: 'datenschutz.html', titel: 'Postfach (Briefe und Begrüßungsgeschenk)', dauer: 'Rechtsgrundlage und Dauer', seite: 'konto-loeschen.html',
    felder: { id: /eine eigene Kennung/, user_id: /Zuordnung zu deinem Konto/, art: /die Art des Briefs/, schluessel: /je Liga und Stufe höchstens einen Brief/,
      inhalt: /Liga, Stufe und Woche/, stueck_id: /beim Begrüßungsbrief das Brett \(Kennung und Art\)/, stueck_art: /bei einem Aufstieg nur die Art „Banner“/,
      premium: /das Premium-Abo voraussetzt/, erstellt_am: /wann er entstanden ist/, abgeholt_am: /du ihn abgeholt hast/ },
    texte: [/nur du, andere Nutzer haben darauf keinen Zugriff/, /Art\. 6 Abs\. 1 lit\. b DSGVO/, /bis du dein Konto löschst/, /Meine Daten herunterladen/, /Server-Protokollen/, /am Ende einer Woche aufsteigst/, /Holst du das Brett ab/, /das Brett genau einmal auszugeben/],
    liste: /Weltrangliste, Postfach, Rätsel-Duelle/, loeschseite: /Briefe in deinem Postfach mit dem Brett aus dem Begrüßungsbrief/ },
  { sprache: 'en', datei: 'datenschutz-en.html', titel: 'Mailbox (letters and welcome gift)', dauer: 'Legal basis and retention', seite: 'konto-loeschen-en.html',
    felder: { id: /an ID of its own/, user_id: /link to your account/, art: /the type of letter/, schluessel: /at most one letter per league and tier/,
      inhalt: /league, tier and week/, stueck_id: /for the welcome letter the board \(ID and type\)/, stueck_art: /for a promotion only the type "banner"/,
      premium: /requires the premium subscription/, erstellt_am: /when it was created/, abgeholt_am: /created and collected/ },
    texte: [/Only you see your letters/, /Art\. 6 Abs\. 1 lit\. b DSGVO, GDPR/, /until you delete your account/, /Download my data includes all your letters/, /server logs/, /promoted at the end of a week/, /Once you collect the board/, /hand out the board exactly once/],
    liste: /world ranking, mailbox, puzzle duels/, loeschseite: /letters in your mailbox with the board from the welcome letter/ },
];

pruefe('Spalten der Tabelle gefunden', spalten.length >= 10, spalten);
for (const f of FAELLE) {
  const html = lies(f.datei);
  const teil = abschnitt(html, f.titel);
  pruefe(`${f.sprache}: Abschnitt steht genau einmal`, html.split(`<h3>${f.titel}</h3>`).length === 2);
  for (const s of spalten) pruefe(`${f.sprache}: Text deckt Spalte ${s}`, !!f.felder[s] && f.felder[s].test(teil));
  for (const t of f.texte) pruefe(`${f.sprache}: ${t.source}`, t.test(teil));
  if (f.sprache === 'de') pruefe('de: nirgends mehr "am Wochenende" (en: end of the week)', !/am Wochenende/.test(html));
  if (f.sprache === 'de') pruefe('de: duzt wie die Seite', !/\b(Ihr|Ihre|Ihnen)\b/.test(teil));
  pruefe(`${f.sprache}: Loeschliste in Abschnitt 5`, f.liste.test(abschnitt(html, f.dauer)));
  pruefe(`${f.sprache}: Loeschseite nennt das Postfach`, f.loeschseite.test(ohneTags(lies(f.seite))));
}

// Geraete-Kopie (js/postfach.js merke): Felder von brief(), kaufBrief() und die Konto-Kennung; Abmelden entfernt sie
const pf = lies('js/postfach.js');
pruefe('js/postfach.js merkt genau { konto, briefe }', /JSON\.stringify\(\{ konto, briefe \}\)/.test(pf));
pruefe('js/konto.js: Abmelden entfernt die Kopie', /removeItem\('schach-arena:konto:postfach'\)/.test(lies('js/konto.js')));
for (const [datei, satz] of [
  ['datenschutz.html', [/eine Kopie deines Postfachs \(Konto-Kennung und je Brief Kennung, Art, Stück, Liga und Stufe, Premium-Angabe, Zeitpunkt und ob er abgeholt ist, dazu deine gültigen Käufe\)/, /„Abmelden“ entfernt die Anmeldung und die Kopie des Postfachs aus diesem Browser/]],
  ['datenschutz-en.html', [/a copy of your mailbox \(account ID and, for each letter, its ID, type, item, league and tier, premium flag, time and whether it has been collected, plus your valid purchases\)/, /“Sign out” removes the sign-in and the mailbox copy from this browser/]]]) {
  const text = ohneTags(lies(datei));
  for (const x of satz) pruefe(`${datei}: ${x.source.slice(0, 60)}`, x.test(text));
}

console.log(`\n${ok}/${gesamt} Pruefungen bestanden`);
process.exitCode = ok === gesamt ? 0 : 1;
