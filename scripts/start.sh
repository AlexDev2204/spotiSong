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
WARP_PID=""

stop_all() {
  [ -n "$POT_PID" ] && kill "$POT_PID" 2>/dev/null || true
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
  [ -n "$FILTER_PID" ] && kill "$FILTER_PID" 2>/dev/null || true
  [ -n "$WARP_PID" ] && kill "$WARP_PID" 2>/dev/null || true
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

# El PO token debe generarse desde la misma salida que usará yt-dlp:
# si bgutil sale por la IP de Render y yt-dlp por WARP/proxy, YouTube
# puede rechazar el token con un genérico "Video unavailable".
warp_wanted() {
  [ -n "${YT_PROXY_URL:-}" ] && return 1
  case "$(printf '%s' "${YT_WARP_ENABLED:-}" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on) return 0 ;;
    0|false|no|off) return 1 ;;
  esac
  [ -n "${RENDER:-}" ] || [ -n "${RENDER_SERVICE_ID:-}" ] || [ "${NODE_ENV:-}" = "production" ]
}

pot_proxy_url() {
  case "${YT_PROXY_URL:-}" in
    http://*|https://*) printf '%s' "$YT_PROXY_URL" ;;
    socks5://*) printf '' ;; # Node no usa SOCKS5 vía variables de entorno
    *)
      if warp_wanted; then
        printf 'http://127.0.0.1:%s' "${YT_WARP_HTTP_PORT:-25345}"
      fi
      ;;
  esac
}

start_pot() {
  POT_PROXY="$(pot_proxy_url)"
  if [ -n "$POT_PROXY" ]; then
    # NODE_USE_ENV_PROXY (Node >= 22.21) enruta fetch/http de bgutil por
    # la misma salida WARP/proxy que yt-dlp. La URL nunca se imprime.
    NODE_USE_ENV_PROXY=1 \
    HTTP_PROXY="$POT_PROXY" HTTPS_PROXY="$POT_PROXY" \
    http_proxy="$POT_PROXY" https_proxy="$POT_PROXY" \
    NO_PROXY="127.0.0.1,localhost" no_proxy="127.0.0.1,localhost" \
      node /opt/bgutil/build/main.js \
        --host 127.0.0.1 --port "${YT_POT_PORT:-4416}"
  else
    node /opt/bgutil/build/main.js \
      --host 127.0.0.1 --port "${YT_POT_PORT:-4416}"
  fi
}

if [ "${YT_POT_ENABLED:-true}" != "false" ] && [ -f /opt/bgutil/build/main.js ]; then
  POT_FIFO="/tmp/spotisong-bgutil.$$.fifo"
  rm -f "$POT_FIFO"
  if mkfifo "$POT_FIFO" 2>/dev/null; then
    filter_pot_output < "$POT_FIFO" &
    FILTER_PID=$!
    start_pot > "$POT_FIFO" 2>&1 &
    POT_PID=$!
  else
    # Sin FIFO no se arriesga filtrar tokens: se descarta la salida de
    # bgutil y la app diagnostica su salud por /ping.
    echo "bgutil: no se pudo crear el filtro de logs; salida suprimida" >&2
    start_pot > /dev/null 2>&1 &
    POT_PID=$!
  fi
  if [ -n "$(pot_proxy_url)" ]; then
    echo "bgutil PO token arrancando en 127.0.0.1:${YT_POT_PORT:-4416} (misma salida que yt-dlp)"
  else
    echo "bgutil PO token arrancando en 127.0.0.1:${YT_POT_PORT:-4416}"
  fi
else
  echo "bgutil PO token desactivado o no instalado"
fi


# --- WARP userspace para YouTube (wgcf + wireproxy, solo loopback) ---
# Identidad efímera en /tmp con permisos 700/600; nunca en repo ni imagen.
# Supervisor en segundo plano: si WARP falla, spotiSong/radios/Audius siguen.
warp_supervisor() {
  wpid=''
  trap '[ -n "$wpid" ] && kill "$wpid" 2>/dev/null; exit 0' TERM INT
  WARP_DIR="/tmp/spotisong-warp"
  SOCKS_PORT="${YT_WARP_SOCKS_PORT:-25344}"
  HTTP_PORT="${YT_WARP_HTTP_PORT:-25345}"
  attempt=1
  while [ "$attempt" -le 3 ]; do
    rm -rf "$WARP_DIR"
    mkdir -p "$WARP_DIR" && chmod 700 "$WARP_DIR" || return 1
    echo "YouTube egress: warp/arrancando (intento $attempt/3)"
    if ( umask 077; cd "$WARP_DIR" \
        && timeout 25 wgcf register --accept-tos >/dev/null 2>&1 \
        && timeout 15 wgcf generate >/dev/null 2>&1 \
        && [ -f wgcf-profile.conf ] ); then
      umask 077
      cp "$WARP_DIR/wgcf-profile.conf" "$WARP_DIR/wireproxy.conf"
      # Keepalive y proxies solo en loopback.
      if ! grep -q '^PersistentKeepalive' "$WARP_DIR/wireproxy.conf"; then
        sed -i '/^Endpoint[[:space:]]*=/a PersistentKeepalive = 25' "$WARP_DIR/wireproxy.conf"
      fi
      printf '\n[Socks5]\nBindAddress = 127.0.0.1:%s\n\n[http]\nBindAddress = 127.0.0.1:%s\n' \
        "$SOCKS_PORT" "$HTTP_PORT" >> "$WARP_DIR/wireproxy.conf"
      chmod 600 "$WARP_DIR"/* 2>/dev/null || true
      # Salida suprimida: puede contener claves/diagnósticos sensibles.
      wireproxy -c "$WARP_DIR/wireproxy.conf" >/dev/null 2>&1 &
      wpid=$!
      healthy=0
      i=0
      while [ "$i" -lt 12 ]; do
        if ! kill -0 "$wpid" 2>/dev/null; then break; fi
        if curl -fsS --max-time 6 --proxy "http://127.0.0.1:$HTTP_PORT" \
            https://www.cloudflare.com/cdn-cgi/trace 2>/dev/null \
            | grep -Eq '^warp=(on|plus)$'; then
          healthy=1; break
        fi
        i=$((i + 1)); sleep 2
      done
      if [ "$healthy" = 1 ]; then
        echo "YouTube egress: warp/disponible"
        wait "$wpid"
        echo "YouTube egress: warp/proceso terminado; reintentando" >&2
      else
        echo "YouTube egress: warp/sin salida sana en el intento $attempt" >&2
        kill "$wpid" 2>/dev/null || true
        wait "$wpid" 2>/dev/null || true
      fi
    else
      echo "YouTube egress: warp/no se pudo registrar la identidad (intento $attempt)" >&2
    fi
    attempt=$((attempt + 1))
    [ "$attempt" -le 3 ] && sleep 5
  done
  echo "YouTube egress: warp/no disponible; la app sigue sin salida WARP" >&2
}

if warp_wanted; then
  if command -v wgcf >/dev/null 2>&1 && command -v wireproxy >/dev/null 2>&1; then
    warp_supervisor &
    WARP_PID=$!
  else
    echo "YouTube egress: warp/binarios no instalados en esta arquitectura" >&2
  fi
elif [ -n "${YT_PROXY_URL:-}" ]; then
  echo "YouTube egress: proxy manual configurado (WARP desactivado)"
else
  echo "YouTube egress: directo (WARP desactivado)"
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
