#!/bin/sh
# Arranca bgutil solo en loopback y spotiSong. Si bgutil falla, la app
# sigue viva con Audius/caché y yt-dlp sin PO token.
# La salida de bgutil se filtra: nunca se imprimen PO tokens ni
# IntegrityTokens; solo arranque correcto y errores redactados.
set -u

POT_PID=""
APP_PID=""
FILTER_PID=""
POT_FIFO=""

stop_all() {
  [ -n "$POT_PID" ] && kill "$POT_PID" 2>/dev/null || true
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
  [ -n "$FILTER_PID" ] && kill "$FILTER_PID" 2>/dev/null || true
  [ -n "$POT_FIFO" ] && rm -f "$POT_FIFO" 2>/dev/null || true
}
trap 'stop_all; exit 0' TERM INT

# Redacta valores con pinta de token/secreto y URLs firmadas.
redact_line() {
  printf '%s' "$1" | sed -E \
    -e 's#https?://[^[:space:]]+# [url redactada]#g' \
    -e 's/((poToken|integrityToken|token|cookie|authorization)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?)[^"'"'"' ,}]+/\1[redactado]/Ig' \
    -e 's#[A-Za-z0-9+/=_-]{40,}#[redactado]#g'
}

filter_pot_output() {
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      *"Started POT server"*)
        echo "bgutil PO token listo en 127.0.0.1:${YT_POT_PORT:-4416}"
        ;;
      *[Ee]rror*|*[Ff]ailed*|*[Ee]xception*|*EADDR*|*ECONN*|*EACCES*|*ENOENT*)
        echo "bgutil: $(redact_line "$line")" >&2
        ;;
      *)
        # Generating POT / poToken / IntegrityToken / challenge y cualquier
        # otra salida interna se suprime: puede contener valores sensibles.
        ;;
    esac
  done
}

if [ "${YT_POT_ENABLED:-true}" != "false" ] && [ -f /opt/bgutil/build/main.js ]; then
  POT_FIFO="/tmp/spotisong-bgutil.$$.fifo"
  rm -f "$POT_FIFO"
  if mkfifo "$POT_FIFO" 2>/dev/null; then
    filter_pot_output < "$POT_FIFO" &
    FILTER_PID=$!
    node /opt/bgutil/build/main.js \
      --host 127.0.0.1 --port "${YT_POT_PORT:-4416}" \
      > "$POT_FIFO" 2>&1 &
    POT_PID=$!
  else
    # Sin FIFO no se arriesga filtrar tokens: se descarta la salida de
    # bgutil y la app diagnostica su salud por /ping.
    echo "bgutil: no se pudo crear el filtro de logs; salida suprimida" >&2
    node /opt/bgutil/build/main.js \
      --host 127.0.0.1 --port "${YT_POT_PORT:-4416}" \
      > /dev/null 2>&1 &
    POT_PID=$!
  fi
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
[ -n "$FILTER_PID" ] && kill "$FILTER_PID" 2>/dev/null || true
[ -n "$POT_FIFO" ] && rm -f "$POT_FIFO" 2>/dev/null || true
exit "$STATUS"
