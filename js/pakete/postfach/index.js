// Paket "postfach" (T-029): die Eingaenge zum Postfach. Seite: js/ui/postfach.js, Server und Stand: js/postfach.js.
// Ohne Anmeldung oder ohne postfach-schema.sql (404) bleibt beides unsichtbar.
//
// Wo das Postfach oeffnet, steht NUR in EINGAENGE (Flo entscheidet den Ort noch): eine Zeile streichen genuegt.
//   heim:kopf   Umschlag im Kopf der Startseite mit der Zahl neuer Briefe
//   ich:kopf    Zeile unter der Profilkarte im Reiter Ich
import { anbieten } from '../../orte.js';
import { registriereIcon, icon } from '../../ui/icons.js';
import { ladePaketCss, beimStart } from '../../paket-css.js';
import { postfachStand, ladePostfach } from '../../postfach.js';
import { sitzung, userId } from '../../konto.js';
import { t } from '../../sprache.js';
import './texte.js';

export const PAKET = 'postfach';
const T = (k, w) => t('p-postfach.' + k, w);
registriereIcon('umschlag', '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4 7.5l8 6 8-6"/>');

export const neuText = (n) => T(n === 1 ? 'neu.eins' : 'neu.mehr', { n });
const zahlText = (n) => (n > 9 ? '9+' : String(n));

function umschlag() {
  const b = document.createElement('button');
  b.className = 'icon-knopf kopf-knopf dr pf-eingang';
  b.innerHTML = `${icon('umschlag')}<span class="pf-zahl" aria-hidden="true"></span>`;
  return [b, (n) => b.setAttribute('aria-label', n ? T('eingangNeu', { neu: neuText(n) }) : T('titel'))];
}
function zeile() {
  const b = document.createElement('button');
  b.className = 'pf-zeile dr';
  b.innerHTML = `${icon('umschlag')}<span class="pf-zeile-text"><b></b><small></small></span><span class="pf-zahl" aria-hidden="true"></span>${icon('vor')}`;
  return [b, (n) => {
    b.querySelector('b').textContent = T('titel');
    b.querySelector('small').textContent = n ? neuText(n) : T('zeileRuhig');
  }];
}

const EINGAENGE = [['heim:kopf', umschlag, 10], ['ich:kopf', zeile, 14]];

const kontoId = () => { try { return userId(sitzung()) || ''; } catch (e) { return ''; } };
// hoechstens eine Anfrage je Minute: die Eingaenge werden bei jedem Seitenwechsel neu gebaut
let zuletzt = 0;
let zuletztFuer = '';
function frischeAuf(konto) {
  if (Date.now() - zuletzt < 60000 && konto === zuletztFuer) return;
  ladePostfach().then((e) => {
    if (e !== 'ok' && e !== 'fehlt') return;   // nach einem Fehler fragt der naechste Seitenwechsel neu
    zuletzt = Date.now();
    zuletztFuer = konto;
  }).catch(() => {});
}
function eingang(bau, app) {
  const [el, male] = bau();
  el.type = 'button';
  const zeige = () => {
    const stand = postfachStand();
    el.hidden = !stand;
    if (!stand) return;
    male(stand.neu);
    const z = el.querySelector('.pf-zahl');
    z.textContent = stand.neu ? zahlText(stand.neu) : '';
    z.hidden = !stand.neu;
  };
  zeige();
  el.addEventListener('click', () => app.gehe('postfach'));
  const beiStand = () => { if (el.isConnected) zeige(); else window.removeEventListener('schach:postfach', beiStand); };
  window.addEventListener('schach:postfach', beiStand);
  return el;
}

for (const [ort, bau, reihenfolge] of EINGAENGE) {
  anbieten(ort, ({ app }) => {
    const konto = kontoId();
    if (!konto) return null;
    frischeAuf(konto);
    return eingang(bau, app);
  }, { reihenfolge, paket: PAKET });
}

await beimStart(ladePaketCss(PAKET, { screens: ['postfach'] }));
