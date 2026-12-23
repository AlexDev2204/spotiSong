const router = require('express').Router();
const Playlist = require('../models/Playlist');
const User = require('../models/User');
const Track = require('../models/Track');
const { requireAuth } = require('../middleware/auth');
router.use(requireAuth);

const isPremiumUser = async uid => {
  const u = await User.findById(uid).select('premium email username role').lean();
  const superEmail = String(process.env.SUPERADMIN_EMAIL || '').toLowerCase();
  return !!(u?.premium?.active &&
    (!u.premium.until || new Date(u.premium.until) > new Date())) ||
    (superEmail && (u?.email || u?.username || '').toLowerCase() === superEmail);
};
const pick = t => ({
  id: t.id, source: t.source, title: t.title, artist: t.artist,
  album: t.album, cover: t.cover, duration: t.duration,
  genre: t.genre || '',
  // Jamendo suena directo desde su origen: sin streamUrl guardada la
  // pista de una lista no podría reproducirse. Solo HTTPS y solo
  // para esa fuente; el resto resuelve por /api/music/stream.
  ...(t.source === 'jamendo' && /^https:\/\//i.test(String(t.streamUrl || ''))
    ? { streamUrl: t.streamUrl,
        shareUrl: /^https:\/\//i.test(String(t.shareUrl || ''))
          ? t.shareUrl : '' }
    : {})
});

router.get('/playlists', async (req, res) => {
  const lists = await Playlist.find({ $or: [{ owner: req.uid }, { collaborators: req.uid }] }).sort({ isFavorites: -1, updatedAt: -1 }).lean();
  res.json(lists.map(p => ({ id: p._id, name: p.name, isFavorites: p.isFavorites, shared: String(p.owner) !== String(req.uid), count: p.tracks.length, cover: p.tracks[0]?.cover || '', description: p.description || '', smart: !!p.smart?.enabled, updatedAt: p.updatedAt })));
});
router.post('/playlists', async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const description = String(req.body?.description || '').trim().slice(0, 300);
  if (!name) return res.status(400).json({ error: 'Nombre requerido' });
  const p = await Playlist.create({ owner: req.uid, name, description });
  res.status(201).json({ id: p._id, name: p.name, description: p.description });
});
router.patch('/playlists/:id', async (req, res) => {
  const update = {};
  if (req.body?.name !== undefined) {
    update.name = String(req.body.name).trim().slice(0, 60);
    if (!update.name) return res.status(400).json({ error: 'Nombre requerido' });
  }
  if (req.body?.description !== undefined) {
    update.description = String(req.body.description).trim().slice(0, 300);
  }
  const p = await Playlist.findOneAndUpdate(
    { _id: req.params.id, owner: req.uid }, update, { returnDocument: 'after' }).lean();
  if (!p) return res.status(404).json({ error: 'No encontrada' });
  res.json({ id: p._id, name: p.name, description: p.description || '' });
});
router.get('/playlists/:id', async (req, res) => {
  const p = await Playlist.findOne({ _id: req.params.id,
    $or: [{ owner: req.uid }, { collaborators: req.uid }] }).lean();
  if (!p) return res.status(404).json({ error: 'No encontrada' });
  let tracks = p.tracks;
  if (p.smart?.enabled) {
    if (p.smart.source === 'favorites') {
      const fav = await Playlist.findOne({ owner: req.uid, isFavorites: true }).lean();
      tracks = fav?.tracks || [];
    } else if (p.smart.source === 'history') {
      const me = await User.findById(req.uid).select('history').lean();
      tracks = (me?.history || []).map(h => h.track).filter(Boolean);
    } else {
      const filter = {};
      if (p.smart.genre) filter.genre = new RegExp(p.smart.genre, 'i');
      if (p.smart.artist) filter.artist = new RegExp(p.smart.artist, 'i');
      tracks = await Track.find(filter).sort({ updatedAt: -1 }).limit(50).lean();
    }
    if (p.smart.genre && p.smart.source !== 'catalog') {
      tracks = tracks.filter(t =>
        (t.genre || '').toLowerCase().includes(p.smart.genre.toLowerCase()));
    }
    if (p.smart.artist && p.smart.source !== 'catalog') {
      tracks = tracks.filter(t =>
        (t.artist || '').toLowerCase().includes(p.smart.artist.toLowerCase()));
    }
    const seen = new Set();
    tracks = tracks.filter(t => t.id && !seen.has(t.id) && seen.add(t.id))
      .slice(0, 50).map(pick);
  }
  res.json({ id: p._id, name: p.name, description: p.description || '',
    isFavorites: p.isFavorites, shared: String(p.owner) !== String(req.uid),
    smart: p.smart?.enabled ? p.smart : null,
    collaborators: (p.collaborators || []).length, tracks });
});
router.delete('/playlists/:id', async (req, res) => {
  await Playlist.deleteOne({ _id: req.params.id, owner: req.uid, isFavorites: false });
  res.json({ ok: true });
});
router.post('/playlists/:id/tracks', async (req, res) => {
  const t = pick(req.body || {});
  if (!t.id) return res.status(400).json({ error: 'Pista inválida' });
  await Playlist.updateOne({ _id: req.params.id, $or: [{ owner: req.uid }, { collaborators: req.uid }], 'tracks.id': { $ne: t.id } }, { $push: { tracks: t } });
  res.json({ ok: true });
});
router.delete('/playlists/:id/tracks/:trackId', async (req, res) => {
  await Playlist.updateOne({ _id: req.params.id, $or: [{ owner: req.uid }, { collaborators: req.uid }] }, { $pull: { tracks: { id: req.params.trackId } } });
  res.json({ ok: true });
});

// Invitar colaborador por correo
router.post('/playlists/:id/collaborators', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const guest = await User.findOne({ $or: [{ email }, { username: email }] }).select('_id').lean();
  if (!guest) return res.status(404).json({ error: 'No hay ningún usuario con ese correo en spotiSong' });
  if (String(guest._id) === String(req.uid)) return res.status(400).json({ error: 'Esa lista ya es tuya' });
  const p = await Playlist.findOneAndUpdate(
    { _id: req.params.id, owner: req.uid, isFavorites: false },
    { $addToSet: { collaborators: guest._id } }, { returnDocument: 'after' }).lean();
  if (!p) return res.status(404).json({ error: 'Lista no encontrada' });
  res.json({ ok: true, collaborators: p.collaborators.length });
});

// Importar lista desde texto (una canción por línea: Artista - Título)
router.post('/import', async (req, res) => {
  const name = String(req.body?.name || 'Lista importada').trim().slice(0, 60);
  const lines = String(req.body?.text || '').split('\n')
    .map(x => x.trim()).filter(Boolean).slice(0, await isPremiumUser(req.uid) ? 30 : 10);
  if (!lines.length) return res.status(400).json({ error: 'Pega al menos una canción' });
  const provider = require('../services/music.provider');
  const tracks = [];
  for (const line of lines) {
    try {
      const found = await provider.search(line.replace(/\s+-\s+/, ' '));
      if (found[0]) tracks.push(pick(found[0]));
    } catch {}
  }
  if (!tracks.length) return res.status(400).json({ error: 'No se encontró ninguna canción' });
  const p = await Playlist.create({ owner: req.uid, name,
    description: 'Importada el ' + new Date().toLocaleDateString('es-ES'), tracks });
  res.status(201).json({ id: p._id, name: p.name, count: tracks.length, requested: lines.length });
});

// Favoritos (lista especial)
router.get('/favorites', async (req, res) => {
  const p = await Playlist.findOne({ owner: req.uid, isFavorites: true }).lean();
  res.json({ id: p?._id, ids: (p?.tracks || []).map(t => t.id) });
});
router.post('/favorites/toggle', async (req, res) => {
  const t = pick(req.body || {});
  const p = await Playlist.findOne({ owner: req.uid, isFavorites: true });
  if (!p || !t.id) return res.status(400).json({ error: 'Pista inválida' });
  const i = p.tracks.findIndex(x => x.id === t.id);
  if (i >= 0) p.tracks.splice(i, 1); else p.tracks.unshift(t);
  await p.save();
  res.json({ liked: i < 0 });
});

// Historial (últimas 50)
router.get('/history', async (req, res) => {
  const u = await User.findById(req.uid).select('history').lean();
  res.json((u?.history || []).map(h => h.track).reverse());
});
router.post('/history', async (req, res) => {
  const t = pick(req.body || {});
  if (!t.id) return res.status(400).json({ error: 'Pista inválida' });
  await User.updateOne({ _id: req.uid }, { $push: { history: { $each: [{ track: t }], $slice: -50 } } });
  res.json({ ok: true });
});

// Lista inteligente por reglas (fase 10)
router.post('/playlists/smart', requireAuth, async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Nombre requerido' });
  if (!await isPremiumUser(req.uid)) {
    const count = await Playlist.countDocuments(
      { owner: req.uid, 'smart.enabled': true });
    if (count >= 2) {
      return res.status(403).json({
        error: 'Gratis: máximo 2 listas inteligentes. Premium: ilimitadas 👑' });
    }
  }
  const source = ['catalog', 'favorites', 'history'].includes(req.body?.source)
    ? req.body.source : 'catalog';
  const p = await Playlist.create({
    owner: req.uid, name,
    description: 'Lista inteligente que se actualiza sola ✨',
    smart: {
      enabled: true, source,
      genre: String(req.body?.genre || '').trim().slice(0, 40),
      artist: String(req.body?.artist || '').trim().slice(0, 60)
    }
  });
  res.status(201).json({ id: p._id, name: p.name, smart: true });
});

module.exports = router;
