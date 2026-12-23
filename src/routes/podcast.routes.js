// Podcasts (iTunes + RSS del programa). Todo exige sesión.
// El audio HTTPS va directo del origen al dispositivo; solo los
// enclosures HTTP pasan por /stream/:key, con la URL resuelta en el
// servidor desde el RSS (nunca del cliente), validación anti-SSRF en
// cada redirección, Range para poder adelantar y límites de
// concurrencia como en radios.
const router = require('express').Router();
const { Readable } = require('stream');
const { requireAuth } = require('../middleware/auth');
const podcasts = require('../services/podcast.service');

const countryOf = req => {
  const cc = String(req.query.country || '').toUpperCase();
  return podcasts.COUNTRIES.has(cc) ? cc : 'ES';
};
const genreOf = req => {
  const gid = Number(req.query.genre) || 0;
  return podcasts.GENRES.has(gid) ? gid : 0;
};

router.get('/top', requireAuth, async (req, res) => {
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 30));
  try { res.json(await podcasts.top(countryOf(req), limit, genreOf(req))); }
  catch (e) {
    console.error('podcast top error:', e.message);
    res.status(502).json({ error: 'No se pudieron cargar los podcasts' });
  }
});

router.get('/search', requireAuth, async (req, res) => {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 30));
  if (!q) return res.json({ shows: [] });
  try { res.json(await podcasts.search(q, countryOf(req), limit, genreOf(req))); }
  catch (e) {
    console.error('podcast search error:', e.message);
    res.status(502).json({ error: 'No se pudo buscar podcasts' });
  }
});

router.get('/show/:id', requireAuth, async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Podcast no válido' });
  }
  try {
    const data = await podcasts.show(req.params.id, countryOf(req));
    if (!data) return res.status(404).json({ error: 'Podcast no encontrado' });
    res.json(data);
  } catch (e) {
    console.error('podcast show error:', e.message);
    res.status(502).json({ error: 'No se pudieron cargar los episodios' });
  }
});

// Proxy acotado solo para enclosures HTTP ya vistos en un RSS.
const activeByUser = new Map();
let activeTotal = 0;
const MAX_PER_USER = 2;
const MAX_TOTAL = 60;

router.get('/stream/:key', requireAuth, async (req, res) => {
  const url0 = podcasts.httpEnclosureUrl(req.params.key);
  if (!url0) {
    return res.status(404).json({
      error: 'Episodio no disponible, vuelve a abrir el programa' });
  }
  if (activeTotal >= MAX_TOTAL ||
      (activeByUser.get(req.uid) || 0) >= MAX_PER_USER) {
    return res.status(429).json({ error: 'Demasiados episodios a la vez' });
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
    let url = url0;
    let up = null;
    for (let hop = 0; hop <= 3; hop++) {
      const target = await podcasts.assertPublicUrl(url);
      const connectTimer = setTimeout(() => ctrl.abort(), 15000);
      try {
        up = await fetch(target, {
          redirect: 'manual',
          signal: ctrl.signal,
          headers: {
            'User-Agent': 'spotiSong/1.0 (podcasts)',
            Accept: 'audio/*,*/*;q=0.8',
            ...(req.headers.range ? { Range: req.headers.range } : {})
          }
        });
      } finally { clearTimeout(connectTimer); }
      if ([301, 302, 303, 307, 308].includes(up.status)) {
        const location = up.headers.get('location');
        up.body?.cancel().catch(() => {});
        if (!location || hop === 3) {
          return res.status(502).json({ error: 'El episodio redirige demasiado' });
        }
        url = new URL(location, target).href;
        continue;
      }
      break;
    }
    if (!up || !(up.ok || up.status === 206) || !up.body) {
      up?.body?.cancel().catch(() => {});
      return res.status(502).json({ error: 'El episodio no respondió' });
    }
    const type = String(up.headers.get('content-type') || '').toLowerCase();
    if (type && !/^(audio\/|application\/(octet-stream|ogg))/.test(type)) {
      up.body.cancel().catch(() => {});
      return res.status(502).json({ error: 'El origen no envió audio' });
    }
    counted = true;
    activeTotal++;
    activeByUser.set(req.uid, (activeByUser.get(req.uid) || 0) + 1);
    res.status(up.status === 206 ? 206 : 200);
    res.set('Content-Type', type || 'audio/mpeg');
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Accept-Ranges', 'bytes');
    for (const h of ['content-length', 'content-range']) {
      const v = up.headers.get(h);
      if (v) res.set(h, v);
    }
    const body = Readable.fromWeb(up.body);
    body.on('error', () => { release(); res.end(); });
    body.pipe(res);
  } catch (e) {
    release();
    if (e.name === 'AbortError' || res.destroyed) return;
    console.error('podcast stream error:', e.message);
    if (!res.headersSent) {
      res.status(502).json({ error: 'No se pudo conectar con el episodio' });
    } else res.end();
  }
});

module.exports = router;
