FROM node:20-alpine

# Dependencias del sistema para yt-dlp
RUN apk add --no-cache python3 py3-pip ffmpeg curl bash \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
       -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp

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
