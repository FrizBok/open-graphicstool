#!/usr/bin/env bash
# Legt aus den fertigen Programmdateien eine Version unter „Releases“ an, wenn es die Nummer aus package.json dort noch nicht gibt.
# Läuft nur in GitHub Actions auf main. Aufruf: version-veroeffentlichen.sh <Ordner mit den Dateien>
set -euo pipefail

version=$(node -p "require('./package.json').version")
if gh api "repos/$GITHUB_REPOSITORY/releases/tags/v$version" --silent 2>/dev/null; then
  echo "::notice::Version $version gibt es schon. Für ein neues Update die Nummer in package.json erhöhen."
  exit 0
fi

# Was ist neu: die Titel der Pull Requests seit der letzten Version, bei der ersten nur der neueste.
letzte=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq .tag_name 2>/dev/null) || letzte=""
if [ -n "$letzte" ]; then bereich=("$letzte..HEAD"); else bereich=(-1 HEAD); fi
git log --first-parent --format=%s "${bereich[@]}" | sed -n 's/^Merge pull request #\([0-9]*\) .*/\1/p; s/.*(#\([0-9]*\))$/\1/p' | while read -r nr; do
  gh api "repos/$GITHUB_REPOSITORY/pulls/$nr" --jq '"• " + .title'
done >neues.txt

# gh lädt erst alle Dateien in einen Entwurf und veröffentlicht ihn dann. Ein Programm sieht also nie eine halbe Version.
find "$1" -type f \( -name '*.exe' -o -name '*.dmg' \) -print0 | xargs -0 gh release create "v$version" --target "$GITHUB_SHA" --title "Version $version" --notes-file neues.txt
