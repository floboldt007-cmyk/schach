// Schreibt den Auszug aus assets/shop/vorrat.json in js/ausruestung.js (zwischen VORRAT ANFANG und ENDE), damit die
// Auswahl der ausruestbaren Stuecke ohne Netz sofort da ist und trotzdem nur EINE Quelle hat (R32, T-020).
//   node werkzeuge/ausruestung-vorrat.mjs            schreibt den Block
//   node werkzeuge/ausruestung-vorrat.mjs --pruefen  Ausgang 1, wenn der Block abweicht (tests/r32-ausruestung.test.mjs)
//   vorratBlock() -> string                          der Block ohne die Marken
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZIEL = path.join(WURZEL, 'js/ausruestung.js');
export const ANFANG = '// VORRAT ANFANG (werkzeuge/ausruestung-vorrat.mjs schreibt diesen Block, nicht von Hand aendern)\n';
export const ENDE = '// VORRAT ENDE';
const FELDER = ['hell', 'dunkel', 'rand', 'datei', 'ordner'];
const art = (v) => (v.art === 'effekt' ? (v.anlass === 'sieg' ? 'siegEffekt' : 'zugEffekt') : v.art);
const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export function vorratBlock() {
  const v = JSON.parse(readFileSync(path.join(WURZEL, 'assets/shop/vorrat.json'), 'utf8')).stuecke;
  const zeilen = v.map((x) => {
    const extra = FELDER.filter((k) => x[k]).map((k) => `${k}: ${q(x[k])}`).join(', ');
    return `  [${[art(x), x.id, x.name, x.name_en || x.name, x.seltenheit].map(q).join(', ')}, { ${extra} }],`;
  });
  return `const SHOP = [\n${zeilen.join('\n')}\n];\n`;
}

const istHaupt = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (istHaupt) {
  const js = readFileSync(ZIEL, 'utf8');
  const a = js.indexOf(ANFANG), e = js.indexOf(ENDE);
  if (a < 0 || e < a) { console.error('ausruestung-vorrat: Marken fehlen in js/ausruestung.js'); process.exit(2); }
  const soll = vorratBlock();
  const ist = js.slice(a + ANFANG.length, e);
  if (process.argv.includes('--pruefen')) {
    console.log(ist === soll ? 'ausruestung-vorrat: gleich' : 'ausruestung-vorrat: ABWEICHUNG');
    process.exit(ist === soll ? 0 : 1);
  }
  writeFileSync(ZIEL, js.slice(0, a + ANFANG.length) + soll + js.slice(e));
  console.log('ausruestung-vorrat: geschrieben');
}
