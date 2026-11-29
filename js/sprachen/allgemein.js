// Woerterbuch "allgemein": Woerter, die viele Screens brauchen (Knoepfe, Farben, Ergebnisse). Schluessel t('allgemein.x').
// Neue gemeinsame Woerter nur hier; Texte eines Screens gehoeren in sein eigenes Woerterbuch (js/sprachen/<bereich>.js).
import { registriereTexte } from '../sprache.js';

registriereTexte('allgemein', {
  de: {
    zurueck: 'Zurück', weiter: 'Weiter', fertig: 'Fertig', abbrechen: 'Abbrechen', ok: 'OK', schliessen: 'Schließen',
    ja: 'Ja', nein: 'Nein', an: 'An', aus: 'Aus', speichern: 'Speichern', loeschen: 'Löschen', teilen: 'Teilen',
    weiss: 'Weiß', schwarz: 'Schwarz', 'weissAmZug': 'Weiß am Zug', 'schwarzAmZug': 'Schwarz am Zug',
    sieg: 'Sieg', niederlage: 'Niederlage', remis: 'Remis', einstellungen: 'Einstellungen',
    arena: 'Bots', training: 'Training', bestenliste: 'Liga', analyse: 'Analyse', verlauf: 'Verlauf',
    // eigener Name ohne Benutzername (Partie, Duell-Intro, Profilkarte; js/konto.js meinName)
    du: 'Du',
    // Steckbrief eines Bots (Antippen des Gegnerbilds auf der Bots-Seite, js/ui/arena.js)
    steckbrief: 'Steckbrief', steckbriefVon: 'Steckbrief von {name}',
    // Rechtstexte vor dem Kauf-Knopf (js/rechtslinks.js)
    agb: 'AGB', widerruf: 'Widerrufsbelehrung',
  },
  en: {
    zurueck: 'Back', weiter: 'Next', fertig: 'Done', abbrechen: 'Cancel', ok: 'OK', schliessen: 'Close',
    ja: 'Yes', nein: 'No', an: 'On', aus: 'Off', speichern: 'Save', loeschen: 'Delete', teilen: 'Share',
    weiss: 'White', schwarz: 'Black', 'weissAmZug': 'White to move', 'schwarzAmZug': 'Black to move',
    sieg: 'Win', niederlage: 'Loss', remis: 'Draw', einstellungen: 'Settings',
    arena: 'Bots', training: 'Training', bestenliste: 'League', analyse: 'Analysis', verlauf: 'History',
    du: 'You',
    steckbrief: 'Profile', steckbriefVon: 'Profile of {name}',
    agb: 'Terms and conditions', widerruf: 'Right of withdrawal',
  },
});
