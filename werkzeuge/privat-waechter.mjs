// Privat-Waechter (Plan Dezember 1.2, Flos Ja am 06.12.2026): Preise, Geschaeftszahlen und Persoenliches gehoeren
// nicht in dieses oeffentliche Repo. Geprueft werden nur die Zeilen, die ein PR NEU hinzufuegt; der Bestand bleibt,
// wie er ist. Die Suchliste enthaelt bewusst keine echten Daten, nur Muster: Euro-Betraege, Mailadressen,
// Telefonnummern, IBAN (mit Pruefsumme) und Strassenadressen.
//
// Aufruf:  node werkzeuge/privat-waechter.mjs [--basis <ref>]    Unterschied <ref>..HEAD (Vorgabe HEAD^1)
//          node werkzeuge/privat-waechter.mjs --alles             alle Dateien im Repo (nur zum Nachsehen)
// Ausgang: 0 sauber, 1 Fund, 2 Fehler. Ein Fehler zaehlt wie ein Fund: im Zweifel rot.
//
// Fehlalarm? Zuerst werkzeuge/privat-waechter-ausnahmen.txt (Pfad-Muster, optional mit Art). Fuer eine einzelne
// Zeile, die absichtlich ein Beispiel zeigt, steht in derselben Zeile der Vermerk "privat-waechter: ok".
// Die Ausgabe zeigt Fundstelle und Art, den Treffer nur gekuerzt: das CI-Protokoll ist oeffentlich.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERMERK = 'privat-waechter: ok';
export const AUSNAHMEN_DATEI = path.join(WURZEL, 'werkzeuge', 'privat-waechter-ausnahmen.txt');

// Beispiel-Domains, die nie echt sind (RFC 2606/6761) oder in Tests als Platzhalter dienen: x.de, a.de, test.de
const SPIEL_DOMAIN = /(^|\.)(example|invalid|test|localhost)$|^example\.(com|org|net|de)$|^[a-z]\.[a-z]{2,}$|^test\.de$|(^|\.)noreply\.github\.com$/i;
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

export const MUSTER = [
  { art: 'preis', re: /\d+(?:[.,]\d{1,2})?\s*(?:€|&euro;|\\u20[aA][cC]|EUR\b|Euro\b)|(?:€|&euro;)\s*\d/g },
  { art: 'mail', re: /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g, echt: echteMail },
  { art: 'telefon', re: /(?:\+|\b00)49[\s/-]?(?:\(0\)[\s/-]?)?[1-9]\d{1,4}[\s/-]?\d{3,}(?:[\s-]?\d{2,})*|\b0(?:1[5-7]\d|[2-9]\d{1,3})[\s/-]\d{3,}(?:[\s-]?\d{2,})*|\b01[5-7]\d{8,9}\b/g },
  { art: 'iban', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g, echt: (m) => ibanGueltig(m[0]) },
  { art: 'adresse', re: /\b[A-ZÄÖÜ][a-zäöüß-]+(?:straße|strasse|str\.|weg|platz|allee|gasse)\s+\d{1,4}[a-z]?\b/g },
];

// Nur der Anfang bleibt sichtbar, damit ein Fund im oeffentlichen Protokoll nicht noch einmal veroeffentlicht wird
export const kuerzen = (t) => (t.length <= 3 ? '***' : t.slice(0, 2) + '*'.repeat(Math.min(8, t.length - 2)));

export function zeilePruefen(text) {
  if (text.includes(VERMERK)) return [];
  const funde = [];
  for (const { art, re, echt } of MUSTER) {
    for (const m of text.matchAll(re)) {
      if (!echt || echt(m)) funde.push({ art, treffer: m[0] });
    }
  }
  return funde;
}

// Ausnahmeliste: je Zeile "<pfad-muster>" (ganze Datei) oder "<pfad-muster> <art>[,<art>]"; * ohne /, ** mit /
export function ausnahmenLesen(text) {
  return text.split(/\r?\n/).map((z) => z.replace(/#.*/, '').trim()).filter(Boolean).map((z) => {
    const [muster, arten] = z.split(/\s+/);
    const re = new RegExp('^' + muster.split(/(\*\*|\*)/).map((t) => (t === '**' ? '.*' : t === '*' ? '[^/]*'
      : t.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
    return { re, arten: arten ? arten.split(',') : null };
  });
}

export const ausgenommen = (ausnahmen, pfad, art) => ausnahmen.some((a) => a.re.test(pfad) && (!a.arten || a.arten.includes(art)));

// Liest "git diff --unified=0" und liefert je hinzugefuegter Zeile Pfad, Zeilennummer und Text
export function hinzugefuegt(diff) {
  const zeilen = [];
  let pfad = null, nr = 0;
  for (const z of diff.split('\n')) {
    if (z.startsWith('+++ ')) { pfad = z === '+++ /dev/null' ? null : z.slice(6); continue; }
    if (z.startsWith('diff --git ')) { pfad = null; continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(z);
    if (h) { nr = Number(h[1]); continue; }
    if (pfad && z.startsWith('+')) zeilen.push({ pfad, nr: nr++, text: z.slice(1) });
  }
  return zeilen;
}

export function pruefen(zeilen, ausnahmen) {
  const funde = [];
  for (const { pfad, nr, text } of zeilen) {
    for (const f of zeilePruefen(text)) if (!ausgenommen(ausnahmen, pfad, f.art)) funde.push({ pfad, nr, ...f });
  }
  return funde;
}

function git(args) {
  const r = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: WURZEL, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' scheiterte: ' + (r.stderr || r.error || '').toString().trim());
  return r.stdout;
}

function alleZeilen() {
  const zeilen = [];
  for (const pfad of git(['ls-files']).split('\n').filter(Boolean)) {
    const roh = readFileSync(path.join(WURZEL, pfad));
    if (roh.subarray(0, 8000).includes(0)) continue;      // binaer wie bei git: ein Nullbyte am Anfang
    roh.toString('utf8').split('\n').forEach((text, i) => zeilen.push({ pfad, nr: i + 1, text }));
  }
  return zeilen;
}

function main(argv) {
  const i = argv.indexOf('--basis');
  const basis = i >= 0 ? argv[i + 1] : 'HEAD^1';
  if (i >= 0 && !basis) throw new Error('--basis braucht einen Stand');
  const ausnahmen = ausnahmenLesen(readFileSync(AUSNAHMEN_DATEI, 'utf8'));
  const zeilen = argv.includes('--alles') ? alleZeilen()
    : hinzugefuegt(git(['diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', '--text', basis, 'HEAD', '--']));
  const funde = pruefen(zeilen, ausnahmen);
  for (const f of funde) {
    console.log(`::error file=${f.pfad},line=${f.nr}::Privat-Waechter: ${f.art} (${kuerzen(f.treffer)}) gehoert nicht ins oeffentliche Repo`);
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
