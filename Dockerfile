FROM node:22-alpine

# Dependencias del sistema para yt-dlp. La variante [default] incluye los
# scripts EJS que yt-dlp necesita para resolver los desafíos JS de YouTube;
# esos scripts se ejecutan con Node 22 mediante --js-runtimes node.
RUN apk add --no-cache python3 py3-pip ffmpeg curl bash \
  && python3 -m pip install --no-cache-dir --break-system-packages "yt-dlp[default]"

WORKDIR /app

# Dependencias de Node primero (mejor caché de capas)
COPY package*.json ./
RUN npm ci --omit=dev

# Código de la aplicación (sin .env ni node_modules: ver .dockerignore)
COPY server.js ./
COPY src ./src
COPY public ./public

EXPOSE 3000
CMD ["node", "server.js"]
