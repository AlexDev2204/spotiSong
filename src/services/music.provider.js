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
const egressService = require('./youtube-egress.service');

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
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Nunca registrar tokens, cookies ni URLs firmadas en los logs.
const redactLog = value => String(value || '')
  .replace(/https?:\/\/[^\s"']+/gi, '[url redactada]')
  .replace(/((?:poToken|integrityToken|token|cookie|authorization)["']?\s*[:=]\s*["']?)[^"',}\s]+/gi,
    '$1[redactado]')
  .replace(/--cookies\s+\S+/gi, '--cookies [redactado]')
  .replace(/--proxy\s+\S+/gi, '--proxy [redactado]')
  .replace(/(socks5h?|https?):\/\/[^@\s"']+@/gi, '$1://[redactado]@')
  .replace(/[A-Za-z0-9+/=_-]{40,}/g, '[redactado]');

// bgutil arranca en paralelo con la app: al principio puede no escuchar
// todavía. Un "false" solo se cachea 5 s (60 s si está sano) y durante el
// primer minuto se espera con reintentos antes de elegir clientes, para
// no caer en el orden sin PO token por una carrera de arranque.
const POT_STARTUP_UNTIL = Date.now() + 60 * 1000;
let potHealth = { ok: false, checkedAt: 0, version: '', logged: '' };
let potProbe = null;

function logPotState(ok) {
  const state = ok ? 'ok' : 'down';
  if (potHealth.logged === state) return;
  potHealth.logged = state;
  if (ok) {
    console.log('bgutil disponible' +
      (potHealth.version ? ' v' + potHealth.version : '') + ' en ' + POT_URL);
  } else {
    console.error('bgutil no disponible en ' + POT_URL +
      '; se seguirá sin PO token');
  }
}

async function probePotOnce(timeoutMs = 1500) {
  if (potProbe) return potProbe;
  potProbe = (async () => {
    try {
      const r = await fetch(POT_URL + '/ping', {
        signal: AbortSignal.timeout(Math.max(250, timeoutMs))
      });
      const data = r.ok ? await r.json().catch(() => ({})) : {};
      potHealth = { ...potHealth, ok: r.ok, checkedAt: Date.now(),
        version: String(data.version || '') };
    } catch {
      potHealth = { ...potHealth, ok: false, checkedAt: Date.now(),
        version: '' };
    }
    return potHealth.ok;
  })().finally(() => { potProbe = null; });
  return potProbe;
}

async function potAvailable(waitMs = 0) {
  if (!POT_ENABLED) return false;
  const deadline = Date.now() + Math.max(0, waitMs);
  for (;;) {
    const age = Date.now() - potHealth.checkedAt;
    const freshFor = potHealth.ok ? 60 * 1000 : 5 * 1000;
    if (potHealth.checkedAt && age < freshFor &&
        (potHealth.ok || Date.now() >= deadline)) {
      logPotState(potHealth.ok);
      return potHealth.ok;
    }
    const remaining = deadline - Date.now();
    const ok = await probePotOnce(
      remaining > 0 ? Math.min(1500, remaining) : 1500);
    if (ok || Date.now() >= deadline) {
      logPotState(ok);
      return ok;
    }
    await sleep(Math.min(500, Math.max(50, deadline - Date.now())));
  }
}

// Versión al arrancar: imprescindible para diagnosticar cambios de YouTube.
// En instancias pequeñas puede tardar; se reintenta con timeout amplio y
// un fallo aquí no significa que yt-dlp no funcione al reproducir.
(function logYtDlpVersion(attempt = 1) {
  execFile('yt-dlp', ['--version'], { timeout: 15000 }, (err, out) => {
    if (!err) {
      console.log('yt-dlp ' + String(out).trim());
      return;
    }
    if (attempt < 3) {
      setTimeout(() => logYtDlpVersion(attempt + 1), 2000).unref?.();
      return;
    }
    console.error('yt-dlp --version no respondió tras 3 intentos ' +
      '(code=' + (err.code ?? '—') + ', signal=' + (err.signal || '—') +
      ', timeout=' + Boolean(err.killed) + '): ' +
      redactLog(err.message).slice(0, 200) +
      '; se seguirá intentando al reproducir');
  });
})();
// Espera de arranque: bgutil puede tardar unos segundos en escuchar.
potAvailable(20000).catch(() => {});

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
  // Solo en el primer minuto se espera a bgutil; después una comprobación
  // breve basta y no se retrasa cada canción si el proveedor está caído.
  const waitMs = Math.max(0,
    Math.min(10000, POT_STARTUP_UNTIL - Date.now()));
  const pot = await potAvailable(waitMs);
  // Con PO token: clientes web compatibles con cookies. Sin él: clientes
  // que no dependen del token; android_vr no acepta cookies.
  const base = pot
    ? ['mweb', 'web_safari', 'tv_samsung']
    : ['tv_samsung', 'web_embedded', 'android_vr'];
  const order = workingClient && base.includes(workingClient)
    ? [workingClient, ...base.filter(c => c !== workingClient)] : base;
  return { pot, clients: order.slice(0, 3) };
}

async function viaYtDlp(raw, quality = 'normal', skipClients = []) {
  const waitMs = Math.max(0, Math.min(15000, POT_STARTUP_UNTIL + 30000 - Date.now()));
  const egress = await egressService.getEgress({ waitMs });
  const { pot, clients: ordered } = await clientOrder();
  const clients = ordered.filter(c => !skipClients.includes(c));
  if (!clients.length) throw new Error('yt-dlp: clientes ya probados');
  console.log('YouTube egress: ' + egress.label + ' · clientes ' + clients.join(',') +
    ' · cookies ' + (cookiesPath ? 'sí' : 'no'));
  let lastErr;
  let blockCount = 0;
  let unavailableCount = 0;
  let triedWithoutCookies = !cookiesPath;
  for (const client of clients) {
    // Una cuenta de cookies marcada o de otra región puede provocar
    // "Video unavailable" en todo: si pasa con cookies, se reintenta
    // una sola vez sin cookies antes de dar la canción por perdida.
    const attempts = [{ client, useCookies: true }];
    for (const attempt of attempts) {
      try {
        const result = await viaYtDlpClient(raw, quality, attempt.client,
          pot, egress, attempt.useCookies);
        workingClient = attempt.client;
        console.log('yt-dlp (' + attempt.client + ') ok vía ' + egress.label +
          (pot ? ' con PO token' : '') +
          (attempt.useCookies && cookiesPath ? ' con cookies' : ' sin cookies'));
        return result;
      } catch (e) {
        lastErr = e;
        console.error(e.message);
        if (/429|too many requests/i.test(e.message)) {
          openCircuit('HTTP 429');
          throw blockedError();
        }
        if (isBlockError(e.message)) blockCount++;
        const unavailable =
          /video unavailable|this video is not available/i.test(e.message);
        if (unavailable) unavailableCount++;
        if (unavailable && attempt.useCookies && cookiesPath &&
            !triedWithoutCookies) {
          triedWithoutCookies = true;
          console.log('yt-dlp: reintento único sin cookies ' +
            '(la cuenta de cookies puede estar marcada o ser de otra región)');
          attempts.push({ client: 'mweb', useCookies: false });
          continue;
        }
        // Dos rechazos de sesión/IP bastan: seguir probando empeora el bloqueo.
        if (blockCount >= 2) break;
        // "Video unavailable" repetido con la misma salida suele ser
        // restricción geográfica: más clientes no lo arreglan.
        if (unavailableCount >= 2) break;
      }
    }
    if (blockCount >= 2 || unavailableCount >= 2) break;
  }
  if (blockCount) {
    openCircuit('rechazo de sesión/IP');
    throw blockedError();
  }
  throw lastErr || new Error('yt-dlp no pudo resolver la canción');
}

function viaYtDlpClient(raw, quality, client, pot, egress, useCookies = true) {
  return new Promise((resolve, reject) => {
    const extractorArgs = ['youtube:player_client=' + client];
    if (pot) extractorArgs.push('youtubepot-bgutilhttp:base_url=' + POT_URL);
    const startedAt = Date.now();
    execFile('yt-dlp', [
      '-f', quality === 'low' ? 'worstaudio[ext=m4a]/worstaudio'
        : quality === 'high' ? 'bestaudio/best'
        : 'bestaudio[abr<=128][ext=m4a]/bestaudio[ext=m4a]/bestaudio',
      // Sin --no-warnings: los WARNING suelen explicar el rechazo.
      // Sin reintentos internos: ante un 429, yt-dlp reintentaba hasta
      // agotar el timeout (20 s) multiplicando peticiones contra una IP
      // ya limitada. Un intento por cliente y el circuito hace el resto.
      '-j', '--no-playlist',
      '--retries', '0', '--extractor-retries', '0', '--fragment-retries', '0',
      '--socket-timeout', '10',
      '--js-runtimes', 'node',
      ...(egress?.ytDlpProxy ? ['--proxy', egress.ytDlpProxy] : []),
      '--extractor-args', extractorArgs.join(';'),
      ...(useCookies && cookiesPath && COOKIE_CLIENTS.has(client)
        ? ['--cookies', cookiesPath] : []),
      'https://www.youtube.com/watch?v=' + raw
    ], { timeout: 20000, maxBuffer: 20 * 1024 * 1024 }, (err, out, stderr) => {
      if (err) {
        const lines = String(stderr || '').split('\n')
          .map(x => x.trim()).filter(Boolean);
        const relevant = lines.filter(x =>
          /^(ERROR|WARNING):/.test(x) ||
          /sign in|429|bot|login|po token|player response/i.test(x));
        const detail = (relevant.length ? relevant : lines.slice(-1))
          .slice(0, 3).map(x => redactLog(x)).join(' | ') ||
          'sin detalle en stderr';
        // Nunca registrar el comando (lleva la ruta de cookies), tokens ni
        // URLs firmadas: solo cliente, código/señal, duración y causa.
        return reject(new Error('yt-dlp (' + client + ') falló ' +
          '[code=' + (err.code ?? '—') +
          ', signal=' + (err.signal || '—') +
          ', timeout=' + Boolean(err.killed) +
          ', ' + (Date.now() - startedAt) + ' ms]: ' +
          detail.slice(0, 500)));
      }
      try {
        const j = JSON.parse(out);
        if (!j.url) throw new Error('sin URL de audio');
        const headers = { ...(j.http_headers || {}) };
        delete headers['Accept-Encoding'];
        resolve({ url: j.url, client: 'yt-dlp:' + client, headers, egress,
          mime: j.ext === 'webm' ? 'audio/webm' : 'audio/mp4' });
      } catch (e) {
        reject(new Error('yt-dlp (' + client + ') respuesta no válida: ' +
          e.message));
      }
    });
  });
}

exports.fetchResolvedStream = (resolved, options) =>
  egressService.fetchResolved(resolved, options);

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
  const skipYtClients = skip.filter(x => x.startsWith('yt-dlp:'))
    .map(x => x.slice('yt-dlp:'.length));
  let egressMode = 'direct';
  try {
    try {
      const value = await withResolveSlot(() => viaYtDlp(raw, quality, skipYtClients));
      egressMode = value.egress?.mode || 'direct';
      urlCache.set(cacheKey, { value, exp: Date.now() + TTL });
      negativeCache.delete(cacheKey);
      return value;
    } catch (e) {
      lastErr = e;
      if (e.code === 'YOUTUBE_BLOCKED' ||
          e.code === 'YOUTUBE_EGRESS_UNAVAILABLE') throw e;
    }
  } catch (e) {
    if (e.code === 'YOUTUBE_BLOCKED' ||
        e.code === 'YOUTUBE_EGRESS_UNAVAILABLE') throw e;
    lastErr = e;
  }

  // Con WARP/proxy, youtubei.js directo saldría por la IP bloqueada y
  // renovaría el 429: solo es plan B en modo directo.
  if (egressMode !== 'direct' || egressService.warpEnabled() ||
      process.env.YT_PROXY_URL) {
    const error = lastErr || new Error('No se encontró un formato de audio válido');
    // "Video unavailable" no se arregla en un minuto (geografía/cuenta):
    // caché negativa más larga para no repetir 2-3 peticiones por intento.
    const negativeMs = /video unavailable|this video is not available/i
      .test(error.message) ? 10 * 60 * 1000 : 60 * 1000;
    negativeCache.set(cacheKey, { error, exp: Date.now() + negativeMs });
    throw error;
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
        const value = { url: fmt.url, client, egress: egressService.directEgress(),
          mime: (fmt.mime_type || 'audio/mp4').split(';')[0] };
        urlCache.set(cacheKey, { value, exp: Date.now() + TTL });
        return value;
      }
    } catch (e) {
      lastErr = e;
      console.error('youtubei.js (' + client + '): ' +
        redactLog(e.message).slice(0, 300));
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


// Solo para tests locales con mocks (sin peticiones reales a YouTube).
if (process.env.NODE_ENV === 'test') {
  exports.__test = { redactLog, potAvailable, clientOrder, egressService };
}

// ==========================================
// 4. TENDENCIAS Y FEED
// ==========================================
exports.trending = async () => {
  const tracks = await audiusGet('/tracks/trending?limit=20');
  const normalized = tracks.map(fromAudius);
  return cache(normalized);
};