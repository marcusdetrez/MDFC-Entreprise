#!/bin/bash
# Double-clic sur ce fichier : démarre le serveur local et ouvre la fenêtre Constellation.
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
PORT="${PORT:-4317}"
URL="http://localhost:$PORT"

if ! command -v node >/dev/null; then
  echo "Node.js est introuvable. Installe-le depuis https://nodejs.org puis relance."
  read -r -p "Entrée pour fermer."; exit 1
fi

if ! curl -s -o /dev/null "$URL/api/config"; then
  PORT="$PORT" node server.js &
  SERVER=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null "$URL/api/config" && break; sleep 0.3; done
fi

# Fenêtre dédiée (sans onglets) si Chrome est installé, sinon navigateur par défaut.
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL" --window-size=1500,950
else
  open "$URL"
fi

if [ -n "$SERVER" ]; then
  echo "Constellation tourne sur $URL — ferme cette fenêtre pour l'arrêter."
  wait "$SERVER"
fi
