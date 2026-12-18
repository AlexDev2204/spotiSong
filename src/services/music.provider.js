/**
 * @file music.provider.js
 * @description Proveedor unificado de música para spotiSong (YouTube + Audius).
 * Gestiona la búsqueda normalizada, resolución de streaming con caché y
 * persistencia de metadatos (duración en segundos) en la base de datos MongoDB.
 */

const Track = require('../models/Track');
const AUDIUS = 'https://api.audius.co/v1';
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const APP = 'spotiSong';

// YouTube bloquea IPs de centros de datos (Render, VPS) pidiendo iniciar
// sesión ("auth_required"). Con cookies de una cuenta secundaria en
// YT_COOKIES_B64 (archivo cookies.txt en base64) yt-dlp puede resolver.
let cookiesPath = null;
if (process.env.YT_COOKIES_B64) {
  try {
    cookiesPath = path.join(os.tmpdir(), 'spotisong-yt-cookies.txt');
    fs.writeFileSync(cookiesPath, Buffer.from(process.env.YT_COOKIES_B64, 'base64'), { mode: 0o600 });
  } catch (e) { cookiesPath = null; console.error('YT_COOKIES_B64 no válido:', e.message); }
}
let ytPromise = null;

// youtubei.js es ESM: import dinámico y una única instancia reutilizada
const getYT = () => ytPromise || (ytPromise = import('youtubei.js').then(m => m.Innertube.create()));


// ==========================================
// 1. NORMALIZACIÓN Y CACHÉ DE PISTAS
// ==========================================
// Portada grande desde el origen: YouTube Music sirve 544x544 cambiando el
// parámetro de la URL; guardar la pequeña pixelaba al ampliarla en pantalla.
const upgradeCover = url => {
  if (!url) return '';
  return url
    .replace(/=w\d+-h\d+[^/]*$/, '=w544-h544-l90-rj')
    .replace(/\/(default|mqdefault)\.jpg/, '/hqdefault.jpg');
};
const norm = t => ({ 
  id: t.id, 
  source: t.source, 
  title: t.title || 'Sin título', 
  artist: t.artist || 'Desconocido', 
  album: t.album || '', 
  cover: upgradeCover(t.cover), 
  duration: Number(t.duration) || 0,
  genre: t.genre || ''
});

async function cache(tracks) {
  if (!tracks.length) return tracks;
  await Track.bulkWrite(tracks.map(t => ({ 
    updateOne: { filter: { id: t.id }, update: { $set: t }, upsert: true } 
  }))).catch(() => {});
  return tracks;
}


// ==========================================
// 2. BÚSQUEDA Y EXTRACCIÓN (YOUTUBE & AUDIUS)
// ==========================================
async function searchYouTube(q) {
  const yt = await getYT();
  const r = await yt.music.search(q, { type: 'song' });
  const items = r.songs?.contents || r.contents?.[0]?.contents || [];
  
  return items.filter(i => i.id).map(i => {
    // Captura robusta de la duración sin importar si viene como objeto, número o texto
    let durationSec = 0;
    if (typeof i.duration === 'object' && i.duration?.seconds) {
      durationSec = i.duration.seconds;
    } else if (typeof i.duration === 'number') {
      durationSec = i.duration;
    } else if (typeof i.duration?.text === 'string') {
      const parts = i.duration.text.split(':').map(Number);
      durationSec = parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2];
    }

    return norm({
      id: 'yt:' + i.id, 
      source: 'yt',
      title: i.title?.text || i.title, 
      artist: i.artists?.[0]?.name || i.author?.name,
      album: i.album?.name, 
      cover: i.thumbnails?.at(-1)?.url, 
      duration: durationSec
    });
  });
}

async function audiusGet(path) {
  const r = await fetch(`${AUDIUS}${path}${path.includes('?') ? '&' : '?'}app_name=${APP}`);
  if (!r.ok) throw new Error('Audius ' + r.status);
  return (await r.json()).data || [];
}

const fromAudius = t => norm({
  id: 'au:' + t.id, 
  source: 'au', 
  title: t.title, 
  artist: t.user?.name,
  cover: t.artwork?.['480x480'] || t.artwork?.['150x150'], 
  duration: t.duration,
  genre: t.genre || ''
});

exports.search = async q => {
  const [yt, au] = await Promise.allSettled([
    searchYouTube(q), 
    audiusGet(`/tracks/search?query=${encodeURIComponent(q)}&limit=10`)
  ]);
  const out = [
    ...(yt.status === 'fulfilled' ? yt.value : []),
    ...(au.status === 'fulfilled' ? au.value.map(fromAudius) : [])
  ];
  return cache(out);
};


// ==========================================
// 3. RESOLUCIÓN DE STREAM (YT-DLP & CACHÉ DE URLS)
// ==========================================
const CLIENTS = ['ANDROID_VR', 'IOS', 'TV', 'WEB_EMBEDDED', 'MWEB'];
const urlCache = new Map(); // id -> { value, exp }
const TTL = 20 * 60 * 1000; // 20 minutos de vida para las URLs firmadas

// Primero los clientes que yt-dlp mantiene por defecto para sesiones con
// cookies; después alternativas actuales, siempre uno por uno para no
// saturar instancias pequeñas como Render free.
const YTDLP_CLIENTS = ['default', 'tv_samsung', 'web_embedded', 'web', 'visionos', 'android_vr'];

let workingClient = null;
async function viaYtDlp(raw, quality = 'normal') {
  const order = workingClient
    ? [workingClient, ...YTDLP_CLIENTS.filter(c => c !== workingClient)]
    : YTDLP_CLIENTS;
  let lastErr;
  for (const client of order) {
    try {
      const r = await viaYtDlpClient(raw, quality, client);
      workingClient = client;
      return r;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

function viaYtDlpClient(raw, quality, client) {
  return new Promise((resolve, reject) => {
    execFile('yt-dlp', [
      '-f', quality === 'low' ? 'worstaudio[ext=m4a]/worstaudio'
        : quality === 'high' ? 'bestaudio/best'
        : 'bestaudio[abr<=128][ext=m4a]/bestaudio[ext=m4a]/bestaudio',
      '-j', '--no-playlist',
      '--js-runtimes', 'node',
      '--extractor-args', `youtube:player_client=${client}`,
      ...(cookiesPath ? ['--cookies', cookiesPath] : []),
      `https://www.youtube.com/watch?v=${raw}`
    ], { timeout: 15000, maxBuffer: 20 * 1024 * 1024 }, (err, out, stderr) => {
      if (err) {
        const lines = String(stderr || '').split('\n').map(s => s.trim()).filter(Boolean);
        const detail = lines.find(s => s.startsWith('ERROR:'))
          || lines.find(s => s.startsWith('WARNING:'))
          || lines[lines.length - 1]
          || err.message;
        return reject(new Error(`yt-dlp (${client}) no disponible: ${detail}`));
      }
      try {
        const j = JSON.parse(out);
        const headers = { ...(j.http_headers || {}) };
        delete headers['Accept-Encoding'];
        resolve({
          url: j.url, client: 'yt-dlp', headers,
          mime: j.ext === 'webm' ? 'audio/webm' : 'audio/mp4'
        });
      } catch (e) { reject(e); }
    });
  });
}

exports.forget = id => { for (const k of urlCache.keys()) if (k.startsWith(id + ':')) urlCache.delete(k); };

exports.resolveStream = async (id, skip = [], quality = 'normal') => {
  const [src, raw] = [id.slice(0, 2), id.slice(3)];
  if (src === 'au') return { url: `${AUDIUS}/tracks/${raw}/stream?app_name=${APP}`, mime: 'audio/mpeg' };

  const cacheKey = id + ':' + quality;
  const hit = urlCache.get(cacheKey);
  if (hit && hit.exp > Date.now() && !skip.includes(hit.value.client)) return hit.value;

  let lastErr;
  if (!skip.includes('yt-dlp')) {
    try {
      const value = await viaYtDlp(raw, quality);
      urlCache.set(cacheKey, { value, exp: Date.now() + TTL });
      return value;
    } catch (e) { lastErr = e; console.error(e.message); }
  }

  const yt = await getYT();
  for (const client of CLIENTS.filter(c => !skip.includes(c))) {
    for (const format of ['mp4', 'any']) {
      try {
        const fmt = await yt.getStreamingData(raw, { type: 'audio', quality: quality === 'low' ? 'worst' : 'best', format, client });
        if (typeof fmt.url === 'string' && fmt.url.startsWith('http'))
          return { url: fmt.url, client, mime: (fmt.mime_type || 'audio/mp4').split(';')[0] };
      } catch (e) { lastErr = e; }
    }
  }
  throw lastErr || new Error('No se encontró un formato de audio válido');
};


// ==========================================
// 4. TENDENCIAS Y FEED
// ==========================================
exports.trending = async () => {
  const tracks = await audiusGet('/tracks/trending?limit=20');
  const normalized = tracks.map(fromAudius);
  return cache(normalized);
};