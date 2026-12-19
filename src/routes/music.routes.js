const router = require('express').Router();
const { Readable } = require('stream');
const { requireAuth } = require('../middleware/auth');
const provider = require('../services/music.provider');
const Announcement = require('../models/Announcement');
const User = require('../models/User');
const recomendations = require('../services/recommendations.service');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const UA = {
  ANDROID_VR: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
  IOS: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)'
};

router.get('/search', requireAuth, async (req, res) => {
  const q = (req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json([]);
  try { res.json(await provider.search(q)); }
  catch (e) { console.error('search error:', e.message); res.status(502).json({ error: 'La búsqueda falló, inténtalo de nuevo' }); }
});

router.get('/trending', requireAuth, async (req, res) => {
  try {
    const tracks = await provider.trending();
    res.json(tracks);
  } catch (error) {
    console.error('Error al obtener tendencias:', error.message);
    res.status(500).json({ error: 'No se pudieron cargar las tendencias' });
  }
});

// Proxy de audio con soporte de Range (seek e iOS) y reintento con otro cliente de YouTube
router.get('/stream/:id', requireAuth, async (req, res) => {
  const id = req.params.id;
  if (!/^(yt|au):[\w-]+$/.test(id)) return res.status(400).json({ error: 'ID inválido' });

  // Un único controlador: si el usuario salta de canción o cierra, se corta la descarga
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());

  const tried = [];
  try {
    // yt-dlp -> clientes de youtubei.js (ANDROID_VR, IOS, ...) como plan B
    for (let attempt = 0; attempt < 2; attempt++) {
      const quality = ['low', 'normal', 'high'].includes(req.query.q) ? req.query.q : 'normal';
      const resolved = await provider.resolveStream(id, tried, quality);
      const { url, mime, client, headers, egress } = resolved;
      if (client) tried.push(client);

      // Misma salida que resolvió la URL firmada (WARP/proxy/directo).
      const up = await provider.fetchResolvedStream(resolved, {
        signal: ctrl.signal,
        headers: {
          ...(headers || { 'User-Agent': UA[client] || BROWSER_UA }),
          Range: req.headers.range || 'bytes=0-'
        }
      });
      console.log(`stream ${id} [${client || 'audius'} vía ${egress?.label || 'directo'}] -> ${up.status} ${up.headers.get('content-type')}`);

      if (!up.ok && up.status !== 206) {
        try { up.body?.cancel?.().catch?.(() => {}); up.body?.destroy?.(); } catch {}
        // URL caducada o bloqueada: olvidarla y probar otro método (solo YouTube)
        if (client && [403, 404, 410].includes(up.status)) { provider.forget(id); const i=tried.indexOf(client); if(i>=0) tried.splice(i,1); continue; }
        return res.status(502).json({ error: 'El origen respondió ' + up.status });
      }

      res.status(up.status);
      res.set('Content-Type', up.headers.get('content-type') || mime);
      res.set('Cache-Control', 'no-store');
      for (const h of ['content-length', 'content-range', 'accept-ranges'])
        if (up.headers.get(h)) res.set(h, up.headers.get(h));
      if (!up.headers.get('accept-ranges')) res.set('Accept-Ranges', 'bytes');

      const body = typeof up.body?.pipe === 'function' ? up.body : Readable.fromWeb(up.body);
      body.on('error', () => res.end());
      return body.pipe(res);
    }
    res.status(502).json({ error: 'No se pudo obtener el audio' });
  } catch (e) {
    if (e.name === 'AbortError') return;            // cliente cerró la conexión
    console.error('stream error:', e.message);
    if (!res.headersSent) {
      const blocked = e.code === 'YOUTUBE_BLOCKED' || e.code === 'YOUTUBE_EGRESS_UNAVAILABLE';
      res.status(blocked ? 503 : 502).json({
        error: blocked
          ? e.code === 'YOUTUBE_EGRESS_UNAVAILABLE' ? 'La salida segura para YouTube aún no está lista. Prueba en unos segundos, una canción guardada o Audius.' : 'YouTube está limitando temporalmente la reproducción. Prueba una canción guardada o Audius.'
          : 'No se pudo reproducir',
        retryAfterSeconds: e.retryAfterSeconds || undefined
      });
    }
  }
});

// Registrar interacción para adaptar el perfil (estilo TikTok)
const recommendationService = require('../services/recommendations.service');

// Feed personalizado para el Home (Sugerencias estilo YouTube/TikTok)
router.get('/feed', requireAuth, async (req, res) => {
  try {
    const userId = req.uid;
    const me = await User.findById(userId).select('excludedTracks').lean();
    const excluded = new Set(me?.excludedTracks || []);
    const feed = (await recommendationService.getPersonalizedFeed(userId))
      .filter(t => !excluded.has(t.id));
    if (feed.length >= 8) return res.json(feed);
    const seen = new Set(feed.map(t => t.id));
    const extra = (await provider.trending().catch(() => []))
      .filter(t => !seen.has(t.id) && !excluded.has(t.id));
    res.json([...feed, ...extra].slice(0, 20));
  } catch (error) {
    console.error('Error en ruta /feed:', error.message);
    try { res.json(await provider.trending()); }
    catch { res.json([]); }
  }
});

// Registrar cuando el usuario reproduce una pista
router.post('/interaction', requireAuth, async (req, res) => {
  try {
    const userId = req.uid;
    const { trackId } = req.body;
    
    if (!trackId) {
      return res.status(400).json({ error: 'trackId es requerido' });
    }

    // Llamamos al servicio de recomendaciones de forma segura
    await recommendationService.trackInteraction(userId, trackId);
    res.json({ success: true });
  } catch (error) {
    console.error('Error en /api/music/interaction:', error.message);
    // Devolvemos 200 de todas formas o un 500 controlado para que el reproductor no se detenga
    res.status(200).json({ success: false, message: 'Interacción omitida' });
  }
});
// Página de artista: populares, álbumes y artistas relacionados
router.get('/artist', requireAuth, async (req, res) => {
  const name = String(req.query.name || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Artista requerido' });
  try {
    const results = await provider.search(name);
    const norm = x => (x || '').toLowerCase();
    const own = results.filter(t => norm(t.artist).includes(norm(name)) || norm(name).includes(norm(t.artist)));
    const tracks = (own.length >= 3 ? own : results).slice(0, 20);
    const albums = [...new Map(tracks.filter(t => t.album)
      .map(t => [norm(t.album), { title: t.album, artist: t.artist, cover: t.cover }])).values()];
    const related = [...new Map(results
      .filter(t => norm(t.artist) !== norm(name))
      .map(t => [norm(t.artist), { name: t.artist, cover: t.cover }])).values()].slice(0, 8);
    res.json({ name, cover: tracks[0]?.cover || '', tracks, albums, related });
  } catch (e) {
    console.error('artist error:', e.message);
    res.status(502).json({ error: 'No se pudo cargar el artista' });
  }
});

// Página de álbum: canciones del álbum buscadas en las fuentes
router.get('/album', requireAuth, async (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 100);
  const artist = String(req.query.artist || '').trim().slice(0, 80);
  if (!title) return res.status(400).json({ error: 'Álbum requerido' });
  try {
    const results = await provider.search((title + ' ' + artist).trim());
    const norm = x => (x || '').toLowerCase();
    const own = results.filter(t => norm(t.album).includes(norm(title)) || norm(title).includes(norm(t.album)));
    const tracks = (own.length >= 2 ? own : results).slice(0, 30);
    res.json({
      title, artist: artist || tracks[0]?.artist || '',
      cover: tracks.find(t => norm(t.album) === norm(title))?.cover || tracks[0]?.cover || '',
      tracks
    });
  } catch (e) {
    console.error('album error:', e.message);
    res.status(502).json({ error: 'No se pudo cargar el álbum' });
  }
});

// Personalidad musical + alma gemela
router.get('/personality', requireAuth, async (req, res) => {
  try {
    const { getPersonality } = require('../services/personality.service');
    res.json(await getPersonality(req.uid));
  } catch (e) {
    console.error('personality error:', e.message);
    res.status(500).json({ error: 'No se pudo calcular tu personalidad musical' });
  }
});

// Match alma gemela: Premium, una sola vez, nombres solo tras aceptar
const SoulmateMatch = require('../models/SoulmateMatch');
const safeName = u => {
  const n = String(u?.displayName || '').trim();
  return n && !n.includes('@') ? n : 'Usuario spotiSong';
};
const isPremiumUser = u => u && (u.role === 'superadmin' ||
  (u.premium?.active && (!u.premium.until || u.premium.until > new Date())));

router.get('/soulmate/status', requireAuth, async (req, res) => {
  const me = await User.findById(req.uid);
  const sent = await SoulmateMatch.findOne({ from: req.uid }).lean();
  const received = await SoulmateMatch.findOne({ to: req.uid }).lean();
  const out = { premium: isPremiumUser(me), sent: !!sent,
    received: !!received, accepted: false };
  const match = sent?.status === 'accepted' ? sent
    : received?.status === 'accepted' ? received : null;
  if (match && out.premium) {
    const otherId = String(match.from) === String(req.uid) ? match.to : match.from;
    const other = await User.findById(otherId).select('displayName').lean();
    out.accepted = true;
    out.name = safeName(other);
  }
  res.json(out);
});

router.post('/soulmate/match', requireAuth, async (req, res) => {
  const me = await User.findById(req.uid);
  if (!isPremiumUser(me)) {
    return res.status(403).json({ error: 'El match es una ventaja Premium 👑' });
  }
  if (await SoulmateMatch.exists({ from: req.uid })) {
    return res.status(409).json({ error: 'Ya usaste tu único match.' });
  }
  const to = String(req.body?.to || '');
  if (!to || to === String(req.uid)) {
    return res.status(400).json({ error: 'Persona no válida.' });
  }
  await SoulmateMatch.create({ from: req.uid, to });
  res.json({ ok: true });
});

router.post('/soulmate/accept', requireAuth, async (req, res) => {
  const me = await User.findById(req.uid);
  if (!isPremiumUser(me)) {
    return res.status(403).json({ error: 'Aceptar el match es una ventaja Premium 👑' });
  }
  const match = await SoulmateMatch.findOne({ to: req.uid, status: 'pending' });
  if (!match) return res.status(404).json({ error: 'No tienes un match pendiente.' });
  match.status = 'accepted';
  await match.save();
  const other = await User.findById(match.from).select('displayName').lean();
  res.json({ ok: true, name: safeName(other) });
});

// Configuración pública de apoyo al servicio (donaciones)
router.get('/config', requireAuth, (req, res) => {
  res.json({
    donationUrl: process.env.DONATION_URL || process.env.PAYPAL_URL || '',
    donationMethods: [
      { id: 'kofi', group: '🌍 General', label: 'Tarjeta con Ko-fi',
        url: process.env.KOFI_URL || 'https://ko-fi.com/spotisong' },
      { id: 'paypal', group: '🌍 General', label: 'PayPal',
        url: process.env.PAYPAL_URL || 'https://paypal.me/spotisong' },
      { id: 'bizum', group: '🇪🇸 España', label: 'Bizum',
        phone: process.env.BIZUM_PHONE || '' },
      { id: 'nequi', group: '🇨🇴 Colombia', label: 'Nequi',
        phone: process.env.NEQUI_PHONE || '' }
    ],
    supportMessage: process.env.SUPPORT_MESSAGE ||
      'spotiSong se mantiene con cariño y servidores. Si te gusta, puedes ayudar a mantener el servicio donando aquí.'
  });
});

// Concursos para todos los usuarios
router.get('/contests/active', requireAuth, async (req, res) => {
  try {
    const { Contest } = require('../models/Contest');
    const { contestWithResults } = require('./admin.routes');
    const contest = await Contest.findOne({ status: 'active' }).sort({ createdAt: -1 }).lean();
    res.json(contest ? await contestWithResults(contest, req.uid) : null);
  } catch (e) {
    console.error('contest error:', e.message);
    res.json(null);
  }
});
router.get('/contests/:id', requireAuth, async (req, res) => {
  try {
    const { Contest } = require('../models/Contest');
    const { contestWithResults } = require('./admin.routes');
    const contest = await Contest.findById(req.params.id).lean();
    if (!contest || contest.status === 'draft') {
      return res.status(404).json({ error: 'Concurso no encontrado' });
    }
    res.json(await contestWithResults(contest, req.uid));
  } catch (e) {
    res.status(404).json({ error: 'Concurso no encontrado' });
  }
});
router.post('/contests/:id/vote', requireAuth, async (req, res) => {
  try {
    const { Contest, Vote } = require('../models/Contest');
    const { contestWithResults } = require('./admin.routes');
    const contest = await Contest.findById(req.params.id).lean();
    if (!contest || contest.status !== 'active' ||
        (contest.endsAt && contest.endsAt < new Date())) {
      return res.status(400).json({ error: 'Este concurso ya no acepta votos' });
    }
    const artist = String(req.body?.artist || '').trim();
    if (!contest.candidates.some(c => c.artist === artist)) {
      return res.status(400).json({ error: 'Ese artista no participa en el concurso' });
    }
    await Vote.findOneAndUpdate(
      { contest: contest._id, user: req.uid }, { artist }, { upsert: true });
    res.json(await contestWithResults(contest, req.uid));
  } catch (e) {
    console.error('vote error:', e.message);
    res.status(500).json({ error: 'No se pudo registrar tu voto' });
  }
});

// Letras sincronizadas vía LRCLIB (gratuito, sin clave)
router.get('/lyrics', requireAuth, async (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 120);
  const artist = String(req.query.artist || '').trim().slice(0, 80);
  if (!title) return res.status(400).json({ error: 'Canción requerida' });
  try {
    const url = 'https://lrclib.net/api/get?track_name=' + encodeURIComponent(title) +
      '&artist_name=' + encodeURIComponent(artist);
    const r = await fetch(url, { headers: { 'User-Agent': 'spotiSong (proyecto personal)' } });
    if (!r.ok) return res.json({ synced: [], plain: '' });
    const data = await r.json();
    const synced = String(data.syncedLyrics || '').split('\n').map(line => {
      const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s?(.*)$/);
      return m ? { time: Number(m[1]) * 60 + Number(m[2]), text: m[3] } : null;
    }).filter(Boolean);
    res.json({ synced, plain: data.plainLyrics || '' });
  } catch (e) {
    console.error('lyrics error:', e.message);
    res.json({ synced: [], plain: '' });
  }
});

// Wrapped: tu resumen musical
router.get('/wrapped', requireAuth, async (req, res) => {
  try {
    const User = require('../models/User');
    const { getPersonality } = require('../services/personality.service');
    const user = await User.findById(req.uid).select('history displayName').lean();
    const history = user?.history || [];
    const count = (key) => {
      const map = new Map();
      history.forEach(h => {
        const value = h.track?.[key];
        if (value) map.set(value, (map.get(value) || 0) + 1);
      });
      return [...map.entries()].sort((a, b) => b[1] - a[1])
        .slice(0, 5).map(([name, plays]) => ({ name, plays }));
    };
    const minutes = Math.round(history.reduce(
      (sum, h) => sum + (h.track?.duration || 0), 0) / 60);
    const personality = await getPersonality(req.uid).catch(() => null);
    res.json({
      name: user?.displayName || '',
      plays: history.length,
      minutes,
      uniqueArtists: new Set(history.map(h => h.track?.artist).filter(Boolean)).size,
      topArtists: count('artist'),
      topTracks: count('title'),
      topGenres: personality?.topGenres || [],
      archetype: personality?.archetype || null,
      soulmate: personality?.soulmate || null
    });
  } catch (e) {
    console.error('wrapped error:', e.message);
    res.status(500).json({ error: 'No se pudo generar tu Wrapped' });
  }
});

// Actividad de amigos: últimas escuchas de otros usuarios
router.get('/friends', requireAuth, async (req, res) => {
  try {
    const User = require('../models/User');
    const others = await User.find({ _id: { $ne: req.uid }, disabled: { $ne: true } })
      .select('displayName username history premium').limit(30).lean();
    const activity = others.flatMap(u => {
      const last = (u.history || []).slice(-3);
      return last.map(h => ({
        name: u.displayName || u.username,
        premium: !!u.premium?.active,
        track: h.track, at: h.at
      }));
    }).filter(x => x.track?.title)
      .sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 12);
    res.json(activity);
  } catch (e) {
    res.json([]);
  }
});


// ---- Fase 10: mixes diarios, radio y anuncios ----
router.get('/mixes', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.uid).lean();
    const genres = Object.entries(user?.preferences?.genres || {})
      .sort((a, b) => b[1] - a[1]).map(([g]) => g);
    const artists = Object.entries(user?.preferences?.artists || {})
      .sort((a, b) => b[1] - a[1]).map(([a]) => a);
    const seeds = [
      ...genres.slice(0, 3).map(g => ({ name: 'Mix ' + g, query: g + ' éxitos' })),
      ...artists.slice(0, 2).map(a => ({ name: 'Mix ' + a, query: a })),
      { name: 'Descubrimiento diario', query: 'éxitos 2026' },
      { name: 'Relax diario', query: 'chill relax' }
    ].slice(0, 6);
    const mixes = [];
    for (const seed of seeds) {
      const tracks = await provider.search(seed.query).catch(() => []);
      if (tracks.length) {
        mixes.push({ name: seed.name, cover: tracks[0].cover,
          tracks: tracks.slice(0, 20) });
      }
    }
    res.json(mixes);
  } catch (e) {
    console.error('mixes error:', e.message);
    res.json([]);
  }
});

router.get('/radio', requireAuth, async (req, res) => {
  const artist = String(req.query.artist || '').trim();
  const genre = String(req.query.genre || '').trim();
  const query = artist || genre || 'éxitos';
  try {
    const [a, b] = await Promise.all([
      provider.search(query).catch(() => []),
      provider.search(query + ' similar').catch(() => [])
    ]);
    const seen = new Set();
    const tracks = [...a, ...b].filter(t => {
      if (seen.has(t.id)) return false;
      seen.add(t.id); return true;
    }).sort(() => Math.random() - 0.5).slice(0, 30);
    res.json({ name: 'Radio ' + query, tracks });
  } catch {
    res.json({ name: 'Radio ' + query, tracks: [] });
  }
});

// Anuncios prudentes: el estado vive en la cuenta. Como máximo un modal
// cada 24 h; el resto queda en la campana sin interrumpir.
const announcementView = a => ({ id: String(a._id), title: a.title,
  text: a.text, createdAt: a.createdAt });

router.get('/announcements', requireAuth, async (req, res) => {
  const [list, user] = await Promise.all([
    Announcement.find({ active: true }).sort({ createdAt: -1 }).limit(10).lean(),
    User.findById(req.uid).select('announcementState').lean()
  ]);
  const state = user?.announcementState || {};
  const read = new Set((state.read || []).map(String));
  const announcements = list.map(a => ({ ...announcementView(a),
    read: read.has(String(a._id)) }));
  const now = Date.now();
  const canShowModal = (!state.snoozedUntil ||
      new Date(state.snoozedUntil).getTime() <= now) &&
    (!state.lastModalAt ||
      new Date(state.lastModalAt).getTime() <= now - 24 * 60 * 60 * 1000);
  res.json({
    announcements,
    modal: canShowModal ? announcements.find(a => !a.read) || null : null,
    unread: announcements.filter(a => !a.read).length
  });
});

// Migración única desde el antiguo localStorage del navegador.
router.post('/announcements/migrate', requireAuth, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : [])
    .map(String).filter(id => /^[a-f0-9]{24}$/i.test(id)))].slice(0, 50);
  if (!ids.length) return res.json({ ok: true, migrated: 0 });
  const existing = await Announcement.find({ _id: { $in: ids } })
    .select('_id').lean();
  if (existing.length) {
    await User.updateOne({ _id: req.uid }, {
      $addToSet: { 'announcementState.read': { $each: existing.map(a => a._id) } }
    });
  }
  res.json({ ok: true, migrated: existing.length });
});

router.post('/announcements/:id/shown', requireAuth, async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    return res.status(400).json({ error: 'Anuncio no válido' });
  }
  const exists = await Announcement.exists({ _id: req.params.id, active: true });
  if (!exists) return res.status(404).json({ error: 'Anuncio no encontrado' });
  await User.updateOne({ _id: req.uid },
    { $set: { 'announcementState.lastModalAt': new Date() } });
  res.json({ ok: true });
});

router.post('/announcements/:id/read', requireAuth, async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    return res.status(400).json({ error: 'Anuncio no válido' });
  }
  const exists = await Announcement.exists({ _id: req.params.id });
  if (!exists) return res.status(404).json({ error: 'Anuncio no encontrado' });
  await User.updateOne({ _id: req.uid }, {
    $addToSet: { 'announcementState.read': req.params.id },
    $set: { 'announcementState.lastModalAt': new Date() }
  });
  res.json({ ok: true });
});

router.post('/announcements/snooze', requireAuth, async (req, res) => {
  const until = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await User.updateOne({ _id: req.uid }, { $set: {
    'announcementState.snoozedUntil': until,
    'announcementState.lastModalAt': new Date()
  } });
  res.json({ ok: true, snoozedUntil: until });
});

module.exports = router;