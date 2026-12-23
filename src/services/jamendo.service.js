// Jamendo: catálogo independiente con API oficial (client_id propio).
// Las canciones suenan completas en el reproductor de spotiSong desde
// los servidores de Jamendo; NO se cachean ni se descargan en el
// dispositivo (su licencia no lo permite) y siempre se muestra la
// atribución al artista con enlace a Jamendo.
// El client_id solo viene de JAMENDO_CLIENT_ID (.env / Render) y nunca
// se escribe en logs ni se envía al navegador.
const API = 'https://api.jamendo.com/v3.0';
const TIMEOUT_MS = 8000;
const UA = 'spotiSong/1.0 (Jamendo; contacto: soporte en la app)';

const cache = new Map(); // clave -> { at, ttl, value }
function cached(key, ttl, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.value);
  return loader().then(value => {
    cache.set(key, { at: Date.now(), ttl, value });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return value;
  });
}

exports.configured = () => !!String(process.env.JAMENDO_CLIENT_ID || '').trim();

// Estanterías de la sección: populares + géneros/ánimos de Jamendo.
const SHELVES = [
  { key: 'popular', title: 'Populares ahora',
    subtitle: 'Lo más escuchado entre artistas independientes',
    params: { order: 'popularity_total' } },
  { key: 'pop', title: 'Pop independiente',
    subtitle: 'Melodías para cantar y bailar', params: { tags: 'pop' } },
  { key: 'rock', title: 'Rock independiente',
    subtitle: 'Guitarras con energía', params: { tags: 'rock' } },
  { key: 'latin', title: 'Ritmos latinos',
    subtitle: 'Sabor latino de artistas independientes',
    params: { tags: 'latin' } },
  { key: 'chill', title: 'Para relajarte',
    subtitle: 'Chill para bajar el ritmo', params: { tags: 'chillout' } },
  { key: 'jazz', title: 'Jazz y clásica',
    subtitle: 'Para escuchar con calma', params: { tags: 'jazz' } }
];
exports.SHELVES = SHELVES;

const clean = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);

function normalize(raw) {
  if (!raw || !raw.id) return null;
  const audio = String(raw.audio || '');
  // Solo audio HTTPS de Jamendo: nada de URLs raras en el reproductor.
  if (!/^https:\/\//i.test(audio)) return null;
  const genres = raw.musicinfo?.tags?.genres;
  return {
    id: 'jamendo:' + raw.id,
    source: 'jamendo',
    title: clean(raw.name, 120) || 'Sin título',
    artist: clean(raw.artist_name, 80) || 'Artista Jamendo',
    album: clean(raw.album_name, 120),
    cover: /^https:\/\//i.test(String(raw.image || '')) ? raw.image : '',
    duration: Math.max(0, Math.round(Number(raw.duration) || 0)),
    genre: Array.isArray(genres) ? clean(genres[0], 40) : '',
    streamUrl: audio,
    shareUrl: /^https:\/\//i.test(String(raw.shareurl || ''))
      ? raw.shareurl : 'https://www.jamendo.com/track/' + raw.id
  };
}

async function apiTracks(params, limit) {
  const clientId = String(process.env.JAMENDO_CLIENT_ID || '').trim();
  if (!clientId) return null; // sin configurar: estado limpio, sin llamar
  const qs = new URLSearchParams({
    client_id: clientId, format: 'json',
    limit: String(Math.min(50, Math.max(1, limit || 20))),
    include: 'musicinfo', audioformat: 'mp32',
    order: 'popularity_total', ...params
  });
  const r = await fetch(API + '/tracks/?' + qs, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!r.ok) throw new Error('Jamendo respondió ' + r.status);
  const data = await r.json();
  if (data?.headers?.status === 'failed') {
    // El mensaje de Jamendo puede citar la petición: no se propaga.
    throw new Error('Jamendo rechazó la petición');
  }
  const seen = new Set();
  return (Array.isArray(data?.results) ? data.results : [])
    .map(normalize)
    .filter(t => t && !seen.has(t.id) && seen.add(t.id));
}

// Portada de la sección: estanterías en paralelo; si una falla, las
// demás siguen. Sin client_id devuelve configured:false sin llamar.
exports.home = async () => {
  if (!exports.configured()) return { configured: false, shelves: [] };
  return cached('home', 10 * 60e3, async () => {
    const settled = await Promise.allSettled(SHELVES.map(async shelf => ({
      key: shelf.key, title: shelf.title,
      subtitle: shelf.subtitle || '',
      tracks: await apiTracks(shelf.params, 20)
    })));
    const shelves = settled
      .filter(s => s.status === 'fulfilled' && s.value.tracks?.length)
      .map(s => s.value);
    if (!shelves.length) throw new Error('Jamendo no devolvió canciones');
    return { configured: true, shelves };
  });
};

exports.search = (q, limit) => {
  if (!exports.configured()) {
    return Promise.resolve({ configured: false, tracks: [] });
  }
  const key = 'search|' + q.toLowerCase() + '|' + limit;
  return cached(key, 5 * 60e3, async () => ({
    configured: true,
    tracks: await apiTracks({ search: q }, limit)
  }));
};
