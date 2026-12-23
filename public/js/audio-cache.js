// Caché automática de audio en el dispositivo.
// Reutiliza la caché "offline-audio" de las descargas Premium: lo guardado
// por cualquiera de las dos vías se reproduce sin pedirlo al servidor.
const AudioCache = (() => {
  const CACHE = 'offline-audio';
  const META_KEY = 'ss_audio_cache_meta_v1';
  const LIMIT_BYTES = 500 * 1024 * 1024;
  const MAX_TRACK_BYTES = 32 * 1024 * 1024;
  const inflight = new Map();

  const supported = () => 'caches' in window;
  const keyFor = id => '/offline/' + id;
  const enabled = () => State.user?.settings?.autoAudioCache !== false;

  const loadMeta = () => {
    try { return JSON.parse(localStorage.getItem(META_KEY) || '{}'); }
    catch { return {}; }
  };
  const saveMeta = meta => {
    try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch {}
  };
  const touch = (key, patch = {}) => {
    const meta = loadMeta();
    meta[key] = { ...(meta[key] || {}), ...patch, last: Date.now() };
    saveMeta(meta);
    return meta[key];
  };

  const validAudio = (blob, type = '') => {
    const mime = String(blob?.type || type || '').toLowerCase();
    return blob && blob.size >= 50 * 1024 && blob.size <= MAX_TRACK_BYTES &&
      (/^(audio|video)\//.test(mime) || mime === 'application/octet-stream');
  };

  async function entries() {
    if (!supported()) return [];
    const cache = await caches.open(CACHE);
    const meta = loadMeta();
    const out = [];
    for (const request of await cache.keys()) {
      const key = new URL(request.url).pathname;
      let item = meta[key];
      if (!item?.size) {
        const hit = await cache.match(request);
        const blob = hit ? await hit.clone().blob().catch(() => null) : null;
        item = touch(key, { size: blob?.size || 0,
          source: item?.source || 'premium' });
      }
      out.push({ key, request, size: item.size || 0,
        last: item.last || 0, source: item.source || 'premium' });
    }
    return out;
  }

  async function trim(protectKey = '') {
    if (!supported()) return;
    const cache = await caches.open(CACHE);
    let list = await entries();
    let total = list.reduce((sum, x) => sum + x.size, 0);
    if (total <= LIMIT_BYTES) return;
    // Primero automáticas antiguas; las descargas Premium solo si aún sobra.
    list.sort((a, b) =>
      (a.source === b.source ? a.last - b.last
        : a.source === 'auto' ? -1 : 1));
    const meta = loadMeta();
    for (const item of list) {
      if (total <= LIMIT_BYTES) break;
      if (item.key === protectKey) continue;
      await cache.delete(item.request);
      delete meta[item.key];
      total -= item.size;
    }
    saveMeta(meta);
  }

  async function getObjectUrl(track) {
    // Jamendo no permite caché offline; los podcasts tampoco entran.
    if (!supported() || !track?.id || track.source === 'jamendo') return null;
    try {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(keyFor(track.id));
      if (!hit) return null;
      const blob = await hit.blob();
      if (!validAudio(blob, hit.headers.get('content-type'))) {
        await cache.delete(keyFor(track.id));
        return null;
      }
      touch(keyFor(track.id), { size: blob.size, title: track.title || '',
        artist: track.artist || '', cover: track.cover || '',
        trackSource: track.source || '' });
      return URL.createObjectURL(blob);
    } catch { return null; }
  }

  async function put(track, response, source) {
    if (!supported() || !track?.id || !response?.ok ||
        track.source === 'jamendo') return false;
    const type = response.headers.get('content-type') || '';
    if (!/^(audio|video)\//i.test(type) &&
        !/application\/octet-stream/i.test(type)) return false;
    const declared = Number(response.headers.get('content-length')) || 0;
    if (declared && (declared < 50 * 1024 || declared > MAX_TRACK_BYTES)) {
      return false;
    }
    const blob = await response.blob();
    if (!validAudio(blob, type)) return false;
    const cache = await caches.open(CACHE);
    const key = keyFor(track.id);
    await cache.put(key, new Response(blob, { headers: {
      'Content-Type': blob.type || type || 'audio/mp4',
      'Content-Length': String(blob.size),
      'X-spotiSong-Cache': source
    } }));
    touch(key, { size: blob.size, source, title: track.title || '',
      artist: track.artist || '', cover: track.cover || '',
      trackSource: track.source || '' });
    navigator.storage?.persist?.().catch(() => {});
    await trim(key);
    return true;
  }

  // Descarga en segundo plano tras escuchar >30 s. La URL firmada del
  // servidor se reutiliza unos minutos, así no se repite la resolución
  // yt-dlp; solo baja el audio completo una vez.
  function maybeStore(track, url) {
    if (!enabled() || !supported() || !track?.id ||
        track.source === 'jamendo' || inflight.has(track.id)) {
      return Promise.resolve(false);
    }
    const task = (async () => {
      const cache = await caches.open(CACHE);
      if (await cache.match(keyFor(track.id))) return true;
      const response = await fetch(url, { credentials: 'same-origin' });
      return put(track, response, 'auto');
    })().catch(() => false).finally(() => inflight.delete(track.id));
    inflight.set(track.id, task);
    return task;
  }

  // Lo guardado en este dispositivo, para la biblioteca: título y
  // artista salen de lo que se guardó al descargar/escuchar.
  async function list() {
    const meta = loadMeta();
    return (await entries())
      .map(item => {
        const m = meta[item.key] || {};
        return {
          id: item.key.replace('/offline/', ''),
          title: m.title || 'Canción guardada',
          artist: m.artist || '',
          cover: m.cover || '',
          source: m.trackSource || '',
          size: item.size || 0,
          last: item.last || 0,
          kind: item.source || 'premium'
        };
      })
      .sort((a, b) => b.last - a.last);
  }

  async function stats() {
    const list = await entries();
    return {
      count: list.length,
      bytes: list.reduce((sum, x) => sum + x.size, 0),
      autoCount: list.filter(x => x.source === 'auto').length,
      autoBytes: list.filter(x => x.source === 'auto')
        .reduce((sum, x) => sum + x.size, 0),
      limitBytes: LIMIT_BYTES
    };
  }

  async function clear(source = '') {
    if (!supported()) return;
    if (!source) {
      await caches.delete(CACHE);
      saveMeta({});
      return;
    }
    const cache = await caches.open(CACHE);
    const meta = loadMeta();
    for (const item of await entries()) {
      if (item.source !== source) continue;
      await cache.delete(item.request);
      delete meta[item.key];
    }
    saveMeta(meta);
  }

  return { supported, enabled, getObjectUrl, maybeStore, put, list, stats, clear,
    limitBytes: LIMIT_BYTES };
})();
