// Privat-Waechter (Plan Dezember 1.2, Flos Ja am 06.12.2026): Preise, Geschaeftszahlen und Persoenliches gehoeren
// nicht in dieses oeffentliche Repo. Geprueft werden nur die Zeilen, die ein PR NEU hinzufuegt; der Bestand bleibt,
// wie er ist. Die Suchliste enthaelt bewusst keine echten Daten, nur Muster: Euro-Betraege, Mailadressen,
// Telefonnummern, IBAN (mit Pruefsumme) und Strassenadressen.
//
// Aufruf:  node werkzeuge/privat-waechter.mjs [--basis <ref>]    Unterschied <ref>..HEAD (Vorgabe HEAD^1)
//          node werkzeuge/privat-waechter.mjs --alles             alle Dateien im Repo (nur zum Nachsehen)
//          node werkzeuge/privat-waechter.mjs --commits <a>..<b>  JEDER Commit in a..b einzeln (W7): ein Wert, der in
//                                                                 Commit 1 dazukommt und in Commit 2 geht, bleibt ein Fund
//          node werkzeuge/privat-waechter.mjs --commits neu:<sha> fuer einen neuen Zweig: Commits, die nicht auf origin liegen
//          (N4: ein Commit, den nur eine andere Gegenstelle kennt, ist fuer das oeffentliche Repo nicht geprueft)
//          Merge-Commits zaehlen mit (N1): geprueft wird, was der Merge SELBST hinzufuegt (Konfliktloesung), per
//          git log --diff-merges=remerge (ab Git 2.36). Ein sauberer Merge ist leer. Bekannte Altlast-Commits stehen
//          in der Ausnahmeliste als "commit <volle Kennung>" mit Grund.
// git laeuft im Repo des Arbeitsordners, nicht im Ordner dieses Skripts (N2): der Push-Haken startet eine Kopie aus
// origin/main in einem Temp-Ordner. Ausnahmeliste und CNAME liegen immer neben dem Skript.
// Ausgang: 0 sauber, 1 Fund, 2 Fehler. Ein Fehler zaehlt wie ein Fund: im Zweifel rot.
//
// Fehlalarm? Zuerst werkzeuge/privat-waechter-ausnahmen.txt (Pfad-Muster, optional mit Art). Fuer eine einzelne
// Zeile, die absichtlich ein Beispiel zeigt, steht in derselben Zeile der Vermerk mit Art, z. B. "privat-waechter: ok mail"
// oder "privat-waechter: ok preis,mail". Ohne Art laesst der Vermerk nichts durch.
// Die Ausgabe zeigt Fundstelle und Art, den Treffer nur gekuerzt: das CI-Protokoll ist oeffentlich. Ein Pfad, der selbst
// ein Muster trifft, erscheint ebenfalls nur gekuerzt. Bilder, PDF und Archive im PR sind ein Hinweis (gelb, nicht rot).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERMERK = 'privat-waechter: ok';
export const AUSNAHMEN_DATEI = path.join(WURZEL, 'werkzeuge', 'privat-waechter-ausnahmen.txt');

// Beispiel-Domains, die nie echt sind (RFC 2606/6761), und eine FESTE Liste von Test-Platzhaltern dieses Repos.
// Nicht jede Ein-Buchstaben-Domain: x.com und t.de gibt es wirklich. a.de bis d.de und x.de nutzen die Tests hier (a@b.de).
const SPIEL_DOMAIN = /(^|\.)(example|invalid|test|localhost)$|^example\.(com|org|net|de)$|^(test|a|b|c|d|x)\.de$|(^|\.)noreply\.github\.com$/i;
// Rollen-Adressen der eigenen Domain (aus CNAME, also ohne Daten in dieser Datei) stehen ohnehin im Impressum.
// Eine persoenliche Adresse unter derselben Domain bleibt ein Fund.
const ROLLE = /^(kontakt|support|hilfe|info|datenschutz|noreply|no-reply)$/i;
let eigeneDomain = '';
try { eigeneDomain = readFileSync(path.join(WURZEL, 'CNAME'), 'utf8').trim().toLowerCase(); } catch { /* ohne CNAME keine Ausnahme */ }
const echteMail = (m) => {
  const [lokal] = m[0].split('@');
  if (SPIEL_DOMAIN.test(m[1])) return false;
  return !(eigeneDomain && m[1].toLowerCase() === eigeneDomain && ROLLE.test(lokal));
};

function ibanGueltig(roh) {
  const s = roh.replace(/ /g, '').toUpperCase();
  if (s.length < 15 || s.length > 34) return false;
  const umgestellt = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const z of umgestellt) {
    const w = /[A-Z]/.test(z) ? String(z.charCodeAt(0) - 55) : z;
    for (const d of w) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

// Woerter auf -weg/-platz, die in diesem Repo Schach oder Technik meinen, keine Strasse (W6)
const KEINE_STRASSE = new Set(['zugweg', 'rückweg', 'rueckweg', 'lösungsweg', 'loesungsweg', 'umweg', 'ausweg', 'hinweg', 'heimweg',
  'rundweg', 'speicherplatz', 'arbeitsplatz', 'sitzplatz', 'stellplatz', 'startplatz', 'ranglistenplatz', 'tabellenplatz',
  'ehrenplatz', 'ablageplatz', 'spielplatz', 'zielplatz', 'speicher-platz']);
// Nach "Am", "Im", "Zur" ... oder vor einer Zahl wie eine Postleitzahl: Woerter, die hier keine Orte sind
const KEIN_ORT = new Set(['zug', 'züge', 'zuege', 'brett', 'feld', 'rand', 'ende', 'anfang', 'spiel', 'spiele', 'partie', 'partien',
  'punkte', 'zeilen', 'tests', 'elo', 'spieler', 'euro', 'mal', 'sekunden', 'minuten', 'stunden', 'tage', 'bytes', 'zeichen',
  'aufgaben', 'rätsel', 'raetsel', 'stellungen', 'nutzer', 'schüler', 'schueler', 'start', 'schluss', 'level', 'stufe', 'runde',
  'tag', 'handy', 'abend', 'morgen', 'knoten', 'pruefung', 'prüfung', 'versuch', 'versuche', 'durchlauf', 'zuege', 'platz']);
const EURO = '(?:€|&euro;|&#8364;|&#x20[aA][cC];|\\\\u20[aA][cC]|\\bEUR\\b|\\bEuro\\b)';
// N1: jedes Muster setzt in einer langen Folge nur einmal an und ist begrenzt lang, sonst wuechse die Zeit quadratisch
const ziffern = (t) => (t.match(/\d/g) || []).length;

export const MUSTER = [
  { art: 'preis', re: new RegExp('(?<!\\d)\\d{1,12}(?:[.,](?:\\d{1,2}|-{1,2}))?\\s*' + EURO + '|' + EURO + '\\s*\\d', 'g') },
  { art: 'mail', re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@([A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,10}\.[A-Za-z]{2,24})/g, echt: echteMail },
  // versteckte Form mit [at] oder (at) statt @
  { art: 'mail', re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}\s{0,3}(?:\[at\]|\(at\)|\{at\})\s{0,3}([A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,10}\.[A-Za-z]{2,24})/gi, echt: echteMail },
  { art: 'telefon', re: /(?:\+|\b00)49[\s/-]?(?:\(0\)[\s/-]?)?[1-9]\d{1,4}[\s/-]?\d{3,}(?:[\s-]?\d{2,})*|\b0(?:1[5-7]\d|[2-9]\d{1,3})[\s/-]\d{3,}(?:[\s-]?\d{2,})*|\b01[5-7]\d{8,9}\b|\(0\d{2,5}\)[\s/-]?\d{3,}(?:[\s-]?\d{2,})*/g },
  // andere Laendervorwahlen (+43, +41, +1 ...): mindestens drei Zifferngruppen und 9 bis 15 Ziffern
  { art: 'telefon', re: /(?<![\w.,)\]])(?:\+|\b00)(?!49)[1-9]\d{0,2}[\s/-]?(?:\(0\)[\s/-]?)?\(?\d{1,5}\)?(?:[\s/-]?\d{2,}){2,}/g,
    echt: (m) => ziffern(m[0]) >= 9 && ziffern(m[0]) <= 15 && /[\s/-]/.test(m[0]) },
  { art: 'iban', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g, echt: (m) => ibanGueltig(m[0]) },
  // ein Wort, auch in Grossbuchstaben (privat-waechter: ok adresse)
  { art: 'adresse', re: /(?<![\p{L}])([A-ZÄÖÜ][a-zäöüß-]+(?:straße|strasse|str\.|weg|platz|allee|gasse)|[A-ZÄÖÜ][A-ZÄÖÜ-]+(?:STRASSE|STRAßE|STR\.|WEG|PLATZ|ALLEE|GASSE))\s+\d{1,4}[a-zA-Z]?\b/gu,
    echt: (m) => !KEINE_STRASSE.has(m[1].toLowerCase()) },
  // zwei Woerter, z. B. Berliner Straße 12 (privat-waechter: ok adresse); ohne Platz, das ist hier die Rangliste
  { art: 'adresse', re: /\b[A-ZÄÖÜ][a-zäöüß-]+\s+(?:Straße|Strasse|Str\.|Weg|Allee|Gasse|Ring|Damm|Ufer|Chaussee)\s+\d{1,4}[a-zA-Z]?\b/g },
  // nach Am, Im, Zur ... (privat-waechter: ok adresse)
  { art: 'adresse', re: /\b(?:Am|Im|Zum|Zur|An der|An den|Auf der|Auf dem|In der|In den|Unter den|Hinter der|Vor dem)\s+([A-ZÄÖÜ][a-zäöüß-]+)\s+\d{1,4}[a-zA-Z]?\b/g,
    echt: (m) => !KEIN_ORT.has(m[1].toLowerCase()) },
  // 12345 Musterstadt (die Stadt am Zeilenende oder vor einem Satzzeichen)
  { art: 'adresse', re: /(?<![\d.,])\b(?:0[1-9]\d{3}|[1-9]\d{4})\s+([A-ZÄÖÜ][a-zäöüß]+)(?:[\s-][A-ZÄÖÜ][a-zäöüß]+)?(?=\s*(?:$|[,;)<"'])|\.(?:\s|$))/g,
    echt: (m) => !KEIN_ORT.has(m[1].toLowerCase()) },
];

// Nur der Anfang bleibt sichtbar, damit ein Fund im oeffentlichen Protokoll nicht noch einmal veroeffentlicht wird
export const kuerzen = (t) => (t.length <= 3 ? '***' : t.slice(0, 2) + '*'.repeat(Math.min(8, t.length - 2)));

// "privat-waechter: ok mail" oder "privat-waechter: ok preis,mail": genau diese Arten in dieser Zeile sind Absicht (W9)
const VERMERK_RE = /privat-waechter: ok ([a-z]+(?:,[a-z]+)*)/;

export function zeilePruefen(text) {
  const v = VERMERK_RE.exec(text);
  const erlaubt = new Set(v ? v[1].split(',') : []);
  const funde = [];
  for (const { art, re, echt } of MUSTER) {
    if (erlaubt.has(art)) continue;
    for (const m of text.matchAll(re)) {
      if (!echt || echt(m)) funde.push({ art, treffer: m[0] });
    }
  }
  return funde;
}

const zeilenDerListe = (text) => text.split(/\r?\n/).map((z) => z.replace(/#.*/, '').trim()).filter(Boolean);
const ALTLAST_RE = /^commit\s+([0-9a-f]{40}|[0-9a-f]{64})$/;

// Ausnahmeliste: je Zeile "<pfad-muster>" (ganze Datei) oder "<pfad-muster> <art>[,<art>]"; * ohne /, ** mit /.
// Zeilen "commit <volle Kennung>" sind keine Pfad-Muster, sondern Altlast fuer --commits (altlastLesen).
export function ausnahmenLesen(text) {
  return zeilenDerListe(text).filter((z) => !/^commit\s/.test(z)).map((z) => {
    const [muster, arten] = z.split(/\s+/);
    const re = new RegExp('^' + muster.split(/(\*\*|\*)/).map((t) => (t === '**' ? '.*' : t === '*' ? '[^/]*'
      : t.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
    return { re, arten: arten ? arten.split(',') : null };
  });
}

// Nur volle Kennungen: eine Kurzform koennte spaeter auf einen zweiten Commit passen. Eine kaputte commit-Zeile ist ein Fehler.
export function altlastLesen(text) {
  return new Set(zeilenDerListe(text).filter((z) => /^commit\s/.test(z)).map((z) => {
    const m = ALTLAST_RE.exec(z);
    if (!m) throw new Error('Ausnahmeliste: Altlast braucht die volle Commit-Kennung: ' + z.slice(0, 20));
    return m[1];
  }));
}

export const ausgenommen = (ausnahmen, pfad, art) => ausnahmen.some((a) => a.re.test(pfad) && (!a.arten || a.arten.includes(art)));

function kopfPfad(z) {
  let p = z.slice(4).replace(/\t$/, '');      // git haengt bei Pfaden mit Leerzeichen einen Tab an
  if (p === '/dev/null') return null;
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1).replace(/\\(.)/g, '$1');
  return p.startsWith('b/') ? p.slice(2) : p;
}

// Liest "git diff --unified=0" und liefert je hinzugefuegter Zeile Pfad, Zeilennummer und Text. Dateikoepfe ("+++ b/...")
// gelten nur nach "diff --git" und vor dem ersten @@; danach zaehlt der Hunk-Kopf seine Zeilen ab (W1). Eine neue Zeile,
// die selbst mit "++" beginnt ("+++ ..."), ist damit Inhalt und wird geprueft. Passt etwas nicht: Fehler, also rot.
export function hinzugefuegt(diff) {
  const zeilen = [];
  let pfad = null, inDatei = false, imKopf = false, nr = 0, alt = 0, neu = 0;
  for (const z of diff.split('\n')) {
    if (alt > 0 || neu > 0) {
      if (z.startsWith('+') && neu > 0) { if (pfad) zeilen.push({ pfad, nr, text: z.slice(1) }); nr++; neu--; }
      else if (z.startsWith('-') && alt > 0) alt--;
      else if (z.startsWith(' ') && alt > 0 && neu > 0) { nr++; alt--; neu--; }
      else if (!z.startsWith('\\')) throw new Error('Diff unlesbar: Hunk endet zu frueh');
      continue;
    }
    if (z.startsWith('diff --git ')) { pfad = null; inDatei = true; imKopf = true; continue; }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(z);
    if (h && inDatei) {
      imKopf = false;
      alt = h[1] === undefined ? 1 : Number(h[1]);
      nr = Number(h[2]);
      neu = h[3] === undefined ? 1 : Number(h[3]);
      continue;
    }
    if (imKopf && z.startsWith('+++ ')) pfad = kopfPfad(z);
  }
  if (alt > 0 || neu > 0) throw new Error('Diff unlesbar: Hunk unvollstaendig');
  return zeilen;
}

// Werte in GitHub-Workflow-Befehlen maskieren, damit ein Dateiname keinen eigenen Befehl aufmacht
const wert = (t) => t.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/:/g, '%3A').replace(/,/g, '%2C');
const daten = (t) => t.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
// Ein Pfad, der selbst ein Muster trifft, steht nie roh im Protokoll
export const pfadSicher = (p) => zeilePruefen(p).length === 0;

export function meldung(f) {
  const wo = f.commit ? ` in Commit ${f.commit.slice(0, 10)} (Zeile im Commit)` : '';
  const text = `Privat-Waechter: ${f.art} (${kuerzen(f.treffer)})${wo} gehoert nicht ins oeffentliche Repo`;
  if (pfadSicher(f.pfad)) return `::error file=${wert(f.pfad)},line=${f.nr}::${daten(text)}`;
  return `::error::${daten(text)}; Datei ${kuerzen(f.pfad)} (Name trifft selbst ein Muster), Zeile ${f.nr}`;
}

const BINAER_ENDUNG = /\.(pdf|png|jpe?g|gif|webp|bmp|tiff?|heic|zip|gz|tgz|7z|rar|docx?|xlsx?|pptx?|odt|ods)$/i;

export function hinweis(pfad, binaer) {
  const e = (BINAER_ENDUNG.exec(pfad) || [, binaer ? 'binaer' : ''])[1].toLowerCase();
  const text = `Privat-Waechter: ${e}-Datei kann Persoenliches enthalten, das der Waechter nicht lesen kann. Bitte von Hand pruefen.`;
  return pfadSicher(pfad) ? `::warning file=${wert(pfad)}::${daten(text)}` : `::warning::${daten(text)} (Datei ${kuerzen(pfad)})`;
}

export function pruefen(zeilen, ausnahmen) {
  const funde = [];
  for (const { pfad, nr, text, commit } of zeilen) {
    for (const f of zeilePruefen(text)) if (!ausgenommen(ausnahmen, pfad, f.art)) funde.push({ pfad, nr, commit, ...f });
  }
  return funde;
}

let repo = null;
function repoWurzel() {
  if (repo) return repo;
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('kein git-Repo im Arbeitsordner: ' + (r.stderr || r.error || '').toString().trim());
  return (repo = r.stdout.trim());
}

function git(args) {
  const r = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: repoWurzel(), encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' scheiterte: ' + (r.stderr || r.error || '').toString().trim());
  return r.stdout;
}

function alleZeilen() {
  const zeilen = [];
  for (const pfad of git(['ls-files']).split('\n').filter(Boolean)) {
    const roh = readFileSync(path.join(repoWurzel(), pfad));
    if (roh.subarray(0, 8000).includes(0)) continue;      // binaer wie bei git: ein Nullbyte am Anfang
    roh.toString('utf8').split('\n').forEach((text, i) => zeilen.push({ pfad, nr: i + 1, text }));
  }
  return zeilen;
}

// W7: jeder Commit des Bereichs einzeln, in EINER git-Abfrage. Vor jedem Commit steht eine Zeile "\0<kennung>";
// eine Diff-Zeile beginnt immer mit +, -, Leerzeichen oder \, kann diese Trennzeile also nicht nachmachen.
export function commitsLesen(roh) {
  const teile = roh.split(/^\x00([0-9a-f]{40}|[0-9a-f]{64})$/m);
  const zeilen = [];
  for (let j = 1; j < teile.length; j += 2) {
    for (const z of hinzugefuegt(teile[j + 1])) zeilen.push({ ...z, commit: teile[j] });
  }
  return zeilen;
}

function commitZeilen(spec) {
  let bereich;
  if (/^neu:[0-9a-f]{40}$|^neu:[0-9a-f]{64}$/.test(spec)) bereich = [spec.slice(4), '--not', '--remotes=origin'];
  else if (/^[^\s.][^\s]*\.\.[^\s.][^\s]*$/.test(spec) && !spec.includes('...')) bereich = [spec];
  else throw new Error('--commits braucht <a>..<b> oder neu:<volle Kennung>');
  return commitsLesen(git(['log', '--diff-merges=remerge', '--reverse', '-p', '--format=%x00%H', '--unified=0', '--no-color',
    '--no-ext-diff', '--no-renames', '--text', ...bereich, '--']));
}

function main(argv) {
  const i = argv.indexOf('--basis');
  const basis = i >= 0 ? argv[i + 1] : 'HEAD^1';
  if (i >= 0 && !basis) throw new Error('--basis braucht einen Stand');
  const c = argv.indexOf('--commits');
  if (c >= 0 && !argv[c + 1]) throw new Error('--commits braucht einen Bereich');
  const liste = readFileSync(AUSNAHMEN_DATEI, 'utf8');
  const ausnahmen = ausnahmenLesen(liste);
  const altlast = altlastLesen(liste);
  const zeilen = argv.includes('--alles') ? alleZeilen()
    : c >= 0 ? commitZeilen(argv[c + 1]).filter((z) => !altlast.has(z.commit))
    : hinzugefuegt(git(['diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', '--text', basis, 'HEAD', '--']));
  const funde = pruefen(zeilen, ausnahmen);
  for (const f of funde) console.log(meldung(f));
  if (!argv.includes('--alles') && c < 0) {
    // W10: Bilder, PDF, Archive und alles Binaere, das der PR hinzufuegt oder aendert: Hinweis, nicht rot
    const teile = git(['diff', '--numstat', '-z', '--no-renames', '--diff-filter=AM', basis, 'HEAD', '--']).split('\0');
    for (const t of teile) {
      const m = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(t);
      if (m && (m[1] === '-' || BINAER_ENDUNG.test(m[3]))) console.log(hinweis(m[3], m[1] === '-'));
    }
  }
  console.log(`Privat-Waechter: ${zeilen.length} Zeilen geprueft, ${funde.length} Fund(e).`
    + (funde.length ? ' Echte Daten entfernen; Fehlalarm: werkzeuge/privat-waechter-ausnahmen.txt oder Vermerk "' + VERMERK + '".' : ''));
  return funde.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.log('::error::Privat-Waechter konnte nicht pruefen: ' + e.message);
    process.exitCode = 2;
  }
}
