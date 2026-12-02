// Spieler melden, Oberflaeche (T-012 Teil B, R34 01.12.2026). Logik und Server: js/melden.js, supabase/melden-schema.sql.
//
//   meldeKnopf({ name, partie }) -> Element   leerer Platz, der sich erst fuellt, wenn der Server das Melden kennt
//       (meldenBereit). Ohne SQL, ohne Anmeldung oder offline bleibt er leer: die App sieht aus wie vorher.
//   zeigeMeldeBlatt({ name, partie }) -> Promise<ergebnis | null>   Blatt mit Grund und freiwilligem Text; null = abgebrochen
//
// Es passiert nichts von selbst: keine Sperre, kein Umbenennen. Die Meldung sieht nur Flo im Supabase-Dashboard.
import { sheet } from './bauteile.js';
import { GRUENDE, NOTIZ_MAX, meldenBereit, meldeSpieler } from '../melden.js';
import { registriereTexte, t } from '../sprache.js';

registriereTexte('melden', {
  de: {
    knopf: 'Spieler melden', titel: '{name} melden', titelOhne: 'Spieler melden',
    frage: 'Was ist passiert?', 'grund.name': 'Beleidigender Name', 'grund.verhalten': 'Verhalten in der Partie',
    'grund.sonstiges': 'Etwas anderes', notiz: 'Was sollen wir wissen? (freiwillig)',
    hinweis: 'Wir sehen uns die Meldung an. Wir nennen dem anderen Spieler nicht, wer gemeldet hat, außer wir sind rechtlich dazu verpflichtet.',
    rechtswidrig: 'Rechtswidrigen Inhalt melden',
    senden: 'Melden', abbrechen: 'Abbrechen', ok: 'OK',
    'ergebnis.ok': 'Danke, wir schauen es uns an.', 'ergebnis.schon': 'Du hast diesen Spieler heute schon gemeldet. Danke.',
    'ergebnis.grenze': 'Heute geht keine weitere Meldung mehr. Morgen wieder.',
    'ergebnis.unbekannt': 'Diesen Spieler finden wir nicht mehr.', 'ergebnis.selbst': 'Dich selbst kannst du nicht melden.',
    'ergebnis.ungueltig': 'Bitte wähle einen Grund (Text höchstens {max} Zeichen).',
    'ergebnis.abgemeldet': 'Zum Melden bitte anmelden.', 'ergebnis.offline': 'Keine Verbindung. Bitte später noch einmal.',
    'ergebnis.fehlt': 'Melden ist gerade nicht möglich.', 'ergebnis.server': 'Das hat nicht geklappt. Bitte später noch einmal.',
  },
  en: {
    knopf: 'Report player', titel: 'Report {name}', titelOhne: 'Report player',
    frage: 'What happened?', 'grund.name': 'Offensive name', 'grund.verhalten': 'Behaviour in the game',
    'grund.sonstiges': 'Something else', notiz: 'Anything we should know? (optional)',
    hinweis: 'We will look into the report. We do not tell the other player who reported them unless we are legally required to.',
    rechtswidrig: 'Report illegal content',
    senden: 'Report', abbrechen: 'Cancel', ok: 'OK',
    'ergebnis.ok': 'Thank you, we will look into it.', 'ergebnis.schon': 'You already reported this player today. Thank you.',
    'ergebnis.grenze': 'No more reports today. Try again tomorrow.',
    'ergebnis.unbekannt': 'We cannot find this player any more.', 'ergebnis.selbst': 'You cannot report yourself.',
    'ergebnis.ungueltig': 'Please choose a reason (text up to {max} characters).',
    'ergebnis.abgemeldet': 'Please sign in to report.', 'ergebnis.offline': 'No connection. Please try again later.',
    'ergebnis.fehlt': 'Reporting is not available right now.', 'ergebnis.server': 'That did not work. Please try again later.',
  },
});
const MAIL = 'kontakt@crownmate.de';
const M = (k, w) => t('melden.' + k, w);

export function meldeKnopf({ name = '', partie = null } = {}) {
  const ort = document.createElement('div');
  ort.className = 'melden-ort';
  meldenBereit().then((stand) => {
    if (!stand || !ort.isConnected) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'melden-knopf';
    b.dataset.ton = 'ruhig';
    b.textContent = M('knopf');
    b.addEventListener('click', () => { zeigeMeldeBlatt({ name, partie }); });
    ort.replaceChildren(b);
  }, () => {});
  return ort;
}

export async function zeigeMeldeBlatt({ name = '', partie = null } = {}) {
  const form = document.createElement('div');
  form.className = 'melden-form';
  const frage = document.createElement('p');
  frage.className = 'melden-frage';
  frage.textContent = M('frage');
  const gruppe = document.createElement('div');
  gruppe.className = 'melden-gruende';
  gruppe.setAttribute('role', 'radiogroup');
  gruppe.setAttribute('aria-label', M('frage'));
  for (const g of GRUENDE) {
    const l = document.createElement('label');
    l.className = 'melden-grund';
    const i = document.createElement('input');
    i.type = 'radio';
    i.name = 'melden-grund';
    i.value = g;
    const s = document.createElement('span');
    s.textContent = M('grund.' + g);
    l.append(i, s);
    gruppe.append(l);
  }
  const feld = document.createElement('label');
  feld.className = 'melden-notiz';
  const fs = document.createElement('span');
  fs.textContent = M('notiz');
  const ta = document.createElement('textarea');
  ta.maxLength = NOTIZ_MAX;
  ta.rows = 3;
  feld.append(fs, ta);
  const hinweis = document.createElement('p');
  hinweis.className = 'melden-hinweis';
  hinweis.textContent = M('hinweis');
  // Nur der E-Mail-Weg, den es schon gibt (Impressum); die Adresse steht sichtbar da, falls kein Mailprogramm aufgeht
  const mail = document.createElement('a');
  mail.className = 'melden-mail';
  mail.href = 'mailto:' + MAIL;
  mail.textContent = `${M('rechtswidrig')} (${MAIL})`;
  form.append(frage, gruppe, feld, hinweis, mail);

  const offen = sheet({ titel: name ? M('titel', { name }) : M('titelOhne'), inhalt: form, klasse: 'melden-blatt', abbrechen: null,
    knoepfe: [{ text: M('senden'), wert: true, art: 'primaer', name: 'melden', aus: true },
      { text: M('abbrechen'), wert: null, name: 'abbrechen' }] });
  // erst mit Grund geht "Melden"; der Knopf steht schon im Blatt (sheet baut synchron)
  const senden = form.closest('.sheet-karte')?.querySelector('[data-knopf="melden"]');
  gruppe.addEventListener('change', () => { if (senden) senden.disabled = !gruppe.querySelector('input:checked'); });
  if (!(await offen)) return null;
  const grund = gruppe.querySelector('input:checked')?.value;
  const ergebnis = await meldeSpieler({ name, partie, grund, notiz: ta.value });
  await sheet({ titel: M('titelOhne'), text: M('ergebnis.' + ergebnis, { max: NOTIZ_MAX }), klasse: 'melden-blatt',
    knoepfe: [{ text: M('ok'), wert: true, art: 'primaer' }], abbrechen: true });
  return ergebnis;
}
