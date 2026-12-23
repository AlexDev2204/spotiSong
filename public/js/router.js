// Router SPA por hash + shell (sidebar / cabecera / navegación móvil).
const Router = (() => {
  const app = document.getElementById('app');
  const mainWrap = document.querySelector('.main-wrap');
  const cache = {};
  let cleanup = null;
  let seq = 0;

  async function fragment(name) {
    if (cache[name]) return cache[name];
    let r = await fetch(`/views/${name}.html`, { cache: 'no-store' });
    if (!r.ok) r = await fetch(`/views/${name}.html?v=${Date.now()}`);
    if (!r.ok) throw new Error('Vista no disponible');
    return (cache[name] = await r.text());
  }

  function paintChrome(name, authed) {
    const isPlayer = name === 'player';
    document.body.classList.toggle('authed', authed);
    document.body.classList.toggle('no-chrome', !authed || isPlayer);
    document.body.classList.toggle('has-player',
      authed && !!(State.current || Player.live || Player.podcast));
    document.getElementById('nav').classList.toggle('hidden', !authed || isPlayer);
    document.getElementById('mini').classList.toggle('hidden',
      !authed || !(State.current || Player.live || Player.podcast));
    document.querySelectorAll('.nav-link').forEach(l => {
      const on = l.dataset.r === name;
      l.classList.toggle('on', on);
      if (on) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current');
    });
    if (authed && State.user) {
      const nameText = State.displayName || 'S';
      document.getElementById('profile-btn').textContent = nameText.trim().charAt(0).toUpperCase() || 'S';
      document.getElementById('profile-name').textContent = nameText + (State.user.premium ? ' 👑' : '');
      document.getElementById('profile-email').textContent = State.user.email || '';
    }
    const isSuper = State.user?.role === 'superadmin';
    ['profile-admin', 'profile-admin-menu', 'profile-support-menu']
      .forEach(id => document.getElementById(id)
        ?.classList.toggle('hidden', !isSuper));
    document.title = name === 'auth' ? 'Iniciar sesión · spotiSong'
      : name === 'search' ? 'Buscar · spotiSong'
      : name === 'library' ? 'Tu biblioteca · spotiSong'
      : name === 'artist' ? 'Artista · spotiSong'
      : name === 'album' ? 'Álbum · spotiSong'
      : name === 'personality' ? 'Tu personalidad musical · spotiSong'
      : name === 'admin' ? 'Panel de administración · spotiSong'
      : name === 'contest' ? 'Concurso · spotiSong'
      : name === 'wrapped' ? 'Tu Wrapped · spotiSong'
      : name === 'settings' ? 'Configuración · spotiSong'
      : name === 'radios' ? 'Radios en vivo · spotiSong'
      : name === 'jamendo' ? 'Música · spotiSong'
      : name === 'podcasts' ? 'Podcasts · spotiSong'
      : 'spotiSong';
  }

  async function go() {
    const my = ++seq;
    const [, route = 'home', ...params] = location.hash.split('/');
    const authed = !!State.token;
    const name = route === 'reset' ? 'reset' : !authed ? 'auth' : route === 'auth' ? 'home' : route;
    if (!Views[name]) { location.hash = '#/home'; return; }

    let html;
    try { html = await fragment(name); }
    catch {
      app.innerHTML = '<p class="err">No se pudo cargar la vista. Revisa la conexión.</p>';
      return;
    }
    if (my !== seq) return;

    if (cleanup) { cleanup(); cleanup = null; }
    // Contenedor nuevo por vista: si una vista async termina de cargar
    // cuando ya navegaste a otra, su raíz queda desconectada y los
    // guardas isConnected impiden pintar (o explotar) en la vista nueva.
    const viewRoot = document.createElement('div');
    viewRoot.className = 'view-root';
    viewRoot.innerHTML = html;
    app.replaceChildren(viewRoot);
    paintChrome(name, authed);
    mainWrap.scrollTo(0, 0);

    try {
      const c = await Views[name](viewRoot, params.map(decodeURIComponent));
      if (my !== seq) { if (typeof c === 'function') c(); return; }
      cleanup = typeof c === 'function' ? c : null;
      paintChrome(name, !!State.token);
    } catch (e) {
      if (my !== seq) return; // error de una vista ya abandonada
      console.error('Vista', name, e);
      viewRoot.append(Object.assign(document.createElement('p'), { className: 'err', textContent: 'Error al mostrar la vista: ' + e.message }));
    }
  }

  // Cabecera: atrás/adelante, buscador global y menú de perfil
  const navToggle = document.getElementById('nav-toggle');
  const sidebar = document.getElementById('sidebar');
  const navOverlay = document.getElementById('nav-overlay');
  const mobileNav = () => matchMedia('(max-width: 900px)').matches;
  const applyNav = collapsed => {
    document.body.classList.toggle('nav-collapsed', collapsed);
    navToggle.setAttribute('aria-expanded', String(!collapsed));
    if (sidebar) {
      sidebar.style.transform = '';
      if (mobileNav()) {
        sidebar.setAttribute('aria-hidden', String(collapsed));
        sidebar.inert = collapsed;
      } else {
        sidebar.removeAttribute('aria-hidden');
        sidebar.inert = false;
      }
    }
    if (navOverlay) {
      const show = mobileNav() && !collapsed &&
        document.body.classList.contains('authed');
      navOverlay.classList.toggle('hidden', !show);
      navOverlay.style.opacity = '';
    }
    if (!mobileNav()) {
      localStorage.setItem('ss_nav_collapsed', collapsed ? '1' : '0');
    }
  };
  applyNav(mobileNav() ||
    localStorage.getItem('ss_nav_collapsed') === '1');
  navToggle.onclick = () =>
    applyNav(!document.body.classList.contains('nav-collapsed'));
  navOverlay?.addEventListener('click', () => applyNav(true));
  // En móvil, tocar un enlace cierra el menú desplegable
  document.querySelectorAll('.sidebar .nav-link').forEach(link => {
    link.addEventListener('click', () => {
      if (mobileNav()) applyNav(true);
    });
  });
  addEventListener('resize', () => {
    if (!mobileNav()) navOverlay?.classList.add('hidden');
    applyNav(document.body.classList.contains('nav-collapsed'));
  });

  // Deslizar desde el borde izquierdo abre el menú siguiendo el dedo;
  // deslizar a la izquierda o tocar fuera lo cierra. No actúa sobre
  // filas horizontales, reproductor, formularios ni modales.
  let navGesture = null;
  const gestureBlocked = target => !document.body.classList.contains('authed') ||
    document.body.classList.contains('no-chrome') ||
    target.closest('.cards-row,.shelf,.lib-quick,.lib-chips,.mini,.nav,#support-panel,' +
      '.modal-overlay,.modal-backdrop,#notif-panel,.profile-menu,.lyrics-box,input,textarea,select,[contenteditable]');
  document.addEventListener('pointerdown', e => {
    if (!mobileNav() || e.pointerType === 'mouse' || gestureBlocked(e.target)) return;
    const collapsed = document.body.classList.contains('nav-collapsed');
    const insideSidebar = !!e.target.closest('.sidebar');
    if (collapsed && e.clientX > 28) return;
    if (!collapsed && !insideSidebar && e.target !== navOverlay) return;
    navGesture = { id: e.pointerId, x: e.clientX, y: e.clientY,
      dx: 0, locked: false, collapsed, at: performance.now() };
  }, { passive: true });
  document.addEventListener('pointermove', e => {
    if (!navGesture || e.pointerId !== navGesture.id) return;
    const dx = e.clientX - navGesture.x;
    const dy = e.clientY - navGesture.y;
    if (!navGesture.locked) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if ((navGesture.collapsed && dx < 0) ||
          (!navGesture.collapsed && dx > 0)) { navGesture = null; return; }
      navGesture.locked = true;
      document.body.classList.add('nav-dragging');
      navOverlay?.classList.remove('hidden');
    }
    e.preventDefault();
    navGesture.dx = dx;
    const width = sidebar?.getBoundingClientRect().width || 300;
    const progress = navGesture.collapsed
      ? Math.min(1, Math.max(0, dx / width))
      : Math.min(1, Math.max(0, 1 + dx / width));
    if (sidebar) {
      sidebar.style.transform =
        'translateX(' + (-105 + progress * 105) + '%)';
    }
    if (navOverlay) navOverlay.style.opacity = String(progress);
  }, { passive: false });
  const endNavGesture = e => {
    if (!navGesture || e.pointerId !== navGesture.id) return;
    const { dx, locked, collapsed, at } = navGesture;
    navGesture = null;
    document.body.classList.remove('nav-dragging');
    if (!locked) { applyNav(collapsed); return; }
    const velocity = Math.abs(dx) / Math.max(1, performance.now() - at);
    const shouldOpen = collapsed
      ? dx > 64 || (dx > 28 && velocity > 0.45)
      : !(dx < -64 || (dx < -28 && velocity > 0.45));
    applyNav(!shouldOpen);
  };
  document.addEventListener('pointerup', endNavGesture);
  document.addEventListener('pointercancel', endNavGesture);
  document.addEventListener('click', e => {
    if (!mobileNav() || document.body.classList.contains('nav-collapsed')) return;
    if (!e.target.closest('.sidebar,#nav-toggle')) applyNav(true);
  });
  const menu = document.getElementById('profile-menu');
  const profileBtn = document.getElementById('profile-btn');
  profileBtn.onclick = e => {
    e.stopPropagation();
    const open = menu.classList.toggle('hidden') === false;
    profileBtn.setAttribute('aria-expanded', String(open));
  };
  document.addEventListener('click', e => {
    if (!menu.classList.contains('hidden') && !menu.contains(e.target)) {
      menu.classList.add('hidden');
      profileBtn.setAttribute('aria-expanded', 'false');
    }
  });
  document.getElementById('profile-logout').onclick = () => {
    State.setSession(null);
    State.queue = []; State.index = -1; State.favs = new Set();
    Player.stopRadio();
    Player.stopPodcast();
    Player.audio.pause();
    location.hash = '#/auth';
  };

  window.addEventListener('hashchange', go);
  Player.onChange(() => {
    const authed = !!State.token;
    const has = !!(State.current || Player.live || Player.podcast);
    document.body.classList.toggle('has-player', authed && has);
    if (authed) document.getElementById('mini').classList.toggle('hidden', !has);
  });

  async function start() {
    applyAppearance(State.user);
    if (State.token) {
      try {
        const me = await api('/auth/me');
        if (me.user) {
          const remember = !!localStorage.getItem('ss_token');
          State.setSession(State.token, me.user, remember);
        }
        const f = await api('/library/favorites');
        State.favs = new Set(f.ids);
      } catch { State.setSession(null); }
    }
    if (State.token && !State.current) Player.restore();
    Notifications.init();
    Support.init();
    if (!location.hash) { location.hash = State.token ? '#/home' : '#/auth'; return; }
    go();
  }
  return { start, go, refresh: go };
})();
Router.start();
