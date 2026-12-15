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
    document.body.classList.toggle('has-player', authed && !!State.current);
    document.getElementById('nav').classList.toggle('hidden', !authed || isPlayer);
    document.getElementById('mini').classList.toggle('hidden', !authed || !State.current);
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
    app.replaceChildren();
    app.innerHTML = html;
    paintChrome(name, authed);
    mainWrap.scrollTo(0, 0);

    try {
      const c = await Views[name](app, params.map(decodeURIComponent));
      if (my !== seq) { if (typeof c === 'function') c(); return; }
      cleanup = typeof c === 'function' ? c : null;
      paintChrome(name, !!State.token);
    } catch (e) {
      console.error('Vista', name, e);
      app.append(Object.assign(document.createElement('p'), { className: 'err', textContent: 'Error al mostrar la vista: ' + e.message }));
    }
  }

  // Cabecera: atrás/adelante, buscador global y menú de perfil
  const navToggle = document.getElementById('nav-toggle');
  const applyNav = collapsed => {
    document.body.classList.toggle('nav-collapsed', collapsed);
    navToggle.setAttribute('aria-expanded', String(!collapsed));
    localStorage.setItem('ss_nav_collapsed', collapsed ? '1' : '0');
  };
  applyNav(matchMedia('(max-width: 900px)').matches ||
    localStorage.getItem('ss_nav_collapsed') === '1');
  navToggle.onclick = () =>
    applyNav(!document.body.classList.contains('nav-collapsed'));
  // En móvil, tocar un enlace cierra el menú desplegable
  document.querySelectorAll('.sidebar .nav-link').forEach(link => {
    link.addEventListener('click', () => {
      if (matchMedia('(max-width: 900px)').matches) applyNav(true);
    });
  });
  document.getElementById('topbar-search').onsubmit = e => {
    e.preventDefault();
    const q = document.getElementById('topbar-q').value.trim();
    location.hash = q ? '#/search/' + encodeURIComponent(q) : '#/search';
  };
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
    Player.audio.pause();
    location.hash = '#/auth';
  };

  window.addEventListener('hashchange', go);
  Player.onChange(() => {
    const authed = !!State.token;
    document.body.classList.toggle('has-player', authed && !!State.current);
    if (authed) document.getElementById('mini').classList.toggle('hidden', !State.current);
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
  return { start, go };
})();
Router.start();
