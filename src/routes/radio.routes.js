// Radios en vivo (Radio Browser). Todo exige sesión, igual que el
// resto de la API. El audio HTTPS va directo de la emisora al
// dispositivo; solo los streams HTTP pasan por /stream/:id, con
// validación anti-SSRF y límites de concurrencia para no convertir
// el servidor en un proxy ilimitado.
const router = require('express').Router();
const { Readable } = require('stream');
const { requireAuth } = require('../middleware/auth');
const radio = require('../services/radio.service');

router.get('/countries', requireAuth, async (req, res) => {
  try { res.json(await radio.countries()); }
  catch (e) {
    console.error('radio countries error:', e.message);
    res.status(502).json({ error: 'No se pudieron cargar los países' });
  }
});

router.get('/stations', requireAuth, async (req, res) => {
  const countryRaw = String(req.query.country || '').toUpperCase();
  const country = /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : '';
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const tagRaw = String(req.query.tag || '').trim().toLowerCase();
  const tag = /^[a-z0-9][a-z0-9 _-]{0,29}$/.test(tagRaw) ? tagRaw : '';
  const limit = Math.min(60, Math.max(1,
    parseInt(req.query.limit, 10) || 30));
  const offset = Math.min(5000, Math.max(0,
    parseInt(req.query.offset, 10) || 0));
  try {
    res.json(await radio.stations({ country, q, tag, limit, offset }));
  } catch (e) {
    console.error('radio stations error:', e.message);
    res.status(502).json({ error: 'No se pudieron cargar las emisoras' });
  }
});

// Límite sencillo por usuario para registrar escuchas.
const clickHits = new Map();
router.post('/click/:id', requireAuth, async (req, res) => {
  const id = req.params.id;
  if (!radio.isUuid(id)) {
    return res.status(400).json({ error: 'Emisora no válida' });
  }
  const now = Date.now();
  const hits = (clickHits.get(req.uid) || []).filter(t => now - t < 60e3);
  if (hits.length >= 30) {
    return res.status(429).json({ error: 'Demasiadas emisoras seguidas, espera un momento' });
  }
  hits.push(now);
  clickHits.set(req.uid, hits);
  try {
    const found = await radio.registerClick(id);
    if (!found) {
      return res.status(404).json({ error: 'La emisora ya no está disponible' });
    }
    // HTTPS: directo al dispositivo. HTTP: proxy propio autenticado.
    res.json(found.secure
      ? { url: found.url, proxy: false }
      : { url: null, proxy: true });
  } catch (e) {
    console.error('radio click error:', e.message);
    res.status(502).json({ error: 'No se pudo cargar la emisora' });
  }
});

// Proxy acotado solo para streams HTTP de emisoras del directorio.
// La URL nunca viene del cliente: se resuelve desde Radio Browser.
const activeByUser = new Map();
let activeTotal = 0;
const MAX_PER_USER = 2;
const MAX_TOTAL = 60;

router.get('/stream/:id', requireAuth, async (req, res) => {
  const id = req.params.id;
  if (!radio.isUuid(id)) {
    return res.status(400).json({ error: 'Emisora no válida' });
  }
  if (activeTotal >= MAX_TOTAL ||
      (activeByUser.get(req.uid) || 0) >= MAX_PER_USER) {
    return res.status(429).json({ error: 'Demasiadas radios a la vez' });
  }

  const ctrl = new AbortController();
  let counted = false;
  const release = () => {
    if (!counted) return;
    counted = false;
    activeTotal--;
    const n = (activeByUser.get(req.uid) || 1) - 1;
    if (n > 0) activeByUser.set(req.uid, n);
    else activeByUser.delete(req.uid);
  };
  res.on('close', () => { ctrl.abort(); release(); });

  try {
    let url = await radio.streamUrl(id);
    if (!url) {
      return res.status(404).json({ error: 'La emisora ya no está disponible' });
    }
    let up = null;
    // Redirecciones manuales: cada salto se revalida contra SSRF.
    for (let hop = 0; hop <= 3; hop++) {
      const target = await radio.assertPublicUrl(url);
      // Timeout solo hasta conectar: el directo puede durar horas.
      const connectTimer = setTimeout(() => ctrl.abort(), 15000);
      try {
        up = await fetch(target, {
          redirect: 'manual',
          signal: ctrl.signal,
          headers: {
            'User-Agent': 'spotiSong/1.0 (radio en vivo)',
            Accept: 'audio/*,*/*;q=0.8',
            'Icy-MetaData': '0'
          }
        });
      } finally { clearTimeout(connectTimer); }
      if ([301, 302, 303, 307, 308].includes(up.status)) {
        const location = up.headers.get('location');
        up.body?.cancel().catch(() => {});
        if (!location || hop === 3) {
          return res.status(502).json({ error: 'La emisora redirige demasiado' });
        }
        url = new URL(location, target).href;
        continue;
      }
      break;
    }
    if (!up || !up.ok || !up.body) {
      up?.body?.cancel().catch(() => {});
      return res.status(502).json({ error: 'La emisora no respondió' });
    }
    const type = String(up.headers.get('content-type') || '').toLowerCase();
    if (type && !/^(audio\/|application\/(octet-stream|ogg|x-mpegurl|vnd\.apple\.mpegurl))/.test(type)) {
      up.body.cancel().catch(() => {});
      return res.status(502).json({ error: 'La emisora no envió audio' });
    }

    counted = true;
    activeTotal++;
    activeByUser.set(req.uid, (activeByUser.get(req.uid) || 0) + 1);
    res.status(200);
    res.set('Content-Type', type || 'audio/mpeg');
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    const body = Readable.fromWeb(up.body);
    body.on('error', () => { release(); res.end(); });
    body.pipe(res);
  } catch (e) {
    release();
    if (e.name === 'AbortError' || res.destroyed) return;
    console.error('radio stream error:', e.message);
    if (!res.headersSent) {
      res.status(502).json({ error: 'No se pudo conectar con la emisora' });
    } else res.end();
  }
});

module.exports = router;
