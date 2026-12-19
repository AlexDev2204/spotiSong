# --- Proveedor PO token bgutil (misma versión que el plugin de yt-dlp) ---
FROM node:22-bookworm-slim AS bgutil-builder
ARG BGUTIL_VERSION=2.0.2
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       git ca-certificates python3 make g++ \
       libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
  && rm -rf /var/lib/apt/lists/* \
  && git clone --single-branch --branch "${BGUTIL_VERSION}" --depth 1 \
       https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /bgutil
WORKDIR /bgutil/server
RUN npm ci && npx tsc && npm prune --omit=dev

# --- spotiSong ---
FROM node:22-bookworm-slim
ARG BGUTIL_VERSION=2.0.2
ARG YTDLP_VERSION=2026.12.12
ARG TARGETARCH
# WARP userspace: versiones y SHA-256 fijados (amd64/arm64).
ARG WGCF_VERSION=2.3.1
ARG WGCF_SHA256_AMD64=4fb7a136aa470ece11d17949c7db07b040ec9c604742dc8680bcf1889f85d0c8
ARG WGCF_SHA256_ARM64=710ab2d8ac145d81a4cf0c11bdb0e05914f77ae2a45f67b87e718d84b4cb7301
ARG WIREPROXY_VERSION=1.1.3
ARG WIREPROXY_SHA256_AMD64=e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c
ARG WIREPROXY_SHA256_ARM64=370e00bd2167960d1ecd1c3c1439715bbaa94a0a110a2040468670c9af6021b6

# yt-dlp[default] incluye los scripts EJS para los desafíos JS de YouTube.
# El plugin bgutil debe coincidir en versión con el servidor PO token.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       python3 python3-pip ffmpeg curl bash ca-certificates \
       libcairo2 libpango-1.0-0 libjpeg62-turbo libgif7 librsvg2-2 \
  && rm -rf /var/lib/apt/lists/* \
  && python3 -m pip install --no-cache-dir --break-system-packages \
       "yt-dlp[default]==${YTDLP_VERSION}" \
       "bgutil-ytdlp-pot-provider==${BGUTIL_VERSION}"

# wgcf registra una identidad WARP en runtime; wireproxy la expone solo en
# loopback como SOCKS5/HTTP. Sin credenciales en la imagen.
RUN set -eu; ARCH="${TARGETARCH:-$(dpkg --print-architecture)}"; \
  case "$ARCH" in \
    amd64) WGCF_SHA="$WGCF_SHA256_AMD64"; WIREPROXY_SHA="$WIREPROXY_SHA256_AMD64" ;; \
    arm64) WGCF_SHA="$WGCF_SHA256_ARM64"; WIREPROXY_SHA="$WIREPROXY_SHA256_ARM64" ;; \
    *) echo "WARP: arquitectura $ARCH sin binarios; se seguirá sin WARP" >&2; exit 0 ;; \
  esac; \
  curl -fsSL --retry 3 --retry-delay 2 -o /tmp/wgcf \
    "https://github.com/ViRb3/wgcf/releases/download/v${WGCF_VERSION}/wgcf_${WGCF_VERSION}_linux_${ARCH}"; \
  echo "${WGCF_SHA}  /tmp/wgcf" | sha256sum -c -; \
  install -m 0755 /tmp/wgcf /usr/local/bin/wgcf; \
  curl -fsSL --retry 3 --retry-delay 2 -o /tmp/wireproxy.tar.gz \
    "https://github.com/windtf/wireproxy/releases/download/v${WIREPROXY_VERSION}/wireproxy_linux_${ARCH}.tar.gz"; \
  echo "${WIREPROXY_SHA}  /tmp/wireproxy.tar.gz" | sha256sum -c -; \
  tar -xzf /tmp/wireproxy.tar.gz -C /usr/local/bin wireproxy; \
  chmod 0755 /usr/local/bin/wireproxy; \
  rm -f /tmp/wgcf /tmp/wireproxy.tar.gz


WORKDIR /app

# Dependencias de Node primero (mejor caché de capas)
COPY package*.json ./
RUN npm ci --omit=dev

# Servidor bgutil: solo se escucha en 127.0.0.1 (ver scripts/start.sh)
COPY --from=bgutil-builder /bgutil/server/build /opt/bgutil/build
COPY --from=bgutil-builder /bgutil/server/node_modules /opt/bgutil/node_modules
COPY --from=bgutil-builder /bgutil/server/package.json /opt/bgutil/package.json

# Código de la aplicación (sin .env ni node_modules: ver .dockerignore)
COPY server.js ./
COPY scripts ./scripts
COPY src ./src
COPY public ./public
RUN chmod +x /app/scripts/start.sh

ENV YT_POT_PROVIDER_URL=http://127.0.0.1:4416
EXPOSE 3000
CMD ["/app/scripts/start.sh"]
