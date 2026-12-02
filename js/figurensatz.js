// Figurensatz der eigenen Ansicht (Einstellung figuren). "cburnett" fuer alle; "blaupause" (Flos Erfinder-Profil) nur,
// solange das angemeldete Konto das Sonderstueck besitzt (js/sonderstuecke.js), sonst still der Standard.
// Flo, 30.10.2026: online jede Seite in ihrem Skin (ohne Skin Standardfiguren), mit Schalter "Effekte vom Gegner zeigen"
// (seit R26 21.11.2026: js/gegner-effekte.js, den Besitz belegt der Server). Gegen Bots alle Figuren im eigenen Satz.
// Seit R32 (28.11.2026) entscheidet js/ausruestung.js, was frei ist (auch Shop-Saetze mit Kauf-Besitz); gesperrt heisst
// angewandt der Standard, die gespeicherte Wahl bleibt stehen und die Sammlung zeigt sie mit Schloss.
//   figurenSatz(einstellungen?) -> Kennung des angewandten Satzes ('cburnett', wenn die Wahl nicht frei ist)
//   figurenPfad(einstellungen?) -> Pfad relativ zur App-Wurzel, mit Schraegstrich am Ende
//   satzPfad(id) -> Pfad eines bekannten Satzes oder null, OHNE Besitzpruefung (nur fuer vom Server belegte Saetze)
import { ladeEinstellungen } from './storage.js';
import { wahl, stueck } from './ausruestung.js';

const PFADE = Object.freeze({ cburnett: 'assets/pieces/', blaupause: 'assets/pieces/blaupause/', kuerbis: 'assets/pieces/kuerbis/',
  frost: 'assets/pieces/frost/', gold: 'assets/pieces/gold/', neon: 'assets/pieces/neon/', glas: 'assets/pieces/glas/',
  holz: 'assets/pieces/holz/', pixel: 'assets/pieces/pixel/', geo: 'assets/pieces/geo/', elfenbein: 'assets/pieces/elfenbein/',
  marmor: 'assets/pieces/marmor/', moosgeister: 'assets/pieces/moosgeister/', tiefsee: 'assets/pieces/tiefsee/',
  feuer: 'assets/pieces/feuer/', stein: 'assets/pieces/stein/', halloween: 'assets/pieces/halloween/', weihnachten: 'assets/pieces/weihnachten/',
  ostern: 'assets/pieces/ostern/', weltraum: 'assets/pieces/weltraum/', roboter: 'assets/pieces/roboter/', naschwerk: 'assets/pieces/naschwerk/',
  zombies: 'assets/pieces/zombies/', geister: 'assets/pieces/geister/', drachen: 'assets/pieces/drachen/', lavagolem: 'assets/pieces/lavagolem/',
  piraten: 'assets/pieces/piraten/', aegypten: 'assets/pieces/aegypten/', wikinger: 'assets/pieces/wikinger/', dinos: 'assets/pieces/dinos/',
  goldelfenbein: 'assets/pieces/goldelfenbein/' });

export function figurenSatz(e = ladeEinstellungen()) {
  const satz = wahl('figuren', e && e.figuren);
  return satzPfad(satz) ? satz : 'cburnett';
}
export function figurenPfad(e) { return satzPfad(figurenSatz(e)) || PFADE.cburnett; }
// bekannte Saetze unter assets/pieces/ (PFADE) und die Shop-Saetze unter assets/shop/figuren/ (js/ausruestung.js)
export function satzPfad(id) {
  if (typeof id !== 'string') return null;
  if (Object.prototype.hasOwnProperty.call(PFADE, id)) return PFADE[id];
  const s = stueck(id, 'figuren');
  return s && s.ordner ? s.ordner + '/' : null;
}
