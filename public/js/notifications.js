// Centro de notificaciones de spotiSong (local, sin servidor de push):
// apoyo al servicio, personalidad musical y bienvenida.
const Notifications = (() => {
  const KEY = () => 'ss_notifications_' + (State.user?.id || 'anon');
  const DAY = 24 * 60 * 60 * 1000;
  let config = { donationUrl: '', supportMessage: '' };

  const load = () => {
    try { return JSON.parse(localStorage.getItem(KEY()) || '[]'); } catch { return []; }
  };
  const save = items => {
    try { localStorage.setItem(KEY(), JSON.stringify(items.slice(0, 30))); } catch {}
  };
  const ago = ts => {
    const days = Math.floor((Date.now() - ts) / DAY);
    if (days <= 0) return 'hoy';
    if (days === 1) return 'ayer';
    return 'hace ' + days + ' días';
  };

  function paint() {
    const items = load();
    const badge = document.getElementById('notif-badge');
    const list = document.getElementById('notif-list');
    if (!badge || !list) return;
    const unread = items.filter(n => !n.read).length;
    badge.textContent = unread > 9 ? '9+' : String(unread);
    badge.classList.toggle('hidden', !unread);
    list.replaceChildren(...(items.length ? items.map(n => {
      const item = document.createElement('article');
      item.className = 'notif-item' + (n.read ? '' : ' unread');
      const title = document.createElement('b');
      title.textContent = n.title;
      const body = document.createElement('p');
      body.textContent = n.body;
      const meta = document.createElement('span');
      meta.className = 'muted notif-meta';
      meta.textContent = ago(n.createdAt);
      item.append(title, body, meta);
      if (n.actionLabel) {
        const action = document.createElement('a');
        action.className = 'btn notif-action';
        action.textContent = n.actionLabel;
        if (n.actionHref === '#donar') {
          action.href = '#';
          action.onclick = e => {
            e.preventDefault();
            window.openDonation?.();
          };
        } else if (n.actionHref) {
          action.href = n.actionHref;
          if (n.external) { action.target = '_blank'; action.rel = 'noopener'; }
        } else {
          action.href = '#';
          action.onclick = e => {
            e.preventDefault();
            window.openDonation?.();
          };
        }
        action.addEventListener('click', () => markRead(n.id));
        item.append(action);
      }
      item.onclick = () => markRead(n.id);
      return item;
    }) : [Object.assign(document.createElement('p'), {
      className: 'muted', textContent: 'Sin notificaciones por ahora.'
    })]));
  }

  function markRead(id) {
    save(load().map(n => n.id === id ? { ...n, read: true } : n));
    paint();
  }

  function push(notification) {
    const items = load();
    items.unshift({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      createdAt: Date.now(), read: false, ...notification });
    save(items);
    paint();
  }

  async function generate() {
    if (!State.token) return;
    checkAnnouncements();
    try { config = await api('/music/config'); } catch {}
    try {
      const me = await api('/admin/me');
      ['profile-admin', 'profile-admin-menu', 'profile-support-menu']
        .forEach(id => document.getElementById(id)
          ?.classList.toggle('hidden', me.role !== 'superadmin'));
      // Contador al día: si ya respondiste/leíste, la notificación se retira
      const current = load().filter(n => n.type !== 'support-admin');
      if (current.length !== load().length) { save(current); paint(); }
      if (me.role === 'superadmin' && me.supportUnread > 0 &&
          !load().some(n => n.type === 'support-admin' && !n.read &&
            n.count === me.supportUnread)) {
        push({ type: 'support-admin', count: me.supportUnread,
          title: '💬 Soporte: ' + me.supportUnread + ' mensaje(s) sin leer',
          body: (me.premiumRequests
            ? 'Incluye ' + me.premiumRequests + ' solicitud(es) de Premium por donación. '
            : '') + 'Entra al panel para responder y dar solución.',
          actionLabel: 'Abrir chat de soporte', actionHref: '#/admin/soporte' });
      }
    } catch {}
    if (State.user?.premium) {
      // Premium: fuera anuncios de donación antiguos
      save(load().filter(n => n.type !== 'support'));
      paint();
    }
    const items = load();
    const lastOf = type => items.find(n => n.type === type)?.createdAt || 0;

    if (!items.some(n => n.type === 'welcome')) {
      push({ type: 'welcome', title: 'Bienvenido a spotiSong 💚',
        body: 'Tu música, en privado. Explora, crea listas y descubre tu personalidad musical.',
        actionLabel: 'Explorar música', actionHref: '#/search' });
    }
    if (Date.now() - lastOf('support') > 7 * DAY) {
      push({ type: 'support', title: 'Ayuda a mantener spotiSong',
        body: config.supportMessage ||
          'Puedes ayudar a mantener el servicio donando aquí. Cada aporte cuenta para los servidores.',
        actionLabel: 'Donar aquí',
        actionHref: '#donar',
        external: false });
    }
    if (Date.now() - lastOf('personality') > 14 * DAY) {
      try {
        const data = await api('/music/personality');
        if (data?.ready) {
          push({ type: 'personality',
            title: 'Tu personalidad musical: ' + data.archetype.emoji + ' ' + data.archetype.name,
            body: data.soulmate
              ? 'Tu alma gemela musical es ' + data.soulmate.name + ' (' + data.soulmate.score + '% compatible).'
              : 'Descubre tus rasgos, tus géneros y tu alma gemela musical.',
            actionLabel: 'Ver mi personalidad', actionHref: '#/personality' });
        }
      } catch {}
    }
    try {
      const contest = await api('/music/contests/active');
      if (contest && !items.some(n => n.type === 'contest' && n.contestId === contest.id)) {
        push({ type: 'contest', contestId: contest.id,
          title: '🏆 Nuevo concurso: ' + contest.title,
          body: 'Vota por tu artista favorito entre los más escuchados de spotiSong.',
          actionLabel: 'Votar ahora', actionHref: '#/contest/' + contest.id });
      }
    } catch {}
    paint();
  }

  let announcementQueue = [];
  const readAnnouncements = () => {
    try {
      return JSON.parse(localStorage.getItem(
        'ss_announcements_read_' + (State.user?.id || '')) || '[]');
    } catch { return []; }
  };
  const saveReadAnnouncements = ids => localStorage.setItem(
    'ss_announcements_read_' + (State.user?.id || ''),
    JSON.stringify(ids.slice(-50)));

  function showNextAnnouncement() {
    const modal = document.getElementById('announcement-modal');
    if (!modal) return;
    const next = announcementQueue[0];
    if (!next) { modal.classList.add('hidden'); return; }
    document.getElementById('announcement-title').textContent = next.title;
    document.getElementById('announcement-text').textContent = next.text;
    document.getElementById('announcement-count').textContent =
      announcementQueue.length > 1
        ? 'Te quedan ' + announcementQueue.length + ' anuncios por leer'
        : '';
    modal.classList.remove('hidden');
  }

  async function checkAnnouncements() {
    if (!State.token || !State.user) return;
    try {
      const list = await api('/music/announcements');
      const read = readAnnouncements();
      (list || []).forEach(a => {
        const key = 'announcement:' + a.id;
        if (!load().some(n => n.key === key)) {
          push({ key, title: a.title, body: a.text });
        }
      });
      announcementQueue = (list || []).filter(a => !read.includes(a.id));
      showNextAnnouncement();
    } catch { /* silencioso */ }
  }

  function init() {
    const btn = document.getElementById('notif-btn');
    const panel = document.getElementById('notif-panel');
    if (!btn || !panel) return;
    btn.onclick = e => {
      e.stopPropagation();
      panel.classList.toggle('hidden');
      btn.setAttribute('aria-expanded', String(!panel.classList.contains('hidden')));
    };
    document.addEventListener('click', e => {
      if (!panel.contains(e.target)) panel.classList.add('hidden');
    });
    document.getElementById('notif-clear').onclick = () => {
      save(load().map(n => ({ ...n, read: true })));
      paint();
    };
    document.getElementById('announcement-close').onclick = () => {
      // Cerrar sin marcar: volverá a salir en el próximo inicio de sesión
      document.getElementById('announcement-modal')
        .classList.add('hidden');
      announcementQueue = [];
    };
    document.getElementById('announcement-read').onclick = () => {
      const current = announcementQueue.shift();
      if (current) {
        saveReadAnnouncements([...readAnnouncements(), current.id]);
        save(load().map(n => n.key === 'announcement:' + current.id
          ? { ...n, read: true } : n));
        paint();
      }
      showNextAnnouncement();
    };
    paint();
    generate();
    setInterval(generate, 30000);
  }

  return { init, refresh: generate, paint, generate };
})();
