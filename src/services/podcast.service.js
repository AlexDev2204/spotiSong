// Podcasts: catálogo vía iTunes Search API (sin clave) para España y
// Colombia; episodios parseando el RSS del programa en el servidor.
// El audio NO se realoja: suena directo desde el origen del podcast.
// Solo los enclosures HTTP (contenido mixto en la app HTTPS) pasan por
// un proxy autenticado y acotado, y la URL nunca viene del cliente:
// se resuelve desde el RSS que el servidor acaba de leer.
// Seguridad RSS: solo http/https públicos (assertPublicUrl de radios,
// repetido en cada redirección), límite de tamaño y timeout, parseo
// XML propio y acotado sin dependencias nuevas.
const crypto = require('crypto');
const { assertPublicUrl } = require('./radio.service');

const UA = 'spotiSong/1.0 (podcasts; contacto: soporte en la app)';
const TIMEOUT_MS = 10000;
const MAX_FEED_BYTES = 3 * 1024 * 1024;
const MAX_EPISODES = 100;
const COUNTRIES = new Set(['ES','CO','MX','AR','CL','PE','VE','EC',
  'GT','US','GB','BR','PT','FR','DE','IT','CA','AU']);
exports.COUNTRIES = COUNTRIES;
// Categorías principales del catálogo (IDs verificados con llamadas
// reales al top por género y a la búsqueda con genreId).
const GENRES = new Set([1303,1489,1545,1487,1488,1321,1318,1512,
  1310,1324,1304,1533,1301,1483,1305,1309,1314]);
exports.GENRES = GENRES;
const genreOf = g => GENRES.has(Number(g)) ? Number(g) : 0;

const cache = new Map();
function cached(key, ttl, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.value);
  return loader().then(value => {
    cache.set(key, { at: Date.now(), ttl, value });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return value;
  });
}

// Enclosures HTTP conocidos (hash -> URL) para el proxy acotado.
// Vive en memoria: si el servidor reinicia, se vuelve a abrir el
// programa y se repuebla; nunca se acepta una URL del cliente.
const httpEnclosures = new Map();
const enclosureKey = url =>
  crypto.createHash('sha256').update(url).digest('hex').slice(0, 24);
exports.httpEnclosureUrl = key => {
  const hit = httpEnclosures.get(String(key || ''));
  if (!hit || Date.now() - hit.at > 6 * 3600e3) return null;
  return hit.url;
};

const clean = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const httpsOnly = v => /^https:\/\//i.test(String(v || '')) ? String(v) : '';

function normalizeShow(raw, country) {
  const id = String(raw?.collectionId || raw?.trackId || '');
  const feedUrl = String(raw?.feedUrl || '');
  if (!/^\d+$/.test(id) || !/^https?:\/\//i.test(feedUrl)) return null;
  return {
    id, country,
    title: clean(raw.collectionName || raw.trackName, 120) || 'Podcast',
    author: clean(raw.artistName, 80),
    cover: httpsOnly(raw.artworkUrl600 || raw.artworkUrl100),
    genre: clean(raw.primaryGenreName, 40),
    episodes: Number(raw.trackCount) || 0,
    appleUrl: httpsOnly(raw.collectionViewUrl)
  };
}

async function itunes(path) {
  const r = await fetch('https://itunes.apple.com' + path, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!r.ok) throw new Error('iTunes respondió ' + r.status);
  return r.json();
}

exports.search = (q, country, limit, genre) => {
  const cc = COUNTRIES.has(country) ? country : 'ES';
  const gid = genreOf(genre);
  const key = ['search', cc, q.toLowerCase(), limit, gid].join('|');
  return cached(key, 15 * 60e3, async () => {
    const qs = new URLSearchParams({
      term: q, country: cc, media: 'podcast', entity: 'podcast',
      limit: String(limit),
      ...(gid ? { genreId: String(gid) } : {})
    });
    const data = await itunes('/search?' + qs);
    const seen = new Set();
    const shows = (Array.isArray(data?.results) ? data.results : [])
      .map(r => normalizeShow(r, cc))
      .filter(s => s && !seen.has(s.id) && seen.add(s.id));
    return { shows };
  });
};

// Top del país: lista de iTunes + lookup por lotes para obtener feedUrl.
exports.top = (country, limit, genre) => {
  const cc = COUNTRIES.has(country) ? country : 'ES';
  const gid = genreOf(genre);
  const key = 'top|' + cc + '|' + limit + '|' + gid;
  return cached(key, 30 * 60e3, async () => {
    const data = await itunes('/' + cc.toLowerCase() +
      '/rss/toppodcasts/limit=' + limit +
      (gid ? '/genre=' + gid : '') + '/json');
    const entries = data?.feed?.entry;
    const ids = (Array.isArray(entries) ? entries : [entries])
      .map(e => String(e?.id?.attributes?.['im:id'] || ''))
      .filter(id => /^\d+$/.test(id));
    if (!ids.length) return { shows: [] };
    const lookup = await itunes('/lookup?id=' + ids.join(',') +
      '&country=' + cc + '&entity=podcast');
    const byId = new Map((lookup?.results || [])
      .map(r => [String(r.collectionId || r.trackId), r]));
    const shows = ids
      .map(id => normalizeShow(byId.get(id), cc))
      .filter(Boolean);
    return { shows };
  });
};

// --- RSS: descarga acotada con revalidación SSRF en cada salto ---
async function fetchFeed(rawUrl) {
  let url = rawUrl;
  for (let hop = 0; hop <= 3; hop++) {
    const target = await assertPublicUrl(url);
    const r = await fetch(target, {
      redirect: 'manual',
      headers: { 'User-Agent': UA,
        Accept: 'application/rss+xml,application/xml,text/xml,*/*;q=0.8' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const location = r.headers.get('location');
      r.body?.cancel().catch(() => {});
      if (!location || hop === 3) throw new Error('El feed redirige demasiado');
      url = new URL(location, target).href;
      continue;
    }
    if (!r.ok || !r.body) throw new Error('El feed respondió ' + r.status);
    const declared = Number(r.headers.get('content-length')) || 0;
    if (declared > MAX_FEED_BYTES) {
      r.body.cancel().catch(() => {});
      throw new Error('Feed demasiado grande');
    }
    const reader = r.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_FEED_BYTES) {
        reader.cancel().catch(() => {});
        throw new Error('Feed demasiado grande');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error('El feed redirige demasiado');
}

// --- Parseo XML acotado (sin dependencias) ---
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  nbsp: ' ' };
function decodeEntities(text) {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCodePoint(Math.min(0x10ffff, parseInt(h, 16))))
    .replace(/&#(\d+);/g, (_, d) =>
      String.fromCodePoint(Math.min(0x10ffff, Number(d))))
    .replace(/&([a-z]+);/gi, (m, name) =>
      ENTITIES[name.toLowerCase()] ?? m);
}
const stripTags = text => {
  // CDATA primero: si no, el contenido entre <![CDATA[ ]]> se
  // confundiría con una etiqueta y se perdería (títulos iVoox).
  const cdata = [];
  const protectedText = String(text || '').replace(
    /<!\[CDATA\[([\s\S]*?)\]\]>/g,
    (_, inner) => '\u0001' + (cdata.push(inner) - 1) + '\u0002');
  return decodeEntities(protectedText.replace(/<[^>]*>/g, ' '))
    .replace(/\u0001(\d+)\u0002/g, (_, i) => cdata[Number(i)] || '');
};

function tagText(block, names) {
  for (const name of names) {
    const m = block.match(new RegExp(
      '<' + name.replace(':', '\\:') + '(?:\\s[^>]*)?>([\\s\\S]*?)</' +
      name.replace(':', '\\:') + '>', 'i'));
    if (m) return stripTags(m[1]).replace(/\s+/g, ' ').trim();
  }
  return '';
}
function attr(block, tag, name) {
  const m = block.match(new RegExp(
    '<' + tag.replace(':', '\\:') + '\\b[^>]*\\b' + name +
    '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i'));
  return m ? decodeEntities(m[1] ?? m[2] ?? '') : '';
}
function parseDuration(value) {
  const parts = String(value || '').trim().split(':').map(Number);
  if (!parts.length || parts.some(n => !isFinite(n))) return 0;
  return Math.round(parts.reduce((acc, n) => acc * 60 + n, 0));
}

function parseFeed(xml, show) {
  const channel = xml.split(/<item[\s>]/i)[0] || '';
  const description = clean(
    tagText(channel, ['description', 'itunes:summary']), 600);
  const channelImage = attr(channel, 'itunes:image', 'href') ||
    tagText(channel, ['url']);
  const items = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  const episodes = [];
  for (const item of items.slice(0, MAX_EPISODES)) {
    const audioUrl = attr(item, 'enclosure', 'url');
    const type = attr(item, 'enclosure', 'type').toLowerCase();
    if (!/^https?:\/\//i.test(audioUrl)) continue;
    if (type && !/^(audio\/|application\/(octet-stream|ogg))/.test(type)) {
      continue;
    }
    let parsed;
    try { parsed = new URL(audioUrl); } catch { continue; }
    if (parsed.username || parsed.password) continue;
    const secure = parsed.protocol === 'https:';
    const episode = {
      id: clean(tagText(item, ['guid']), 200) || audioUrl,
      title: clean(tagText(item, ['title']), 160) || 'Episodio',
      description: clean(
        tagText(item, ['description', 'itunes:summary']), 400),
      publishedAt: (() => {
        const d = new Date(tagText(item, ['pubDate']));
        return isNaN(d) ? '' : d.toISOString();
      })(),
      duration: parseDuration(tagText(item, ['itunes:duration'])),
      cover: httpsOnly(attr(item, 'itunes:image', 'href')) ||
        httpsOnly(channelImage) || show.cover,
      // HTTPS: directo del origen. HTTP: proxy acotado por hash,
      // sin exponer ni aceptar URLs del cliente.
      audioUrl: secure ? audioUrl : '',
      proxyKey: secure ? '' : enclosureKey(audioUrl)
    };
    if (!secure) {
      httpEnclosures.set(episode.proxyKey,
        { url: audioUrl, at: Date.now() });
      if (httpEnclosures.size > 2000) {
        httpEnclosures.delete(httpEnclosures.keys().next().value);
      }
    }
    episodes.push(episode);
  }
  return { description, episodes };
}

// Detalle: el feedUrl sale del lookup de iTunes en el servidor,
// nunca de un parámetro del cliente.
exports.show = (id, country) => {
  const cc = COUNTRIES.has(country) ? country : 'ES';
  return cached('show|' + cc + '|' + id, 15 * 60e3, async () => {
    const data = await itunes('/lookup?id=' + encodeURIComponent(id) +
      '&country=' + cc + '&entity=podcast');
    const raw = (data?.results || [])[0];
    const show = normalizeShow(raw, cc);
    if (!show) return null;
    const xml = await fetchFeed(raw.feedUrl);
    const { description, episodes } = parseFeed(xml, show);
    return { show: { ...show, description }, episodes };
  });
};

exports.assertPublicUrl = assertPublicUrl;
exports._parseFeedForTest = parseFeed;
