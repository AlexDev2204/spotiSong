// Experiencia spotiSong: carga moderna, deslizar para refrescar y
// pantalla amable sin conexión con un mini-juego mientras vuelve.
// Nada de esto toca la reproducción: si suena algo guardado en el
// dispositivo, solo aparece un aviso discreto.
const Experience = (() => {
  const REFRESH_ROUTES = ['home', 'search', 'library', 'podcasts',
    'radios', 'jamendo'];
  const PTR_THRESHOLD = 72;
  const reducedMotion = () =>
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Spinner moderno ----------
  function spinner(label) {
    const wrap = document.createElement('span');
    wrap.className = 'spinner-wrap';
    wrap.setAttribute('role', 'status');
    const ring = document.createElement('span');
    ring.className = 'spinner';
    ring.setAttribute('aria-hidden', 'true');
    wrap.append(ring);
    if (label) {
      const text = document.createElement('span');
      text.textContent = label;
      wrap.append(text);
    }
    return wrap;
  }
  function loadingRow(label) {
    const row = document.createElement('div');
    row.className = 'loading-row';
    row.append(spinner(label || 'Cargando…'));
    return row;
  }

  // ---------- Modelo de biblioteca (puro, comprobable) ----------
  // Agrupa lo que ya existe en la cuenta y el dispositivo en secciones
  // vivas. No inventa datos: cada sección trae su conteo real.
  const LibraryModel = {
    build({ playlists = [], favorites = [], history = [],
      podcastFavs = [], podcastRecent = [], radioFavs = [],
      radioRecent = [], downloads = [] } = {}) {
      const favList = playlists.find(p => p.isFavorites) || null;
      const ownLists = playlists.filter(p => !p.isFavorites);
      const jamendoFavs = favorites.filter(t => t.source === 'jamendo');
      const sections = [
        { key: 'playlists', title: 'Tus listas', kind: 'playlists',
          count: ownLists.length, items: ownLists },
        { key: 'favorites', title: 'Favoritos recientes',
          kind: 'tracks', count: favList ? favList.count : favorites.length,
          items: favorites.slice(0, 10), favListId: favList?.id || null,
          jamendoCount: jamendoFavs.length },
        { key: 'podcasts', title: 'Podcasts que sigues',
          kind: 'podcasts', count: podcastFavs.length,
          items: podcastFavs.slice(0, 12) },
        { key: 'podcast-recent', title: 'Podcasts recientes',
          kind: 'podcasts', count: podcastRecent.length,
          items: podcastRecent.slice(0, 12) },
        { key: 'radios', title: 'Radios favoritas', kind: 'radios',
          count: radioFavs.length, items: radioFavs.slice(0, 12) },
        { key: 'radio-recent', title: 'Radios recientes',
          kind: 'radios', count: radioRecent.length,
          items: radioRecent.slice(0, 12) },
        { key: 'downloads', title: 'En este dispositivo',
          kind: 'downloads', count: downloads.length,
          items: downloads.slice(0, 20) },
        { key: 'history', title: 'Escuchado hace poco',
          kind: 'tracks', count: history.length,
          items: history.slice(0, 10) }
      ];
      return { sections, favList,
        totals: {
          playlists: ownLists.length,
          favorites: favList ? favList.count : favorites.length,
          podcasts: podcastFavs.length,
          radios: radioFavs.length,
          downloads: downloads.length,
          history: history.length
        } };
    },
    // Buscador de biblioteca: filtra secciones e ítems por texto.
    // chip: all | playlists | favorites | podcasts | radios | downloads
    filter(model, query, chip) {
      const q = String(query || '').trim().toLowerCase();
      const chipKeys = {
        playlists: ['playlists'],
        favorites: ['favorites'],
        podcasts: ['podcasts', 'podcast-recent'],
        radios: ['radios', 'radio-recent'],
        downloads: ['downloads']
      };
      const allowed = chipKeys[chip] || null;
      const textOf = item => [
        item.name, item.title, item.artist, item.author,
        item.description, item.genre, item.country
      ].filter(Boolean).join(' ').toLowerCase();
      return model.sections
        .filter(s => !allowed || allowed.includes(s.key))
        .map(s => ({
          ...s,
          items: q ? s.items.filter(i => textOf(i).includes(q)) : s.items
        }))
        .filter(s => !q || s.items.length ||
          s.title.toLowerCase().includes(q));
    }
  };

  // ---------- Deslizar para refrescar ----------
  // Decisión pura del gesto, para poder comprobarla sin dispositivo.
  function ptrDecision({ dy, dx, scrollTop, locked }) {
    if (scrollTop > 0) return 'ignore';
    if (!locked) {
      if (dy < 12) return 'wait';
      if (Math.abs(dx) > dy * 0.9) return 'ignore'; // gesto lateral
      return 'lock';
    }
    return dy >= PTR_THRESHOLD ? 'ready' : 'pulling';
  }
  const ptrDamped = dy => Math.min(96, Math.max(0, dy) * 0.55);

  let refreshing = false;
  async function refreshCurrent() {
    if (refreshing) return false;
    refreshing = true;
    try {
      // Revalida la sesión sin cerrar nada si falla la red.
      if (typeof State !== 'undefined' && State.token) {
        try {
          const me = await api('/auth/me');
          if (me.user) {
            const remember = !!localStorage.getItem('ss_token');
            State.setSession(State.token, me.user, remember);
          }
        } catch { /* la vista mostrará su estado; no se cierra sesión */ }
      }
      if (typeof Router !== 'undefined' && Router.refresh) {
        await Router.refresh();
      }
      return true;
    } finally { refreshing = false; }
  }

  function initPullToRefresh() {
    const wrap = document.querySelector('.main-wrap');
    const app = document.getElementById('app');
    if (!wrap || !app) return;
    const indicator = document.createElement('div');
    indicator.className = 'ptr-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.innerHTML =
      '<span class="ptr-circle">' +
      '<svg class="ptr-arrow" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M12 4v13m0 0 6-6m-6 6-6-6" fill="none" ' +
      'stroke="currentColor" stroke-width="2.4" stroke-linecap="round" ' +
      'stroke-linejoin="round"/></svg>' +
      '<span class="spinner ptr-spinner hidden"></span></span>';
    wrap.append(indicator);
    const arrow = indicator.querySelector('.ptr-arrow');
    const spin = indicator.querySelector('.ptr-spinner');

    const route = () => (location.hash.split('/')[1] || 'home');
    const blocked = target => !document.body.classList.contains('authed') ||
      !REFRESH_ROUTES.includes(route()) ||
      target.closest('input,textarea,select,[contenteditable],' +
        '.modal-backdrop,.modal-overlay,#support-panel,.mini,.nav,' +
        '.lib-quick,.lib-chips,.cards-row,.shelf,#notif-panel,.profile-menu,.lyrics-box');

    let gesture = null;
    const paint = dy => {
      const pull = ptrDamped(dy);
      indicator.style.transform =
        `translate(-50%, ${pull - 52}px)`;
      indicator.style.opacity = String(Math.min(1, pull / 44));
      const progress = Math.min(1, dy / PTR_THRESHOLD);
      arrow.style.transform = `rotate(${progress * 180}deg)`;
      indicator.classList.toggle('ready', dy >= PTR_THRESHOLD);
      if (!reducedMotion()) {
        app.style.transform = pull ? `translateY(${pull * 0.45}px)` : '';
      }
    };
    const reset = () => {
      gesture = null;
      indicator.classList.remove('ready', 'refreshing');
      indicator.style.transform = 'translate(-50%, -64px)';
      indicator.style.opacity = '0';
      arrow.classList.remove('hidden');
      spin.classList.add('hidden');
      app.style.transform = '';
    };

    wrap.addEventListener('pointerdown', e => {
      if (refreshing || e.pointerType === 'mouse' || blocked(e.target)) return;
      if (wrap.scrollTop > 0) return;
      gesture = { id: e.pointerId, x: e.clientX, y: e.clientY,
        dy: 0, locked: false };
    }, { passive: true });

    wrap.addEventListener('pointermove', e => {
      if (!gesture || e.pointerId !== gesture.id) return;
      const dy = e.clientY - gesture.y;
      const dx = e.clientX - gesture.x;
      const decision = ptrDecision({ dy, dx,
        scrollTop: wrap.scrollTop, locked: gesture.locked });
      if (decision === 'ignore') { reset(); return; }
      if (decision === 'wait') return;
      if (decision === 'lock') gesture.locked = true;
      gesture.dy = dy;
      e.preventDefault(); // el gesto es nuestro, no el scroll nativo
      paint(dy);
    }, { passive: false });

    const end = async e => {
      if (!gesture || e.pointerId !== gesture.id) return;
      const { dy, locked } = gesture;
      gesture = null;
      if (!locked || dy < PTR_THRESHOLD) { reset(); return; }
      indicator.classList.add('refreshing');
      indicator.style.transform = 'translate(-50%, 14px)';
      indicator.style.opacity = '1';
      arrow.classList.add('hidden');
      spin.classList.remove('hidden');
      app.style.transform = '';
      try { await refreshCurrent(); } catch { /* vista con su error */ }
      reset();
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', () => reset());
  }

  // ---------- Sin conexión + juego ----------
  const backoffMs = attempt =>
    Math.min(20000, [3000, 5000, 8000, 12000][attempt] || 20000);

  // Juego: atrapa las notas que caen tocándolas. Lógica pura del
  // paso de juego para poder comprobarla sin canvas.
  const Game = {
    create(width = 320, height = 360) {
      return { width, height, notes: [], score: 0, lives: 3,
        best: 0, spawnIn: 0, speed: 90, over: false, elapsed: 0 };
    },
    step(state, dt, random = Math.random) {
      if (state.over) return state;
      state.elapsed += dt;
      state.speed = 90 + Math.min(160, state.elapsed * 4);
      state.spawnIn -= dt;
      if (state.spawnIn <= 0) {
        state.spawnIn = Math.max(0.45, 1.05 - state.elapsed * 0.012);
        state.notes.push({
          x: 24 + random() * (state.width - 48),
          y: -24, r: 20, glyph: ['♪', '♫', '♬'][Math.floor(random() * 3)]
        });
      }
      for (const note of state.notes) note.y += state.speed * dt;
      const missed = state.notes.filter(n => n.y - n.r > state.height);
      if (missed.length) {
        state.lives -= missed.length;
        if (state.lives <= 0) { state.lives = 0; state.over = true; }
      }
      state.notes = state.notes.filter(n => n.y - n.r <= state.height);
      return state;
    },
    tap(state, x, y) {
      if (state.over) return false;
      const i = state.notes.findIndex(n =>
        Math.hypot(n.x - x, n.y - y) <= n.r + 12);
      if (i < 0) return false;
      state.notes.splice(i, 1);
      state.score += 1;
      if (state.score > state.best) state.best = state.score;
      return true;
    },
    restart(state) {
      const best = state.best;
      Object.assign(state, Game.create(state.width, state.height));
      state.best = best;
      return state;
    }
  };

  let offline = false;
  let probing = false;
  let retryTimer = null;
  let attempt = 0;
  let gameState = null;
  let gameRaf = 0;
  let gameLast = 0;

  const els = () => ({
    overlay: document.getElementById('offline-overlay'),
    banner: document.getElementById('offline-banner'),
    canvas: document.getElementById('offline-game'),
    score: document.getElementById('offline-score'),
    best: document.getElementById('offline-best'),
    lives: document.getElementById('offline-lives'),
    status: document.getElementById('offline-status')
  });

  // Comprobación real: cualquier respuesta HTTP cuenta como conexión;
  // solo un fallo de red (o tiempo agotado) confirma que no hay.
  async function probe() {
    if (probing) return !offline;
    probing = true;
    try {
      await fetch('/api/music/config?probe=' + Date.now(), {
        method: 'GET', cache: 'no-store',
        headers: (typeof State !== 'undefined' && State.token)
          ? { Authorization: 'Bearer ' + State.token } : {},
        signal: typeof AbortSignal !== 'undefined' &&
          AbortSignal.timeout ? AbortSignal.timeout(4500) : undefined
      });
      return true;
    } catch { return false; }
    finally { probing = false; }
  }

  const cachedPlaying = () => {
    try {
      const audio = typeof Player !== 'undefined' && Player.audio;
      return !!(audio && !audio.paused &&
        String(audio.currentSrc || audio.src || '').startsWith('blob:'));
    } catch { return false; }
  };

  function drawGame() {
    const { canvas, score, best, lives } = els();
    if (!canvas || !gameState) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = gameState;
    ctx.clearRect(0, 0, width, height);
    const accent = getComputedStyle(document.documentElement)
      .getPropertyValue('--ac').trim() || '#1ed760';
    for (const note of gameState.notes) {
      ctx.beginPath();
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.16;
      ctx.arc(note.x, note.y, note.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = accent;
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(note.glyph, note.x, note.y + 1);
    }
    if (score) score.textContent = String(gameState.score);
    if (best) best.textContent = String(gameState.best);
    if (lives) lives.textContent = '♥'.repeat(gameState.lives) || '—';
    const over = document.getElementById('offline-game-over');
    if (over) over.classList.toggle('hidden', !gameState.over);
  }

  function gameLoop(now) {
    if (!offline) return;
    const dt = Math.min(0.05, (now - gameLast) / 1000 || 0.016);
    gameLast = now;
    if (!document.hidden && gameState && !gameState.over) {
      Game.step(gameState, dt);
      drawGame();
    }
    gameRaf = requestAnimationFrame(gameLoop);
  }

  function startGame() {
    const { canvas } = els();
    if (!canvas) return;
    if (!gameState) {
      gameState = Game.create(canvas.width, canvas.height);
      try {
        gameState.best = Number(
          localStorage.getItem('ss_offline_best') || 0) || 0;
      } catch {}
    }
    drawGame();
    cancelAnimationFrame(gameRaf);
    gameLast = performance.now();
    gameRaf = requestAnimationFrame(gameLoop);
  }

  function stopGame() {
    cancelAnimationFrame(gameRaf);
    gameRaf = 0;
    if (gameState) {
      try {
        localStorage.setItem('ss_offline_best', String(gameState.best));
      } catch {}
    }
  }

  function showOffline() {
    if (offline) return;
    offline = true;
    attempt = 0;
    const { overlay, banner, status } = els();
    if (cachedPlaying()) {
      // Lo guardado sigue sonando: aviso discreto, sin tapar la app.
      banner?.classList.remove('hidden');
      overlay?.classList.add('hidden');
    } else {
      overlay?.classList.remove('hidden');
      banner?.classList.add('hidden');
      startGame();
    }
    if (status) status.textContent = 'Buscando conexión…';
    scheduleRetry();
  }

  function hideOffline(recovered) {
    if (!offline) return;
    offline = false;
    clearTimeout(retryTimer);
    stopGame();
    const { overlay, banner } = els();
    overlay?.classList.add('hidden');
    banner?.classList.add('hidden');
    if (recovered) {
      if (typeof toast === 'function') toast('Conexión recuperada 💚');
      const wrap = document.querySelector('.main-wrap');
      const scroll = wrap ? wrap.scrollTop : 0;
      const hash = location.hash;
      refreshCurrent().then(() => {
        if (wrap && location.hash === hash) {
          wrap.scrollTop = scroll;
        }
      }).catch(() => {});
    }
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (!offline) return;
    retryTimer = setTimeout(async () => {
      if (!offline) return;
      if (await probe()) { hideOffline(true); return; }
      attempt += 1;
      scheduleRetry();
    }, backoffMs(attempt));
  }

  async function notePossibleOffline() {
    if (offline) return;
    if (!(await probe())) showOffline();
  }

  function initOffline() {
    const { overlay, banner, canvas, status } = els();
    if (!overlay) return;
    addEventListener('offline', notePossibleOffline);
    addEventListener('online', async () => {
      if (offline && await probe()) hideOffline(true);
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && offline) {
        gameLast = performance.now();
        probe().then(ok => { if (ok) hideOffline(true); });
      }
    });
    const retry = async () => {
      if (status) status.textContent = 'Buscando conexión…';
      if (await probe()) hideOffline(true);
      else {
        if (status) status.textContent =
          'Todavía sin conexión. Seguimos intentándolo.';
        attempt = 0;
        scheduleRetry();
      }
    };
    document.getElementById('offline-retry')
      ?.addEventListener('click', retry);
    document.getElementById('offline-banner-retry')
      ?.addEventListener('click', retry);
    document.getElementById('offline-close')
      ?.addEventListener('click', () => {
        overlay.classList.add('hidden');
        stopGame();
        banner?.classList.remove('hidden');
      });
    document.getElementById('offline-banner-play')
      ?.addEventListener('click', () => {
        banner?.classList.add('hidden');
        overlay.classList.remove('hidden');
        startGame();
      });
    document.getElementById('offline-restart')
      ?.addEventListener('click', () => {
        if (gameState) { Game.restart(gameState); drawGame(); }
      });
    canvas?.addEventListener('pointerdown', e => {
      if (!gameState) return;
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) * (canvas.width / rect.width);
      const y = (e.clientY - rect.top) * (canvas.height / rect.height);
      if (Game.tap(gameState, x, y)) drawGame();
    });
    if (navigator.onLine === false) notePossibleOffline();
  }

  function init() {
    initPullToRefresh();
    initOffline();
  }

  return { spinner, loadingRow, LibraryModel, refreshCurrent,
    notePossibleOffline, init,
    _test: { ptrDecision, ptrDamped, backoffMs, Game,
      get offline() { return offline; } } };
})();
window.Experience = Experience;
window.loadingRow = Experience.loadingRow;
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', Experience.init);
} else Experience.init();
