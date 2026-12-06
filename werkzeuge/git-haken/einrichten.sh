#!/bin/sh
# Richtet den Privat-Waechter-Push-Haken fuer den ganzen Klon ein (N2, Kaltpruefung 49): kopiert pre-push in den
# gemeinsamen git-Ordner (gilt fuer alle Arbeitskopien) und entfernt den alten, relativen core.hooksPath.
# Aufruf im Klon oder in einer Arbeitskopie:  sh werkzeuge/git-haken/einrichten.sh
# Erst ausfuehren, wenn der Waechter auf origin/main liegt, sonst lehnt der Haken jeden Push ab (Flos Entscheidung 06.12.2026).
# Rueckweg: siehe Kopf von pre-push (einmal --no-verify, oder hooks/pre-push im gemeinsamen git-Ordner entfernen).

quelle_datei="$(dirname "$0")/pre-push"
gemeinsam=$(git rev-parse --path-format=absolute --git-common-dir) || exit 1
ziel="$gemeinsam/hooks/pre-push"

if [ ! -f "$quelle_datei" ]; then
  echo "Abgebrochen: $quelle_datei fehlt." >&2
  exit 1
fi
if [ -f "$ziel" ] && ! grep -q 'Privat-Waechter vor dem Push' "$ziel"; then
  echo "Abgebrochen: $ziel ist ein fremder Haken und bleibt unveraendert. Bitte von Hand zusammenfuehren." >&2
  exit 1
fi
haken_pfad=$(git config --local --get core.hooksPath)
case "$haken_pfad" in
  '' | werkzeuge/git-haken) ;;
  *) echo "Abgebrochen: core.hooksPath zeigt auf $haken_pfad, dort sucht Git statt in hooks/. Bitte von Hand klaeren." >&2
     exit 1 ;;
esac

mkdir -p "$gemeinsam/hooks" || exit 1
cp "$quelle_datei" "$ziel" || exit 1
chmod +x "$ziel"
if [ -n "$haken_pfad" ]; then
  git config --local --unset core.hooksPath || exit 1
  echo "core.hooksPath entfernt (war relativ und galt nur in Arbeitskopien mit werkzeuge/git-haken)."
fi
echo "Privat-Waechter-Haken eingerichtet: $ziel"
