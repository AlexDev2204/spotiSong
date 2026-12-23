// Jamendo (música independiente). Todo exige sesión, igual que el
// resto de la API. Sin JAMENDO_CLIENT_ID las rutas responden un estado
// limpio { configured:false } para que la sección se muestre como
// próximamente nombrando la variable, sin romper la app.
const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');
const jamendo = require('../services/jamendo.service');

router.get('/home', requireAuth, async (req, res) => {
  try { res.json(await jamendo.home()); }
  catch (e) {
    console.error('jamendo home error:', e.message);
    res.status(502).json({ error: 'No se pudo cargar Jamendo' });
  }
});

router.get('/search', requireAuth, async (req, res) => {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 30));
  if (!q) return res.json({ configured: jamendo.configured(), tracks: [] });
  try { res.json(await jamendo.search(q, limit)); }
  catch (e) {
    console.error('jamendo search error:', e.message);
    res.status(502).json({ error: 'No se pudo buscar en Jamendo' });
  }
});

module.exports = router;
