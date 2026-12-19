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
// 3. RESOLUCIÓN DE STREAM (YT-DLP + PO TOKEN + FRENO ANTI-BLOQUEO)
// ==========================================
const urlCache = new Map(); // id:calidad -> { value, exp }
const inflight = new Map(); // dedupe de resoluciones simultáneas
const negativeCache = new Map(); // id:calidad -> { error, exp }
const TTL = 20 * 60 * 1000;
const CIRCUIT_MS = Math.min(60, Math.max(30,
  Number(process.env.YT_CIRCUIT_MINUTES) || 45)) * 60 * 1000;
let circuitUntil = 0;
let workingClient = null;

// Una sola resolución yt-dlp a la vez: Render free tiene 512 MB y lanzar
// varias en paralelo multiplica memoria y peticiones a YouTube.
let resolveQueue = Promise.resolve();
const withResolveSlot = task => {
  const run = resolveQueue.then(task, task);
  resolveQueue = run.catch(() => {});
  return run;
};

const POT_URL = String(process.env.YT_POT_PROVIDER_URL ||
  'http://127.0.0.1:4416').replace(/\/$/, '');
const POT_ENABLED = process.env.YT_POT_ENABLED !== 'false';
let potHealth = { ok: false, checkedAt: 0, version: '' };
async function potAvailable() {
  if (!POT_ENABLED) return false;
  if (Date.now() - potHealth.checkedAt < 60 * 1000) return potHealth.ok;
  try {
    const r = await fetch(POT_URL + '/ping', {
      signal: AbortSignal.timeout(1500)
    });
    const data = r.ok ? await r.json().catch(() => ({})) : {};
    potHealth = { ok: r.ok, checkedAt: Date.now(),
      version: String(data.version || '') };
    if (r.ok) console.log('bgutil PO token disponible' +
      (potHealth.version ? ' v' + potHealth.version : '') + ' en ' + POT_URL);
  } catch {
    potHealth = { ok: false, checkedAt: Date.now(), version: '' };
  }
  return potHealth.ok;
}

// Versión al arrancar: imprescindible para diagnosticar cambios de YouTube.
execFile('yt-dlp', ['--version'], { timeout: 5000 }, (err, out) => {
  console.log(err ? 'yt-dlp no disponible al arrancar'
    : 'yt-dlp ' + String(out).trim());
});
potAvailable().catch(() => {});

const COOKIE_CLIENTS = new Set(['mweb', 'web_safari', 'web', 'web_music',
  'web_embedded', 'tv_samsung', 'tv', 'default']);
const isBlockError = message => /429|too many requests|sign in|not a bot|auth_required|login.required|failed to extract any player response|no player url|streaming data not available|confirm you.?re not a bot/i
  .test(String(message || ''));
const blockedError = () => {
  const retryAfterSeconds = Math.max(1,
    Math.ceil((circuitUntil - Date.now()) / 1000));
  const error = new Error('YouTube bloqueó temporalmente la resolución; ' +
    'pausa interna de ' + Math.ceil(retryAfterSeconds / 60) + ' min');
  error.code = 'YOUTUBE_BLOCKED';
  error.retryAfterSeconds = retryAfterSeconds;
  return error;
};
const openCircuit = reason => {
  circuitUntil = Math.max(circuitUntil, Date.now() + CIRCUIT_MS);
  console.error('YouTube: circuito abierto ' +
    Math.round(CIRCUIT_MS / 60000) + ' min (' + reason + ')');
};

async function clientOrder() {
  const pot = await potAvailable();
  // Con PO token: clientes web compatibles con cookies. Sin él: clientes
  // que no dependen del token; android_vr no acepta cookies.
  const base = pot
    ? ['mweb', 'web_safari', 'tv_samsung']
    : ['tv_samsung', 'web_embedded', 'android_vr'];
  const order = workingClient && base.includes(workingClient)
    ? [workingClient, ...base.filter(c => c !== workingClient)] : base;
  return { pot, clients: order.slice(0, 3) };
}

async function viaYtDlp(raw, quality = 'normal') {
  const { pot, clients } = await clientOrder();
  let lastErr;
  let blockCount = 0;
  for (const client of clients) {
    try {
      const result = await viaYtDlpClient(raw, quality, client, pot);
      workingClient = client;
      console.log('yt-dlp (' + client + ') ok' + (pot ? ' con PO token' : ''));
      return result;
    } catch (e) {
      lastErr = e;
      console.error(e.message);
      if (/429|too many requests/i.test(e.message)) {
        openCircuit('HTTP 429');
        throw blockedError();
      }
      if (isBlockError(e.message)) blockCount++;
      // Dos rechazos de sesión/IP bastan: seguir probando empeora el bloqueo.
      if (blockCount >= 2) break;
    }
  }
  if (blockCount) {
    openCircuit('rechazo de sesión/IP');
    throw blockedError();
  }
  throw lastErr || new Error('yt-dlp no pudo resolver la canción');
}

function viaYtDlpClient(raw, quality, client, pot) {
  return new Promise((resolve, reject) => {
    const extractorArgs = ['youtube:player_client=' + client];
    if (pot) extractorArgs.push('youtubepot-bgutilhttp:base_url=' + POT_URL);
    execFile('yt-dlp', [
      '-f', quality === 'low' ? 'worstaudio[ext=m4a]/worstaudio'
        : quality === 'high' ? 'bestaudio/best'
        : 'bestaudio[abr<=128][ext=m4a]/bestaudio[ext=m4a]/bestaudio',
      '-j', '--no-playlist', '--no-warnings',
      '--js-runtimes', 'node',
      '--extractor-args', extractorArgs.join(';'),
      ...(cookiesPath && COOKIE_CLIENTS.has(client)
        ? ['--cookies', cookiesPath] : []),
      'https://www.youtube.com/watch?v=' + raw
    ], { timeout: 20000, maxBuffer: 20 * 1024 * 1024 }, (err, out, stderr) => {
      if (err) {
        const lines = String(stderr || '').split('\n')
          .map(x => x.trim()).filter(Boolean);
        const detail = lines.find(x => x.startsWith('ERROR:')) ||
          lines.find(x => /sign in|429|bot|login/i.test(x)) ||
          lines[lines.length - 1] || err.message;
        // Nunca registrar cookies ni tokens: solo cliente y causa resumida.
        return reject(new Error('yt-dlp (' + client + ') no disponible: ' +
          String(detail).slice(0, 300)));
      }
      try {
        const j = JSON.parse(out);
        if (!j.url) throw new Error('sin URL de audio');
        const headers = { ...(j.http_headers || {}) };
        delete headers['Accept-Encoding'];
        resolve({ url: j.url, client: 'yt-dlp:' + client, headers,
          mime: j.ext === 'webm' ? 'audio/webm' : 'audio/mp4' });
      } catch (e) {
        reject(new Error('yt-dlp (' + client + ') respuesta no válida: ' +
          e.message));
      }
    });
  });
}

exports.forget = id => {
  for (const k of urlCache.keys()) if (k.startsWith(id + ':')) urlCache.delete(k);
};

async function resolveYouTube(id, raw, skip, quality) {
  const cacheKey = id + ':' + quality;
  const hit = urlCache.get(cacheKey);
  if (hit && hit.exp > Date.now() && !skip.includes(hit.value.client)) {
    return hit.value;
  }
  if (circuitUntil > Date.now()) throw blockedError();
  const negative = negativeCache.get(cacheKey);
  if (negative && negative.exp > Date.now()) throw negative.error;

  let lastErr;
  if (!skip.some(x => x.startsWith('yt-dlp'))) {
    try {
      const value = await withResolveSlot(() => viaYtDlp(raw, quality));
      urlCache.set(cacheKey, { value, exp: Date.now() + TTL });
      negativeCache.delete(cacheKey);
      return value;
    } catch (e) {
      lastErr = e;
      if (e.code === 'YOUTUBE_BLOCKED') throw e; // sin fallback que golpee más
    }
  }

  // Plan B acotado solo para fallos no relacionados con bloqueo de IP/sesión.
  const yt = await getYT();
  for (const client of ['ANDROID_VR', 'WEB_EMBEDDED']) {
    if (skip.includes(client)) continue;
    try {
      const fmt = await yt.getStreamingData(raw, {
        type: 'audio', quality: quality === 'low' ? 'worst' : 'best',
        format: 'mp4', client
      });
      if (typeof fmt.url === 'string' && fmt.url.startsWith('http')) {
        const value = { url: fmt.url, client,
          mime: (fmt.mime_type || 'audio/mp4').split(';')[0] };
        urlCache.set(cacheKey, { value, exp: Date.now() + TTL });
        return value;
      }
    } catch (e) {
      lastErr = e;
      console.error('youtubei.js (' + client + '): ' + e.message);
      if (isBlockError(e.message)) {
        openCircuit('youtubei.js rechazado');
        throw blockedError();
      }
    }
  }
  const error = lastErr || new Error('No se encontró un formato de audio válido');
  negativeCache.set(cacheKey, { error, exp: Date.now() + 5 * 60 * 1000 });
  throw error;
}

exports.resolveStream = async (id, skip = [], quality = 'normal') => {
  const [src, raw] = [id.slice(0, 2), id.slice(3)];
  if (src === 'au') {
    return { url: AUDIUS + '/tracks/' + raw + '/stream?app_name=' + APP,
      mime: 'audio/mpeg' };
  }
  const key = id + ':' + quality + ':' + skip.slice().sort().join(',');
  if (inflight.has(key)) return inflight.get(key);
  const promise = resolveYouTube(id, raw, skip, quality)
    .finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
};


// ==========================================
// 4. TENDENCIAS Y FEED
// ==========================================
exports.trending = async () => {
  const tracks = await audiusGet('/tracks/trending?limit=20');
  const normalized = tracks.map(fromAudius);
  return cache(normalized);
};