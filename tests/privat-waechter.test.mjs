// Privat-Waechter (werkzeuge/privat-waechter.mjs): faengt Preise, Mails, Telefon, IBAN und Adressen in NEUEN Zeilen,
// laesst Platzhalter und Schachcode in Ruhe, zeigt Funde nur gekuerzt und wird im Zweifel rot.
// Beispielwerte sind aus Teilen zusammengesetzt, damit diese Datei selbst sauber bleibt. Laeuft im CI-Job privat-waechter.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
const E = '€', AT = '@';
const EIGENE = readFileSync(path.join(WURZEL, 'CNAME'), 'utf8').trim();

// 1. Muster: echte Formen werden gefunden
const treffer = {
  preis: ['Premium kostet 4,99 ' + E, 'nur ' + E + ' 5 im Monat', '12 EUR', '3 Euro', '1.299,00' + E, '9 &euro;'],
  mail: ['schreib an max.muster' + AT + 'gmail.com', 'flo' + AT + EIGENE],
  telefon: ['+49 ' + '151 23456789', '0049 214 ' + '1234567', '0214 ' + '123456', '0151' + '23456789', '030/' + '1234567'],
  iban: ['DE89 3704 ' + '0044 0532 0130 00', 'DE8937040044' + '0532013000'],
  adresse: ['Musterstraße 12', 'Am Hang' + 'weg 3a', 'Lindenallee ' + '7'],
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
];
for (const t of sauber) pruefe(`kein Fund: ${t.slice(0, 50)}`, arten(t) === '', arten(t));
pruefe('Vermerk laesst eine Zeile durch', arten('4,99 ' + E + ' // ' + VERMERK) === '');
pruefe('persoenliche Adresse unter eigener Domain bleibt ein Fund', arten('max' + AT + EIGENE) === 'mail');

// 3. Diff lesen: nur hinzugefuegte Zeilen, mit richtiger Nummer; geloeschte Dateien zaehlen nicht
const diff = [
  'diff --git a/js/a.js b/js/a.js', '--- a/js/a.js', '+++ b/js/a.js', '@@ -3,0 +4,2 @@', '+eins', '+zwei',
  '@@ -10 +12 @@', '-alt 4,99 ' + E, '+neu',
  'diff --git a/weg.js b/weg.js', '--- a/weg.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-4,99 ' + E,
  'diff --git a/Ordner mit Leer/b.md b/Ordner mit Leer/b.md', '--- /dev/null', '+++ b/Ordner mit Leer/b.md', '@@ -0,0 +1 @@', '+3 Euro',
].join('\n');
const z = hinzugefuegt(diff);
pruefe('Diff: vier neue Zeilen', z.length === 4, JSON.stringify(z));
pruefe('Diff: Zeilennummern 4, 5, 12', z[0].nr === 4 && z[1].nr === 5 && z[2].nr === 12, JSON.stringify(z));
pruefe('Diff: Pfad mit Leerzeichen', z[3].pfad === 'Ordner mit Leer/b.md' && z[3].nr === 1, JSON.stringify(z[3]));
pruefe('Diff: geloeschte Zeile mit Preis ist kein Fund', pruefen(z, []).length === 1);

// 4. Ausnahmeliste: Pfad-Muster, Arten, Kommentare
const aus = ausnahmenLesen('# Kommentar\nimpressum*.html mail,adresse\nvendor/** mail\n\n');
pruefe('Ausnahme: impressum-en.html mail', ausgenommen(aus, 'impressum-en.html', 'mail'));
pruefe('Ausnahme gilt nur fuer genannte Art', !ausgenommen(aus, 'impressum.html', 'preis'));
pruefe('Ausnahme: * geht nicht ueber Ordner', !ausgenommen(aus, 'alt/impressum.html', 'mail'));
pruefe('Ausnahme: ** geht ueber Ordner', ausgenommen(aus, 'vendor/chess/LICENSE', 'mail'));
pruefe('Punkt im Muster ist kein Platzhalter', !ausgenommen(aus, 'impressumXhtml', 'mail'));
const echteListe = ausnahmenLesen(readFileSync(path.join(WURZEL, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), 'utf8'));
pruefe('echte Ausnahmeliste laesst Preise nirgends durch', !['impressum.html', 'datenschutz.html', 'konto-loeschen.html', 'vendor/x.js']
  .some((p) => ausgenommen(echteListe, p, 'preis')));
pruefe('Ausnahmeliste enthaelt selbst keine Daten', pruefen(readFileSync(path.join(WURZEL, 'werkzeuge', 'privat-waechter-ausnahmen.txt'), 'utf8')
  .split('\n').map((text, i) => ({ pfad: 'x', nr: i + 1, text })), []).length === 0);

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
r = lauf('--basis', 'gibt-es-nicht');
pruefe('unbekannter Stand: Ausgang 2 (im Zweifel rot)', r.status === 2, r.stdout + r.stderr);
r = lauf('--basis');
pruefe('--basis ohne Wert: Ausgang 2', r.status === 2, r.stdout + r.stderr);

console.log(`\nPrivat-Waechter: ${ok} ok, ${schlecht} Fehler`);
process.exitCode = schlecht ? 1 : 0;
