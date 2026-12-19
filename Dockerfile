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
