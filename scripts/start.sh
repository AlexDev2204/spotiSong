#!/bin/sh
# Arranca bgutil solo en loopback y spotiSong. Si bgutil falla, la app
# sigue viva con Audius/caché y yt-dlp sin PO token.
set -u

POT_PID=""
APP_PID=""

stop_all() {
  [ -n "$POT_PID" ] && kill "$POT_PID" 2>/dev/null || true
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
}
trap 'stop_all; exit 0' TERM INT

if [ "${YT_POT_ENABLED:-true}" != "false" ] && [ -f /opt/bgutil/build/main.js ]; then
  node /opt/bgutil/build/main.js \
    --host 127.0.0.1 --port "${YT_POT_PORT:-4416}" &
  POT_PID=$!
  echo "bgutil PO token arrancando en 127.0.0.1:${YT_POT_PORT:-4416}"
else
  echo "bgutil PO token desactivado o no instalado"
fi

node server.js &
APP_PID=$!

# La vida del contenedor depende de spotiSong, no del proveedor auxiliar.
wait "$APP_PID"
STATUS=$?
[ -n "$POT_PID" ] && kill "$POT_PID" 2>/dev/null || true
exit "$STATUS"
