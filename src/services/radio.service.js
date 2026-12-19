// Radios en vivo: directorio público Radio Browser (sin clave).
// Solo se consulta su API; el audio sale directo de la emisora al
// dispositivo cuando el stream es HTTPS. Los streams HTTP antiguos se
// sirven por un proxy autenticado y acotado (ver radio.routes.js),
// porque el navegador bloquearía el contenido mixto en la app HTTPS.
const dns = require('dns').promises;
const net = require('net');

const UA = 'spotiSong/1.0 (radios en vivo; contacto: soporte en la app)';
const FALLBACK_HOSTS = ['de1.api.radio-browser.info'];
const TIMEOUT_MS = 8000;

let hostsCache = { at: 0, hosts: FALLBACK_HOSTS };
const cache = new Map(); // clave -> { at, ttl, value }

function cached(key, ttl, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.value);
  return loader().then(value => {
    cache.set(key, { at: Date.now(), ttl, value });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return value;
  });
}

async function hosts() {
  if (Date.now() - hostsCache.at < 6 * 3600e3) return hostsCache.hosts;
  try {
    const r = await fetch('https://all.api.radio-browser.info/json/servers', {
      headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const list = r.ok ? await r.json() : [];
    const names = [...new Set((Array.isArray(list) ? list : [])
      .map(s => String(s.name || '').toLowerCase())
      .filter(n => /^[a-z0-9-]+\.api\.radio-browser\.info$/.test(n)))];
    if (names.length) hostsCache = { at: Date.now(), hosts: names };
  } catch { /* se queda el último espejo conocido */ }
  return hostsCache.hosts;
}

// Prueba los espejos en orden aleatorio; un fallo no tumba la vista.
async function api(path) {
  const list = [...await hosts()];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  let lastError;
  for (const host of list) {
    try {
      const r = await fetch('https://' + host + path, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (!r.ok) throw new Error('Radio Browser respondió ' + r.status);
      return await r.json();
    } catch (e) { lastError = e; }
  }
  throw lastError || new Error('Radio Browser no disponible');
}

const cleanName = name => String(name || '')
  .replace(/\s+/g, ' ').trim().slice(0, 90) || 'Emisora sin nombre';

// Codecs que los navegadores actuales reproducen en un <audio>.
// OGG/Opus se excluyen: iOS Safari no los soporta y darían error.
const PLAYABLE_CODECS = new Set(['MP3', 'AAC', 'AAC+']);

function normalize(raw) {
  if (!raw || !raw.stationuuid) return null;
  const url = String(raw.url_resolved || raw.url || '');
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  const codec = String(raw.codec || '').toUpperCase();
  const hls = raw.hls === 1 || /\.m3u8(\?|$)/i.test(parsed.pathname);
  if (!hls && !PLAYABLE_CODECS.has(codec)) return null;
  if (raw.lastcheckok !== 1) return null;
  const favicon = String(raw.favicon || '');
  return {
    id: raw.stationuuid,
    name: cleanName(raw.name),
    country: String(raw.country || '').slice(0, 60),
    countrycode: String(raw.countrycode || '').toUpperCase().slice(0, 2),
    state: String(raw.state || '').replace(/\s+/g, ' ').trim().slice(0, 60),
    language: String(raw.language || '').split(',')[0].trim().slice(0, 30),
    tags: String(raw.tags || '').split(',').map(t => t.trim().toLowerCase())
      .filter(Boolean).slice(0, 4),
    codec: codec || (hls ? 'HLS' : ''),
    bitrate: Number(raw.bitrate) || 0,
    votes: Number(raw.votes) || 0,
    clickcount: Number(raw.clickcount) || 0,
    hls,
    // Solo logos HTTPS: uno HTTP sería contenido mixto bloqueado.
    logo: /^https:\/\//i.test(favicon) ? favicon : '',
    homepage: /^https?:\/\//i.test(String(raw.homepage || ''))
      ? String(raw.homepage) : '',
    secure: parsed.protocol === 'https:'
  };
}

function dedupe(stations) {
  const seen = new Set();
  return stations.filter(s => {
    if (!s) return false;
    const key = s.id;
    const nameKey = s.name.toLowerCase() + '|' + s.countrycode;
    if (seen.has(key) || seen.has(nameKey)) return false;
    seen.add(key); seen.add(nameKey);
    return true;
  });
}

exports.countries = () => cached('countries', 6 * 3600e3, async () => {
  const list = await api('/json/countries?order=stationcount&reverse=true');
  return (Array.isArray(list) ? list : [])
    .filter(c => /^[A-Z]{2}$/.test(String(c.iso_3166_1 || '')) &&
      Number(c.stationcount) > 0)
    .map(c => ({
      code: c.iso_3166_1,
      name: String(c.name || c.iso_3166_1).slice(0, 60),
      count: Number(c.stationcount) || 0
    }));
});

exports.stations = ({ country, q, tag, limit, offset }) => {
  const key = ['stations', country, q.toLowerCase(), tag, limit, offset].join('|');
  return cached(key, 5 * 60e3, async () => {
    const params = new URLSearchParams({
      hidebroken: 'true', order: 'clickcount', reverse: 'true',
      // Se piden de más: al filtrar codecs no reproducibles y duplicados
      // la página debe seguir viniendo llena.
      limit: String(Math.min(160, limit + 40)), offset: String(offset)
    });
    if (country) params.set('countrycode', country);
    if (q) params.set('name', q);
    if (tag) params.set('tag', tag);
    const list = await api('/json/stations/search?' + params);
    const stations = dedupe((Array.isArray(list) ? list : []).map(normalize));
    return {
      stations: stations.slice(0, limit),
      hasMore: stations.length > limit
    };
  });
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
exports.isUuid = id => UUID_RE.test(String(id || ''));

// Registra la escucha en Radio Browser (recomendado por su API para
// alimentar las "más sonadas") y devuelve la URL vigente del stream.
// La URL no se expone al cliente si es HTTP: irá por el proxy propio.
exports.registerClick = async id => {
  const data = await api('/json/url/' + encodeURIComponent(id));
  const url = String(data?.url || '');
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  cache.set('stream:' + id, { at: Date.now(), ttl: 10 * 60e3, value: url });
  return { secure: parsed.protocol === 'https:', url };
};

// URL vigente sin registrar click (para el proxy): primero la de la
// escucha reciente y, si no, la ficha de la emisora.
exports.streamUrl = async id => {
  const hit = cache.get('stream:' + id);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value;
  const list = await api('/json/stations/byuuid/' + encodeURIComponent(id));
  const raw = Array.isArray(list) ? list[0] : null;
  const station = normalize(raw);
  if (!station) return null;
  const url = String(raw.url_resolved || raw.url || '');
  cache.set('stream:' + id, { at: Date.now(), ttl: 10 * 60e3, value: url });
  return url;
};

// --- Protección SSRF del proxy de streams HTTP ---
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' ||
    v.startsWith('fe8') || v.startsWith('fe9') ||
    v.startsWith('fea') || v.startsWith('feb') ||
    v.startsWith('fc') || v.startsWith('fd') ||
    v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') ||
    v.startsWith('::ffff:192.168.');
}

// Valida que la URL sea pública antes de conectar. Se repite en cada
// redirección. Queda el riesgo residual de DNS rebinding entre la
// comprobación y la conexión; se acota porque la URL solo puede venir
// de la ficha de Radio Browser, el acceso exige sesión y hay límites
// de concurrencia por usuario.
exports.assertPublicUrl = async rawUrl => {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Protocolo no permitido');
  }
  if (url.username || url.password) throw new Error('URL con credenciales');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') ||
      host.endsWith('.internal')) {
    throw new Error('Destino no permitido');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Destino no permitido');
    return url;
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some(r => isPrivateIp(r.address))) {
    throw new Error('Destino no permitido');
  }
  return url;
};
