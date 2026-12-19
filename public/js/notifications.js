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
    const item = load().find(n => n.id === id);
    save(load().map(n => n.id === id ? { ...n, read: true } : n));
    paint();
    if (item?.key?.startsWith('announcement:')) {
      api('/music/announcements/' +
        encodeURIComponent(item.key.slice('announcement:'.length)) + '/read',
        { method: 'POST' }).catch(() => {});
    }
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
              ? 'Tu alma gemela musical tiene ' + data.soulmate.score + '% de compatibilidad contigo.'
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

  let currentAnnouncement = null;
  let announcementCheckedFor = '';
  let announcementCheckInFlight = false;

  async function checkAnnouncements(force = false) {
    if (!State.token || !State.user || announcementCheckInFlight) return;
    const userId = String(State.user.id || '');
    if (!force && announcementCheckedFor === userId) return;
    announcementCheckInFlight = true;
    try {
      // Migración única de lecturas antiguas guardadas solo en este navegador.
      const legacyKey = 'ss_announcements_read_' + userId;
      let legacy = [];
      try { legacy = JSON.parse(localStorage.getItem(legacyKey) || '[]'); }
      catch {}
      if (Array.isArray(legacy) && legacy.length) {
        await api('/music/announcements/migrate',
          { method: 'POST', body: { ids: legacy } }).catch(() => {});
        localStorage.removeItem(legacyKey);
      }

      const data = await api('/music/announcements');
      const list = Array.isArray(data) ? data : (data.announcements || []);
      list.forEach(a => {
        const key = 'announcement:' + a.id;
        const items = load();
        const existing = items.find(n => n.key === key);
        if (!existing) {
          push({ key, title: a.title, body: a.text, read: !!a.read });
        } else if (!!existing.read !== !!a.read) {
          save(items.map(n => n.key === key ? { ...n, read: !!a.read } : n));
        }
      });
      paint();
      announcementCheckedFor = userId;

      const modal = document.getElementById('announcement-modal');
      const next = !Array.isArray(data) ? data.modal : null;
      if (!modal || !next || !modal.classList.contains('hidden')) return;
      currentAnnouncement = next;
      document.getElementById('announcement-title').textContent = next.title;
      document.getElementById('announcement-text').textContent = next.text;
      const unread = Number(data.unread) || 0;
      document.getElementById('announcement-count').textContent = unread > 1
        ? 'Hay ' + (unread - 1) + ' anuncio(s) más en la campana, sin prisa.'
        : '';
      modal.classList.remove('hidden');
      api('/music/announcements/' + encodeURIComponent(next.id) + '/shown',
        { method: 'POST' }).catch(() => {});
    } catch { /* silencioso: la campana conserva lo ya conocido */ }
    finally { announcementCheckInFlight = false; }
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
      const announcementIds = load()
        .filter(n => !n.read && n.key?.startsWith('announcement:'))
        .map(n => n.key.slice('announcement:'.length));
      save(load().map(n => ({ ...n, read: true })));
      paint();
      announcementIds.forEach(id => api('/music/announcements/' +
        encodeURIComponent(id) + '/read', { method: 'POST' }).catch(() => {}));
    };
    document.getElementById('announcement-close').onclick = async () => {
      document.getElementById('announcement-modal').classList.add('hidden');
      currentAnnouncement = null;
      // Cerrar pospone cualquier modal de anuncio durante 24 horas.
      await api('/music/announcements/snooze', { method: 'POST' })
        .catch(() => {});
    };
    document.getElementById('announcement-read').onclick = async e => {
      const current = currentAnnouncement;
      currentAnnouncement = null;
      document.getElementById('announcement-modal').classList.add('hidden');
      if (!current) return;
      e.currentTarget.disabled = true;
      save(load().map(n => n.key === 'announcement:' + current.id
        ? { ...n, read: true } : n));
      paint();
      await api('/music/announcements/' + encodeURIComponent(current.id) +
        '/read', { method: 'POST' }).catch(() => {});
      e.currentTarget.disabled = false;
      // No mostrar otro: máximo un modal al día.
    };
    paint();
    generate();
    setInterval(generate, 30000);
  }

  return { init, refresh: generate, paint, generate };
})();
