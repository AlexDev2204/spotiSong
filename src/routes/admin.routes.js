const router = require('express').Router();
const crypto = require('crypto');
const { requireAuth, hashPassword, verifyPassword } = require('../middleware/auth');
const User = require('../models/User');
const Playlist = require('../models/Playlist');
const Track = require('../models/Track');
const ErrorLog = require('../models/ErrorLog');
const { Contest, Vote } = require('../models/Contest');
const SupportTicket = require('../models/SupportTicket');
const Announcement = require('../models/Announcement');
const { logError } = require('../services/errorlog.service');

const effectiveRole = user => {
  const superEmail = String(process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
  const email = (user.email || user.username || '').toLowerCase();
  if (superEmail && email === superEmail) return 'superadmin';
  return user.role || 'user';
};

async function requireAdmin(req, res, next) {
  try {
    const user = await User.findById(req.uid).select('email username role disabled').lean();
    if (!user || user.disabled) return res.status(403).json({ error: 'Sin acceso' });
    req.role = effectiveRole(user);
    if (req.role !== 'superadmin') {
      return res.status(403).json({
        error: 'Solo el superadministrador puede acceder' });
    }
    next();
  } catch (e) { next(e); }
}
const requireSuper = (req, res, next) =>
  req.role === 'superadmin' ? next()
    : res.status(403).json({ error: 'Solo el superadministrador puede hacer esto' });

// ¿Soy admin? (para mostrar el enlace al panel)
router.get('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.uid).select('email username role disabled').lean();
  const role = user && !user.disabled ? effectiveRole(user) : 'user';
  const isAdmin = ['admin', 'superadmin'].includes(role);
  const supportUnread = isAdmin
    ? await SupportTicket.countDocuments({ readByAdmin: false, status: { $ne: 'closed' } })
    : 0;
  const premiumRequests = isAdmin
    ? await SupportTicket.countDocuments({ type: 'premium', status: { $ne: 'closed' } })
    : 0;
  res.json({ role, isAdmin, supportUnread, premiumRequests });
});

// Errores del navegador -> panel de soporte
router.post('/client-errors', requireAuth, async (req, res) => {
  await logError(new Error(String(req.body?.message || 'Error de cliente').slice(0, 500)), {
    source: 'client',
    path: String(req.body?.path || '').slice(0, 300),
    user: req.uid
  });
  res.json({ ok: true });
});

// ---------- Soporte (usuario) ----------
const ticketView = t => ({
  id: t._id, type: t.type, subject: t.subject, status: t.status,
  priority: t.priority || 'normal', readByAdmin: t.readByAdmin,
  messages: t.messages, readByUser: t.readByUser,
  createdAt: t.createdAt, updatedAt: t.updatedAt,
  user: t.user?.displayName || t.user?.username || '',
  email: t.user?.email || t.user?.username || ''
});
router.get('/support/mine', requireAuth, async (req, res) => {
  const tickets = await SupportTicket.find({ user: req.uid })
    .sort({ updatedAt: -1 }).limit(20).lean();
  res.json(tickets.map(ticketView));
});
const supportLimits = async (req, res, ticket) => {
  const minuteAgo = new Date(Date.now() - 60 * 1000);
  const recent = await SupportTicket.countDocuments({
    user: req.uid, updatedAt: { $gte: minuteAgo } });
  if (recent >= 5) {
    res.status(429).json({ error: 'Vas muy rápido: espera un minuto antes de seguir escribiendo.' });
    return false;
  }
  if (ticket && ticket.messages.filter(m => m.from === 'user').length >= 20) {
    res.status(429).json({ error: 'Esta conversación alcanzó el límite de 20 mensajes. El equipo te responderá por aquí.' });
    return false;
  }
  return true;
};
router.post('/support', requireAuth, async (req, res) => {
  if (!await supportLimits(req, res)) return;
  const text = String(req.body?.text || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: 'Escribe tu mensaje' });
  const type = req.body?.type === 'premium' ? 'premium' : 'support';
  // Una sola solicitud Premium abierta por usuario: si ya existe,
  // se añade el aviso a esa conversación en vez de duplicarla.
  if (type === 'premium') {
    const existing = await SupportTicket.findOne(
      { user: req.uid, type: 'premium', status: { $ne: 'closed' } })
      .sort({ updatedAt: -1 });
    if (existing) {
      if (!existing.messages.some(m => m.from === 'user' && m.text === text)) {
        existing.messages.push({ from: 'user', text });
      }
      existing.status = 'open';
      existing.readByAdmin = false;
      await existing.save();
      return res.json(ticketView(existing.toObject()));
    }
  }
  const open = await SupportTicket.countDocuments(
    { user: req.uid, status: { $ne: 'closed' } });
  if (open >= 3) {
    return res.status(429).json({ error: 'Ya tienes 3 conversaciones abiertas. Espera respuesta antes de abrir otra.' });
  }
  const ticket = await SupportTicket.create({
    user: req.uid, type,
    subject: String(req.body?.subject || (type === 'premium'
      ? 'Activar Premium por donación' : 'Soporte')).trim().slice(0, 120),
    messages: [{ from: 'user', text }]
  });
  res.status(201).json(ticketView(ticket.toObject()));
});
router.post('/support/:id/messages', requireAuth, async (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: 'Escribe tu mensaje' });
  const ticket = await SupportTicket.findOne({ _id: req.params.id, user: req.uid });
  if (!ticket) return res.status(404).json({ error: 'Conversación no encontrada' });
  if (!await supportLimits(req, res, ticket)) return;
  ticket.messages.push({ from: 'user', text });
  ticket.status = 'open';
  ticket.readByAdmin = false;
  await ticket.save();
  res.json(ticketView(ticket.toObject()));
});
router.post('/support/:id/read', requireAuth, async (req, res) => {
  await SupportTicket.updateOne({ _id: req.params.id, user: req.uid },
    { readByUser: true });
  res.json({ ok: true });
});

router.use(requireAuth, requireAdmin);

// ---------- Dashboard ----------
router.get('/stats', async (req, res) => {
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [users, playlists, tracks, contests, activeContests, errors, unresolved, votes, openTickets, premiumUsers] =
    await Promise.all([
      User.countDocuments(),
      Playlist.countDocuments(),
      Track.countDocuments(),
      Contest.countDocuments(),
      Contest.countDocuments({ status: 'active' }),
      ErrorLog.countDocuments({ createdAt: { $gte: dayAgo } }),
      ErrorLog.countDocuments({ resolved: false }),
      Vote.countDocuments(),
      SupportTicket.countDocuments({ status: { $ne: 'closed' }, readByAdmin: false }),
      User.countDocuments({ 'premium.active': true })
    ]);
  const playsAgg = await User.aggregate([
    { $project: { plays: { $size: { $ifNull: ['$history', []] } } } },
    { $group: { _id: null, total: { $sum: '$plays' } } }
  ]);
  const topArtists = await topListenedArtists(5);
  // Gráfico: reproducciones por día (últimos 7) y géneros
  const allUsers = await User.find().select('history').lean();
  const playsByDay = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(); day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - (6 - i));
    return { label: day.toLocaleDateString('es-ES', { weekday: 'short' }),
      date: day.toISOString().slice(0, 10), plays: 0 };
  });
  const genreCounts = new Map();
  allUsers.forEach(u => (u.history || []).forEach(h => {
    const key = new Date(h.at || 0).toISOString().slice(0, 10);
    const slot = playsByDay.find(d => d.date === key);
    if (slot) slot.plays++;
    if (h.track?.genre) {
      genreCounts.set(h.track.genre, (genreCounts.get(h.track.genre) || 0) + 1);
    }
  }));
  const topGenres = [...genreCounts.entries()].sort((a, b) => b[1] - a[1])
    .slice(0, 6).map(([genre, plays]) => ({ genre, plays }));
  res.json({ playsByDay, topGenres,
    users, playlists, tracks, contests, activeContests, votes,
    errors24h: errors, unresolvedErrors: unresolved,
    plays: playsAgg[0]?.total || 0, openTickets, premiumUsers,
    topArtists,
    role: req.role
  });
});

async function topListenedArtists(limit = 8) {
  const users = await User.find().select('history preferences').lean();
  const scores = new Map();
  const covers = new Map();
  const bump = (artist, points, cover) => {
    if (!artist) return;
    scores.set(artist, (scores.get(artist) || 0) + points);
    if (cover && !covers.has(artist)) covers.set(artist, cover);
  };
  users.forEach(u => {
    (u.history || []).forEach(h => bump(h.track?.artist, 1, h.track?.cover));
    const prefs = u.preferences?.artists;
    const list = prefs instanceof Map ? [...prefs.entries()] : Object.entries(prefs || {});
    list.forEach(([artist, n]) => bump(artist, Math.min(n, 20)));
  });
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([artist, plays]) => ({ artist, plays: Math.round(plays), cover: covers.get(artist) || '' }));
}

// ---------- Usuarios ----------
router.get('/users', async (req, res) => {
  const users = await User.find()
    .select('displayName username email role disabled premium history createdAt')
    .sort({ createdAt: -1 }).limit(200).lean();
  const favCounts = await Playlist.aggregate([
    { $match: { isFavorites: true } },
    { $project: { owner: 1, count: { $size: '$tracks' } } }
  ]);
  const favByOwner = new Map(favCounts.map(f => [String(f.owner), f.count]));
  res.json(users.map(u => ({
    id: u._id,
    name: u.displayName || u.username,
    email: u.email || u.username,
    role: effectiveRole(u),
    disabled: !!u.disabled,
    premium: !!(u.premium?.active && (!u.premium.until || new Date(u.premium.until) > new Date())),
    premiumUntil: u.premium?.until || null,
    plays: (u.history || []).length,
    favorites: favByOwner.get(String(u._id)) || 0,
    lastPlay: u.history?.length ? u.history[u.history.length - 1].at : null,
    createdAt: u.createdAt
  })));
});

router.patch('/users/:id', requireSuper, async (req, res) => {
  const update = {};
  const wantsRole = ['user', 'admin'].includes(req.body?.role);
  if (wantsRole) update.role = req.body.role;
  if (typeof req.body?.disabled === 'boolean') update.disabled = req.body.disabled;
  if (!Object.keys(update).length) return res.status(400).json({ error: 'Nada que cambiar' });
  if (String(req.params.id) === String(req.uid) && update.disabled) {
    return res.status(400).json({ error: 'No puedes desactivarte a ti mismo' });
  }

  const target = await User.findById(req.params.id)
    .select('displayName username email role disabled').lean();
  if (!target) return res.status(404).json({ error: 'Usuario no encontrado' });

  if (wantsRole) {
    // Cambiar privilegios exige confirmación explícita y reautenticación
    // del superadministrador en el servidor, nunca solo en la interfaz.
    if (typeof req.body?.disabled === 'boolean') {
      return res.status(400).json({ error: 'Cambia el rol y el estado de la cuenta por separado' });
    }
    if (req.body?.confirm !== true) {
      return res.status(400).json({ error: 'Confirma el cambio de rol para continuar' });
    }
    if (String(req.params.id) === String(req.uid)) {
      return res.status(400).json({ error: 'No puedes cambiar tu propio rol' });
    }
    if (effectiveRole(target) === 'superadmin') {
      return res.status(400).json({ error: 'No se puede cambiar el rol del superadministrador' });
    }
    if (update.role === 'admin' && target.disabled) {
      return res.status(400).json({ error: 'Activa primero la cuenta antes de hacerla administradora' });
    }
    if (effectiveRole(target) === update.role) {
      return res.status(400).json({ error: 'Esa cuenta ya tiene ese rol' });
    }
    const actor = await User.findById(req.uid).select('salt hash').lean();
    if (!actor || !verifyPassword(String(req.body?.password || ''),
        actor.salt, actor.hash)) {
      return res.status(401).json({
        error: 'Contraseña del superadministrador incorrecta' });
    }
  }

  const user = await User.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after' })
    .select('displayName username email role disabled').lean();
  if (wantsRole) {
    console.log('admin role change', { actor: String(req.uid),
      target: String(user._id), role: effectiveRole(user) });
  }
  res.json({ id: user._id, role: effectiveRole(user), disabled: !!user.disabled });
});

// Restablecer contraseña: devuelve una temporal para entregar al usuario
router.post('/users/:id/reset-password', requireSuper, async (req, res) => {
  const temporary = crypto.randomBytes(6).toString('base64url');
  const { salt, hash } = hashPassword(temporary);
  const user = await User.findByIdAndUpdate(req.params.id, { salt, hash }, { returnDocument: 'after' })
    .select('displayName username email').lean();
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  res.json({ temporary, email: user.email || user.username });
});

// ---------- Errores ----------
router.get('/errors', async (req, res) => {
  const filter = req.query.resolved === 'true' ? { resolved: true }
    : req.query.resolved === 'false' ? { resolved: false } : {};
  const errors = await ErrorLog.find(filter)
    .sort({ createdAt: -1 }).limit(100)
    .populate('user', 'displayName username email').lean();
  res.json(errors.map(e => ({
    id: e._id, source: e.source, message: e.message, stack: e.stack,
    path: e.path, resolved: e.resolved, createdAt: e.createdAt,
    user: e.user ? (e.user.displayName || e.user.username) : ''
  })));
});
router.patch('/errors/:id', async (req, res) => {
  const error = await ErrorLog.findByIdAndUpdate(req.params.id,
    { resolved: !!req.body?.resolved }, { returnDocument: 'after' }).lean();
  if (!error) return res.status(404).json({ error: 'Error no encontrado' });
  res.json({ id: error._id, resolved: error.resolved });
});
router.delete('/errors/resolved', requireSuper, async (req, res) => {
  const result = await ErrorLog.deleteMany({ resolved: true });
  res.json({ deleted: result.deletedCount });
});

// ---------- Concursos (gestión) ----------
async function contestWithResults(contest, userId) {
  const votes = await Vote.find({ contest: contest._id }).select('artist user').lean();
  const counts = new Map();
  votes.forEach(v => counts.set(v.artist, (counts.get(v.artist) || 0) + 1));
  const expired = contest.status === 'active' && contest.endsAt && contest.endsAt < new Date();
  const candidates = contest.candidates.map(c => ({
    artist: c.artist, cover: c.cover, plays: c.plays,
    votes: counts.get(c.artist) || 0
  })).sort((a, b) => b.votes - a.votes);
  return {
    id: contest._id, title: contest.title, description: contest.description,
    status: expired ? 'closed' : contest.status,
    endsAt: contest.endsAt, createdAt: contest.createdAt,
    totalVotes: votes.length,
    candidates,
    winner: contest.winner || (expired || contest.status === 'closed'
      ? candidates[0]?.artist || '' : ''),
    myVote: votes.find(v => String(v.user) === String(userId))?.artist || ''
  };
}

router.get('/contests', async (req, res) => {
  const contests = await Contest.find().sort({ createdAt: -1 }).limit(50).lean();
  res.json(await Promise.all(contests.map(c => contestWithResults(c, req.uid))));
});

router.post('/contests', async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 100);
  if (!title) return res.status(400).json({ error: 'Pon un título al concurso' });
  let candidates = Array.isArray(req.body?.candidates)
    ? req.body.candidates.map(a => String(a).trim().slice(0, 80)).filter(Boolean)
        .map(artist => ({ artist }))
    : [];
  if (!candidates.length) candidates = await topListenedArtists(8);
  if (candidates.length < 2) {
    return res.status(400).json({ error: 'Hacen falta al menos 2 artistas candidatos (escucha música primero o escríbelos a mano)' });
  }
  const days = Math.min(30, Math.max(1, Number(req.body?.days) || 7));
  const contest = await Contest.create({
    title,
    description: String(req.body?.description || '').trim().slice(0, 500),
    candidates: candidates.slice(0, 12),
    endsAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
    createdBy: req.uid,
    status: req.body?.launch ? 'active' : 'draft'
  });
  res.status(201).json(await contestWithResults(contest.toObject(), req.uid));
});

router.patch('/contests/:id', async (req, res) => {
  const contest = await Contest.findById(req.params.id);
  if (!contest) return res.status(404).json({ error: 'Concurso no encontrado' });
  const action = req.body?.action;
  if (action === 'launch') {
    contest.status = 'active';
    if (!contest.endsAt || contest.endsAt < new Date()) {
      contest.endsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    }
  } else if (action === 'close') {
    contest.status = 'closed';
    const results = await contestWithResults(contest.toObject(), req.uid);
    contest.winner = results.candidates[0]?.artist || '';
  } else {
    return res.status(400).json({ error: 'Acción no válida' });
  }
  await contest.save();
  res.json(await contestWithResults(contest.toObject(), req.uid));
});

router.delete('/contests/:id', requireSuper, async (req, res) => {
  await Promise.all([
    Contest.findByIdAndDelete(req.params.id),
    Vote.deleteMany({ contest: req.params.id })
  ]);
  res.json({ ok: true });
});

// ---------- Soporte y Premium (admin) ----------
router.get('/support', async (req, res) => {
  const tickets = await SupportTicket.find()
    .sort({ updatedAt: -1 }).limit(100)
    .populate('user', 'displayName username email premium').lean();
  res.json(tickets.map(t => ({ ...ticketView(t),
    premium: !!t.user?.premium?.active, userId: t.user?._id })));
});
router.post('/support/:id/reply', async (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: 'Escribe la respuesta' });
  const ticket = await SupportTicket.findById(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Conversación no encontrada' });
  ticket.messages.push({ from: 'admin', text });
  ticket.status = req.body?.close ? 'closed' : 'answered';
  ticket.readByUser = false;
  ticket.readByAdmin = true;
  await ticket.save();
  res.json(ticketView(ticket.toObject()));
});
router.patch('/support/:id', async (req, res) => {
  const update = { readByAdmin: true };
  if (['open', 'answered', 'closed'].includes(req.body?.status)) {
    update.status = req.body.status;
  }
  if (['normal', 'urgent'].includes(req.body?.priority)) {
    update.priority = req.body.priority;
  }
  const ticket = await SupportTicket.findByIdAndUpdate(req.params.id,
    update, { returnDocument: 'after' }).lean();
  if (!ticket) return res.status(404).json({ error: 'Conversación no encontrada' });
  res.json(ticketView(ticket));
});
// Activar Premium (donación confirmada): 30 días por defecto
router.post('/users/:id/premium', requireSuper, async (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.body?.days) || 30));
  const active = req.body?.active !== false;
  const user = await User.findByIdAndUpdate(req.params.id, {
    premium: active
      ? { active: true, since: new Date(),
          until: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
          source: 'donation' }
      : { active: false, source: '' }
  }, { returnDocument: 'after' }).select('displayName username premium').lean();
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  res.json({ id: user._id, premium: user.premium });
});


// ---------- Anuncios a todos (fase 10) ----------
router.get('/announcements', async (req, res) => {
  const list = await Announcement.find().sort({ createdAt: -1 }).limit(20).lean();
  res.json(list.map(a => ({ id: a._id, title: a.title, text: a.text,
    active: a.active, createdAt: a.createdAt })));
});
router.post('/announcements', requireSuper, async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 80);
  const text = String(req.body?.text || '').trim().slice(0, 300);
  if (!title || !text) {
    return res.status(400).json({ error: 'Título y texto requeridos' });
  }
  const a = await Announcement.create({ title, text, createdBy: req.uid });
  res.status(201).json({ id: a._id, title, text, active: true });
});
router.patch('/announcements/:id', requireSuper, async (req, res) => {
  const a = await Announcement.findByIdAndUpdate(req.params.id,
    { active: !!req.body?.active }, { returnDocument: 'after' }).lean();
  if (!a) return res.status(404).json({ error: 'No encontrado' });
  res.json({ id: a._id, active: a.active });
});
router.delete('/announcements/:id', requireSuper, async (req, res) => {
  await Announcement.deleteOne({ _id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
module.exports.contestWithResults = contestWithResults;
