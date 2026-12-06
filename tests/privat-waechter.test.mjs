// Privat-Waechter (werkzeuge/privat-waechter.mjs): faengt Preise, Mails, Telefon, IBAN und Adressen in NEUEN Zeilen,
// laesst Platzhalter und Schachcode in Ruhe, zeigt Funde nur gekuerzt und wird im Zweifel rot.
// Beispielwerte sind aus Teilen zusammengesetzt, damit diese Datei selbst sauber bleibt. Laeuft im CI-Job privat-waechter.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { zeilePruefen, hinzugefuegt, ausnahmenLesen, ausgenommen, pruefen, kuerzen, VERMERK } from '../werkzeuge/privat-waechter.mjs';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, schlecht = 0;
function pruefe(name, bedingung, info = '') {
  if (bedingung) { ok++; console.log('  ok  ' + name); } else { schlecht++; console.log('FEHLER ' + name + (info ? ' -> ' + info : '')); }
}
const arten = (t) => zeilePruefen(t).map((f) => f.art).join(',');
const E = '€', AT = '@', BS = String.fromCharCode(92);
const EIGENE = readFileSync(path.join(WURZEL, 'CNAME'), 'utf8').trim();

// 1. Muster: echte Formen werden gefunden
const treffer = {
  preis: ['Premium kostet 4,99 ' + E, 'nur ' + E + ' 5 im Monat', '12 EUR', '3 Euro', '1.299,00' + E, '9 &euro;',  // privat-waechter: ok preis
    'EUR ' + '49', '49,- ' + 'Euro', '49 &#' + '8364;', '&#' + '8364; 49', '5 ' + BS + 'u20ac'],
  mail: ['schreib an max.muster' + AT + 'gmail.com', 'flo' + AT + EIGENE, 'name [' + 'at] gmx.de', 'name(' + 'at)gmx.de',
    'max' + AT + 'x.com', 'max' + AT + 't.de'],
  telefon: ['+49 ' + '151 23456789', '0049 214 ' + '1234567', '0214 ' + '123456', '0151' + '23456789', '030/' + '1234567',
    '(0151) ' + '23456789', '+43 ' + '664 1234567', '+41 ' + '44 123 45 67', '+1 ' + '212 555 0123', '0043 ' + '664 1234567'],
  iban: ['DE89 3704 ' + '0044 0532 0130 00', 'DE8937040044' + '0532013000'],  // privat-waechter: ok telefon
  adresse: ['Musterstraße 12', 'Am Hang' + 'weg 3a', 'Lindenallee ' + '7', 'Berliner Stra' + 'ße 12', 'Lange St' + 'r. 3',  // privat-waechter: ok adresse
    'Am Mar' + 'kt 3', 'HAUPTSTR' + 'ASSE 5', '12345 ' + 'Musterstadt', 'in 01067 ' + 'Dresden, Deutschland'],
};
for (const [art, liste] of Object.entries(treffer)) {
  for (const t of liste) pruefe(`${art} gefunden: ${kuerzen(t)}`, arten(t).split(',').includes(art), arten(t));
}

// 2. Keine Fehlalarme bei Platzhaltern, eigener Rollen-Adresse und Schachcode
const sauber = [
  'kontakt' + AT + EIGENE, 'support' + AT + EIGENE, 'abo-a' + AT + 'example.invalid', 'a' + AT + 'x.de', 'jemand' + AT + 'test.de',
  '41898+bot' + AT + 'users.noreply.github.com',
  "a('es-tausch', 'taktik', 2, '6k1/4p1pp/3q4/8/p2R4/8/5PPP/2B3K1 w - - 0 1', 1, { gewinn: 4 })",
  'const MIN_GEWINN = 0.25;', 'npm install --no-save playwright@1.64.1', '@electric-sql/pglite@0.5.11',
  'Datum 2026-12-06, Lauf 45902729941', 'seed (0..2^32-1), tempo 1..10.800 und 0..600',
  'DE00 1234 5678 9012 3456 78', 'ABCD1234EFGH5678IJKL', 'Schachweg', 'die Bahnstrecke 12', 'width: 50%; gap: 12px',
  'Preis in Kronen: 500 Kronen', 'Spring 2',
  // W6: Schach-Woerter dieses Repos sind keine Strassen; W4: nur feste Platzhalter-Domains
  'Zugweg 2', 'nur u20ac 5 ohne Backslash', 'Rueckweg 1', 'Rückweg 2', 'Speicherplatz 5', 'Am Zug 3', 'der Lösungsweg 2', 'abo-a' + AT + 'example.com',
  'x' + AT + 'beispiel.example', 'y' + AT + 'host.test', 'z' + AT + 'a.de', 'Version 1.2 +3 Tests', 'Zug 12345 Partien',
  '10000 Partien gespielt', 'Elo 1500 Spieler', 'gegen +5 Bauern', '(0) 1-0',
  // aus dem Bestand dieses Repos (keine Daten): Rangliste, Grafik-Zahlen, Stockfish, Test-Adressen
  'Gruppe Platz 1', 'Welt Platz 1', 'Ab Platz 21', 'Auf dem Handy 66', 'Am Tag 66', '20000 Knoten', '23514 Pruefung',
  'M 0.004000000000005 1', 'a+100663296|0', 'b+65535)/65536', 'u1' + AT + 'b.de', 'c' + AT + 'd.de',
];
for (const t of sauber) pruefe(`kein Fund: ${t.slice(0, 50)}`, arten(t) === '', arten(t));
pruefe('Vermerk mit Art laesst nur diese Art durch', arten('4,99 ' + E + ' // ' + VERMERK + ' preis') === '');
pruefe('W9: Vermerk mit anderer Art laesst den Preis nicht durch', arten('4,99 ' + E + ' // ' + VERMERK + ' mail') === 'preis');
pruefe('W9: Vermerk ohne Art laesst nichts mehr durch', arten('4,99 ' + E + ' // ' + VERMERK) === 'preis');
pruefe('W9: Vermerk mit zwei Arten', arten('4,99 ' + E + ' max' + AT + 'gmail.com // ' + VERMERK + ' preis,mail') === '');
pruefe('persoenliche Adresse unter eigener Domain bleibt ein Fund', arten('max' + AT + EIGENE) === 'mail');

// 3. Diff lesen: nur hinzugefuegte Zeilen, mit richtiger Nummer; geloeschte Dateien zaehlen nicht
const diff = [
  'diff --git a/js/a.js b/js/a.js', '--- a/js/a.js', '+++ b/js/a.js', '@@ -3,0 +4,2 @@', '+eins', '+zwei',
  '@@ -10 +12 @@', '-alt 4,99 ' + E, '+neu',
  'diff --git a/weg.js b/weg.js', '--- a/weg.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-4,99 ' + E,
  'diff --git a/Ordner mit Leer/b.md b/Ordner mit Leer/b.md', '--- /dev/null', '+++ b/Ordner mit Leer/b.md', '@@ -0,0 +1 @@', '+3 Euro',  // privat-waechter: ok preis
].join('\n');
const z = hinzugefuegt(diff);
pruefe('Diff: vier neue Zeilen', z.length === 4, JSON.stringify(z));
pruefe('Diff: Zeilennummern 4, 5, 12', z[0].nr === 4 && z[1].nr === 5 && z[2].nr === 12, JSON.stringify(z));
pruefe('Diff: Pfad mit Leerzeichen', z[3].pfad === 'Ordner mit Leer/b.md' && z[3].nr === 1, JSON.stringify(z[3]));
pruefe('Diff: geloeschte Zeile mit Preis ist kein Fund', pruefen(z, []).length === 1);
// W1: eine neue Zeile, die selbst mit "++" beginnt, steht im Diff als "+++ ..." und ist Inhalt, kein Dateikopf
const diff2 = [
  'diff --git a/js/c.js b/js/c.js', '--- a/js/c.js', '+++ b/js/c.js', '@@ -1,0 +2,3 @@', '+eins', '+++ max' + AT + 'gmail.com',
  '+--- 4,99 ' + E, '@@ -9,2 +11,0 @@', '-+++ b/alt', '-weg', '\\ No newline at end of file',
  'diff --git a/js/d.js b/js/d.js', '--- a/js/d.js', '+++ b/js/d.js', '@@ -1 +1 @@', '-a', '+b',
].join('\n');
const z2 = hinzugefuegt(diff2);
pruefe('W1: "+++" im Hunk ist eine neue Zeile', z2.length === 4 && z2[1].pfad === 'js/c.js' && z2[1].nr === 3, JSON.stringify(z2));
pruefe('W1: die Zeile wird geprueft', pruefen(z2, []).map((f) => f.art).join(',') === 'mail,preis', JSON.stringify(pruefen(z2, [])));
pruefe('W1: naechste Datei richtig', (z2[3] || {}).pfad === 'js/d.js' && (z2[3] || {}).nr === 1, JSON.stringify(z2[3]));
pruefe('W1: Kopf ausserhalb von diff --git wird nie zum Pfad', hinzugefuegt('+++ b/x\n@@ -0,0 +1 @@\n+4,99 ' + E).length === 0);

// 4. Ausnahmeliste: Pfad-Muster, Arten, Kommentare
const aus = ausnahmenLesen('# Kommentar\nimpressum*.html mail,adresse\nvendor/** mail\n\n');
pruefe('Ausnahme: impressum-en.html mail', ausgenommen(aus, 'impressum-en.html', 'mail'));
pruefe('Ausnahme gilt nur fuer genannte Art', !ausgenommen(aus, 'impressum.html', 'preis'));
pruefe('Ausnahme: * geht nicht ueber Ordner', !ausgenommen(aus, 'alt/impressum.html', 'mail'));
pruefe('Ausnahme: ** geht ueber Ordner', ausgenommen(aus, 'vendor/chess/LICENSE', 'mail'));
pruefe('Punkt im Muster ist kein Platzhalter', !ausgenommen(aus, 'impressumXhtml', 'mail'));
const echteListe0 = ausnahmenLesen(readFileSync(path.join(WURZEL, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), 'utf8'));
pruefe('W9: die eigene Testdatei ist nicht ganz ausgenommen', ['preis', 'mail', 'telefon', 'iban', 'adresse']
  .every((a) => !ausgenommen(echteListe0, 'tests/privat-waechter.test.mjs', a)));
const echteListe = ausnahmenLesen(readFileSync(path.join(WURZEL, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), 'utf8'));
pruefe('echte Ausnahmeliste laesst Preise nirgends durch', !['impressum.html', 'datenschutz.html', 'konto-loeschen.html', 'vendor/x.js']
  .some((p) => ausgenommen(echteListe, p, 'preis')));
pruefe('Ausnahmeliste enthaelt selbst keine Daten', pruefen(readFileSync(path.join(WURZEL, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), 'utf8')
  .split('\n').map((text, i) => ({ pfad: 'x', nr: i + 1, text })), []).length === 0);

// N1: lange Zeilen (Base64-Blob, Minified-Code) duerfen den CI-Job nicht in den Timeout treiben: je Probe 300.000 Zeichen
for (const [name, t] of Object.entries({
  buchstaben: 'a'.repeat(300000), base64: 'QUJD+/9x'.repeat(37500), ziffern: '1'.repeat(300000), punkte: 'a.'.repeat(150000),
  domainkette: 'x' + AT + 'ab.'.repeat(100000), at_kette: 'x [' + 'at] ' + 'ab.'.repeat(100000), gross: 'A'.repeat(300000),
})) {
  const s = performance.now(); zeilePruefen(t); const d = performance.now() - s;
  pruefe(`N1: lange Zeile ${name} in unter 1,5 s (${Math.round(d)} ms)`, d < 1500);
}
pruefe('N1: Mail am Ende einer langen Zeile wird weiter gefunden', arten('x'.repeat(5000) + ' max' + AT + 'gmail.com') === 'mail');
pruefe('N1: Preis nach langer Zahl wird weiter gefunden', arten('1'.repeat(5000) + ' 4,99 ' + E) === 'preis');
pruefe('kopfPfad: abschliessender Tab faellt weg', hinzugefuegt(['diff --git a/a b.md b/a b.md', '--- /dev/null', '+++ b/a b.md\t',
  '@@ -0,0 +1 @@', '+x'].join('\n'))[0]?.pfad === 'a b.md');

// 5. Kuerzen: der Treffer steht nie voll im Protokoll
pruefe('kuerzen zeigt nur den Anfang', kuerzen('max.muster' + AT + 'gmail.com') === 'ma********');

// 6. Ganz echt: Wegwerf-Repo mit Skript, ein guter und ein boeser Commit
const ORDNER = mkdtempSync(path.join(os.tmpdir(), 'privat-waechter-'));
const git = (...a) => spawnSync('git', a, { cwd: ORDNER, encoding: 'utf8' });
mkdirSync(path.join(ORDNER, 'werkzeuge'));
for (const d of ['werkzeuge/privat-waechter.mjs', 'werkzeuge/privat-waechter-ausnahmen.txt', 'CNAME']) copyFileSync(path.join(WURZEL, d), path.join(ORDNER, d));
git('init', '-q'); git('config', 'user.email', 'probe' + AT + 'example.invalid'); git('config', 'user.name', 'Probe');
git('add', '.'); git('commit', '-qm', 'basis');
const lauf = (...a) => spawnSync(process.execPath, [path.join(ORDNER, 'werkzeuge', 'privat-waechter.mjs'), ...a], { cwd: ORDNER, encoding: 'utf8' });
writeFileSync(path.join(ORDNER, 'gut.js'), "export const x = 'Zug 12';\n"); git('add', '.'); git('commit', '-qm', 'gut');
let r = lauf();
pruefe('guter Commit: Ausgang 0', r.status === 0, r.stdout + r.stderr);
const boese = 'max.muster' + AT + 'gmail.com';
writeFileSync(path.join(ORDNER, 'boese.js'), `export const p = '4,99 ${E}';\nexport const m = '${boese}';\n`); git('add', '.'); git('commit', '-qm', 'boese');
r = lauf();
pruefe('boeser Commit: Ausgang 1', r.status === 1, r.stdout + r.stderr);
pruefe('boeser Commit: zwei Fehlerzeilen mit Datei und Zeile', /file=boese\.js,line=1::.*preis/.test(r.stdout) && /file=boese\.js,line=2::.*mail/.test(r.stdout), r.stdout);
pruefe('boeser Commit: Mail steht nicht im Protokoll', !r.stdout.includes(boese) && !r.stdout.includes('gmail'), r.stdout);
r = lauf('--basis', 'HEAD~2');
pruefe('--basis ueber zwei Commits: Ausgang 1', r.status === 1, r.stdout);
// W1: ein Pfad, der selbst ein Muster trifft, steht nie roh im Protokoll; Sonderzeichen brechen keinen Workflow-Befehl auf
const strasse = 'Berliner Stra' + 'ße 12';
writeFileSync(path.join(ORDNER, strasse + '.md'), '4,99 ' + E + '\n'); writeFileSync(path.join(ORDNER, 'a,b%c.md'), '5 Euro\n');  // privat-waechter: ok preis
git('add', '.'); git('commit', '-qm', 'pfade');
r = lauf();
pruefe('W1: Pfad mit Adresse nicht im Protokoll', r.status === 1 && !r.stdout.includes(strasse) && !r.stdout.includes('Berliner'), r.stdout);
pruefe('W1: Komma und Prozent im Pfad maskiert', r.stdout.includes('file=a%2Cb%25c.md,line=1::'), r.stdout);
// W10: Bilder, PDF und Archive im PR sind ein Hinweis zum Nachsehen, nicht rot
writeFileSync(path.join(ORDNER, 'bild.png'), Buffer.from([137, 80, 78, 71, 0, 0, 1, 2]));
writeFileSync(path.join(ORDNER, 'brief.pdf'), '%PDF-1.4 x\n'); writeFileSync(path.join(ORDNER, 'paket.zip'), Buffer.from([80, 75, 3, 4, 0]));
git('add', '.'); git('commit', '-qm', 'binaer');
r = lauf();
pruefe('W10: nur Binaeres: Ausgang 0', r.status === 0, r.stdout + r.stderr);
pruefe('W10: je ein Hinweis', ['bild.png', 'brief.pdf', 'paket.zip'].every((d) => r.stdout.includes('::warning file=' + d + '::')), r.stdout);
r = lauf('--basis', 'gibt-es-nicht');
pruefe('unbekannter Stand: Ausgang 2 (im Zweifel rot)', r.status === 2, r.stdout + r.stderr);
r = lauf('--basis');
pruefe('--basis ohne Wert: Ausgang 2', r.status === 2, r.stdout + r.stderr);

// 7. W7: jeder Commit einzeln. Ein Wert, der in Commit 1 dazukommt und in Commit 2 wieder geht, liegt trotzdem im Verlauf.
writeFileSync(path.join(ORDNER, 'kurz.js'), `export const m = '${boese}';\n`); git('add', '.'); git('commit', '-qm', 'rein');
const reinSha = git('rev-parse', 'HEAD').stdout.trim();
writeFileSync(path.join(ORDNER, 'kurz.js'), "export const m = '';\n"); git('add', '.'); git('commit', '-qm', 'raus');
r = lauf('--basis', 'HEAD~2');
pruefe('W7: Endstand allein sieht rein/raus nicht (die Luecke)', r.status === 0, r.stdout + r.stderr);
r = lauf('--commits', 'HEAD~2..HEAD');
pruefe('W7: --commits findet den Wert im ersten Commit: Ausgang 1', r.status === 1, r.stdout + r.stderr);
pruefe('W7: Meldung nennt den Commit', r.stdout.includes(reinSha.slice(0, 7)), r.stdout);
pruefe('W7: Wert steht nicht im Protokoll', !r.stdout.includes(boese) && !r.stdout.includes('gmail'), r.stdout);
r = lauf('--commits', 'HEAD..HEAD');
pruefe('W7: leerer Bereich: Ausgang 0', r.status === 0, r.stdout + r.stderr);
r = lauf('--commits');
pruefe('W7: --commits ohne Wert: Ausgang 2', r.status === 2, r.stdout + r.stderr);
r = lauf('--commits', 'gibt-es-nicht..HEAD');
pruefe('W7: --commits mit unbekanntem Stand: Ausgang 2', r.status === 2, r.stdout + r.stderr);
// Altlast: genau ein bekannter Commit wird uebersprungen, mit Begruendung in der Liste
const listeOrig = readFileSync(path.join(ORDNER, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), 'utf8');
writeFileSync(path.join(ORDNER, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), listeOrig + `commit ${reinSha}  # Probe-Altlast\n`);
r = lauf('--commits', 'HEAD~2..HEAD');
pruefe('W7: Altlast-Commit wird uebersprungen: Ausgang 0', r.status === 0, r.stdout + r.stderr);
pruefe('W7: Altlast-Zeile ist kein Pfad-Muster', ausnahmenLesen(`commit ${reinSha}\n`).length === 0);
writeFileSync(path.join(ORDNER, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), listeOrig);
// N1 (Kaltpruefung 49): ein Merge zeigt, was er selbst hinzufuegt (remerge). Saubere Merges bleiben leer, sonst kaemen
// alle Zeilen des anderen Elternteils ein zweites Mal (auch Altlast von ausserhalb des Bereichs).
const zweigHaupt = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
git('checkout', '-qb', 'seite-alt'); writeFileSync(path.join(ORDNER, 'altwert.js'), `export const a = '${boese}';\n`);
git('add', '.'); git('commit', '-qm', 'alter Wert');
const altSha = git('rev-parse', 'HEAD').stdout.trim();
git('checkout', '-q', zweigHaupt); writeFileSync(path.join(ORDNER, 'neben.js'), "export const n = 'Zug 3';\n");
git('add', '.'); git('commit', '-qm', 'neben');
r = git('merge', '-q', '--no-edit', 'seite-alt');
pruefe('N1: sauberer Merge gelingt (Testaufbau)', r.status === 0, r.stdout + r.stderr);
r = lauf('--commits', `${altSha}..HEAD`);
pruefe('N1: sauberer Merge bringt den Wert von ausserhalb nicht noch einmal: Ausgang 0', r.status === 0, r.stdout + r.stderr);
const vorKonflikt = git('rev-parse', 'HEAD').stdout.trim();
git('checkout', '-qb', 'seite-konflikt'); writeFileSync(path.join(ORDNER, 'konflikt.txt'), 'seite\n');
git('add', '.'); git('commit', '-qm', 'seite');
git('checkout', '-q', zweigHaupt); writeFileSync(path.join(ORDNER, 'konflikt.txt'), 'haupt\n');
git('add', '.'); git('commit', '-qm', 'haupt');
r = git('merge', '-q', '--no-edit', 'seite-konflikt');
pruefe('N1: Merge hat einen Konflikt (Testaufbau)', r.status !== 0, r.stdout + r.stderr);
writeFileSync(path.join(ORDNER, 'konflikt.txt'), `${boese}\n`); git('add', '.'); git('commit', '-q', '--no-edit');
const mergeSha = git('rev-parse', 'HEAD').stdout.trim();
writeFileSync(path.join(ORDNER, 'konflikt.txt'), 'fertig\n'); git('add', '.'); git('commit', '-qm', 'aufgeraeumt');
r = lauf('--commits', `${vorKonflikt}..HEAD`);
pruefe('N1: Wert nur in der Konfliktloesung, danach entfernt: Ausgang 1', r.status === 1, r.stdout + r.stderr);
pruefe('N1: Meldung nennt den Merge-Commit', r.stdout.includes(mergeSha.slice(0, 10)), r.stdout);
pruefe('N1: Wert steht nicht im Protokoll', !r.stdout.includes(boese), r.stdout);
// N3: direkte Pushes nach claude/integration prueft ein eigener CI-Job, jeden Commit seit main einzeln
r = lauf('--commits', '0'.repeat(40) + '..HEAD');
pruefe('N3: unbekannter Bereichsanfang: Ausgang 2 (im Zweifel rot)', r.status === 2, r.stdout + r.stderr);
const tests = readFileSync(path.join(WURZEL, '.github', 'workflows', 'tests.yml'), 'utf8');
const pushJob = (tests.split(/\n  privat-waechter-push:\n/)[1] || '').split(/\n  [a-z][\w-]*:\n/)[0];
pruefe('N3: CI-Job privat-waechter-push fuer direkte Pushes nach claude/integration', pushJob.includes("github.event_name == 'push'")
  && pushJob.includes('refs/heads/claude/integration') && pushJob.includes('--commits origin/main..HEAD')
  && pushJob.includes('fetch-depth: 0'), pushJob.slice(0, 300));

// 8. Push-Haken (W7, N2, N4). Er liegt im gemeinsamen git-Ordner des Klons (gilt fuer jede Arbeitskopie, auch auf altem
// Stand) und holt Waechter und Ausnahmeliste aus origin/main. Nackte Gegenstellen, Einrichtung ueber einrichten.sh.
const GIT_HAKEN = path.join(WURZEL, 'werkzeuge', 'git-haken');
const SH = process.platform === 'win32'
  ? path.resolve(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim(), '..', '..', '..', 'usr', 'bin', 'sh.exe') : 'sh';
const umg = { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH };
const gitIn = (ort) => (...a) => spawnSync('git', a, { cwd: ort, encoding: 'utf8', env: umg });
const einrichten = (ort) => spawnSync(SH, [path.join(GIT_HAKEN, 'einrichten.sh')], { cwd: ort, encoding: 'utf8', env: umg });
const FERN = mkdtempSync(path.join(os.tmpdir(), 'privat-waechter-fern-'));
const ZWEIT = mkdtempSync(path.join(os.tmpdir(), 'privat-waechter-zweit-'));
spawnSync('git', ['init', '-q', '--bare', FERN]); spawnSync('git', ['init', '-q', '--bare', ZWEIT]);
const KLON = mkdtempSync(path.join(os.tmpdir(), 'privat-waechter-klon-'));
const k = gitIn(KLON);
k('init', '-q'); k('config', 'user.email', 'probe' + AT + 'example.invalid'); k('config', 'user.name', 'Probe');
k('remote', 'add', 'origin', FERN); k('remote', 'add', 'zweit', ZWEIT);
writeFileSync(path.join(KLON, 'README.md'), 'Schach\n'); k('add', '.'); k('commit', '-qm', 'leer');
const leerSha = k('rev-parse', 'HEAD').stdout.trim();
r = k('push', '-q', 'origin', 'HEAD:refs/heads/main');
pruefe('Haken: Testaufbau, main ohne Waechter liegt auf der Gegenstelle', r.status === 0, r.stdout + r.stderr);
k('config', 'core.hooksPath', 'werkzeuge/git-haken');            // der alte, relative Weg (N2)
r = einrichten(KLON);
pruefe('N2: einrichten.sh laeuft durch', r.status === 0, r.stdout + r.stderr);
pruefe('N2: einrichten.sh entfernt den relativen core.hooksPath', k('config', '--get', 'core.hooksPath').status === 1);
pruefe('N2: Haken liegt im gemeinsamen git-Ordner', existsSync(path.join(KLON, '.git', 'hooks', 'pre-push')));
r = einrichten(KLON);
pruefe('N2: einrichten.sh ein zweites Mal: Ausgang 0', r.status === 0, r.stdout + r.stderr);
writeFileSync(path.join(KLON, 'gut.js'), "export const x = 'Zug 12';\n"); k('add', '.'); k('commit', '-qm', 'gut');
r = k('push', '-q', 'origin', 'HEAD:refs/heads/main');
pruefe('N2: origin/main ohne Waechter: Push abgebrochen', r.status !== 0 && /Push abgebrochen/.test(r.stderr) && /origin\/main/.test(r.stderr),
  r.stdout + r.stderr);
// Waechter auf main bringen (Pflege am Haken vorbei, wie beim ersten Live-Gang)
mkdirSync(path.join(KLON, 'werkzeuge'));
for (const d of ['werkzeuge/privat-waechter.mjs', 'werkzeuge/privat-waechter-ausnahmen.txt', 'CNAME']) copyFileSync(path.join(WURZEL, d), path.join(KLON, d));
k('add', '.'); k('commit', '-qm', 'waechter');
r = k('push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/main');
pruefe('Haken: Testaufbau, Waechter liegt auf origin/main', r.status === 0, r.stdout + r.stderr);
r = k('push', '-q', 'origin', 'HEAD:refs/heads/haupt');
pruefe('Haken: sauberer neuer Zweig wird gepusht', r.status === 0, r.stdout + r.stderr);
writeFileSync(path.join(KLON, 'gut2.js'), "export const y = 'Zug 13';\n"); k('add', '.'); k('commit', '-qm', 'gut2');
r = k('push', '-q', 'origin', 'HEAD:refs/heads/haupt');
pruefe('Haken: sauberer Folge-Commit wird gepusht', r.status === 0, r.stdout + r.stderr);
writeFileSync(path.join(KLON, 'kurz.js'), `export const m = '${boese}';\n`); k('add', '.'); k('commit', '-qm', 'rein');
writeFileSync(path.join(KLON, 'kurz.js'), "export const m = '';\n"); k('add', '.'); k('commit', '-qm', 'raus');
r = k('push', '-q', 'origin', 'HEAD:refs/heads/neu');
pruefe('Haken: neuer Zweig mit rein/raus wird abgebrochen', r.status !== 0 && /Push abgebrochen/.test(r.stderr), r.stdout + r.stderr);
pruefe('Haken: Zweig fehlt danach auf der Gegenstelle', spawnSync('git', ['--git-dir', FERN, 'rev-parse', '--verify', '-q', 'refs/heads/neu']).status !== 0);
pruefe('Haken: Wert steht nicht in der Ausgabe', !(r.stdout + r.stderr).includes(boese));
r = k('push', '-q', 'origin', 'HEAD:refs/heads/haupt');
pruefe('Haken: bestehender Zweig mit rein/raus wird abgebrochen', r.status !== 0 && /Push abgebrochen/.test(r.stderr), r.stdout + r.stderr);
// N4: was nur auf einer ANDEREN Gegenstelle liegt, gilt fuer origin nicht als geprueft
r = k('push', '-q', '--no-verify', 'zweit', 'HEAD:refs/heads/x');
pruefe('N4: Testaufbau, rein/raus liegt auf der zweiten Gegenstelle', r.status === 0, r.stdout + r.stderr);
r = k('push', '-q', 'origin', 'HEAD:refs/heads/n4');
pruefe('N4: neuer Zweig nach origin mit Commit, der nur auf zweit liegt: abgebrochen', r.status !== 0 && /Push abgebrochen/.test(r.stderr),
  r.stdout + r.stderr);
// N2: eine Arbeitskopie auf altem Stand (ohne werkzeuge/) pusht nicht mehr ungeprueft
const ALT = mkdtempSync(path.join(os.tmpdir(), 'privat-waechter-alt-'));
r = k('worktree', 'add', '-q', '--detach', ALT, leerSha);
pruefe('N2: Testaufbau, Arbeitskopie auf altem Stand', r.status === 0 && !existsSync(path.join(ALT, 'werkzeuge')), r.stdout + r.stderr);
const alt = gitIn(ALT);
writeFileSync(path.join(ALT, 'kurz.js'), `export const m = '${boese}';\n`); alt('add', '.'); alt('commit', '-qm', 'rein');
writeFileSync(path.join(ALT, 'kurz.js'), "export const m = '';\n"); alt('add', '.'); alt('commit', '-qm', 'raus');
r = alt('push', '-q', 'origin', 'HEAD:refs/heads/alt-stand');
pruefe('N2: Arbeitskopie auf altem Stand: rein/raus wird abgebrochen', r.status !== 0 && /Push abgebrochen/.test(r.stderr), r.stdout + r.stderr);
r = k('push', '-q', 'origin', ':refs/heads/haupt');
pruefe('Haken: Zweig loeschen geht durch', r.status === 0, r.stdout + r.stderr);
// Ein fremder pre-push wird nie ueberschrieben
const DRITT = mkdtempSync(path.join(os.tmpdir(), 'privat-waechter-dritt-'));
spawnSync('git', ['init', '-q', DRITT]);
const fremd = '#!/bin/sh\necho fremd\n';
writeFileSync(path.join(DRITT, '.git', 'hooks', 'pre-push'), fremd);
r = einrichten(DRITT);
pruefe('N2: fremder pre-push: einrichten.sh bricht ab und laesst ihn stehen', r.status !== 0
  && readFileSync(path.join(DRITT, '.git', 'hooks', 'pre-push'), 'utf8') === fremd, r.stdout + r.stderr);

// 9. Impressum-Zeile in tests/daten.test.mjs (Anbieter-Anschrift ist Pflichtangabe) traegt den Vermerk
const anbieter = readFileSync(path.join(WURZEL, 'tests', 'daten.test.mjs'), 'utf8').split('\n').find((z) => z.includes('const ANBIETER ='));
pruefe('Anbieter-Zeile in daten.test.mjs ist mit Vermerk sauber', !!anbieter && zeilePruefen(anbieter).length === 0, anbieter && arten(anbieter));

console.log(`\nPrivat-Waechter: ${ok} ok, ${schlecht} Fehler`);
process.exitCode = schlecht ? 1 : 0;
