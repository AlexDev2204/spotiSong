const crypto = require('crypto');
const router = require('express').Router();
const User = require('../models/User');
const Playlist = require('../models/Playlist');
const { hashPassword, verifyPassword, sign, requireAuth } = require('../middleware/auth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const effectiveRole = user => {
  const superEmail = String(process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
  const email = (user.email || user.username || '').toLowerCase();
  if (superEmail && email === superEmail) return 'superadmin';
  return user.role || 'user';
};
const publicUser = user => ({
  id: user.id,
  username: user.username,
  email: user.email || (user.username?.includes('@') ? user.username : ''),
  displayName: user.displayName || user.username,
  role: effectiveRole(user),
  premium: !!(user.premium?.active &&
    (!user.premium.until || new Date(user.premium.until) > new Date())),
  premiumUntil: user.premium?.until || null,
  settings: {
    autoplay: user.settings?.autoplay !== false,
    crossfadeSeconds: user.settings?.crossfadeSeconds ?? 4,
    audioQuality: user.settings?.audioQuality || 'normal',
    downloadQuality: user.settings?.downloadQuality || 'normal',
    autoAudioCache: user.settings?.autoAudioCache !== false,
    showActivity: user.settings?.showActivity !== false,
    privateSession: !!user.settings?.privateSession,
    notifyDonations: user.settings?.notifyDonations !== false,
    notifyContests: user.settings?.notifyContests !== false,
    notifySupport: user.settings?.notifySupport !== false,
    explicitContent: user.settings?.explicitContent !== false,
    language: user.settings?.language || 'es',
    themeColor: user.settings?.themeColor || '#1ed760',
    themeMode: user.settings?.themeMode || 'dark',
    logo: user.settings?.logo || ''
  }
});

// Rate limiting sencillo en memoria (suficiente para una app privada de una instancia)
const attempts = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter(t => now - t < windowMs);
  list.push(now);
  attempts.set(key, list);
  return list.length > max;
}
const tooMany = res => res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.' });

async function uniqueUsername(base) {
  const slug = (base || 'usuario').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'usuario';
  let candidate = slug.length >= 3 ? slug : slug + '123';
  while (await User.exists({ username: candidate })) {
    candidate = slug.slice(0, 16) + crypto.randomBytes(2).toString('hex');
  }
  return candidate;
}

router.post('/register', async (req, res) => {
  if (process.env.REGISTRATION_CLOSED === 'true') return res.status(403).json({ error: 'El registro está cerrado' });
  if (rateLimit('register:' + req.ip, 10, 60 * 60 * 1000)) return tooMany(res);

  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (name.length < 2 || name.length > 40) return res.status(400).json({ error: 'Escribe tu nombre (2 a 40 caracteres).' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Escribe un correo electrónico válido.' });
  if (password.length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
  if (await User.exists({ $or: [{ email }, { username: email }] })) return res.status(409).json({ error: 'Ya existe una cuenta con ese correo. Inicia sesión.' });

  const username = await uniqueUsername(email.split('@')[0]);
  const user = await User.create({ displayName: name, username, email, ...hashPassword(password) });
  await Playlist.create({ owner: user._id, name: 'Me gusta', isFavorites: true });
  res.status(201).json({ token: sign(user.id), user: publicUser(user) });
});

router.post('/login', async (req, res) => {
  if (rateLimit('login:' + req.ip, 20, 15 * 60 * 1000)) return tooMany(res);

  // Acepta correo (flujo actual) o usuario (cuentas creadas antes de la fase 1)
  const identifier = String(req.body?.email || req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!identifier || !password) return res.status(400).json({ error: 'Escribe tu correo y tu contraseña.' });

  // Cuentas antiguas: el correo puede estar guardado en username y no en email.
  const exact = new RegExp('^' + identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
  const user = await User.findOne({ $or: [{ email: exact }, { username: exact }] });
  if (!user || !verifyPassword(password, user.salt, user.hash)) {
    return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
  }
  if (user.disabled) {
    return res.status(403).json({ error: 'Tu cuenta está desactivada. Contacta con el administrador.' });
  }
  res.json({ token: sign(user.id), user: publicUser(user) });
});

// Preparado para cuando exista servicio de correo: nunca revela si la cuenta existe.
// Correo gratuito con Brevo (300/día) o Resend (100/día)
async function sendResetEmail(email, link) {
  const subject = 'Restablece tu contraseña de spotiSong';
  const html = '<p>Hola,</p><p>Pulsa para crear una contraseña nueva ' +
    '(enlace válido 1 hora):</p><p><a href="' + link + '">' + link +
    '</a></p><p>Si no lo pediste, ignora este correo.</p>';
  if (process.env.BREVO_API_KEY) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY,
        'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { email: process.env.MAIL_FROM || 'no-reply@spotisong.app',
          name: 'spotiSong' },
        to: [{ email }], subject, htmlContent: html })
    });
    if (!r.ok) throw new Error('Brevo ' + r.status);
    return;
  }
  if (process.env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'spotiSong <' +
          (process.env.MAIL_FROM || 'onboarding@resend.dev') + '>',
        to: [email], subject, html })
    });
    if (!r.ok) throw new Error('Resend ' + r.status);
    return;
  }
  throw new Error('sin servicio de correo');
}

router.post('/forgot', async (req, res) => {
  if (rateLimit('forgot:' + req.ip, 5, 60 * 60 * 1000)) return tooMany(res);
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Escribe un correo electrónico válido.' });
  const user = await User.findOne({ $or: [{ email }, { username: email }] });
  if (user && !user.disabled) {
    const token = require('crypto').randomBytes(32).toString('hex');
    user.resetTokenHash = require('crypto')
      .createHash('sha256').update(token).digest('hex');
    user.resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();
    const base = process.env.APP_URL || 'http://localhost:3000';
    try {
      await sendResetEmail(email, base + '/#/reset/' + token);
    } catch (e) {
      console.error('Correo recuperación:', e.message);
      return res.status(501).json({ error: 'El correo aún no está configurado. Escribe a soporte.' });
    }
  }
  // Respuesta genérica: no revela si el correo existe
  res.json({ ok: true, message: 'Si el correo existe, te enviamos un enlace para restablecer tu contraseña.' });
});

router.post('/reset', async (req, res) => {
  const token = String(req.body?.token || '');
  const password = String(req.body?.password || '');
  if (password.length < 8) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
  }
  const hash = require('crypto').createHash('sha256').update(token).digest('hex');
  const user = await User.findOne({ resetTokenHash: hash,
    resetTokenExpires: { $gt: new Date() } });
  if (!user) return res.status(400).json({ error: 'Enlace caducado o no válido. Pide uno nuevo.' });
  const { salt, hash: pwHash } = hashPassword(password);
  user.salt = salt; user.hash = pwHash;
  user.resetTokenHash = ''; user.resetTokenExpires = null;
  await user.save();
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.uid);
  if (!user) return res.status(401).json({ error: 'Sesión inválida' });
  await expirePremium(user);
  res.json({ user: publicUser(user) });
});


// Si Premium caducó y no hay donación activa, vuelve a perfil gratuito
const expirePremium = async user => {
  if (user?.premium?.active && user.premium.until &&
      new Date(user.premium.until) <= new Date()) {
    user.premium.active = false;
    if (user.settings?.audioQuality === 'high') {
      user.settings.audioQuality = 'normal';
    }
    if (user.settings?.crossfadeSeconds > 4) {
      user.settings.crossfadeSeconds = 4;
    }
    await user.save();
  }
  return user;
};

// ---- Configuración y cuenta (fase 10) ----
// Cuentas antiguas guardan el correo en username y no tienen email:
// sin esto, Mongoose rechaza cualquier guardado por email requerido.
const ensureEmail = user => {
  if (!user.email && user.username?.includes('@')) user.email = user.username;
};
router.patch('/settings', requireAuth, async (req, res) => {
  const user = await User.findById(req.uid);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  const b = req.body || {};
  user.settings = user.settings || {};
  for (const key of ['autoplay', 'showActivity', 'privateSession',
    'notifyDonations', 'notifyContests', 'notifySupport', 'explicitContent',
    'autoAudioCache']) {
    if (typeof b[key] === 'boolean') user.settings[key] = b[key];
  }
  const isPremium = !!(user.premium?.active &&
    (!user.premium.until || user.premium.until > new Date())) ||
    effectiveRole(user) === 'superadmin';
  if (b.crossfadeSeconds !== undefined) {
    // Gratis: crossfade hasta 4 s. Premium: hasta 12 s.
    user.settings.crossfadeSeconds =
      Math.max(0, Math.min(isPremium ? 12 : 4, Number(b.crossfadeSeconds) || 0));
  }
  if (['low', 'normal', 'high'].includes(b.audioQuality)) {
    const premium = user.premium?.active &&
      (!user.premium.until || user.premium.until > new Date());
    if (b.audioQuality === 'high' && !premium &&
        effectiveRole(user) !== 'superadmin') {
      return res.status(403).json({
        error: 'La calidad alta es una ventaja Premium 👑' });
    }
    user.settings.audioQuality = b.audioQuality;
  }
  if (['normal', 'high'].includes(b.downloadQuality)) {
    user.settings.downloadQuality = b.downloadQuality;
  }
  if (['es', 'en', 'pt', 'fr', 'de', 'it', 'nl'].includes(b.language)) {
    user.settings.language = b.language;
  }
  if (/^#[0-9a-fA-F]{6}$/.test(b.themeColor || '')) {
    user.settings.themeColor = b.themeColor;
  }
  if (['dark', 'midnight', 'warm', 'light'].includes(b.themeMode)) {
    user.settings.themeMode = b.themeMode;
  }
  if (b.logo !== undefined) {
    if (!isPremium) {
      return res.status(403).json({
        error: 'Cambiar el logo es una ventaja Premium 👑' });
    }
    const logo = String(b.logo || '');
    if (logo && (!logo.startsWith('data:image/') || logo.length > 350000)) {
      return res.status(400).json({ error: 'Logo no válido o demasiado grande (máx. ~250 KB).' });
    }
    user.settings.logo = logo;
  }
  ensureEmail(user);
  await user.save();
  res.json({ user: publicUser(user) });
});

router.patch('/profile', requireAuth, async (req, res) => {
  const user = await User.findById(req.uid);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  const name = String(req.body?.displayName || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (name) {
    if (name.length < 2 || name.length > 40) {
      return res.status(400).json({ error: 'El nombre debe tener 2 a 40 caracteres.' });
    }
    user.displayName = name;
  }
  if (email && email !== (user.email || '')) {
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Escribe un correo electrónico válido.' });
    }
    if (!verifyPassword(String(req.body?.password || ''), user.salt, user.hash)) {
      return res.status(401).json({ error: 'Confirma tu contraseña actual para cambiar el correo.' });
    }
    if (await User.exists({ _id: { $ne: user._id },
        $or: [{ email }, { username: email }] })) {
      return res.status(409).json({ error: 'Ese correo ya está en uso.' });
    }
    user.email = email;
  }
  ensureEmail(user);
  await user.save();
  res.json({ user: publicUser(user) });
});

router.post('/change-password', requireAuth, async (req, res) => {
  if (rateLimit('chpass:' + req.uid, 5, 15 * 60 * 1000)) return tooMany(res);
  const user = await User.findById(req.uid);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  const current = String(req.body?.currentPassword || '');
  const next = String(req.body?.newPassword || '');
  if (!verifyPassword(current, user.salt, user.hash)) {
    return res.status(401).json({ error: 'La contraseña actual no es correcta.' });
  }
  if (next.length < 8) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
  }
  if (next === current) {
    return res.status(400).json({ error: 'La nueva contraseña debe ser distinta de la actual.' });
  }
  Object.assign(user, hashPassword(next));
  ensureEmail(user);
  await user.save();
  res.json({ ok: true, message: 'Contraseña actualizada. Úsala en tu próximo inicio de sesión.' });
});

router.delete('/account', requireAuth, async (req, res) => {
  const user = await User.findById(req.uid);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  if (effectiveRole(user) === 'superadmin') {
    return res.status(403).json({
      error: 'La cuenta superadministradora no puede eliminarse desde aquí.' });
  }
  if (!verifyPassword(String(req.body?.password || ''), user.salt, user.hash)) {
    return res.status(401).json({ error: 'Contraseña incorrecta.' });
  }
  await Playlist.deleteMany({ owner: user._id });
  await user.deleteOne();
  res.json({ ok: true });
});


router.post('/excluded', requireAuth, async (req, res) => {
  const trackId = String(req.body?.trackId || '').trim();
  if (!trackId) return res.status(400).json({ error: 'Canción requerida' });
  await User.updateOne({ _id: req.uid },
    { $addToSet: { excludedTracks: trackId } });
  res.json({ ok: true });
});

module.exports = router;
