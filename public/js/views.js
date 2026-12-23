const $q = (r, s) => r.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const ICON_PLAY = '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICON_PAUSE = '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';

/**
 * Genera una lista de pistas.
 */
function trackList(tracks, { onRemove } = {}) {
  const ul = el('ul', 'tracks');

  tracks.forEach((t, i) => {
    const li = el('li', 'row' + (State.current?.id === t.id ? ' on' : ''));
    li.tabIndex = 0;

    const img = el('img');
    img.loading = 'lazy';
    img.alt = '';
    setCover(img, t.cover, 112);

    const meta = el('div', 'meta');
    meta.append(el('span', 't', t.title), el('span', 'a', t.artist));
    if (t.source === 'jamendo') {
      meta.append(el('span', 'source-badge', 'Jamendo'));
    }

    const liked0 = State.favs.has(t.id);
    const like = el('button', liked0 ? 'liked' : '', liked0 ? '♥' : '♡');
    like.setAttribute('aria-label', 'Me gusta');
    like.onclick = async e => {
      e.stopPropagation();
      try {
        const { liked } = await api('/library/favorites/toggle', { method: 'POST', body: t });
        liked ? State.favs.add(t.id) : State.favs.delete(t.id);
        like.textContent = liked ? '♥' : '♡';
        like.classList.toggle('liked', liked);
        dispatchEvent(new CustomEvent('ss:favs-changed'));
      } catch { /* sin conexión: no cambia nada */ }
    };

    const duration = el('span', 'row-duration', fmtDuration(t.duration));
    const menu = el('button', 'row-menu', '⋯');
    menu.type = 'button';
    menu.setAttribute('aria-label', 'Opciones de ' + t.title);
    menu.onclick = e => {
      e.stopPropagation();
      trackMenu(t, onRemove ? { onRemove: () => onRemove(t, li) } : {});
    };
    li.append(img, meta, duration, like, menu);

    const play = () => {
      api('/music/interaction', { method: 'POST', body: { trackId: t.id } }).catch(() => { });
      Player.play(tracks, i);
    };

    li.onclick = play;
    li.onkeydown = e => { if (e.key === 'Enter') play(); };
    ul.append(li);
  });

  return ul;
}

const uniqueTracks = tracks => {
  const seen = new Set();
  return (tracks || []).filter(t => t && t.id && !seen.has(t.id) && seen.add(t.id));
};

function playTrack(tracks, i) {
  api('/music/interaction', { method: 'POST', body: { trackId: tracks[i].id } }).catch(() => {});
  Player.play(tracks, i);
}

/** Tarjeta de pista estilo estantería: carátula, botón de reproducción al pasar/enfocar. */
function trackCard(tracks, i) {
  const t = tracks[i];
  const card = el('article', 'track-card');
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', 'Reproducir ' + t.title + ' de ' + t.artist);

  const coverWrap = el('div', 'track-cover');
  const img = el('img');
  img.loading = 'lazy';
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  setCover(img, t.cover, 360);
  img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
  const play = el('button', 'card-play');
  play.type = 'button';
  play.setAttribute('aria-label', 'Reproducir ' + t.title);
  play.innerHTML = ICON_PLAY;
  play.onclick = e => { e.stopPropagation(); playTrack(tracks, i); };
  const menu = el('button', 'card-menu', '⋯');
  menu.type = 'button';
  menu.setAttribute('aria-label', 'Opciones de ' + t.title);
  menu.onclick = e => { e.stopPropagation(); trackMenu(t); };
  coverWrap.append(img, play, menu);

  card.append(coverWrap, el('b', 'card-title', t.title),
    el('span', 'card-artist',
      t.source === 'jamendo' ? t.artist + ' · Jamendo' : t.artist));
  card.onclick = () => playTrack(tracks, i);
  card.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); playTrack(tracks, i); } };
  return card;
}

function shelf(title, tracks, subtitle) {
  const list = uniqueTracks(tracks).slice(0, 20);
  if (!list.length) return null;
  const section = el('section', 'home-section shelf');
  section.dataset.kind = 'music';
  const head = el('div', 'section-head');
  const titles = el('div');
  titles.append(el('h2', '', title));
  if (subtitle) titles.append(el('p', 'muted shelf-sub', subtitle));
  head.append(titles);
  const row = el('div', 'cards-row');
  list.forEach((t, i) => row.append(trackCard(list, i)));
  section.append(head, row);
  return section;
}

function skeletonShelf() {
  const section = el('section', 'home-section shelf');
  section.dataset.kind = 'music';
  const row = el('div', 'cards-row');
  for (let i = 0; i < 6; i++) row.append(el('div', 'skeleton card-skeleton'));
  section.append(el('div', 'skeleton title-skeleton'), row);
  return section;
}

const fmtDuration = s => s ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '';

function openModal(title, content) {
  const overlay = el('div', 'modal-overlay');
  const box = el('div', 'modal');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  const head = el('div', 'modal-head');
  head.append(el('h2', '', title));
  const closeBtn = el('button', 'modal-close', '✕');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Cerrar');
  head.append(closeBtn);
  box.append(head, content);
  overlay.append(box);
  document.body.append(overlay);
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  closeBtn.onclick = close;
  overlay.onclick = e => { if (e.target === overlay) close(); };
  document.addEventListener('keydown', onKey);
  box.querySelector('input, textarea, button:not(.modal-close)')?.focus();
  return close;
}

function confirmModal(text, onConfirm) {
  const body = el('div');
  const actions = el('div', 'detail-actions');
  const yes = el('button', 'btn detail-btn', 'Sí, continuar');
  const no = el('button', 'btn ghost', 'Cancelar');
  actions.append(yes, no);
  body.append(el('p', '', text), actions);
  const close = openModal('Confirmar', body);
  no.onclick = close;
  yes.onclick = async () => { close(); await onConfirm(); };
}

function playlistForm({ name = '', description = '', submitText = 'Guardar' }, onSubmit) {
  const form = el('form', 'playlist-form');
  const nameLabel = el('label', '', 'Nombre');
  const nameInput = el('input');
  nameInput.type = 'text';
  nameInput.maxLength = 60;
  nameInput.required = true;
  nameInput.value = name;
  nameInput.placeholder = 'Mi lista';
  const descLabel = el('label', '', 'Descripción (opcional)');
  const descInput = el('textarea');
  descInput.maxLength = 300;
  descInput.rows = 3;
  descInput.value = description;
  descInput.placeholder = 'Para entrenar, para el coche…';
  const err = el('p', 'err');
  const submit = el('button', 'btn', submitText);
  submit.type = 'submit';
  form.append(nameLabel, nameInput, descLabel, descInput, err, submit);
  form.onsubmit = async e => {
    e.preventDefault();
    submit.disabled = true;
    try {
      await onSubmit({ name: nameInput.value.trim(), description: descInput.value.trim() });
    } catch (x) {
      err.textContent = x.message;
      submit.disabled = false;
    }
  };
  return form;
}

async function createPlaylistFlow(onCreated) {
  let close;
  const form = playlistForm({ submitText: 'Crear lista' }, async data => {
    const created = await api('/library/playlists', { method: 'POST', body: data });
    close();
    toast('Lista «' + created.name + '» creada');
    if (onCreated) onCreated(created);
    return created;
  });
  close = openModal('Nueva lista', form);
}

async function addToPlaylistFlow(track) {
  const wrap = el('div', 'picker');
  wrap.append(el('p', 'muted', 'Añadir «' + track.title + '» a…'));
  const list = el('div', 'picker-list');
  wrap.append(list);
  const close = openModal('Añadir a lista', wrap);
  try {
    const playlists = await api('/library/playlists');
    playlists.forEach(p => {
      const btn = el('button', 'picker-item');
      btn.type = 'button';
      btn.append(el('span', '', p.isFavorites ? '♥ ' + p.name : p.name),
        el('span', 'muted', p.count + ' canciones'));
      btn.onclick = async () => {
        try {
          if (p.isFavorites) {
            if (!State.favs.has(track.id)) {
              await api('/library/favorites/toggle', { method: 'POST', body: track });
              State.favs.add(track.id);
            }
          } else {
            await api('/library/playlists/' + p.id + '/tracks', { method: 'POST', body: track });
          }
          close();
          toast('Añadida a «' + p.name + '»');
        } catch (x) { toast(x.message); }
      };
      list.append(btn);
    });
    const create = el('button', 'picker-item picker-create', '+ Nueva lista');
    create.type = 'button';
    create.onclick = () => {
      close();
      createPlaylistFlow(async created => {
        await api('/library/playlists/' + created.id + '/tracks', { method: 'POST', body: track }).catch(() => {});
        toast('Añadida a «' + created.name + '»');
      });
    };
    list.append(create);
  } catch (x) {
    list.replaceChildren(el('p', 'err', x.message));
  }
}

function trackMenu(track, { onRemove } = {}) {
  const wrap = el('div', 'picker');
  wrap.append(el('p', 'muted menu-track', track.title + ' · ' + track.artist));
  const close = openModal('Opciones', wrap);
  const item = (label, action) => {
    const btn = el('button', 'picker-item', label);
    btn.type = 'button';
    btn.onclick = async () => { close(); await action(); };
    wrap.append(btn);
  };
  item('Añadir a lista', () => addToPlaylistFlow(track));
  item('Reproducir a continuación', () => Player.playNext(track));
  item('Añadir a la cola', () => Player.addToQueue(track));
  item(State.favs.has(track.id) ? 'Quitar de Me gusta' : 'Añadir a Me gusta', async () => {
    try {
      const { liked } = await api('/library/favorites/toggle', { method: 'POST', body: track });
      liked ? State.favs.add(track.id) : State.favs.delete(track.id);
      toast(liked ? 'Añadida a Me gusta' : 'Eliminada de Me gusta');
    } catch { toast('No se pudo actualizar Me gusta'); }
  });
  if (track.source === 'jamendo') {
    item('Ver en Jamendo ↗', () => {
      window.open(track.shareUrl || 'https://www.jamendo.com/',
        '_blank', 'noopener');
    });
  } else item('Ir al artista', () => {
    location.hash = '#/artist/' + encodeURIComponent(track.artist);
  });
  if (track.album && track.source !== 'jamendo') item('Ir al álbum', () => {
    location.hash = '#/album/' + encodeURIComponent(track.album) + '/' + encodeURIComponent(track.artist);
  });
  if (onRemove) item('Quitar de esta lista', onRemove);
}

// Siguiendo/recientes de podcasts: localStorage por cuenta.
// IDs siempre como texto y sin duplicados; se guarda solo lo mínimo
// del programa (sin descripción) para no llenar el almacenamiento.
const PodcastStore = {
  key: (kind, userId) => 'ss_podcast_' + kind + '_' + (userId || 'anon'),
  cleanShow(show) {
    const id = String(show?.id ?? '').trim();
    if (!id || id === 'undefined' || id === 'null') return null;
    return {
      id, country: show.country || 'ES',
      title: String(show.title || 'Podcast').slice(0, 120),
      author: String(show.author || '').slice(0, 80),
      cover: String(show.cover || ''),
      genre: String(show.genre || '').slice(0, 40),
      episodes: Number(show.episodes) || 0,
      appleUrl: String(show.appleUrl || '')
    };
  },
  normalize(items) {
    const seen = new Set(), out = [];
    for (const item of Array.isArray(items) ? items : []) {
      const show = this.cleanShow(item);
      if (show && !seen.has(show.id)) { seen.add(show.id); out.push(show); }
    }
    return out;
  },
  read(kind, userId) {
    // Fusión no destructiva: si alguna vez se guardó sin usuario
    // conocido (clave anon) y luego con cuenta, se unen ambas listas.
    // Leer nunca pisa ni oculta programas ya guardados.
    const load = key => {
      try { return JSON.parse(localStorage.getItem(key) || '[]'); }
      catch { return []; }
    };
    const own = load(this.key(kind, userId));
    if (!userId) return this.normalize(own);
    return this.normalize([...own, ...load(this.key(kind, null))]);
  },
  write(kind, userId, items) {
    const clean = this.normalize(items).slice(0, 200);
    localStorage.setItem(this.key(kind, userId), JSON.stringify(clean));
    // La lista anónima ya quedó fusionada en la de la cuenta: se
    // consume para que dejar de seguir no resucite al leer.
    if (userId) {
      try { localStorage.removeItem(this.key(kind, null)); } catch {}
    }
    return clean;
  },
  // Devuelve { items, followed } o null si el programa no tiene ID válido.
  toggle(userId, show) {
    const clean = this.cleanShow(show);
    if (!clean) return null;
    const favs = this.read('favs', userId);
    const exists = favs.some(s => s.id === clean.id);
    const items = this.write('favs', userId, exists
      ? favs.filter(s => s.id !== clean.id) : [clean, ...favs]);
    return { items, followed: !exists };
  }
};

const Views = {
  async reset(root, [token] = []) {
    $q(root, '#reset-form').onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/auth/reset', { method: 'POST', body: {
          token, password: $q(root, '#reset-password').value } });
        toast('Contraseña actualizada. Inicia sesión.');
        location.hash = '#/auth';
      } catch (x) { $q(root, '#reset-err').textContent = x.message; }
    };
  },

  async auth(root) {
    let mode = 'login';
    const form = $q(root, '#auth-form');
    const err = $q(root, '#auth-err');
    const swap = $q(root, '#auth-swap');
    const btn = $q(root, '#auth-btn');
    const title = $q(root, '#auth-title');
    const sub = $q(root, '#auth-sub');
    const nameField = $q(root, '#field-name');
    const nameInput = $q(root, '#auth-name');
    const emailInput = $q(root, '#auth-email');
    const passwordInput = $q(root, '#auth-password');
    const strength = $q(root, '#password-strength');
    const hint = $q(root, '#password-hint');
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    const setFieldError = (input, id, message) => {
      $q(root, id).textContent = message || '';
      input.classList.toggle('invalid', !!message);
      return !message;
    };
    const validate = () => {
      let ok = true;
      if (mode === 'register') {
        ok = setFieldError(nameInput, '#err-name',
          nameInput.value.trim().length >= 2 ? '' : 'Escribe tu nombre.') && ok;
      }
      ok = setFieldError(emailInput, '#err-email',
        mode === 'register'
          ? (EMAIL_RE.test(emailInput.value.trim()) ? '' : 'Escribe un correo electrónico válido.')
          : (emailInput.value.trim().length >= 3 ? '' : 'Escribe tu correo o usuario.')) && ok;
      ok = setFieldError(passwordInput, '#err-password',
        passwordInput.value.length >= (mode === 'register' ? 8 : 1)
          ? '' : mode === 'register' ? 'Mínimo 8 caracteres.' : 'Escribe tu contraseña.') && ok;
      return ok;
    };
    [nameInput, emailInput, passwordInput].forEach(input =>
      input.addEventListener('blur', validate));

    passwordInput.addEventListener('input', () => {
      if (mode !== 'register') return;
      const v = passwordInput.value;
      const score = [v.length >= 8, v.length >= 12, /[a-z]/.test(v) && /[A-Z]/.test(v),
        /\d/.test(v), /[^A-Za-z0-9]/.test(v)].filter(Boolean).length;
      const bar = strength.querySelector('i');
      bar.style.width = (score * 20) + '%';
      bar.style.background = score <= 2 ? '#f15e6c' : score === 3 ? '#f5c518' : '#1ed760';
    });

    $q(root, '#toggle-password').onclick = e => {
      const show = passwordInput.type === 'password';
      passwordInput.type = show ? 'text' : 'password';
      e.currentTarget.textContent = show ? 'Ocultar' : 'Mostrar';
      e.currentTarget.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
      passwordInput.focus();
    };

    const paint = () => {
      const register = mode === 'register';
      title.textContent = register ? 'Regístrate y empieza a escuchar' : 'Inicia sesión en spotiSong';
      sub.textContent = register ? 'Crea tu cuenta privada en menos de un minuto.' : 'Tu música, en privado.';
      nameField.classList.toggle('hidden', !register);
      strength.classList.toggle('hidden', !register);
      hint.classList.toggle('hidden', !register);
      $q(root, '#auth-forgot').classList.toggle('hidden', register);
      passwordInput.autocomplete = register ? 'new-password' : 'current-password';
      emailInput.type = register ? 'email' : 'text';
      emailInput.autocomplete = register ? 'email' : 'username';
      emailInput.placeholder = register ? 'tu@correo.com' : 'Correo o usuario';
      $q(root, '#auth-email-label').textContent = register ? 'Correo electrónico' : 'Correo o usuario';
      btn.disabled = false;
      btn.textContent = register ? 'Crear cuenta' : 'Iniciar sesión';
      $q(root, '#auth-swap-text').textContent = register ? '¿Ya tienes cuenta?' : '¿No tienes cuenta?';
      swap.textContent = register ? 'Inicia sesión' : 'Regístrate en spotiSong';
      err.textContent = '';
      [nameInput, emailInput, passwordInput].forEach(i => i.classList.remove('invalid'));
      root.querySelectorAll('.field-err').forEach(e => { e.textContent = ''; });
    };

    swap.onclick = () => { mode = mode === 'login' ? 'register' : 'login'; paint(); };

    $q(root, '#auth-forgot').onclick = async () => {
      err.textContent = '';
      if (!EMAIL_RE.test(emailInput.value.trim())) {
        setFieldError(emailInput, '#err-email', 'Escribe tu correo y pulsa de nuevo.');
        emailInput.focus();
        return;
      }
      try {
        const r = await api('/auth/forgot', { method: 'POST', body: { email: emailInput.value.trim() } });
        toast(r.message || 'Revisa tu correo');
      } catch (x) { err.textContent = x.message; }
    };

    form.onsubmit = async e => {
      e.preventDefault();
      err.textContent = '';
      if (!validate()) return;
      btn.disabled = true;
      btn.textContent = mode === 'login' ? 'Entrando…' : 'Creando tu cuenta…';
      try {
        const body = { email: emailInput.value.trim(), password: passwordInput.value };
        if (mode === 'register') body.name = nameInput.value.trim();
        const d = await api('/auth/' + mode, { method: 'POST', body });
        State.setSession(d.token, d.user, $q(root, '#auth-remember').checked);
        const f = await api('/library/favorites').catch(() => ({ ids: [] }));
        State.favs = new Set(f.ids);
        toast(mode === 'register' ? 'Cuenta creada. Bienvenido a spotiSong.' : 'Hola de nuevo, ' + State.displayName + '.');
        Notifications.refresh(); // anuncios al iniciar sesión
        location.hash = '#/home';
      } catch (x) {
        paint();
        err.textContent = x.message;
      }
    };
    paint();
    emailInput.focus();
  },

  async home(root) {
    const hour = new Date().getHours();
    const greeting = hour < 7 ? 'Buenas noches' : hour < 13 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches';
    $q(root, '#hi').textContent = greeting + (State.displayName ? ', ' + State.displayName : '');
    // Buscador de canciones en Inicio (cada sección busca lo suyo;
    // ya no hay barra universal duplicada en la cabecera)
    const homeSearch = $q(root, '#home-search');
    if (homeSearch) homeSearch.onsubmit = e => {
      e.preventDefault();
      const q = $q(root, '#home-q').value.trim();
      location.hash = q ? '#/search/' + encodeURIComponent(q) : '#/search';
    };

    const sections = $q(root, '#home-sections');
    if (!sections) return;
    sections.replaceChildren(skeletonShelf(), skeletonShelf());

    // Filtros Todo / Música / Listas
    root.querySelectorAll('[data-filter]').forEach(chip => {
      chip.onclick = () => {
        root.querySelectorAll('[data-filter]').forEach(c => {
          c.classList.toggle('on', c === chip);
          c.setAttribute('aria-selected', String(c === chip));
        });
        const filter = chip.dataset.filter;
        root.querySelectorAll('[data-kind]').forEach(section => {
          section.classList.toggle('hidden', filter !== 'all' && section.dataset.kind !== filter);
        });
      };
    });

    const [playlists, hist, feed, trending] = await Promise.all([
      api('/library/playlists').catch(() => []),
      api('/library/history').catch(() => []),
      api('/music/feed').catch(() => []),
      api('/music/trending').catch(() => [])
    ]);

    if (!root.isConnected) return; // navegó a otra vista mientras cargaba
    // Accesos rápidos: Me gusta + tus listas recientes
    const quick = $q(root, '#quick');
    if (!quick) return;
    quick.replaceChildren();
    playlists.slice(0, 8).forEach(p => {
      const a = el('a', 'quick-tile' + (p.isFavorites ? ' quick-favs' : ''));
      a.href = '#/detail/playlist/' + p.id;
      if (p.isFavorites) {
        a.append(el('span', 'quick-heart', '♥'));
      } else {
        const img = el('img');
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        setCover(img, p.cover, 160);
        img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
        a.append(img);
      }
      a.append(el('span', 'quick-name', p.name));
      quick.append(a);
    });
    if (!playlists.length) {
      const a = el('a', 'quick-tile', 'Explora y crea tu primera lista');
      a.href = '#/search';
      quick.append(a);
    }

    // Favoritos para la sección "Vuelve a tus favoritos"
    let favTracks = [];
    const favList = playlists.find(p => p.isFavorites);
    if (favList && favList.count) {
      const detail = await api('/library/playlists/' + favList.id).catch(() => null);
      favTracks = detail?.tracks || [];
    }

    const history = uniqueTracks(hist);
    const historyIds = new Set(history.map(t => t.id));
    const forYou = uniqueTracks(feed).filter(t => !historyIds.has(t.id));

    const blocks = [
      shelf('Escuchado hace poco', history),
      shelf('Hecho para ti', forYou.length ? forYou : feed, 'Según lo que escuchas y te gusta'),
      shelf('Tendencias ahora', trending),
      shelf('Vuelve a tus favoritos', favTracks)
    ].filter(Boolean);

    if (blocks.length) {
      sections.replaceChildren(...blocks);
      api('/music/contests/active').then(contest => {
        if (!contest || !sections.isConnected) return;
        const card = el('a', 'persona-card contest-card-home');
        card.href = '#/contest/' + contest.id;
        card.append(el('span', 'persona-card-emoji', '🏆'));
        const info = el('span', 'persona-card-info');
        info.append(el('b', '', contest.title),
          el('span', 'muted', contest.myVote
            ? 'Ya votaste por ' + contest.myVote + ' · ' + contest.totalVotes + ' votos'
            : 'Vota por tu artista favorito · ' + contest.totalVotes + ' votos'));
        card.append(info, el('span', 'persona-card-arrow', '›'));
        sections.prepend(card);
      }).catch(() => {});
      api('/music/friends').then(activity => {
        if (!activity?.length || !sections.isConnected) return;
        const box = el('section', 'home-section');
        const head = el('div', 'section-head');
        head.append(el('h2', '', 'Tus amigos están escuchando'));
        const list = el('div', 'persona-list friends-list');
        list.replaceChildren(...activity.slice(0, 5).map(a => {
          const row = el('button', 'persona-row friend-row');
          row.type = 'button';
          const img = el('img');
          img.alt = ''; img.loading = 'lazy';
          setCover(img, a.track.cover, 112);
          row.append(img,
            el('span', 'persona-item', a.name + (a.premium ? ' 👑' : '')),
            el('span', 'muted friend-track', a.track.title + ' · ' + a.track.artist));
          row.onclick = () => playTrack([a.track], 0);
          return row;
        }));
        box.append(head, list);
        sections.append(box);
      }).catch(() => {});
      // Mixes diarios y radio (fase 10)
      api('/music/mixes').then(mixes => {
        if (!mixes?.length || !sections.isConnected) return;
        const box = el('section', 'home-section');
        const head = el('div', 'section-head');
        head.append(el('h2', '', 'Tus mixes diarios ✨'));
        const row = el('div', 'cards-row');
        row.replaceChildren(...mixes.map(mix => {
          const card = el('button', 'track-card mix-card');
          card.type = 'button';
          const img = el('img'); img.alt = ''; img.loading = 'lazy';
          setCover(img, mix.cover, 320);
          card.append(img, el('b', '', mix.name),
            el('span', 'muted', mix.tracks.length + ' canciones · se renueva cada día'));
          card.onclick = () => playTrack(mix.tracks, 0);
          return card;
        }));
        const radio = el('button', 'track-card mix-card radio-card');
        radio.type = 'button';
        radio.append(el('span', 'persona-card-emoji', '📻'),
          el('b', '', 'Radio infinita'),
          el('span', 'muted', 'Basada en tu último artista'));
        radio.onclick = async () => {
          const seed = history[0]?.artist || feed[0]?.artist || '';
          const out = await api('/music/radio?artist=' + encodeURIComponent(seed));
          if (out.tracks?.length) { playTrack(out.tracks, 0); toast('📻 ' + out.name); }
        };
        row.append(radio);
        box.append(head, row);
        sections.append(box);
      }).catch(() => {});
      // Duelo musical: elige tu favorita, la ganadora se queda
      const duelPool = uniqueTracks([...history, ...feed, ...trending]);
      if (duelPool.length >= 2) {
        let champion = duelPool[Math.floor(Math.random() * duelPool.length)];
        let streak = 0;
        const duel = el('section', 'home-section duel-card');
        const paintDuel = () => {
          let rival = duelPool[Math.floor(Math.random() * duelPool.length)];
          if (rival.id === champion.id) {
            rival = duelPool.find(t => t.id !== champion.id) || rival;
          }
          duel.replaceChildren();
          const head = el('div', 'section-head');
          head.append(el('h2', '', '⚔️ Duelo musical' +
            (streak ? ' · racha de ' + streak : '')));
          const grid = el('div', 'duel-grid');
          [champion, rival].forEach(track => {
            const card = el('button', 'contest-card duel-option');
            card.type = 'button';
            const img = el('img');
            img.alt = ''; img.loading = 'lazy';
            setCover(img, track.cover, 320);
            card.append(img, el('b', '', track.title),
              el('span', 'muted', track.artist));
            card.onclick = () => {
              if (track.id === champion.id) streak++;
              else { champion = track; streak = 1; }
              playTrack([track], 0);
              paintDuel();
            };
            grid.append(card);
          });
          duel.append(head, el('p', 'muted', 'Toca tu favorita: suena y sigue en el duelo.'), grid);
        };
        paintDuel();
        sections.append(duel);
      }
      api('/music/personality').then(data => {
        if (!data?.ready || !sections.isConnected) return;
        const card = el('a', 'persona-card');
        card.href = '#/personality';
        card.append(el('span', 'persona-card-emoji', data.archetype.emoji));
        const info = el('span', 'persona-card-info');
        info.append(el('b', '', 'Eres ' + data.archetype.name),
          el('span', 'muted', data.soulmate
            ? 'Tu alma gemela musical: ' + 'tu alma gemela' + ' · ' + data.soulmate.score + '% compatible'
            : 'Descubre tu personalidad musical y tu alma gemela'));
        card.append(info, el('span', 'persona-card-arrow', '›'));
        sections.prepend(card);
      }).catch(() => {});
    } else {
      const empty = el('section', 'home-section empty-state');
      empty.dataset.kind = 'music';
      empty.append(
        el('h2', '', 'Tu música empieza aquí'),
        el('p', 'muted', 'Busca una canción o explora por géneros para llenar tu inicio.')
      );
      const cta = el('a', 'btn empty-cta', 'Explorar música');
      cta.href = '#/search';
      empty.append(cta);
      sections.replaceChildren(empty);
    }
  },

  async search(root, [initial] = []) {
    const input = $q(root, '#q'), out = $q(root, '#results');
    const categories = $q(root, '#categories-box');
    const recentBox = $q(root, '#recent-box');
    const recentRow = $q(root, '#recent');
    let timer, seq = 0;

    // Historial individual por usuario, nunca compartido entre cuentas
    const recentKey = 'ss_recent_searches_' + (State.user?.id || 'anon');
    localStorage.removeItem('ss_recent_searches'); // clave antigua compartida
    const getRecent = () => {
      try { return JSON.parse(localStorage.getItem(recentKey) || '[]'); }
      catch { return []; }
    };
    const paintRecent = () => {
      const recent = getRecent();
      recentBox.classList.toggle('hidden', !recent.length || !!input.value.trim());
      recentRow.replaceChildren(...recent.map(q => {
        const chip = el('button', 'chip', q);
        chip.type = 'button';
        chip.onclick = () => { input.value = q; run(); };
        return chip;
      }));
    };
    const saveRecent = q => {
      const recent = [q, ...getRecent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
      try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch {}
    };
    $q(root, '#recent-clear').onclick = () => {
      try { localStorage.removeItem(recentKey); } catch {}
      paintRecent();
    };

    const grouped = (tracks, q) => {
      const wrap = el('div', 'search-results');
      const top = tracks[0];

      const topBox = el('section', 'home-section');
      topBox.append(el('div', 'section-head', ''));
      topBox.firstChild.append(el('h2', '', 'Resultado principal'));
      const topCard = el('article', 'top-result');
      topCard.tabIndex = 0;
      const img = el('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      setCover(img, top.cover, 320);
      img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
      const play = el('button', 'card-play top-play');
      play.type = 'button';
      play.setAttribute('aria-label', 'Reproducir ' + top.title);
      play.innerHTML = ICON_PLAY;
      play.onclick = e => { e.stopPropagation(); playTrack(tracks, 0); };
      topCard.append(img, el('b', 'top-title', top.title),
        el('span', 'muted', 'Canción · ' + top.artist), play);
      topCard.onclick = () => playTrack(tracks, 0);
      topCard.onkeydown = e => { if (e.key === 'Enter') playTrack(tracks, 0); };
      topBox.append(topCard);

      const songsBox = el('section', 'home-section');
      const songsHead = el('div', 'section-head');
      songsHead.append(el('h2', '', 'Canciones'));
      songsBox.append(songsHead, trackList(tracks.slice(0, 10)));

      const columns = el('div', 'search-columns');
      columns.append(topBox, songsBox);
      wrap.append(columns);

      const artists = [...new Map(tracks.filter(t => t.artist)
        .map(t => [t.artist.toLowerCase(), t])).values()].slice(0, 8);
      if (artists.length > 1) {
        const box = el('section', 'home-section');
        const head = el('div', 'section-head');
        head.append(el('h2', '', 'Artistas'));
        const row = el('div', 'cards-row');
        artists.forEach(t => {
          const card = el('button', 'artist-card');
          card.type = 'button';
          const avatar = el('img');
          avatar.alt = '';
          avatar.loading = 'lazy';
          avatar.referrerPolicy = 'no-referrer';
          setCover(avatar, t.cover, 320);
          avatar.onerror = () => { avatar.onerror = null; avatar.src = '/image/ilogo.png'; };
          card.append(avatar, el('b', '', t.artist), el('span', 'muted', 'Artista'));
          card.onclick = () => { location.hash = '#/artist/' + encodeURIComponent(t.artist); };
          row.append(card);
        });
        box.append(head, row);
        wrap.append(box);
      }

      const albums = [...new Map(tracks.filter(t => t.album)
        .map(t => [t.album.toLowerCase(), t])).values()].slice(0, 8);
      if (albums.length) {
        const box = el('section', 'home-section');
        const head = el('div', 'section-head');
        head.append(el('h2', '', 'Álbumes'));
        const row = el('div', 'cards-row');
        albums.forEach(t => {
          const card = el('button', 'artist-card album-card');
          card.type = 'button';
          const cover = el('img');
          cover.alt = '';
          cover.loading = 'lazy';
          cover.referrerPolicy = 'no-referrer';
          setCover(cover, t.cover, 320);
          cover.onerror = () => { cover.onerror = null; cover.src = '/image/ilogo.png'; };
          card.append(cover, el('b', '', t.album), el('span', 'muted', t.artist));
          card.onclick = () => { location.hash = '#/album/' + encodeURIComponent(t.album) + '/' + encodeURIComponent(t.artist); };
          row.append(card);
        });
        box.append(head, row);
        wrap.append(box);
      }
      return wrap;
    };

    const run = async () => {
      const q = input.value.trim();
      paintRecent();
      if (!q) {
        out.replaceChildren();
        categories.classList.remove('hidden');
        paintRecent();
        return;
      }
      const n = ++seq;
      categories.classList.add('hidden');
      recentBox.classList.add('hidden');
      out.replaceChildren(el('p', 'muted', 'Buscando…'));
      try {
        const r = uniqueTracks(await api('/music/search?q=' + encodeURIComponent(q)));
        if (n !== seq) return;
        if (r.length) {
          saveRecent(q);
          out.replaceChildren(grouped(r, q));
        } else {
          out.replaceChildren(el('p', 'muted', 'Sin resultados para «' + q + '». Prueba con otro artista o género.'));
        }
      } catch (x) {
        if (n === seq) out.replaceChildren(el('p', 'err', x.message));
      }
    };

    root.querySelectorAll('.category').forEach(card => {
      card.onclick = () => { input.value = card.dataset.q; run(); };
    });

    if (initial) { input.value = initial; run(); }
    paintRecent();
    input.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(run, 400);
    };
    if (!initial) input.focus();

    return () => clearTimeout(timer);
  },

  async library(root) {
    const quickBox = $q(root, '#lib-quick');
    const sectionsBox = $q(root, '#lib-sections');
    const empty = $q(root, '#lib-empty');
    const search = $q(root, '#lib-q');
    const sort = $q(root, '#lib-sort');
    let model = null;
    let filter = 'all';

    const radioKey = kind => 'ss_radio_' + kind + '_' +
      (State.user?.id || 'anon');
    const readRadio = kind => {
      try { return JSON.parse(localStorage.getItem(radioKey(kind)) || '[]'); }
      catch { return []; }
    };
    const fmtMB = bytes => bytes >= 1024 * 1024
      ? Math.round(bytes / 1024 / 1024) + ' MB'
      : Math.max(1, Math.round(bytes / 1024)) + ' KB';

    const goPodcasts = mode => {
      try {
        const key = 'ss_podcast_ui_' + (State.user?.id || 'anon');
        const ui = JSON.parse(localStorage.getItem(key) || '{}');
        localStorage.setItem(key, JSON.stringify({ ...ui, mode }));
      } catch {}
      location.hash = '#/podcasts';
    };
    const openPodcast = show => {
      try {
        sessionStorage.setItem('ss_podcast_open', JSON.stringify(show));
      } catch {}
      location.hash = '#/podcasts';
    };
    const goRadios = mode => {
      try {
        sessionStorage.setItem('ss_radio_mode', mode);
      } catch {}
      location.hash = '#/radios';
    };

    async function playStation(s) {
      if (Player.live?.id === s.id) { Player.toggle(); return; }
      try {
        const found = await api('/radio/click/' +
          encodeURIComponent(s.id), { method: 'POST', body: {} });
        const url = (found.proxy || Player.eqActive)
          ? '/api/radio/stream/' + encodeURIComponent(s.id) +
            '?token=' + encodeURIComponent(State.token || '')
          : found.url;
        if (!url) throw new Error('sin audio');
        Player.playRadio(s, url);
        const recent = readRadio('recent').filter(x => x.id !== s.id);
        try {
          localStorage.setItem(radioKey('recent'),
            JSON.stringify([s, ...recent].slice(0, 60)));
        } catch {}
        toast('📻 ' + s.name + ' en vivo');
      } catch {
        toast('No se pudo cargar ' + s.name + '. Prueba otra emisora.');
      }
    }

    const coverImg = (url, cls) => {
      const img = el('img', cls || '');
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      setCover(img, url, 360);
      img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
      return img;
    };

    const playlistTile = p => {
      const a = el('a', 'tile library-tile');
      a.href = '#/detail/playlist/' + p.id;
      if (p.isFavorites) a.append(el('span', 'tile-favs', '♥'));
      else a.append(coverImg(p.cover));
      a.append(el('b', '', p.name),
        el('span', 'muted', 'Lista · ' + p.count + ' canciones'));
      if (p.description) a.append(el('span', 'muted tile-desc', p.description));
      return a;
    };

    const mediaCard = ({ cover, title, sub, badge, onOpen, label }) => {
      const card = el('article', 'lib-card');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', label || title);
      const wrap = el('div', 'lib-card-cover');
      wrap.append(coverImg(cover));
      if (badge) wrap.append(el('span', 'lib-card-badge', badge));
      card.append(wrap, el('b', 'card-title', title),
        el('span', 'card-artist', sub || ''));
      card.onclick = onOpen;
      card.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); onOpen();
        }
      };
      return card;
    };

    const EMPTY = {
      playlists: ['Aún no tienes listas. Crea la primera y dale tu estilo.',
        'Crear una lista', () => $q(root, '#new')?.click()],
      favorites: ['Toca el corazón de una canción y vivirá aquí.',
        'Explorar música', () => { location.hash = '#/search'; }],
      podcasts: ['Sigue un programa y lo tendrás siempre a mano.',
        'Descubrir podcasts', () => goPodcasts('top')],
      'podcast-recent': ['Escucha un episodio y aparecerá aquí.',
        'Descubrir podcasts', () => goPodcasts('top')],
      radios: ['Guarda tus emisoras con el corazón y suenan desde aquí.',
        'Escuchar radios', () => goRadios('popular')],
      'radio-recent': ['Tus emisoras recientes aparecerán aquí.',
        'Escuchar radios', () => goRadios('popular')],
      downloads: ['Lo que escuches se guardará en este dispositivo para sonar al instante.',
        'Explorar música', () => { location.hash = '#/search'; }],
      history: ['Tu música reciente aparecerá aquí en cuanto suene.',
        'Explorar música', () => { location.hash = '#/search'; }]
    };

    const sectionNode = section => {
      const box = el('section', 'lib-section');
      box.dataset.libSection = section.key;
      const head = el('div', 'section-head lib-section-head');
      const titles = el('div');
      titles.append(el('h2', '', section.title));
      const sub = section.key === 'favorites' && section.jamendoCount
        ? section.count + ' canciones · ' + section.jamendoCount +
          ' independientes'
        : section.count + (section.count === 1 ? ' elemento' : ' elementos');
      titles.append(el('span', 'muted lib-count', sub));
      head.append(titles);
      if (section.key === 'favorites' && section.favListId) {
        const seeAll = el('a', 'lib-see-all', 'Ver todo ›');
        seeAll.href = '#/detail/playlist/' + section.favListId;
        head.append(seeAll);
      }
      if (section.key === 'podcasts' && section.count) {
        const seeAll = el('button', 'lib-see-all', 'Ver todo ›');
        seeAll.type = 'button';
        seeAll.onclick = () => goPodcasts('favs');
        head.append(seeAll);
      }
      if (section.key === 'radios' && section.count) {
        const seeAll = el('button', 'lib-see-all', 'Ver todo ›');
        seeAll.type = 'button';
        seeAll.onclick = () => goRadios('favs');
        head.append(seeAll);
      }
      box.append(head);

      if (!section.items.length) {
        const [text, cta, action] = EMPTY[section.key] || ['', '', null];
        const emptyBox = el('div', 'lib-empty-box');
        emptyBox.append(el('p', 'muted', text));
        if (cta && action) {
          const btn = el('button', 'btn ghost lib-empty-cta', cta);
          btn.type = 'button';
          btn.onclick = action;
          emptyBox.append(btn);
        }
        box.append(emptyBox);
        return box;
      }

      if (section.kind === 'playlists') {
        let lists = [...section.items];
        if (sort.value === 'name') {
          lists.sort((a, b) => a.name.localeCompare(b.name, 'es'));
        }
        if (sort.value === 'count') lists.sort((a, b) => b.count - a.count);
        const grid = el('div', 'cards-row lib-row lib-playlists');
        grid.append(...lists.map(playlistTile));
        box.append(grid);
      } else if (section.kind === 'tracks') {
        box.append(trackList(section.items));
      } else if (section.kind === 'podcasts') {
        const row = el('div', 'cards-row lib-row');
        row.append(...section.items.map(show => mediaCard({
          cover: show.cover, title: show.title,
          sub: show.author || show.genre || 'Podcast',
          badge: section.key === 'podcasts' ? 'Siguiendo' : '',
          label: 'Ver episodios de ' + show.title,
          onOpen: () => openPodcast(show)
        })));
        box.append(row);
      } else if (section.kind === 'radios') {
        const row = el('div', 'cards-row lib-row');
        row.append(...section.items.map(s => mediaCard({
          cover: s.logo, title: s.name,
          sub: [s.state, s.country].filter(Boolean).join(' · ') ||
            'Radio en vivo',
          badge: 'EN VIVO',
          label: 'Escuchar ' + s.name + ' en vivo',
          onOpen: () => playStation(s)
        })));
        box.append(row);
      } else if (section.kind === 'downloads') {
        const list = el('ul', 'tracks');
        section.items.forEach((d, i) => {
          const li = el('li', 'row');
          li.tabIndex = 0;
          const meta = el('div', 'meta');
          meta.append(el('span', 't', d.title),
            el('span', 'a', [d.artist,
              d.kind === 'premium' ? 'Descargada' : 'Guardada al escuchar',
              fmtMB(d.size)].filter(Boolean).join(' · ')));
          li.append(coverImg(d.cover, 'lib-download-cover'), meta,
            el('span', 'lib-download-badge', '⬇'));
          const play = () => Player.play(section.items.map(x => ({
            id: x.id, title: x.title, artist: x.artist,
            cover: x.cover, source: x.source || undefined
          })), i);
          li.onclick = play;
          li.onkeydown = e => { if (e.key === 'Enter') play(); };
          list.append(li);
        });
        box.append(list);
      }
      return box;
    };

    const paintQuick = () => {
      if (!quickBox || !quickBox.isConnected) return;
      const t = model.totals;
      const tiles = [
        ['♥', 'Me gusta', t.favorites + ' canciones', () => {
          if (model.favList) {
            location.hash = '#/detail/playlist/' + model.favList.id;
          }
        }],
        ['▦', 'Tus listas', t.playlists + ' listas', () => setFilter('playlists')],
        ['🎙️', 'Podcasts', t.podcasts + ' siguiendo', () => goPodcasts('favs')],
        ['📻', 'Radios', t.radios + ' favoritas', () => goRadios('favs')],
        ['⬇', 'En este dispositivo', t.downloads + ' guardadas',
          () => setFilter('downloads')],
        ['◷', 'Reciente', t.history + ' canciones', () => setFilter('all')]
      ];
      quickBox.replaceChildren(...tiles.map(([icon, name, sub, action]) => {
        const btn = el('button', 'lib-quick-tile');
        btn.type = 'button';
        btn.append(el('span', 'lib-quick-icon', icon),
          el('span', 'lib-quick-text', ''),
          el('span', 'muted lib-quick-sub', sub));
        btn.children[1].append(el('b', '', name));
        btn.onclick = action;
        return btn;
      }));
    };

    const paint = () => {
      if (!model || !sectionsBox || !sectionsBox.isConnected) return;
      paintQuick();
      const sections = Experience.LibraryModel
        .filter(model, search.value, filter);
      const searching = !!search.value.trim();
      const visible = searching || filter !== 'all'
        ? sections
        : sections.filter(s => s.count > 0 ||
            ['playlists', 'favorites', 'podcasts', 'radios']
              .includes(s.key));
      sectionsBox.replaceChildren(...visible.map(sectionNode));
      empty.classList.toggle('hidden', visible.length > 0);
      if (searching && !visible.length) {
        empty.textContent = 'Nada en tu biblioteca coincide con «' +
          search.value.trim() + '». Prueba con otro nombre.';
      }
    };

    function setFilter(next) {
      filter = next;
      root.querySelectorAll('[data-lib-filter]').forEach(c =>
        c.classList.toggle('on', c.dataset.libFilter === next));
      paint();
      sectionsBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    const load = async () => {
      sectionsBox.replaceChildren(loadingRow('Cargando tu biblioteca…'));
      const [playlists, history, downloads] = await Promise.all([
        api('/library/playlists').catch(() => []),
        api('/library/history').catch(() => []),
        window.AudioCache?.list
          ? AudioCache.list().catch(() => []) : Promise.resolve([])
      ]);
      let favorites = [];
      const favList = playlists.find(p => p.isFavorites);
      if (favList && favList.count) {
        const detail = await api('/library/playlists/' + favList.id)
          .catch(() => null);
        favorites = detail?.tracks || [];
        State.favs = new Set(favorites.map(t => t.id));
      }
      model = Experience.LibraryModel.build({
        playlists,
        favorites,
        history: uniqueTracks(history),
        podcastFavs: PodcastStore.read('favs', State.user?.id),
        podcastRecent: PodcastStore.read('recent', State.user?.id),
        radioFavs: readRadio('favs'),
        radioRecent: readRadio('recent'),
        downloads
      });
      if (root.isConnected) paint();
    };

    root.querySelectorAll('[data-lib-filter]').forEach(chip => {
      chip.onclick = () => setFilter(chip.dataset.libFilter);
    });
    let searchTimer = null;
    search.oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(paint, 160);
    };
    sort.onchange = paint;
    $q(root, '#new').onclick = () => createPlaylistFlow(load);
    $q(root, '#lib-smart').onclick = () => {
      const name = prompt('Nombre de tu lista inteligente:', 'Mi lista ✨');
      if (!name) return;
      const genre = prompt('Género (déjalo vacío para todos):', '') || '';
      const artist = prompt('Artista (déjalo vacío para todos):', '') || '';
      const sourceInput = (prompt(
        'Fuente: catalogo, favoritos o historial', 'catalogo') || 'catalogo')
        .toLowerCase();
      const source = sourceInput.startsWith('fav') ? 'favorites'
        : sourceInput.startsWith('hist') ? 'history' : 'catalog';
      api('/library/playlists/smart', { method: 'POST',
        body: { name, genre, artist, source } })
        .then(() => { toast('Lista inteligente creada ✨'); load(); })
        .catch(e => toast(e.message));
    };
    $q(root, '#lib-import').onclick = () => {
      let close;
      const form = el('form', 'playlist-form');
      const name = el('input');
      name.type = 'text'; name.maxLength = 60; name.placeholder = 'Nombre de la lista';
      const text = el('textarea');
      text.rows = 8;
      text.placeholder = 'Pega una canción por línea:\nBad Bunny - Tití Me Preguntó\nKarol G - Provenza';
      const err = el('p', 'err');
      const submit = el('button', 'btn', 'Importar lista');
      submit.type = 'submit';
      form.append(el('label', '', 'Nombre'), name,
        el('label', '', 'Canciones (máx. 30)'), text, err, submit);
      form.onsubmit = async e => {
        e.preventDefault();
        submit.disabled = true;
        submit.replaceChildren(loadingRow('Buscando canciones…'));
        try {
          const r = await api('/library/import', { method: 'POST',
            body: { name: name.value.trim() || 'Lista importada', text: text.value } });
          close();
          toast('Importadas ' + r.count + ' de ' + r.requested + ' canciones');
          load();
        } catch (x) { err.textContent = x.message; submit.disabled = false;
          submit.textContent = 'Importar lista'; }
      };
      close = openModal('Importar lista', form);
    };
    // Dinámica: si marcas o quitas un favorito aquí mismo, los
    // conteos y secciones se actualizan sin recargar la página.
    let favTimer = null;
    const onFavs = () => {
      clearTimeout(favTimer);
      favTimer = setTimeout(() => { if (root.isConnected) load(); }, 350);
    };
    addEventListener('ss:favs-changed', onFavs);
    load();
    return () => {
      clearTimeout(searchTimer);
      clearTimeout(favTimer);
      removeEventListener('ss:favs-changed', onFavs);
    };
  },

  async detail(root, [type, id]) {
    if (type !== 'playlist') {
      $q(root, '#d-title').textContent = 'Próximamente';
      return;
    }

    let p = await api('/library/playlists/' + id);
    const paintHead = () => {
      $q(root, '#d-title').textContent = p.name;
      $q(root, '#d-desc').textContent = p.description || '';
      $q(root, '#d-kicker').textContent = p.isFavorites ? 'Tus favoritos' : 'Lista';
      const total = p.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
      $q(root, '#d-count').textContent = p.tracks.length + ' canciones' +
        (total ? ' · ' + Math.round(total / 60) + ' min' : '');
      const heart = $q(root, '#d-cover-heart');
      const img = $q(root, '#d-cover-img');
      heart.classList.toggle('hidden', !p.isFavorites);
      img.classList.toggle('hidden', !!p.isFavorites);
      $q(root, '#d-cover').classList.toggle('is-favs', !!p.isFavorites);
      if (!p.isFavorites) {
        img.referrerPolicy = 'no-referrer';
        setCover(img, p.tracks[0]?.cover, 544);
        img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
      }
      $q(root, '#d-edit').classList.toggle('hidden', !!p.isFavorites);
      $q(root, '#d-del').classList.toggle('hidden', !!p.isFavorites);
    };
    paintHead();

    $q(root, '#d-play').onclick = () => {
      if (!p.tracks.length) return toast('Esta lista aún no tiene canciones');
      if (Player.shuffle) Player.toggleShuffle();
      Player.play(p.tracks, 0);
    };
    $q(root, '#d-shuffle').onclick = () => {
      if (!p.tracks.length) return toast('Esta lista aún no tiene canciones');
      if (!Player.shuffle) Player.toggleShuffle();
      Player.play(p.tracks, Math.floor(Math.random() * p.tracks.length));
    };
    $q(root, '#d-download').onclick = async () => {
      if (!State.user?.premium && State.user?.role !== 'superadmin') {
        toast('⬇️ Las descargas sin conexión son ventaja Premium 👑');
        return;
      }
      if (!('caches' in window)) { toast('Tu navegador no permite descargas'); return; }
      const cache = await caches.open('offline-audio');
      let done = 0;
      toast('Descargando ' + data.tracks.length + ' canciones…');
      for (const track of data.tracks) {
        if (track.source === 'jamendo') continue; // licencia Jamendo
        const key = '/offline/' + track.id;
        if (await cache.match(key)) { done++; continue; }
        try {
          const res = await fetch('/api/music/stream/' +
            encodeURIComponent(track.id) + '?token=' +
            encodeURIComponent(State.token || '') +
            '&q=' + (State.user.settings?.downloadQuality || 'normal'));
          if (res.ok && await AudioCache.put(track, res, 'premium')) done++;
        } catch { /* sigue con la siguiente */ }
      }
      toast('⬇️ ' + done + '/' + data.tracks.length +
        ' canciones listas sin conexión');
    };
    $q(root, '#d-invite').onclick = () => {
      let close;
      const form = el('form', 'playlist-form');
      const email = el('input');
      email.type = 'email'; email.required = true;
      email.placeholder = 'correo@ejemplo.com';
      const err = el('p', 'err');
      const submit = el('button', 'btn', 'Invitar a colaborar');
      submit.type = 'submit';
      form.append(el('p', 'muted',
        'La persona verá esta lista en su biblioteca y podrá añadir canciones contigo.'),
        el('label', '', 'Correo en spotiSong'), email, err, submit);
      form.onsubmit = async e => {
        e.preventDefault();
        try {
          await api('/library/playlists/' + id + '/collaborators',
            { method: 'POST', body: { email: email.value.trim() } });
          close();
          toast('Colaborador añadido 👥');
        } catch (x) { err.textContent = x.message; }
      };
      close = openModal('Lista colaborativa', form);
    };
    $q(root, '#d-edit').onclick = () => {
      let close;
      const form = playlistForm(
        { name: p.name, description: p.description || '', submitText: 'Guardar cambios' },
        async data => {
          const updated = await api('/library/playlists/' + id, { method: 'PATCH', body: data });
          p = { ...p, ...updated };
          paintHead();
          close();
          toast('Lista actualizada');
        });
      close = openModal('Editar lista', form);
    };
    $q(root, '#d-del').onclick = () => {
      const wrap = el('div', 'picker');
      wrap.append(el('p', 'muted', 'Se borrará «' + p.name + '» con sus ' + p.tracks.length + ' canciones. No se puede deshacer.'));
      const actions = el('div', 'modal-actions');
      const cancel = el('button', 'btn ghost', 'Cancelar');
      cancel.type = 'button';
      const del = el('button', 'btn danger-btn', 'Borrar lista');
      del.type = 'button';
      actions.append(cancel, del);
      wrap.append(actions);
      const close = openModal('¿Borrar esta lista?', wrap);
      cancel.onclick = close;
      del.onclick = async () => {
        await api('/library/playlists/' + id, { method: 'DELETE' });
        close();
        toast('Lista borrada');
        location.hash = '#/library';
      };
    };

    const tracksBox = $q(root, '#d-tracks');
    if (!p.tracks.length) {
      const empty = el('section', 'empty-state');
      empty.append(el('h2', '', 'Añade tu primera canción'),
        el('p', 'muted', 'Busca música y usa el menú ⋯ de cualquier canción para añadirla aquí.'));
      const cta = el('a', 'btn empty-cta', 'Explorar música');
      cta.href = '#/search';
      empty.append(cta);
      tracksBox.replaceChildren(empty);
    } else {
      tracksBox.replaceChildren(trackList(p.tracks, {
        onRemove: async (t, li) => {
          await api(`/library/playlists/${id}/tracks/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
          api('/auth/excluded', { method: 'POST', body: { trackId: t.id } }).catch(() => {});
          p.tracks = p.tracks.filter(x => x.id !== t.id);
          li.remove();
          paintHead();
          toast('Quitada de «' + p.name + '»');
        }
      }));
    }
  },

  async artist(root, [encoded] = []) {
    const name = encoded || ''; // el router ya decodifica
    if (!$q(root, '#a-name')) return;
    $q(root, '#a-name').textContent = name;
    $q(root, '#a-tracks').replaceChildren(loadingRow('Cargando…'));
    try {
      const data = await api('/music/artist?name=' + encodeURIComponent(name));
      setCover($q(root, '#a-cover'), data.cover, 544);
      $q(root, '#a-count').textContent = data.tracks.length + ' canciones populares';
      $q(root, '#a-tracks').replaceChildren(trackList(data.tracks.slice(0, 10)));
      $q(root, '#a-play').onclick = () => data.tracks.length && Player.play(data.tracks, 0);
      $q(root, '#a-shuffle').onclick = () => {
        if (!data.tracks.length) return;
        if (!Player.shuffle) Player.toggleShuffle();
        Player.play(data.tracks, Math.floor(Math.random() * data.tracks.length));
      };
      if (data.albums.length) {
        $q(root, '#a-albums-box').classList.remove('hidden');
        $q(root, '#a-albums').replaceChildren(...data.albums.map(album => {
          const card = el('button', 'artist-card album-card');
          card.type = 'button';
          const img = el('img');
          img.alt = '';
          img.loading = 'lazy';
          setCover(img, album.cover, 320);
          card.append(img, el('b', '', album.title), el('span', 'muted', 'Álbum'));
          card.onclick = () => {
            location.hash = '#/album/' + encodeURIComponent(album.title) + '/' + encodeURIComponent(album.artist);
          };
          return card;
        }));
      }
      if (data.related.length) {
        $q(root, '#a-related-box').classList.remove('hidden');
        $q(root, '#a-related').replaceChildren(...data.related.map(rel => {
          const card = el('button', 'artist-card');
          card.type = 'button';
          const img = el('img');
          img.alt = '';
          img.loading = 'lazy';
          setCover(img, rel.cover, 320);
          card.append(img, el('b', '', rel.name), el('span', 'muted', 'Artista'));
          card.onclick = () => { location.hash = '#/artist/' + encodeURIComponent(rel.name); };
          return card;
        }));
      }
    } catch (x) {
      $q(root, '#a-tracks')?.replaceChildren(el('p', 'err', x.message));
    }
  },

  async album(root, [encodedTitle, encodedArtist] = []) {
    const title = encodedTitle || '';
    const artist = encodedArtist || '';
    if (!$q(root, '#al-title')) return;
    $q(root, '#al-title').textContent = title;
    $q(root, '#al-artist').textContent = artist;
    $q(root, '#al-tracks').replaceChildren(loadingRow('Cargando…'));
    try {
      const data = await api('/music/album?title=' + encodeURIComponent(title) +
        '&artist=' + encodeURIComponent(artist));
      setCover($q(root, '#al-cover'), data.cover, 544);
      const total = data.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
      $q(root, '#al-count').textContent = data.tracks.length + ' canciones' +
        (total ? ' · ' + Math.round(total / 60) + ' min' : '');
      const artistEl = $q(root, '#al-artist');
      artistEl.textContent = '';
      const link = el('a', 'link', data.artist);
      link.href = '#/artist/' + encodeURIComponent(data.artist);
      artistEl.append(link);
      $q(root, '#al-tracks').replaceChildren(trackList(data.tracks));
      $q(root, '#al-play').onclick = () => data.tracks.length && Player.play(data.tracks, 0);
      $q(root, '#al-shuffle').onclick = () => {
        if (!data.tracks.length) return;
        if (!Player.shuffle) Player.toggleShuffle();
        Player.play(data.tracks, Math.floor(Math.random() * data.tracks.length));
      };
    } catch (x) {
      $q(root, '#al-tracks').replaceChildren(el('p', 'err', x.message));
    }
  }
,

  async personality(root) {
    let data;
    try { data = await api('/music/personality'); }
    catch (x) {
      $q(root, '#persona-name').textContent = 'Ups';
      $q(root, '#persona-text').textContent = x.message;
      return;
    }
    if (!data.ready) {
      $q(root, '#persona-emoji').textContent = '🌱';
      $q(root, '#persona-name').textContent = 'Aún te estamos conociendo';
      $q(root, '#persona-text').textContent =
        'Escucha unas cuantas canciones y marca favoritos: con eso calculamos tu personalidad musical y buscamos a tu alma gemela.';
      $q(root, '#persona-meta').textContent = data.plays + ' canciones escuchadas · ' + data.favorites + ' favoritos';
      $q(root, '#persona-share').classList.add('hidden');
      $q(root, '#soulmate-content').replaceChildren(
        el('p', 'muted', 'Tu alma gemela aparecerá cuando haya suficiente historial para comparar gustos.'));
      return;
    }

    $q(root, '#persona-emoji').textContent = data.archetype.emoji;
    $q(root, '#persona-name').textContent = data.archetype.name;
    $q(root, '#persona-text').textContent = data.archetype.text;
    $q(root, '#persona-meta').textContent =
      (data.topGenre ? 'Género dominante: ' + data.topGenre + ' · ' : '') +
      data.plays + ' escuchas · ' + data.favorites + ' favoritos';

    $q(root, '#persona-traits').replaceChildren(...data.traits.map(trait => {
      const row = el('div', 'trait');
      const bar = el('div', 'trait-bar');
      const fill = el('i');
      fill.style.width = trait.value + '%';
      bar.append(fill);
      row.append(el('span', 'trait-name', trait.name), bar,
        el('span', 'trait-value', trait.value + '%'));
      return row;
    }));

    const list = (items, emptyText) => items.length
      ? items.map((item, i) => {
          const row = el('div', 'persona-row');
          row.append(el('span', 'persona-rank', String(i + 1)),
            el('span', 'persona-item', item.name));
          return row;
        })
      : [el('p', 'muted', emptyText)];
    $q(root, '#persona-genres').replaceChildren(
      ...list(data.topGenres, 'Aún sin género dominante: sigue escuchando.'));
    $q(root, '#persona-artists').replaceChildren(
      ...list(data.topArtists, 'Aún sin artistas de cabecera.'));

    const soul = data.soulmate;
    const box = $q(root, '#soulmate-content');
    if (!soul) {
      box.replaceChildren(el('p', 'muted',
        'Todavía no hay otra persona con historial suficiente en spotiSong. Invita a alguien y descubrid vuestra compatibilidad.'));
    } else {
      const wrap = el('div', 'soulmate-match');
      const ring = el('div', 'soulmate-ring', soul.score + '%');
      const info = el('div');
      info.append(el('h2', 'soulmate-name', 'Tu alma gemela musical'),
        el('p', 'muted', 'Compatibilidad musical' +
          (soul.theirGenre ? ' · su género: ' + soul.theirGenre : '')));
      if (soul.sharedArtists.length) {
        info.append(el('p', 'muted', 'Compartís: ' + soul.sharedArtists.join(', ')));
      }
      const action = el('div');
      info.append(action);
      wrap.append(ring, info);
      box.replaceChildren(wrap);
      api('/music/soulmate/status').then(st => {
        if (st.accepted) {
          action.replaceChildren(el('p', '', '💘 Match aceptado: ' + st.name));
        } else if (st.received && !st.premium) {
          action.replaceChildren(el('p', 'muted',
            '💌 Alguien te ha dado match. Hazte Premium 👑 para ver quién es y aceptarlo.'));
        } else if (st.received) {
          const btn = el('button', 'btn detail-btn', 'Aceptar match 💘');
          btn.onclick = () => confirmModal(
            'Al aceptar, tu nombre se mostrará a la otra persona y verás el suyo. ¿Aceptas?',
            async () => {
              const r = await api('/music/soulmate/accept', { method: 'POST' });
              action.replaceChildren(el('p', '', '💘 Match aceptado: ' + r.name));
            });
          action.replaceChildren(
            el('p', 'muted', '💌 Alguien te ha dado match.'), btn);
        } else if (st.sent) {
          action.replaceChildren(el('p', 'muted',
            'Match enviado. Si la otra persona lo acepta, veréis vuestros nombres.'));
        } else if (!st.premium) {
          action.replaceChildren(el('p', 'muted',
            'El match con tu alma gemela es una ventaja Premium 👑.'));
        } else {
          const btn = el('button', 'btn detail-btn', 'Dar match 💘 (solo una vez)');
          btn.onclick = () => confirmModal(
            'Solo puedes dar match una vez. Tu nombre se mostrará a la otra persona si acepta. ¿Continuar?',
            async () => {
              await api('/music/soulmate/match',
                { method: 'POST', body: { to: soul.userId } });
              action.replaceChildren(el('p', 'muted',
                'Match enviado. Si la otra persona lo acepta, veréis vuestros nombres.'));
            });
          action.append(btn);
        }
      }).catch(() => {});
    }

    $q(root, '#persona-share').onclick = async () => {
      const text = 'Mi personalidad musical en spotiSong: ' + data.archetype.emoji + ' ' +
        data.archetype.name + (data.topGenre ? ' (género dominante: ' + data.topGenre + ')' : '') +
        (soul ? '. Mi alma gemela musical: ' + soul.score + '% compatible' : '');
      try {
        if (navigator.share) await navigator.share({ title: 'Mi personalidad musical', text });
        else { await navigator.clipboard.writeText(text); toast('Personalidad copiada'); }
      } catch {}
    };
  }
,

  async contest(root, [id] = []) {
    const paint = data => {
      $q(root, '#contest-title').textContent = data.title;
      $q(root, '#contest-desc').textContent = data.description || '';
      const ends = data.endsAt ? new Date(data.endsAt) : null;
      $q(root, '#contest-meta').textContent =
        data.totalVotes + ' votos · ' +
        (data.status === 'active'
          ? 'Termina el ' + ends.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })
          : 'Concurso cerrado');
      const winnerBox = $q(root, '#contest-winner');
      if (data.status === 'closed' && data.winner) {
        const banner = el('section', 'contest-winner-banner',
          '🏆 Ganador: ' + data.winner);
        winnerBox.replaceChildren(banner);
      } else winnerBox.replaceChildren();

      $q(root, '#contest-candidates').replaceChildren(...data.candidates.map(c => {
        const pct = data.totalVotes ? Math.round(c.votes / data.totalVotes * 100) : 0;
        const card = el('article', 'contest-card' + (data.myVote === c.artist ? ' voted' : ''));
        const img = el('img');
        img.alt = '';
        img.loading = 'lazy';
        setCover(img, c.cover, 320);
        const bar = el('div', 'trait-bar');
        const fill = el('i');
        fill.style.width = pct + '%';
        bar.append(fill);
        const btn = el('button', 'btn contest-vote',
          data.myVote === c.artist ? '✓ Tu voto' : 'Votar');
        btn.type = 'button';
        btn.disabled = data.status !== 'active';
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            paint(await api('/music/contests/' + data.id + '/vote',
              { method: 'POST', body: { artist: c.artist } }));
            toast('Voto registrado por ' + c.artist);
          } catch (x) { toast(x.message); btn.disabled = false; }
        };
        card.append(img, el('b', '', c.artist),
          el('span', 'muted', c.votes + ' votos · ' + pct + '%'), bar, btn);
        return card;
      }));
    };
    try {
      const data = id
        ? await api('/music/contests/' + id)
        : await api('/music/contests/active');
      if (!data) {
        $q(root, '#contest-title').textContent = 'Sin concurso activo';
        $q(root, '#contest-desc').textContent = 'Cuando el administrador lance un concurso, aparecerá aquí y te avisaremos en notificaciones.';
        return;
      }
      paint(data);
    } catch (x) {
      $q(root, '#contest-title').textContent = 'Ups';
      $q(root, '#contest-desc').textContent = x.message;
    }
  },

  async settings(root) {
    const user = State.user || {};
    const cfg = user.settings || {};
    $q(root, '#settings-premium').textContent = user.premium
      ? '👑 Perfil Premium activo' + (user.premiumUntil
        ? ' hasta el ' + new Date(user.premiumUntil).toLocaleDateString('es-ES') : '')
      : 'Perfil gratuito · dona desde soporte para activar Premium 👑';
    $q(root, '#set-name').value = user.displayName || '';
    $q(root, '#set-email').value = user.email || '';

    const save = async patch => {
      try {
        const out = await api('/auth/settings', { method: 'PATCH', body: patch });
        State.user = out.user;
        applyAppearance(out.user);
        if (patch.language && patch.language !== 'es') {
          toast('Language updated');
        } else if (patch.language === 'es') {
          location.reload();
        } else {
          toast('Configuración guardada');
        }
      } catch (e) { toast(e.message); }
    };
    const bindSwitch = (id, key) => {
      const input = $q(root, id);
      input.checked = cfg[key] !== false && cfg[key] !== undefined
        ? !!cfg[key] : key !== 'privateSession';
      if (key === 'privateSession') input.checked = !!cfg.privateSession;
      input.onchange = () => save({ [key]: input.checked });
    };
    bindSwitch('#set-autoplay', 'autoplay');
    bindSwitch('#set-explicit', 'explicitContent');
    bindSwitch('#set-activity', 'showActivity');
    bindSwitch('#set-private', 'privateSession');
    bindSwitch('#set-notify-contests', 'notifyContests');
    bindSwitch('#set-notify-support', 'notifySupport');
    bindSwitch('#set-notify-donations', 'notifyDonations');
    bindSwitch('#set-auto-cache', 'autoAudioCache');

    const crossfade = $q(root, '#set-crossfade');
    crossfade.value = cfg.crossfadeSeconds ?? 4;
    const paintCrossfade = () => {
      $q(root, '#set-crossfade-label').textContent =
        Number(crossfade.value) === 0 ? 'Sin fundido entre canciones'
          : 'Fundido de ' + crossfade.value + ' segundos entre canciones';
    };
    paintCrossfade();
    crossfade.oninput = paintCrossfade;
    crossfade.onchange = () => save({ crossfadeSeconds: Number(crossfade.value) });

    const quality = $q(root, '#set-quality');
    quality.value = cfg.audioQuality || 'normal';
    quality.onchange = () => save({ audioQuality: quality.value });
    const downloadQuality = $q(root, '#set-download-quality');
    downloadQuality.value = cfg.downloadQuality || 'normal';
    downloadQuality.onchange = () =>
      save({ downloadQuality: downloadQuality.value });
    const language = $q(root, '#set-language');
    language.value = cfg.language || 'es';
    language.onchange = () => save({ language: language.value });

    // Apariencia: colores comunes, tema y logo Premium
    const colors = ['#1ed760', '#1db954', '#e13300', '#e8115b', '#8d67ab',
      '#477d95', '#148a08', '#ba5d07', '#e61e32', '#0d73ec', '#f59b23',
      '#bc5900', '#777777', '#d84000'];
    const swatches = $q(root, '#color-swatches');
    swatches.replaceChildren(...colors.map(color => {
      const btn = el('button', 'color-swatch' +
        ((cfg.themeColor || '#1ed760') === color ? ' on' : ''));
      btn.type = 'button';
      btn.style.background = color;
      btn.setAttribute('aria-label', color);
      btn.onclick = () => {
        swatches.querySelectorAll('.color-swatch')
          .forEach(b => b.classList.toggle('on', b === btn));
        save({ themeColor: color });
      };
      return btn;
    }));
    const themeMode = $q(root, '#set-theme-mode');
    themeMode.value = cfg.themeMode || 'dark';
    themeMode.onchange = () => save({ themeMode: themeMode.value });
    $q(root, '#set-logo').onchange = e => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!user.premium && user.role !== 'superadmin') {
        toast('Cambiar el logo es una ventaja Premium 👑');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => save({ logo: String(reader.result) });
      reader.readAsDataURL(file);
    };
    $q(root, '#set-logo-clear').onclick = () => save({ logo: '' });

    // Premium: estado y modal de ventajas con límites claros
    $q(root, '#premium-donate').classList.toggle('hidden', !!user.premium);
    $q(root, '#premium-status').textContent = user.premium
      ? 'Tu Premium está activo 👑 Disfruta descargas, calidad alta, logo personalizado y sin avisos.'
      : 'Estás en el plan gratis. Dona para desbloquear descargas, calidad alta y más.';
    const premiumModal = $q(root, '#premium-modal');
    $q(root, '#premium-open').onclick = () =>
      premiumModal.classList.remove('hidden');
    $q(root, '#premium-close').onclick = () =>
      premiumModal.classList.add('hidden');
    premiumModal.onclick = e => {
      if (e.target === premiumModal) premiumModal.classList.add('hidden');
    };
    $q(root, '#premium-donate').onclick = () => {
      premiumModal.classList.add('hidden');
      // La solicitud se crea solo al confirmar "Ya doné" en el flujo.
      window.openDonation?.();
    };

    $q(root, '#profile-form').onsubmit = async e => {
      e.preventDefault();
      try {
        const out = await api('/auth/profile', { method: 'PATCH', body: {
          displayName: $q(root, '#set-name').value.trim(),
          email: $q(root, '#set-email').value.trim(),
          password: $q(root, '#set-email-pass').value
        } });
        State.user = out.user;
        toast('Perfil actualizado');
      } catch (err) { toast(err.message); }
    };

    $q(root, '#password-form').onsubmit = async e => {
      e.preventDefault();
      const next = $q(root, '#set-pass-new').value;
      if (next !== $q(root, '#set-pass-repeat').value) {
        toast('Las contraseñas nuevas no coinciden');
        return;
      }
      try {
        const out = await api('/auth/change-password', { method: 'POST', body: {
          currentPassword: $q(root, '#set-pass-current').value,
          newPassword: next
        } });
        e.target.reset();
        toast(out.message || 'Contraseña actualizada');
      } catch (err) { toast(err.message); }
    };

    const paintDownloads = async () => {
      try {
        const stats = await AudioCache.stats();
        $q(root, '#downloads-info').textContent =
          stats.count + ' canción(es) en este dispositivo · ' +
          (stats.bytes / 1048576).toFixed(1) + ' MB de 500 MB · ' +
          stats.autoCount + ' automática(s), ' +
          (stats.count - stats.autoCount) + ' descarga(s) Premium';
      } catch {
        $q(root, '#downloads-info').textContent =
          'La caché no está disponible en este navegador.';
      }
    };
    paintDownloads();
    $q(root, '#cache-clear-auto').onclick = async () => {
      await AudioCache.clear('auto');
      toast('Caché automática vaciada');
      paintDownloads();
    };
    $q(root, '#downloads-clear').onclick = async () => {
      await AudioCache.clear();
      toast('Caché y descargas eliminadas');
      paintDownloads();
    };

    $q(root, '#settings-logout').onclick = () => {
      State.setSession(null);
      State.queue = []; State.index = -1; State.favs = new Set();
      Player.audio.pause();
      location.hash = '#/auth';
    };
    $q(root, '#settings-delete').onclick = async () => {
      const password = prompt('Escribe tu contraseña para eliminar tu cuenta para siempre:');
      if (!password) return;
      try {
        await api('/auth/account', { method: 'DELETE', body: { password } });
        State.setSession(null);
        location.hash = '#/auth';
        toast('Cuenta eliminada');
      } catch (err) { toast(err.message); }
    };
  },

  async admin(root, [initialTab] = []) {
    let me;
    try { me = await api('/admin/me'); } catch { me = { isAdmin: false }; }
    if (me.role !== 'superadmin') {
      $q(root, '#admin-role').textContent =
        'Sin acceso. Este panel es solo para el superadministrador.';
      return;
    }
    const isSuper = me.role === 'superadmin';
    $q(root, '#admin-role').textContent =
      'Acceso como ' + (isSuper ? 'superadministrador' : 'administrador');

    const panes = {
      resumen: $q(root, '#admin-resumen'),
      usuarios: $q(root, '#admin-usuarios'),
      errores: $q(root, '#admin-errores'),
      concursos: $q(root, '#admin-concursos'),
      soporte: $q(root, '#admin-soporte'),
      anuncios: $q(root, '#admin-anuncios')
    };
    const loaded = {};
    root.querySelectorAll('[data-admin-tab]').forEach(tab => {
      tab.onclick = () => {
        root.querySelectorAll('[data-admin-tab]').forEach(t =>
          t.classList.toggle('on', t === tab));
        Object.entries(panes).forEach(([name, pane]) =>
          pane.classList.toggle('hidden', name !== tab.dataset.adminTab));
        load(tab.dataset.adminTab);
      };
    });

    const statCard = (label, value, hint = '') => {
      const card = el('article', 'stat-card');
      card.append(el('span', 'stat-value', String(value)),
        el('span', 'stat-label', label));
      if (hint) card.append(el('span', 'muted stat-hint', hint));
      return card;
    };

    async function loadResumen() {
      const s = await api('/admin/stats');
      const grid = el('div', 'stats-grid');
      grid.append(
        statCard('Usuarios', s.users),
        statCard('Escuchas registradas', s.plays),
        statCard('Listas', s.playlists),
        statCard('Canciones en catálogo', s.tracks),
        statCard('Concursos activos', s.activeContests, s.contests + ' en total · ' + s.votes + ' votos'),
        statCard('Errores sin resolver', s.unresolvedErrors, s.errors24h + ' en 24 h'),
        statCard('Soporte por responder', s.openTickets || 0),
        statCard('Usuarios Premium 👑', s.premiumUsers || 0));
      const topBox = el('section', 'home-section');
      topBox.append(el('div', 'section-head', ''));
      topBox.firstChild.append(el('h2', '', 'Artistas más escuchados'));
      const list = el('div', 'persona-list');
      list.replaceChildren(...(s.topArtists.length
        ? s.topArtists.map((a, i) => {
            const row = el('div', 'persona-row');
            row.append(el('span', 'persona-rank', String(i + 1)),
              el('span', 'persona-item', a.artist),
              el('span', 'muted', a.plays + ' escuchas'));
            return row;
          })
        : [el('p', 'muted', 'Aún no hay escuchas registradas.')]));
      topBox.append(list);
      panes.resumen.replaceChildren(grid, topBox);
    }

    async function loadUsuarios() {
      const users = await api('/admin/users');
      const wrap = el('div', 'admin-list');
      users.forEach(u => {
        const row = el('article', 'admin-row');
        const info = el('div', 'admin-row-info');
        info.append(el('b', '', u.name + (u.premium ? ' 👑' : '') + (u.disabled ? ' (desactivado)' : '')),
          el('span', 'muted', u.email + ' · ' + u.role + ' · ' + u.plays +
            ' escuchas · ' + u.favorites + ' favoritos'));
        row.append(info);
        if (isSuper && u.role !== 'superadmin') {
          const actions = el('div', 'admin-actions');
          const manageBtn = el('button', 'btn ghost detail-btn',
            'Gestionar usuario');
          manageBtn.type = 'button';
          manageBtn.onclick = () => {
            const body = el('div', 'admin-manage');
            body.append(el('p', 'muted',
              u.email + ' · rol actual: ' + u.role +
              (u.disabled ? ' · cuenta desactivada' : '')));
            const grid = el('div', 'admin-actions');
            let close;
            const refresh = () => { close(); loadUsuarios(); };

            const disableBtn = el('button', 'btn ghost detail-btn',
              u.disabled ? 'Activar cuenta' : 'Desactivar cuenta');
            disableBtn.type = 'button';
            disableBtn.onclick = async () => {
              await api('/admin/users/' + u.id, { method: 'PATCH',
                body: { disabled: !u.disabled } });
              toast(u.disabled ? 'Usuario activado' : 'Usuario desactivado');
              refresh();
            };
            const resetBtn = el('button', 'btn ghost detail-btn',
              'Restablecer clave');
            resetBtn.type = 'button';
            resetBtn.onclick = async () => {
              const r = await api('/admin/users/' + u.id + '/reset-password',
                { method: 'POST' });
              close();
              openModal('Contraseña temporal',
                el('p', 'muted', 'Entrega esta clave a ' + r.email +
                  ' y que la cambie al entrar: ' + r.temporary));
            };
            const premiumBtn = el('button', 'btn ghost detail-btn',
              u.premium ? 'Quitar Premium' : 'Activar Premium 👑');
            premiumBtn.type = 'button';
            premiumBtn.onclick = async () => {
              await api('/admin/users/' + u.id + '/premium',
                { method: 'POST', body: { active: !u.premium, days: 30 } });
              toast(u.premium ? 'Premium retirado' : 'Premium activado 30 días 👑');
              refresh();
            };
            grid.append(disableBtn, resetBtn, premiumBtn);
            body.append(grid);

            // Privilegios: confirmación + contraseña del superadmin.
            const roleBox = el('section', 'admin-role-box');
            const nextRole = u.role === 'admin' ? 'user' : 'admin';
            roleBox.append(el('h3', '', 'Permisos de administrador'));
            if (nextRole === 'admin' && u.disabled) {
              roleBox.append(el('p', 'muted',
                'Activa primero la cuenta para poder hacerla administradora.'));
            } else {
              const roleBtn = el('button', 'btn ghost detail-btn',
                nextRole === 'admin' ? 'Hacer administrador' : 'Quitar administrador');
              roleBtn.type = 'button';
              const confirmBox = el('div', 'admin-role-confirm hidden');
              const warning = el('p', 'muted', nextRole === 'admin'
                ? 'Esta persona tendrá permisos de administrador. Confirma con tu contraseña de superadministrador.'
                : 'Esta persona perderá los permisos de administrador. Confirma con tu contraseña de superadministrador.');
              const password = el('input');
              password.type = 'password';
              password.autocomplete = 'current-password';
              password.placeholder = 'Tu contraseña de superadministrador';
              const err = el('p', 'err');
              const confirmBtn = el('button', 'btn detail-btn',
                'Confirmar cambio de rol');
              confirmBtn.type = 'button';
              roleBtn.onclick = () => {
                confirmBox.classList.remove('hidden');
                password.focus();
              };
              confirmBtn.onclick = async () => {
                if (!password.value) {
                  err.textContent = 'Escribe tu contraseña para confirmar.';
                  return;
                }
                confirmBtn.disabled = true;
                try {
                  await api('/admin/users/' + u.id, { method: 'PATCH',
                    body: { role: nextRole, confirm: true,
                      password: password.value } });
                  password.value = '';
                  toast('Rol actualizado');
                  refresh();
                } catch (x) {
                  err.textContent = x.message;
                  confirmBtn.disabled = false;
                }
              };
              confirmBox.append(warning, password, err, confirmBtn);
              roleBox.append(roleBtn, confirmBox);
            }
            body.append(roleBox);
            close = openModal('Gestionar usuario', body);
          };
          actions.append(manageBtn);
          row.append(actions);
        }
        wrap.append(row);
      });
      panes.usuarios.replaceChildren(wrap);
    }

    async function loadErrores() {
      const errors = await api('/admin/errors');
      const wrap = el('div', 'admin-list');
      if (isSuper) {
        const clean = el('button', 'btn ghost detail-btn', 'Borrar resueltos');
        clean.type = 'button';
        clean.onclick = async () => {
          const r = await api('/admin/errors/resolved', { method: 'DELETE' });
          toast(r.deleted + ' errores borrados'); loadErrores();
        };
        wrap.append(clean);
      }
      if (!errors.length) wrap.append(el('p', 'muted', 'Sin errores registrados. 🎉'));
      errors.forEach(e => {
        const row = el('article', 'admin-row' + (e.resolved ? ' resolved' : ''));
        const info = el('div', 'admin-row-info');
        info.append(el('b', '', (e.source === 'client' ? 'Navegador' : 'Servidor') +
            ' · ' + e.message),
          el('span', 'muted', new Date(e.createdAt).toLocaleString('es-ES') +
            (e.path ? ' · ' + e.path : '') + (e.user ? ' · ' + e.user : '')));
        if (e.stack) {
          const details = el('details', 'error-stack');
          details.append(el('summary', '', 'Ver detalle técnico'),
            el('pre', '', e.stack));
          info.append(details);
        }
        const btn = el('button', 'btn ghost detail-btn',
          e.resolved ? 'Reabrir' : 'Marcar resuelto');
        btn.type = 'button';
        btn.onclick = async () => {
          await api('/admin/errors/' + e.id, { method: 'PATCH',
            body: { resolved: !e.resolved } });
          loadErrores();
        };
        row.append(info, btn);
        wrap.append(row);
      });
      panes.errores.replaceChildren(wrap);
    }

    async function loadConcursos() {
      const contests = await api('/admin/contests');
      const wrap = el('div', 'admin-list');

      const form = el('form', 'contest-form');
      const title = el('input');
      title.type = 'text'; title.required = true; title.maxLength = 100;
      title.placeholder = 'Título: ¿Cuál es el artista del año?';
      const desc = el('input');
      desc.type = 'text'; desc.maxLength = 500;
      desc.placeholder = 'Descripción (opcional)';
      const candidates = el('input');
      candidates.type = 'text';
      candidates.placeholder = 'Artistas separados por comas (vacío = los más escuchados)';
      const days = el('input');
      days.type = 'number'; days.min = 1; days.max = 30; days.value = 7;
      days.setAttribute('aria-label', 'Duración en días');
      const create = el('button', 'btn', 'Crear y lanzar a todos');
      create.type = 'submit';
      form.append(el('h2', '', 'Nuevo concurso'), title, desc, candidates,
        el('label', 'muted', 'Duración (días)'), days, create);
      form.onsubmit = async e => {
        e.preventDefault();
        create.disabled = true;
        try {
          await api('/admin/contests', { method: 'POST', body: {
            title: title.value.trim(),
            description: desc.value.trim(),
            candidates: candidates.value.split(',').map(x => x.trim()).filter(Boolean),
            days: Number(days.value) || 7,
            launch: true
          } });
          toast('Concurso lanzado a todos 🏆');
          loadConcursos();
        } catch (x) { toast(x.message); create.disabled = false; }
      };
      wrap.append(form);

      contests.forEach(c => {
        const row = el('article', 'admin-row');
        const info = el('div', 'admin-row-info');
        info.append(el('b', '', c.title + ' · ' + c.status),
          el('span', 'muted', c.totalVotes + ' votos · ' +
            c.candidates.map(x => x.artist + ' (' + x.votes + ')').join(', ') +
            (c.winner ? ' · 🏆 ' + c.winner : '')));
        const actions = el('div', 'admin-actions');
        const view = el('a', 'btn ghost detail-btn', 'Ver');
        view.href = '#/contest/' + c.id;
        actions.append(view);
        if (c.status === 'draft') {
          const launch = el('button', 'btn ghost detail-btn', 'Lanzar');
          launch.type = 'button';
          launch.onclick = async () => {
            await api('/admin/contests/' + c.id, { method: 'PATCH', body: { action: 'launch' } });
            toast('Concurso lanzado'); loadConcursos();
          };
          actions.append(launch);
        }
        if (c.status === 'active') {
          const close = el('button', 'btn ghost detail-btn', 'Cerrar y coronar');
          close.type = 'button';
          close.onclick = async () => {
            const r = await api('/admin/contests/' + c.id,
              { method: 'PATCH', body: { action: 'close' } });
            toast('Ganador: ' + (r.winner || 'sin votos')); loadConcursos();
          };
          actions.append(close);
        }
        if (isSuper) {
          const del = el('button', 'btn ghost detail-btn danger', 'Borrar');
          del.type = 'button';
          del.onclick = async () => {
            await api('/admin/contests/' + c.id, { method: 'DELETE' });
            toast('Concurso borrado'); loadConcursos();
          };
          actions.append(del);
        }
        row.append(info, actions);
        wrap.append(row);
      });
      panes.concursos.replaceChildren(wrap);
    }

    async function loadSoporte(selectedId) {
      const tickets = await api('/admin/support');
      const wrap = el('div', 'support-admin');
      if (!tickets.length) {
        wrap.append(el('p', 'muted', 'Sin mensajes de soporte. 🎉'));
        panes.soporte.replaceChildren(wrap);
        return;
      }
      // Agrupar por usuario, urgentes y sin leer primero
      const byUser = new Map();
      tickets.forEach(t => {
        const key = t.email || t.user;
        if (!byUser.has(key)) byUser.set(key, []);
        byUser.get(key).push(t);
      });
      const groups = [...byUser.entries()].map(([email, list]) => ({
        email,
        name: list[0].user,
        premium: list.some(t => t.premium),
        unread: list.filter(t => !t.readByAdmin && t.status !== 'closed').length,
        urgent: list.some(t => t.priority === 'urgent' && t.status !== 'closed'),
        last: list[0],
        tickets: list
      })).sort((a, b) =>
        (b.urgent - a.urgent) || (b.unread - a.unread) ||
        new Date(b.last.updatedAt) - new Date(a.last.updatedAt));

      let current = tickets.find(t => t.id === selectedId) ||
        groups[0].tickets[0];

      const listBox = el('aside', 'support-users');
      const chatBox = el('section', 'support-chat');

      const paintList = () => {
        listBox.replaceChildren(...groups.map(group => {
          const btn = el('button', 'support-user' +
            (group.tickets.some(t => t.id === current.id) ? ' on' : ''));
          btn.type = 'button';
          const avatar = el('span', 'support-avatar',
            (group.name || '?').trim().charAt(0).toUpperCase());
          const info = el('span', 'support-user-info');
          info.append(
            el('b', '', group.name + (group.premium ? ' 👑' : '') +
              (group.urgent ? ' 🚨' : '')),
            el('span', 'muted', group.last.messages[group.last.messages.length - 1]?.text || ''));
          btn.append(avatar, info);
          if (group.unread) {
            btn.append(el('span', 'notif-badge support-unread', String(group.unread)));
          }
          btn.onclick = () => { current = group.tickets[0]; paintList(); paintChat(); };
          return btn;
        }));
      };

      const paintChat = () => {
        const t = current;
        chatBox.replaceChildren();
        const head = el('header', 'support-chat-head');
        const title = el('div');
        title.append(
          el('b', '', t.user + (t.premium ? ' 👑' : '') +
            (t.priority === 'urgent' ? ' 🚨 GRAVE' : '')),
          el('span', 'muted', t.email + ' · ' + t.subject + ' · ' + t.status));
        head.append(title);
        const actions = el('div', 'admin-actions');
        const urgentBtn = el('button', 'btn ghost detail-btn',
          t.priority === 'urgent' ? 'Quitar grave' : '🚨 Marcar grave');
        urgentBtn.type = 'button';
        urgentBtn.onclick = async () => {
          await api('/admin/support/' + t.id, { method: 'PATCH',
            body: { priority: t.priority === 'urgent' ? 'normal' : 'urgent' } });
          loadSoporte(t.id);
        };
        actions.append(urgentBtn);
        if (t.type === 'premium' && isSuper && !t.premium) {
          const activate = el('button', 'btn detail-btn', 'Activar Premium 👑');
          activate.type = 'button';
          activate.onclick = async () => {
            await api('/admin/users/' + t.userId + '/premium',
              { method: 'POST', body: { active: true, days: 30 } });
            await api('/admin/support/' + t.id + '/reply', { method: 'POST',
              body: { text: '¡Gracias por apoyar spotiSong! Tu perfil Premium ya está activo 👑', close: true } });
            toast('Premium activado y usuario avisado');
            loadSoporte(t.id);
          };
          actions.append(activate);
        }
        if (t.status !== 'closed') {
          const close = el('button', 'btn ghost detail-btn', 'Cerrar caso');
          close.type = 'button';
          close.onclick = async () => {
            await api('/admin/support/' + t.id,
              { method: 'PATCH', body: { status: 'closed' } });
            toast('Caso cerrado');
            loadSoporte(t.id);
          };
          actions.append(close);
        }
        head.append(actions);

        // Otras conversaciones del mismo usuario
        const siblings = groups.find(g => g.tickets.some(x => x.id === t.id))?.tickets || [t];
        const thread = el('div', 'support-thread');
        siblings.slice().reverse().forEach(ticket => {
          thread.append(el('p', 'muted support-subject',
            (ticket.type === 'premium' ? '👑 ' : '💬 ') + ticket.subject +
            ' · ' + new Date(ticket.createdAt).toLocaleDateString('es-ES')));
          ticket.messages.forEach(m => {
            const bubble = el('div', 'chat-bubble ' + (m.from === 'admin' ? 'mine' : 'theirs'));
            bubble.append(el('p', '', m.text),
              el('span', 'chat-time', new Date(m.at).toLocaleString('es-ES',
                { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })));
            thread.append(bubble);
          });
        });

        const form = el('form', 'support-reply chat-reply');
        const input = el('input');
        input.type = 'text';
        input.maxLength = 500;
        input.placeholder = t.status === 'closed'
          ? 'Caso cerrado' : 'Responder a ' + t.user + '…';
        input.disabled = t.status === 'closed';
        const send = el('button', 'btn support-send', 'Enviar');
        send.type = 'submit';
        send.disabled = t.status === 'closed';
        form.append(input, send);
        form.onsubmit = async e => {
          e.preventDefault();
          if (!input.value.trim()) return;
          await api('/admin/support/' + t.id + '/reply',
            { method: 'POST', body: { text: input.value.trim() } });
          toast('Respuesta enviada a ' + t.user);
          Notifications.refresh();
          loadSoporte(t.id);
        };

        chatBox.append(head, thread, form);
        thread.scrollTop = thread.scrollHeight;
        // Al abrir el chat se marcan leídas TODAS las conversaciones
        // de ese usuario y el contador desaparece al instante.
        const unreadSiblings = siblings.filter(x => !x.readByAdmin);
        if (unreadSiblings.length) {
          unreadSiblings.forEach(x => { x.readByAdmin = true; });
          const group = groups.find(g =>
            g.tickets.some(x => x.id === t.id));
          if (group) group.unread = 0;
          paintList();
          Promise.all(unreadSiblings.map(x =>
            api('/admin/support/' + x.id, { method: 'PATCH', body: {} })
              .catch(() => {})))
            .then(() => Notifications.refresh());
        }
      };

      paintList();
      paintChat();
      wrap.append(listBox, chatBox);
      panes.soporte.replaceChildren(wrap);
    }

    async function loadAnuncios() {
      const wrap = el('div', 'admin-list');
      if (isSuper) {
        const form = el('form', 'settings-card settings-form');
        form.append(el('h2', '', '📣 Anuncio para todos los usuarios'));
        const title = el('input'); title.placeholder = 'Título'; title.maxLength = 80; title.required = true;
        const text = el('input'); text.placeholder = 'Texto del anuncio'; text.maxLength = 300; text.required = true;
        const send = el('button', 'btn detail-btn', 'Publicar anuncio'); send.type = 'submit';
        form.append(title, text, send);
        form.onsubmit = async e => {
          e.preventDefault();
          await api('/admin/announcements', { method: 'POST',
            body: { title: title.value.trim(), text: text.value.trim() } });
          toast('Anuncio publicado para todos 📣');
          loadAnuncios();
        };
        wrap.append(form);
      }
      const list = await api('/admin/announcements');
      if (!list.length) wrap.append(el('p', 'muted', 'Sin anuncios todavía.'));
      list.forEach(a => {
        const row = el('article', 'admin-row' + (a.active ? '' : ' resolved'));
        const info = el('div', 'admin-row-info');
        info.append(el('b', '', a.title), el('span', 'muted', a.text),
          el('span', 'muted', new Date(a.createdAt).toLocaleString('es-ES') +
            (a.active ? ' · visible' : ' · oculto')));
        row.append(info);
        if (isSuper) {
          const actions = el('div', 'admin-actions');
          const toggle = el('button', 'btn ghost detail-btn', a.active ? 'Ocultar' : 'Mostrar');
          toggle.type = 'button';
          toggle.onclick = async () => {
            await api('/admin/announcements/' + a.id,
              { method: 'PATCH', body: { active: !a.active } });
            loadAnuncios();
          };
          const del = el('button', 'btn ghost detail-btn danger', 'Borrar');
          del.type = 'button';
          del.onclick = async () => {
            await api('/admin/announcements/' + a.id, { method: 'DELETE' });
            loadAnuncios();
          };
          actions.append(toggle, del);
          row.append(actions);
        }
        wrap.append(row);
      });
      panes.anuncios.replaceChildren(wrap);
    }

    const loaders = { resumen: loadResumen, usuarios: loadUsuarios, soporte: loadSoporte, anuncios: loadAnuncios,
      errores: loadErrores, concursos: loadConcursos };
    async function load(name) {
      try { await loaders[name](); }
      catch (x) { panes[name].replaceChildren(el('p', 'err', x.message)); }
    }
    const startTab = panes[initialTab] ? initialTab : 'resumen';
    root.querySelectorAll('[data-admin-tab]').forEach(t =>
      t.classList.toggle('on', t.dataset.adminTab === startTab));
    Object.entries(panes).forEach(([name, pane]) =>
      pane.classList.toggle('hidden', name !== startTab));
    load(startTab);
  }
,

  async wrapped(root) {
    let data, history = [];
    try {
      [data, history] = await Promise.all([
        api('/music/wrapped'),
        api('/library/history').catch(() => [])
      ]);
    } catch (x) {
      $q(root, '#wrapped-title').textContent = 'Ups';
      $q(root, '#wrapped-text').textContent = x.message;
      return;
    }
    if (!root.isConnected) return;
    history = Array.isArray(history) ? history : [];

    // Radios y podcasts viven en este dispositivo, por cuenta:
    // favoritos/recientes/seguidos ya existían y los minutos reales
    // se registran desde esta versión. Nada se inventa.
    const uid = State.user?.id || 'anon';
    const readList = key => {
      try {
        const value = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(value) ? value : [];
      } catch { return []; }
    };
    const listen = (() => {
      try { return Player.listenStats(); }
      catch { return { radio: {}, podcast: {} }; }
    })();
    const radioFavs = readList('ss_radio_favs_' + uid);
    const radioRecent = readList('ss_radio_recent_' + uid);
    const podcastFavs = PodcastStore.read('favs', State.user?.id);
    const podcastRecent = PodcastStore.read('recent', State.user?.id);
    const radioStats = Object.values(listen.radio || {})
      .sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
    const podcastStats = Object.values(listen.podcast || {})
      .map(s => ({
        ...s,
        startedCount: Object.keys(s.started || {}).length,
        completedCount: Object.keys(s.completed || {}).length
      }))
      .sort((a, b) => (b.seconds || 0) - (a.seconds || 0) ||
        b.startedCount - a.startedCount);
    const radioMinutes = Math.round(
      radioStats.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60);
    const podcastMinutes = Math.round(
      podcastStats.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60);
    const totalMinutes = (data.minutes || 0) + radioMinutes + podcastMinutes;
    const episodesStarted = podcastStats.reduce(
      (sum, s) => sum + s.startedCount, 0);
    const episodesDone = podcastStats.reduce(
      (sum, s) => sum + s.completedCount, 0);
    const topShow = podcastStats[0] || podcastRecent[0] || podcastFavs[0] || null;
    const topStation = radioStats[0] || radioRecent[0] || radioFavs[0] || null;
    const radioCountries = [...new Set(
      [...radioStats, ...radioFavs, ...radioRecent]
        .map(s => s.country).filter(Boolean))];

    // Fuente favorita desde el historial real de canciones.
    const sourceNames = {
      youtube: 'YouTube', jamendo: 'Jamendo', audius: 'Audius'
    };
    const bySource = new Map();
    history.forEach(t => {
      const key = String(t?.source || '').toLowerCase();
      if (!sourceNames[key]) return;
      const entry = bySource.get(key) || { name: sourceNames[key], plays: 0 };
      entry.plays++;
      bySource.set(key, entry);
    });
    const sources = [...bySource.values()].sort((a, b) => b.plays - a.plays);
    const topSource = sources[0] || null;

    const hasAnything = data.plays || podcastFavs.length ||
      podcastRecent.length || radioFavs.length || radioRecent.length ||
      radioMinutes || podcastMinutes;
    $q(root, '#wrapped-title').textContent = hasAnything
      ? totalMinutes + ' minutos que te acompañaron'
      : 'Tu Wrapped está en camino';
    $q(root, '#wrapped-text').textContent = hasAnything
      ? 'Canciones, podcasts y radios: este es tu resumen en spotiSong' +
        (data.archetype ? '. Tu personalidad: ' + data.archetype.emoji +
          ' ' + data.archetype.name + '.' : '.')
      : 'Escucha música, un podcast o tu radio favorita y vuelve: ' +
        'aquí verás tu resumen como en Spotify.';
    const stat = (label, value) => {
      const card = el('article', 'stat-card');
      card.append(el('span', 'stat-value', String(value)),
        el('span', 'stat-label', label));
      return card;
    };
    $q(root, '#wrapped-stats').replaceChildren(
      stat('Minutos en total', totalMinutes),
      stat('Canciones', data.plays),
      stat('Minutos de podcasts', podcastMinutes),
      stat('Minutos de radio', radioMinutes));

    const card = (emoji, title, lines, href) => {
      const box = el(href ? 'a' : 'article', 'wrapped-card');
      if (href) box.href = href;
      box.append(el('span', 'wrapped-card-emoji', emoji),
        el('b', 'wrapped-card-title', title));
      lines.filter(Boolean).forEach(line =>
        box.append(el('span', 'wrapped-card-line', line)));
      return box;
    };
    const summary = [];
    if (data.topArtists[0]) summary.push(card('🏆',
      data.topArtists[0].name,
      ['Tu artista número 1 · ' + data.topArtists[0].plays + ' veces']));
    if (data.topTracks[0]) summary.push(card('🎵',
      data.topTracks[0].name,
      ['Tu canción más escuchada · ' + data.topTracks[0].plays + ' veces']));
    if (data.topGenres[0]) summary.push(card('🎧',
      data.topGenres[0].name, ['Tu género favorito']));
    if (topSource) summary.push(card('💚', topSource.name,
      ['Donde más escuchas · ' + topSource.plays + ' canciones']));
    if (topShow) summary.push(card('🎙️', topShow.title,
      ['Tu podcast destacado',
       podcastMinutes ? podcastMinutes + ' minutos de podcasts' : '']));
    if (topStation) summary.push(card('📻', topStation.name,
      ['Tu emisora destacada',
       radioMinutes ? radioMinutes + ' minutos de radio en vivo' : '']));
    $q(root, '#wrapped-summary').replaceChildren(...(summary.length
      ? summary
      : [card('✨', 'Tu resumen empieza hoy',
          ['Escucha algo y esta tarjeta se llenará de tus favoritos'],
          '#/home')]));

    const list = items => items.length
      ? items.map((item, i) => {
          const row = el('div', 'persona-row');
          row.append(el('span', 'persona-rank', String(i + 1)),
            el('span', 'persona-item', item.name),
            el('span', 'muted', item.plays + ' veces'));
          return row;
        })
      : [el('p', 'muted', 'Aún sin datos.')];
    $q(root, '#wrapped-artists').replaceChildren(...list(data.topArtists));
    $q(root, '#wrapped-tracks').replaceChildren(...list(data.topTracks));

    $q(root, '#wrapped-podcasts').replaceChildren(topShow
      ? card('🎙️', topShow.title, [
          topShow.author || '',
          podcastMinutes ? podcastMinutes + ' minutos escuchados' : '',
          episodesStarted
            ? episodesStarted + ' episodios empezados' +
              (episodesDone ? ' · ' + episodesDone + ' terminados' : '')
            : '',
          podcastFavs.length
            ? 'Sigues ' + podcastFavs.length +
              (podcastFavs.length === 1 ? ' programa' : ' programas')
            : ''
        ], '#/podcasts')
      : card('🎙️', 'Este año descubre podcasts',
          ['Programas para cada momento, episodio a episodio'],
          '#/podcasts'));
    $q(root, '#wrapped-radios').replaceChildren(topStation
      ? card('📻', topStation.name, [
          topStation.country || '',
          radioMinutes ? radioMinutes + ' minutos en directo' : '',
          radioFavs.length
            ? radioFavs.length +
              (radioFavs.length === 1
                ? ' emisora favorita' : ' emisoras favoritas')
            : '',
          radioCountries.length > 1
            ? 'Escuchaste radios de ' + radioCountries.length + ' países'
            : ''
        ], '#/radios')
      : card('📻', 'Este año descubre la radio en vivo',
          ['Emisoras de España, Colombia y el mundo, en directo'],
          '#/radios'));

    const finalLines = [
      data.topArtists[0]
        ? '🎵 Artista top: ' + data.topArtists[0].name : '',
      topShow ? '🎙️ Podcast destacado: ' + topShow.title : '',
      topStation ? '📻 Emisora destacada: ' + topStation.name : '',
      data.archetype
        ? data.archetype.emoji + ' ' + data.archetype.name : ''
    ].filter(Boolean);
    const final = el('article', 'wrapped-final-card');
    final.append(el('span', 'wrapped-card-emoji', '✨'),
      el('b', 'wrapped-final-title',
        totalMinutes + ' minutos en spotiSong'));
    (finalLines.length ? finalLines
      : ['Tu historia acaba de empezar. A escuchar.'])
      .forEach(line => final.append(el('span', 'wrapped-card-line', line)));
    $q(root, '#wrapped-final').replaceChildren(final);

    $q(root, '#wrapped-story').onclick = () => {
      const slides = [
        { k: 'Tu spotiSong Wrapped', h: totalMinutes + ' minutos',
          p: 'de canciones, podcasts y radios que te acompañaron' },
        { k: 'Escuchaste', h: data.plays + ' canciones',
          p: 'de ' + data.uniqueArtists + ' artistas distintos' },
        { k: 'Tu artista número 1', h: data.topArtists[0]?.name || '—',
          p: data.topArtists[0] ? data.topArtists[0].plays + ' veces' : '' },
        { k: 'Tus canciones top', list: data.topTracks.slice(0, 5) },
        { k: 'Tus artistas top', list: data.topArtists.slice(0, 5) },
        topShow
          ? { k: '🎙️ Tus podcasts', h: topShow.title,
              p: [podcastMinutes ? podcastMinutes + ' minutos' : '',
                  episodesStarted
                    ? episodesStarted + ' episodios empezados' : '',
                  podcastFavs.length
                    ? 'sigues ' + podcastFavs.length + ' programas' : '']
                .filter(Boolean).join(' · ') || 'Tu programa destacado' }
          : { k: '🎙️ Tus podcasts', h: 'Descubre podcasts',
              p: 'Este año, un programa para cada momento' },
        topStation
          ? { k: '📻 Tus radios', h: topStation.name,
              p: [radioMinutes ? radioMinutes + ' minutos en directo' : '',
                  radioCountries.length > 1
                    ? radioCountries.length + ' países' : '']
                .filter(Boolean).join(' · ') || 'Tu emisora destacada' }
          : { k: '📻 Tus radios', h: 'Descubre la radio en vivo',
              p: 'Emisoras de todo el mundo, en directo' },
        { k: 'Tu personalidad', h: data.archetype
            ? data.archetype.emoji + ' ' + data.archetype.name : 'Alma ecléctica',
          p: 'Género top: ' + (data.topGenres[0]?.name || '—') },
        { k: 'Tu año en spotiSong', h: totalMinutes + ' minutos 💚',
          p: finalLines.join(' · ') || 'Gracias por escuchar' }
      ];
      const box = $q(root, '#wrapped-story-box');
      const slide = $q(root, '#story-slide');
      const bar = $q(root, '#story-progress');
      let i = 0, timer = null;
      bar.replaceChildren(...slides.map(() => {
        const seg = document.createElement('i');
        seg.append(document.createElement('b'));
        return seg;
      }));
      const show = () => {
        clearTimeout(timer);
        [...bar.children].forEach((seg, j) => {
          seg.className = j < i ? 'done' : j === i ? 'on' : '';
          const fill = seg.firstChild;
          fill.style.animation = 'none'; void fill.offsetWidth;
          fill.style.animation = '';
        });
        const s = slides[i];
        slide.replaceChildren();
        if (i === slides.length - 1) {
          slide.append(el('div', 'story-confetti'));
        }
        slide.append(el('p', 'kicker', s.k));
        if (s.list) {
          const listBox = el('div', 'story-list');
          s.list.forEach((item, j) => {
            const row = el('div', 'story-row');
            row.style.animationDelay = (j * 0.35) + 's';
            row.append(el('b', '', String(j + 1)),
              el('span', '', item.name),
              el('small', '', item.plays + ' veces'));
            listBox.append(row);
          });
          slide.append(listBox);
        } else {
          slide.append(el('h2', '', s.h), el('p', '', s.p));
        }
        timer = setTimeout(next, 4000);
      };
      const next = () => { i < slides.length - 1 ? (i++, show()) : close(); };
      const prev = () => { if (i > 0) { i--; show(); } };
      const close = () => { clearTimeout(timer); box.classList.add('hidden'); };
      $q(root, '#story-next').onclick = next;
      $q(root, '#story-prev').onclick = prev;
      $q(root, '#story-close').onclick = close;
      box.classList.remove('hidden');
      show();
    };
    $q(root, '#wrapped-share').onclick = async () => {
      const text = 'Mi spotiSong Wrapped ✨ ' + totalMinutes +
        ' minutos, ' + data.plays + ' canciones' +
        (podcastMinutes ? ', ' + podcastMinutes + ' minutos de podcasts' : '') +
        (radioMinutes ? ', ' + radioMinutes + ' minutos de radio' : '') +
        (data.topArtists[0] ? ', artista top: ' + data.topArtists[0].name : '') +
        (topShow ? ', podcast destacado: ' + topShow.title : '') +
        (topStation ? ', emisora destacada: ' + topStation.name : '') +
        (data.archetype ? '. Soy ' + data.archetype.emoji + ' ' + data.archetype.name : '');
      try {
        if (navigator.share) await navigator.share({ title: 'Mi Wrapped', text });
        else { await navigator.clipboard.writeText(text); toast('Wrapped copiado'); }
      } catch {}
    };
  }
,

  async radios(root) {
    const input = $q(root, '#radio-q');
    const list = $q(root, '#radio-list');
    const status = $q(root, '#radio-status');
    const empty = $q(root, '#radio-empty');
    const more = $q(root, '#radio-more');
    const countrySelect = $q(root, '#radio-country');
    const genresBox = $q(root, '#radio-genres');
    const PAGE = 30;
    const GENRES = [
      ['', 'Todos'], ['pop', 'Pop'], ['rock', 'Rock'],
      ['dance', 'Dance'], ['electronic', 'Electrónica'],
      ['latin', 'Latino'], ['reggaeton', 'Reguetón'],
      ['jazz', 'Jazz'], ['classical', 'Clásica'],
      ['news', 'Noticias'], ['sports', 'Deporte'],
      ['chillout', 'Chill'], ['oldies', 'Oldies']
    ];
    let country = 'ES', genre = '';
    // La biblioteca puede pedir abrir directamente en favoritas.
    let mode = 'popular';
    try {
      const preset = sessionStorage.getItem('ss_radio_mode');
      if (preset) {
        sessionStorage.removeItem('ss_radio_mode');
        if (['popular', 'favs', 'recent'].includes(preset)) mode = preset;
      }
    } catch {}
    let offset = 0, seq = 0, timer = null, loading = false;
    const seen = new Set();
    const hlsOk = !!document.createElement('audio')
      .canPlayType('application/vnd.apple.mpegurl');
    const regionNames = (() => {
      try { return new Intl.DisplayNames(['es'], { type: 'region' }); }
      catch { return null; }
    })();
    const countryName = s => {
      try { return regionNames?.of(s.countrycode) || s.country || ''; }
      catch { return s.country || ''; }
    };

    // Favoritas y recientes: solo en este dispositivo y por cuenta,
    // sin tocar biblioteca ni historial de canciones.
    const storeKey = kind => 'ss_radio_' + kind + '_' +
      (State.user?.id || 'anon');
    const readStore = kind => {
      try { return JSON.parse(localStorage.getItem(storeKey(kind)) || '[]'); }
      catch { return []; }
    };
    const writeStore = (kind, items) => {
      try { localStorage.setItem(storeKey(kind), JSON.stringify(items.slice(0, 60))); }
      catch {}
    };
    const isFav = id => readStore('favs').some(s => s.id === id);

    const paintModes = () => {
      root.querySelectorAll('[data-mode]').forEach(chip => {
        const on = chip.dataset.mode === mode;
        chip.classList.toggle('on', on);
        chip.setAttribute('aria-selected', String(on));
      });
      root.querySelectorAll('[data-country]').forEach(chip => {
        const on = mode === 'popular' && chip.dataset.country === country &&
          !countrySelect.value;
        chip.classList.toggle('on', on);
        chip.setAttribute('aria-selected', String(on));
      });
      genresBox.querySelectorAll('[data-genre]').forEach(chip => {
        chip.classList.toggle('on', chip.dataset.genre === genre);
      });
    };

    const stationCard = s => {
      const card = el('article', 'radio-card');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      const playing = Player.live?.id === s.id && !Player.audio.paused;
      const pausedHere = Player.live?.id === s.id && Player.audio.paused;
      card.classList.toggle('on', playing || pausedHere);
      card.setAttribute('aria-label',
        (playing ? 'Pausar ' : 'Escuchar ') + s.name + ' en vivo');
      const logoWrap = el('div', 'radio-logo');
      const img = el('img');
      img.loading = 'lazy'; img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.src = s.logo || '/image/ilogo.png';
      img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
      const badge = el('span', 'live-badge radio-live-badge',
        playing ? 'SONANDO' : 'EN VIVO');
      logoWrap.append(img, badge);
      const meta = el('div', 'radio-meta');
      meta.append(el('b', 'radio-name', s.name));
      const place = [s.state, countryName(s)].filter(Boolean).join(' · ');
      if (place) meta.append(el('span', 'muted radio-place', place));
      const detail = [
        s.tags?.slice(0, 2).join(' · '),
        s.codec ? s.codec + (s.bitrate ? ' ' + s.bitrate + ' kbps' : '') : ''
      ].filter(Boolean).join(' — ');
      if (detail) meta.append(el('span', 'muted radio-detail', detail));
      const fav = el('button', 'radio-fav' + (isFav(s.id) ? ' liked' : ''),
        isFav(s.id) ? '♥' : '♡');
      fav.type = 'button';
      fav.setAttribute('aria-label',
        (isFav(s.id) ? 'Quitar de favoritas: ' : 'Guardar en favoritas: ') + s.name);
      fav.onclick = e => {
        e.stopPropagation();
        const favs = readStore('favs');
        const exists = favs.some(x => x.id === s.id);
        writeStore('favs', exists
          ? favs.filter(x => x.id !== s.id) : [s, ...favs]);
        toast(exists ? 'Quitada de favoritas' : 'Guardada en favoritas');
        if (mode === 'favs') load(true);
        else paintCards();
      };
      const playIcon = el('span', 'radio-play', playing ? '❚❚' : '▶');
      playIcon.setAttribute('aria-hidden', 'true');
      card.append(logoWrap, meta, fav, playIcon);
      const activate = () => playStation(s);
      card.onclick = activate;
      card.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); activate();
        }
      };
      card.dataset.stationId = s.id;
      return card;
    };

    let currentStations = [];
    const paintCards = () => {
      list.replaceChildren(...currentStations.map(stationCard));
    };

    async function playStation(s) {
      if (Player.live?.id === s.id) { Player.toggle(); return; }
      status.textContent = 'Conectando con ' + s.name + '…';
      try {
        const found = await api('/radio/click/' + encodeURIComponent(s.id),
          { method: 'POST', body: {} });
        // Con el ecualizador activo el audio debe venir del mismo
        // origen o Web Audio lo silencia por CORS: va por el proxy.
        const url = (found.proxy || Player.eqActive)
          ? '/api/radio/stream/' + encodeURIComponent(s.id) +
            '?token=' + encodeURIComponent(State.token || '')
          : found.url;
        if (!url) throw new Error('sin stream');
        Player.playRadio({ ...s, country: countryName(s) }, url);
        const recent = readStore('recent').filter(x => x.id !== s.id);
        writeStore('recent', [s, ...recent]);
        status.textContent = 'Escuchando ' + s.name + ' en directo';
        toast('📻 ' + s.name + ' en vivo');
      } catch {
        status.textContent = '';
        toast('No se pudo cargar ' + s.name + '. Prueba otra emisora.');
      }
      paintCards();
    }

    const showEmpty = text => {
      empty.textContent = text;
      empty.classList.toggle('hidden', !text);
    };

    async function load(reset) {
      const my = ++seq;
      if (reset) { offset = 0; seen.clear(); currentStations = []; }
      paintModes();
      if (mode !== 'popular') {
        const q = input.value.trim().toLowerCase();
        currentStations = readStore(mode === 'favs' ? 'favs' : 'recent')
          .filter(s => !s.hls || hlsOk)
          .filter(s => !q || s.name.toLowerCase().includes(q));
        status.textContent = mode === 'favs'
          ? 'Tus emisoras favoritas' : 'Emisoras escuchadas hace poco';
        showEmpty(currentStations.length ? '' : mode === 'favs'
          ? 'Aún no tienes favoritas: toca el corazón de una emisora.'
          : 'Aún no has escuchado ninguna radio.');
        more.classList.add('hidden');
        paintCards();
        return;
      }
      loading = true;
      more.disabled = true;
      if (reset) {
        list.replaceChildren(...Array.from({ length: 6 },
          () => el('div', 'skeleton radio-skeleton')));
        showEmpty('');
      }
      status.textContent = 'Cargando emisoras…';
      const params = new URLSearchParams({
        country, q: input.value.trim(), tag: genre,
        limit: String(PAGE), offset: String(offset)
      });
      try {
        const data = await api('/radio/stations?' + params);
        if (my !== seq || !root.isConnected) return;
        const fresh = (data.stations || [])
          .filter(s => (!s.hls || hlsOk) && !seen.has(s.id));
        fresh.forEach(s => seen.add(s.id));
        currentStations = reset ? fresh : [...currentStations, ...fresh];
        offset += PAGE;
        const where = country
          ? countryName({ countrycode: country, country })
          : 'todo el mundo';
        status.textContent = input.value.trim()
          ? 'Resultados para «' + input.value.trim() + '» en ' + where
          : 'Las más sonadas en ' + where +
            (genre ? ' · ' + (GENRES.find(g => g[0] === genre)?.[1] || genre) : '');
        showEmpty(currentStations.length ? ''
          : 'No se encontraron emisoras con esos filtros.');
        more.classList.toggle('hidden', !data.hasMore);
        paintCards();
      } catch (e) {
        if (my !== seq || !root.isConnected) return;
        status.textContent = '';
        showEmpty('No se pudieron cargar las emisoras. ' +
          'Revisa la conexión y vuelve a intentarlo.');
        more.classList.add('hidden');
        if (reset) { currentStations = []; paintCards(); }
      } finally {
        if (my === seq) { loading = false; more.disabled = false; }
      }
    }

    genresBox.replaceChildren(...GENRES.map(([value, label]) => {
      const chip = el('button', 'chip', label);
      chip.type = 'button';
      chip.dataset.genre = value;
      chip.onclick = () => { genre = value; mode = 'popular'; load(true); };
      return chip;
    }));
    root.querySelectorAll('[data-country]').forEach(chip => {
      chip.onclick = () => {
        country = chip.dataset.country;
        countrySelect.value = '';
        mode = 'popular';
        load(true);
      };
    });
    root.querySelectorAll('[data-mode]').forEach(chip => {
      chip.onclick = () => { mode = chip.dataset.mode; load(true); };
    });
    countrySelect.onchange = () => {
      if (!countrySelect.value) return;
      country = countrySelect.value;
      mode = 'popular';
      load(true);
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => load(true), 350);
    });
    more.onclick = () => { if (!loading) load(false); };

    // Selector con todos los países del directorio
    api('/radio/countries').then(countries => {
      if (!root.isConnected) return;
      countries.forEach(c => {
        if (['ES', 'CO'].includes(c.code)) return;
        const option = document.createElement('option');
        option.value = c.code;
        option.textContent = (countryName({ countrycode: c.code, country: c.name }) || c.name) +
          ' (' + c.count + ')';
        countrySelect.append(option);
      });
    }).catch(() => {});

    const unsubscribe = Player.onChange(() => {
      if (root.isConnected) paintCards();
    });
    load(true);
    return () => { clearTimeout(timer); seq++; unsubscribe(); };
  },

  async jamendo(root) {
    const input = $q(root, '#jamendo-q');
    const status = $q(root, '#jamendo-status');
    const empty = $q(root, '#jamendo-empty');
    const unavailable = $q(root, '#jamendo-unavailable');
    const shelvesBox = $q(root, '#jamendo-shelves');
    const resultsBox = $q(root, '#jamendo-results');
    let seq = 0, timer = null;

    const showEmpty = text => {
      empty.textContent = text;
      empty.classList.toggle('hidden', !text);
    };

    async function loadHome() {
      const my = ++seq;
      status.textContent = 'Cargando música…';
      shelvesBox.replaceChildren(skeletonShelf(), skeletonShelf());
      resultsBox.replaceChildren();
      showEmpty('');
      try {
        const data = await api('/jamendo/home');
        if (my !== seq || !root.isConnected) return;
        if (!data.configured) {
          status.textContent = '';
          shelvesBox.replaceChildren();
          unavailable.classList.remove('hidden');
          return;
        }
        unavailable.classList.add('hidden');
        status.textContent = 'Canciones completas, siempre disponibles';
        shelvesBox.replaceChildren(...(data.shelves || [])
          .map(s => shelf(s.title, s.tracks, s.subtitle)).filter(Boolean));
        showEmpty(shelvesBox.children.length ? ''
          : 'No hay canciones disponibles ahora mismo.');
      } catch {
        if (my !== seq || !root.isConnected) return;
        status.textContent = '';
        shelvesBox.replaceChildren();
        showEmpty('No se pudo cargar la música. Revisa la conexión ' +
          'y vuelve a intentarlo.');
      }
    }

    async function search(q) {
      const my = ++seq;
      status.textContent = 'Buscando «' + q + '»…';
      showEmpty('');
      try {
        const data = await api('/jamendo/search?q=' +
          encodeURIComponent(q) + '&limit=30');
        if (my !== seq || !root.isConnected) return;
        if (!data.configured) {
          status.textContent = '';
          unavailable.classList.remove('hidden');
          return;
        }
        unavailable.classList.add('hidden');
        shelvesBox.replaceChildren();
        status.textContent = 'Resultados para «' + q + '»';
        resultsBox.replaceChildren(trackList(data.tracks || []));
        showEmpty(data.tracks?.length ? ''
          : 'Sin resultados para «' + q + '».');
      } catch {
        if (my !== seq || !root.isConnected) return;
        status.textContent = '';
        showEmpty('No se pudo buscar. Revisa la conexión y vuelve a intentarlo.');
      }
    }

    root.querySelectorAll('.music-genre').forEach(chip => {
      chip.onclick = () => {
        root.querySelectorAll('.music-genre')
          .forEach(c => c.classList.toggle('on', c === chip));
        input.value = chip.dataset.q;
        search(chip.dataset.q);
      };
    });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      root.querySelectorAll('.music-genre')
        .forEach(c => c.classList.remove('on'));
      const q = input.value.trim();
      timer = setTimeout(() => q ? search(q) : loadHome(), 350);
    });
    loadHome();
    return () => { clearTimeout(timer); seq++; };
  },

  async podcasts(root) {
    const browse = $q(root, '#podcast-browse');
    const input = $q(root, '#podcast-q');
    const list = $q(root, '#podcast-list');
    const status = $q(root, '#podcast-status');
    const empty = $q(root, '#podcast-empty');
    const detail = $q(root, '#podcast-detail');
    const filters = $q(root, '#podcast-filters');
    const countrySel = $q(root, '#podcast-country');
    const genreBox = $q(root, '#podcast-genres');
    const COUNTRY_NAMES = { ES: 'España', CO: 'Colombia', MX: 'México',
      AR: 'Argentina', CL: 'Chile', PE: 'Perú', VE: 'Venezuela',
      EC: 'Ecuador', GT: 'Guatemala', US: 'Estados Unidos',
      GB: 'Reino Unido', BR: 'Brasil', PT: 'Portugal', FR: 'Francia',
      DE: 'Alemania', IT: 'Italia', CA: 'Canadá', AU: 'Australia' };
    const GENRES = [[0, 'Todo'], [1303, 'Comedia'], [1489, 'Noticias'],
      [1545, 'Deportes'], [1487, 'Historia'], [1488, 'Crímenes reales'],
      [1321, 'Negocios'], [1318, 'Tecnología'], [1512, 'Salud'],
      [1310, 'Música'], [1324, 'Sociedad y cultura'],
      [1304, 'Educación'], [1533, 'Ciencia'], [1301, 'Arte'],
      [1483, 'Ficción'], [1305, 'Familia'], [1309, 'Cine y TV'],
      [1314, 'Religión']];
    // Pestaña, país y categoría se recuerdan por cuenta: al actualizar
    // estando en Siguiendo, sigues en Siguiendo.
    const uiKey = 'ss_podcast_ui_' + (State.user?.id || 'anon');
    let savedUi = {};
    try { savedUi = JSON.parse(localStorage.getItem(uiKey) || '{}'); }
    catch { savedUi = {}; }
    let country = COUNTRY_NAMES[savedUi.country] ? savedUi.country : 'ES';
    let genre = GENRES.some(([id]) => id === Number(savedUi.genre))
      ? Number(savedUi.genre) : 0;
    let mode = ['top', 'favs', 'recent'].includes(savedUi.mode)
      ? savedUi.mode : 'top';
    const saveUi = () => {
      try {
        localStorage.setItem(uiKey,
          JSON.stringify({ mode, country, genre }));
      } catch {}
    };
    let seq = 0, timer = null;
    let currentShows = [];
    let openShowData = null; // { show, episodes } solo en detalle

    const readStore = kind => PodcastStore.read(kind, State.user?.id);
    const writeStore = (kind, items) => {
      try { return PodcastStore.write(kind, State.user?.id, items); }
      catch { return readStore(kind); }
    };
    const isFollowed = id => readStore('favs')
      .some(s => s.id === String(id ?? ''));
    const savedPos = episodeId => {
      try {
        return Number(localStorage.getItem('ss_podcast_pos_' +
          (State.user?.id || 'anon') + '_' + episodeId) || 0) || 0;
      } catch { return 0; }
    };

    const paintModes = () => {
      root.querySelectorAll('[data-pmode]').forEach(chip => {
        const on = chip.dataset.pmode === mode;
        chip.classList.toggle('on', on);
        chip.setAttribute('aria-selected', String(on));
      });
      countrySel.value = country;
      genreBox.querySelectorAll('[data-pgenre]').forEach(chip => {
        const on = Number(chip.dataset.pgenre) === genre;
        chip.classList.toggle('on', on);
        chip.setAttribute('aria-selected', String(on));
      });
      // País y categoría solo filtran el catálogo; en tu lista manda
      // el buscador, sin filtros que escondan programas seguidos.
      filters.classList.toggle('hidden', mode !== 'top');
    };
    genreBox.replaceChildren(...GENRES.map(([id, label]) => {
      const chip = el('button', 'chip', label);
      chip.type = 'button';
      chip.dataset.pgenre = String(id);
      chip.setAttribute('role', 'tab');
      chip.onclick = () => { genre = id; saveUi(); load(); };
      return chip;
    }));
    const showEmpty = text => {
      empty.textContent = text;
      empty.classList.toggle('hidden', !text);
    };

    const showCard = show => {
      const card = el('article', 'radio-card podcast-card');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', 'Ver episodios de ' + show.title);
      const coverWrap = el('div', 'radio-logo');
      const img = el('img');
      img.loading = 'lazy'; img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.src = show.cover || '/image/ilogo.png';
      img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
      coverWrap.append(img);
      const meta = el('div', 'radio-meta');
      meta.append(el('b', 'radio-name', show.title));
      if (show.author) meta.append(el('span', 'muted radio-place', show.author));
      const detailLine = [show.genre,
        show.episodes ? show.episodes + ' episodios' : '']
        .filter(Boolean).join(' · ');
      if (detailLine) {
        meta.append(el('span', 'muted radio-detail', detailLine));
      }
      const followed = isFollowed(show.id);
      const fav = el('button',
        'radio-fav' + (followed ? ' liked' : ''),
        followed ? '♥' : '♡');
      fav.type = 'button';
      fav.dataset.followId = String(show.id);
      fav.setAttribute('aria-label', (followed
        ? 'Dejar de seguir: ' : 'Seguir: ') + show.title);
      fav.onclick = e => {
        e.stopPropagation();
        toggleFollow(show);
      };
      const arrow = el('span', 'persona-card-arrow', '›');
      arrow.setAttribute('aria-hidden', 'true');
      card.append(coverWrap, meta, fav, arrow);
      const activate = () => openShow(show);
      card.onclick = activate;
      card.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); activate();
        }
      };
      return card;
    };
    const paintCards = () => {
      if (mode !== 'favs') {
        list.replaceChildren(...currentShows.map(showCard));
        return;
      }
      // Siguiendo: solo tarjetas de programas, agrupadas por categoría
      // y en orden alfabético. Los capítulos viven en el detalle.
      const groups = new Map();
      for (const show of currentShows) {
        const key = show.genre || 'Otros';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(show);
      }
      const nodes = [];
      for (const key of [...groups.keys()].sort((a, b) =>
          a.localeCompare(b, 'es'))) {
        nodes.push(el('h3', 'podcast-group', key));
        nodes.push(...groups.get(key)
          .sort((a, b) => a.title.localeCompare(b.title, 'es'))
          .map(showCard));
      }
      list.replaceChildren(...nodes);
    };

    // Seguir/dejar de seguir SIN repintar ni reordenar la lista: el
    // botón bajo el dedo sigue siendo el mismo programa, así un toque
    // fantasma no puede caer sobre el corazón de otro y quitarlo.
    // Solo se actualizan los corazones de ese programa, en el sitio.
    const lastToggleById = new Map();
    function toggleFollow(show) {
      const id = String(show?.id ?? '');
      const now = Date.now();
      if (now - (lastToggleById.get(id) || 0) < 800) return;
      lastToggleById.set(id, now);
      let result = null;
      try { result = PodcastStore.toggle(State.user?.id, show); }
      catch { /* almacenamiento lleno: se avisa abajo */ }
      if (!result) {
        toast('No se pudo guardar. Inténtalo otra vez.');
        return;
      }
      toast(result.followed ? 'Siguiendo ' + show.title
        : 'Dejaste de seguir ' + show.title);
      root.querySelectorAll('[data-follow-id]').forEach(btn => {
        if (btn.dataset.followId !== id) return;
        btn.classList.toggle('liked', result.followed);
        btn.textContent = btn.classList.contains('detail-btn')
          ? (result.followed ? '♥ Siguiendo' : '♡ Seguir')
          : (result.followed ? '♥' : '♡');
        btn.setAttribute('aria-label', (result.followed
          ? 'Dejar de seguir: ' : 'Seguir: ') + show.title);
      });
    }

    const fmtDate = iso => {
      if (!iso) return '';
      try {
        return new Date(iso).toLocaleDateString('es-ES',
          { day: 'numeric', month: 'short', year: 'numeric' });
      } catch { return ''; }
    };
    const fmtLong = s => {
      if (!s) return '';
      const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
      return h ? h + ' h ' + m + ' min' : m + ' min';
    };

    function playEpisode(episode, show) {
      const url = episode.audioUrl || (episode.proxyKey
        ? '/api/podcasts/stream/' + encodeURIComponent(episode.proxyKey) +
          '?token=' + encodeURIComponent(State.token || '')
        : '');
      if (!url) { toast('Este episodio no tiene audio disponible'); return; }
      Player.playPodcast(episode, show, url, openShowData?.episodes);
      const recent = readStore('recent')
        .filter(s => s.id !== String(show.id ?? ''));
      writeStore('recent', [show, ...recent]);
      toast('🎙️ ' + show.title);
      paintDetail();
    }

    function closeDetail() {
      openShowData = null;
      detail.classList.add('hidden');
      detail.replaceChildren();
      browse.classList.remove('hidden');
    }

    function paintDetail() {
      if (!openShowData) return;
      const { show, episodes } = openShowData;
      const back = el('button', 'btn ghost detail-btn podcast-back',
        '← Volver a podcasts');
      back.type = 'button';
      back.onclick = () => { closeDetail(); load(); };
      const head = el('div', 'podcast-head');
      const img = el('img', 'podcast-cover');
      img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.src = show.cover || '/image/ilogo.png';
      img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
      const info = el('div', 'podcast-info');
      info.append(el('h2', '', show.title));
      if (show.author) info.append(el('p', 'muted', show.author));
      if (show.description) {
        info.append(el('p', 'muted podcast-desc', show.description));
      }
      const actions = el('div', 'detail-actions');
      const followed = isFollowed(show.id);
      const follow = el('button', 'btn detail-btn',
        followed ? '♥ Siguiendo' : '♡ Seguir');
      follow.type = 'button';
      follow.dataset.followId = String(show.id);
      follow.onclick = () => toggleFollow(show);
      actions.append(follow);
      info.append(actions);
      head.append(img, info);

      const nodes = [back, head];
      const listBox = el('div', 'podcast-episodes');
      if (!episodes.length) {
        listBox.append(el('p', 'muted radio-empty',
          'Este programa no tiene episodios disponibles ahora mismo.'));
      }
      episodes.forEach(episode => {
        const row = el('article', 'podcast-episode' +
          (Player.podcast?.id === episode.id ? ' on' : ''));
        const playing = Player.podcast?.id === episode.id &&
          !Player.audio.paused;
        const play = el('button', 'radio-play', playing ? '❚❚' : '▶');
        play.type = 'button';
        play.setAttribute('aria-label',
          (playing ? 'Pausar ' : 'Escuchar ') + episode.title);
        play.onclick = () => playEpisode(episode, show);
        const meta = el('div', 'radio-meta');
        meta.append(el('b', 'podcast-episode-title', episode.title));
        const pos = savedPos(episode.id);
        const line = [fmtDate(episode.publishedAt),
          fmtLong(episode.duration),
          pos > 5 && Player.podcast?.id !== episode.id
            ? 'Vas por ' + Player.fmt(pos) : '']
          .filter(Boolean).join(' · ');
        if (line) meta.append(el('span', 'muted radio-detail', line));
        if (episode.description) {
          meta.append(el('span', 'muted podcast-episode-desc',
            episode.description));
        }
        row.append(play, meta);
        listBox.append(row);
      });
      nodes.push(listBox);
      detail.replaceChildren(...nodes);
    }

    async function openShow(show) {
      const my = ++seq;
      openShowData = { show, episodes: [] };
      // El detalle es su propia pantalla: el listado (y Siguiendo)
      // nunca muestra capítulos desplegados.
      browse.classList.add('hidden');
      detail.classList.remove('hidden');
      detail.replaceChildren(
        loadingRow('Cargando episodios de ' + show.title + '…'));
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try {
        const data = await api('/podcasts/show/' +
          encodeURIComponent(show.id) + '?country=' +
          encodeURIComponent(show.country || country));
        if (my !== seq || !root.isConnected || !openShowData) return;
        openShowData = data;
        paintDetail();
      } catch {
        if (my !== seq || !root.isConnected || !openShowData) return;
        const back = el('button', 'btn ghost detail-btn podcast-back',
          '← Volver a podcasts');
        back.type = 'button';
        back.onclick = () => { closeDetail(); load(); };
        detail.replaceChildren(back, el('p', 'muted radio-empty',
          'No se pudieron cargar los episodios de ' + show.title +
          '. Prueba con otro programa.'));
      }
    }

    async function load() {
      const my = ++seq;
      closeDetail();
      paintModes();
      const q = input.value.trim();
      if (mode !== 'top') {
        const saved = readStore(mode === 'favs' ? 'favs' : 'recent');
        const needle = q.toLowerCase();
        currentShows = needle
          ? saved.filter(s => (s.title + ' ' + s.author + ' ' + s.genre)
              .toLowerCase().includes(needle))
          : saved;
        status.textContent = mode === 'favs'
          ? 'Podcasts que sigues' : 'Podcasts escuchados hace poco';
        showEmpty(currentShows.length ? '' : q
          ? 'Ninguno de tu lista coincide con «' + q + '».'
          : mode === 'favs'
            ? 'Aún no sigues ninguno: toca el corazón de un programa.'
            : 'Aún no has escuchado ningún podcast.');
        paintCards();
        return;
      }
      const genreLabel = GENRES.find(([id]) => id === genre)?.[1];
      status.textContent = q
        ? 'Buscando «' + q + '»…'
        : 'Cargando los más escuchados…';
      list.replaceChildren(...Array.from({ length: 6 },
        () => el('div', 'skeleton radio-skeleton')));
      showEmpty('');
      try {
        const genreQs = genre ? '&genre=' + genre : '';
        const data = q
          ? await api('/podcasts/search?q=' + encodeURIComponent(q) +
              '&country=' + country + '&limit=30' + genreQs)
          : await api('/podcasts/top?country=' + country +
              '&limit=30' + genreQs);
        if (my !== seq || !root.isConnected) return;
        currentShows = data.shows || [];
        status.textContent = q
          ? 'Resultados para «' + q + '» en ' + COUNTRY_NAMES[country]
          : (genre ? genreLabel + ' · ' : '') +
            'Los más escuchados en ' + COUNTRY_NAMES[country];
        showEmpty(currentShows.length ? ''
          : 'No se encontraron podcasts con esa búsqueda.');
        paintCards();
      } catch {
        if (my !== seq || !root.isConnected) return;
        currentShows = [];
        status.textContent = '';
        showEmpty('No se pudieron cargar los podcasts. ' +
          'Revisa la conexión y vuelve a intentarlo.');
        paintCards();
      }
    }

    countrySel.onchange = () => {
      country = countrySel.value; saveUi(); load();
    };
    root.querySelectorAll('[data-pmode]').forEach(chip => {
      chip.onclick = () => { mode = chip.dataset.pmode; saveUi(); load(); };
    });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(load, 350);
    });
    const unsubscribe = Player.onChange(() => {
      if (root.isConnected && openShowData) paintDetail();
    });
    load();
    // Desde la biblioteca se puede abrir un programa directamente.
    try {
      const preset = sessionStorage.getItem('ss_podcast_open');
      if (preset) {
        sessionStorage.removeItem('ss_podcast_open');
        const show = JSON.parse(preset);
        if (show?.id) openShow(show);
      }
    } catch {}
    return () => { clearTimeout(timer); seq++; unsubscribe(); };
  },

  async player(root) {
    const seek = $q(root, '#seek');
    const play = $q(root, '#fp-play');
    if (!seek || !play) return;
    if (!State.current && !Player.live && !Player.podcast) {
      location.hash = '#/home'; return;
    }

    const paintQueue = () => {
      const box = $q(root, '#queue');
      const rows = State.queue.map((t, i) => {
        const row = el('div', 'queue-row' + (i === State.index ? ' on' : ''));
        const img = el('img');
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        setCover(img, t.cover, 112);
        img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
        const meta = el('button', 'queue-meta');
        meta.type = 'button';
        meta.append(el('span', 't', (i === State.index ? '▶ ' : '') + t.title),
          el('span', 'a', t.artist));
        meta.onclick = () => Player.jumpTo(i);
        row.append(img, meta, el('span', 'row-duration', fmtDuration(t.duration)));
        const up = el('button', 'queue-btn', '↑');
        up.type = 'button';
        up.disabled = i === 0;
        up.setAttribute('aria-label', 'Subir en la cola');
        up.onclick = () => Player.moveQueue(i, i - 1);
        const down = el('button', 'queue-btn', '↓');
        down.type = 'button';
        down.disabled = i === State.queue.length - 1;
        down.setAttribute('aria-label', 'Bajar en la cola');
        down.onclick = () => Player.moveQueue(i, i + 1);
        const remove = el('button', 'queue-btn', '✕');
        remove.type = 'button';
        remove.disabled = i === State.index;
        remove.setAttribute('aria-label', 'Quitar de la cola');
        remove.onclick = () => Player.removeFromQueue(i);
        row.append(up, down, remove);
        return row;
      });
      box.replaceChildren(...rows);
    };

    let queueSignature = '';
    const paint = () => {
      const a = Player.audio;
      const c = State.current;
      if (!a) return;
      // Directo: sin seek, cola, letras ni modos de canción
      const live = Player.live;
      const episode = Player.podcast;
      root.querySelector('.full')?.classList.toggle('live-full', !!live);
      root.querySelector('.full')?.classList.toggle('podcast-full', !!episode);
      if (episode && !live) {
        const coverEl = $q(root, '#fp-cover');
        const want = episode.cover || Player.podcastShow?.cover ||
          '/image/ilogo.png';
        if (coverEl.dataset.src !== want) {
          coverEl.dataset.src = want; coverEl.src = want;
        }
        coverEl.onerror = () => {
          coverEl.onerror = null; coverEl.src = '/image/ilogo.png';
        };
        $q(root, '#fp-title').textContent = episode.title;
        $q(root, '#fp-artist').textContent = '🎙️ ' +
          (Player.podcastShow?.title || 'Podcast');
        const src = $q(root, '#fp-source');
        if (src) src.replaceChildren();
        const icon = a.paused ? ICON_PLAY : ICON_PAUSE;
        if (play.dataset.icon !== (a.paused ? 'p' : 's')) {
          play.dataset.icon = a.paused ? 'p' : 's';
          play.innerHTML = icon;
        }
        const effDur = isFinite(a.duration) && a.duration > 0
          ? a.duration : (episode.duration || 0);
        if (effDur && !seek.matches(':active')) {
          seek.max = effDur;
          seek.value = Math.min(a.currentTime, effDur);
        }
        $q(root, '#cur').textContent = Player.fmt(a.currentTime);
        $q(root, '#dur').textContent = Player.fmt(effDur);
        root.querySelectorAll('[data-rate]').forEach(chip => {
          chip.classList.toggle('on',
            Number(chip.dataset.rate) === (a.playbackRate || 1));
        });
        return;
      }
      if (live) {
        const coverEl = $q(root, '#fp-cover');
        const want = live.logo || '/image/ilogo.png';
        if (coverEl.dataset.src !== want) {
          coverEl.dataset.src = want; coverEl.src = want;
        }
        coverEl.onerror = () => {
          coverEl.onerror = null; coverEl.src = '/image/ilogo.png';
        };
        $q(root, '#fp-title').textContent = live.name;
        $q(root, '#fp-artist').textContent = '● EN VIVO' +
          (live.country ? ' · ' + live.country : '');
        const icon = a.paused ? ICON_PLAY : ICON_PAUSE;
        if (play.dataset.icon !== (a.paused ? 'p' : 's')) {
          play.dataset.icon = a.paused ? 'p' : 's';
          play.innerHTML = icon;
        }
        return;
      }
      if (!c) return;
      const coverEl = $q(root, '#fp-cover');
      const want = coverUrl(c.cover, 720);
      if (coverEl.dataset.src !== want) { coverEl.dataset.src = want; coverEl.src = want; }
      coverEl.onerror = () => { coverEl.onerror = null; coverEl.src = '/image/ilogo.png'; };
      $q(root, '#fp-title').textContent = c.title;
      $q(root, '#fp-artist').textContent = c.artist;
      const srcBox = $q(root, '#fp-source');
      if (srcBox && srcBox.dataset.trackId !== c.id) {
        srcBox.dataset.trackId = c.id;
        if (c.source === 'jamendo') {
          const link = el('a', 'fp-source-link',
            c.artist + ' vía Jamendo ↗');
          link.href = c.shareUrl || 'https://www.jamendo.com/';
          link.target = '_blank'; link.rel = 'noopener';
          srcBox.replaceChildren(link);
        } else srcBox.replaceChildren();
      }
      const like = $q(root, '#fp-like');
      const liked = State.favs.has(c.id);
      like.textContent = liked ? '♥' : '♡';
      like.classList.toggle('liked', liked);
      const icon = a.paused ? ICON_PLAY : ICON_PAUSE;
      if (play.dataset.icon !== (a.paused ? 'p' : 's')) {
        play.dataset.icon = a.paused ? 'p' : 's';
        play.innerHTML = icon;
      }
      const metaDur = Number(c.duration) || 0;
      const realDur = isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
      const effDur = metaDur > 20 && realDur ? Math.min(metaDur, realDur)
        : metaDur || realDur;
      if (effDur && !seek.matches(':active')) {
        seek.max = effDur;
        seek.value = Math.min(a.currentTime, effDur);
      }
      $q(root, '#cur').textContent = Player.fmt(Math.min(a.currentTime, effDur || a.currentTime));
      $q(root, '#dur').textContent = Player.fmt(effDur);
      Player.paintModes();
      const signature = State.index + '|' + State.queue.map(t => t.id).join(',');
      if (signature !== queueSignature) {
        queueSignature = signature;
        paintQueue();
      }
    };

    seek.oninput = () => {
      const value = Number(seek.value);
      if (isFinite(value)) Player.seek(value);
    };
    play.onclick = Player.toggle;
    $q(root, '#fp-next').onclick = () => Player.next(true);
    $q(root, '#fp-prev').onclick = Player.prev;
    $q(root, '#fp-shuffle').onclick = Player.toggleShuffle;
    $q(root, '#fp-repeat').onclick = Player.cycleRepeat;
    $q(root, '#fp-like').onclick = async () => {
      const t = State.current;
      if (!t || Player.live || Player.podcast) return;
      try {
        const { liked } = await api('/library/favorites/toggle', { method: 'POST', body: t });
        liked ? State.favs.add(t.id) : State.favs.delete(t.id);
        paint();
        toast(liked ? 'Añadida a Me gusta' : 'Eliminada de Me gusta');
      } catch { toast('No se pudo actualizar Me gusta'); }
    };
    $q(root, '#fp-back').onclick = e => {
      e.preventDefault();
      history.length > 1 ? history.back() : location.hash = '#/home';
    };
    // Carátula ampliable (podcast, canción, Jamendo o radio): solo
    // visual, no pausa ni toca los controles de cada modo
    const lightbox = $q(root, '#cover-lightbox');
    const closeLightbox = () => lightbox?.classList.add('hidden');
    const coverBtn = $q(root, '#fp-cover-btn');
    if (coverBtn && lightbox) coverBtn.onclick = () => {
      const coverEl = $q(root, '#fp-cover');
      const big = $q(root, '#fp-cover-big');
      if (!coverEl?.src) return;
      big.src = coverEl.currentSrc || coverEl.src;
      big.onerror = () => { big.onerror = null; big.src = '/image/ilogo.png'; };
      $q(root, '#fp-cover-caption').textContent =
        [$q(root, '#fp-title').textContent,
         $q(root, '#fp-artist').textContent].filter(Boolean).join(' · ');
      lightbox.classList.remove('hidden');
      $q(root, '#cover-lightbox-close')?.focus();
    };
    if (lightbox) {
      lightbox.onclick = e => { if (e.target === lightbox) closeLightbox(); };
      $q(root, '#cover-lightbox-close').onclick = closeLightbox;
    }
    const onCoverKey = e => { if (e.key === 'Escape') closeLightbox(); };
    document.addEventListener('keydown', onCoverKey);

    // Letras sincronizadas: el panel tiene su propio scroll y el
    // auto-seguimiento desplaza solo dentro de él, nunca la vista.
    let lyrics = [], lyricsTrackId = '', lyricsOn = false;
    let lyricsActive = -1, lyricsHoldUntil = 0;
    const lyricsBox = $q(root, '#lyrics-box');
    const lyricsBtn = $q(root, '#fp-lyrics-btn');
    // Si el usuario desliza la letra a mano, el auto-seguimiento
    // se pausa unos segundos para no pelear con su dedo.
    const holdLyrics = () => { lyricsHoldUntil = Date.now() + 6000; };
    ['pointerdown', 'touchstart', 'wheel'].forEach(type =>
      lyricsBox.addEventListener(type, holdLyrics, { passive: true }));
    const paintLyrics = () => {
      if (!lyricsOn || !lyricsBox.isConnected) return;
      if (State.current?.id !== lyricsTrackId) { loadLyrics(); return; }
      if (!lyrics.length) return;
      const now = Player.audio.currentTime;
      let active = -1;
      lyrics.forEach((line, i) => { if (line.time <= now) active = i; });
      if (active === lyricsActive) return;
      lyricsActive = active;
      [...lyricsBox.children].forEach((node, i) =>
        node.classList.toggle('on', i === active));
      const node = lyricsBox.children[active];
      if (!node || Date.now() < lyricsHoldUntil) return;
      // Centrar la línea activa moviendo solo el scroll del panel:
      // scrollIntoView arrastraría también el contenedor mayor.
      const top = node.offsetTop - lyricsBox.clientHeight / 2 +
        node.offsetHeight / 2;
      lyricsBox.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    };
    const loadLyrics = async () => {
      const c = State.current;
      if (!c || lyricsTrackId === c.id) return;
      lyricsTrackId = c.id;
      lyrics = [];
      lyricsActive = -1;
      lyricsHoldUntil = 0;
      lyricsBox.scrollTop = 0;
      lyricsBox.replaceChildren(el('p', 'muted', 'Buscando la letra…'));
      try {
        const data = await api('/music/lyrics?title=' + encodeURIComponent(c.title) +
          '&artist=' + encodeURIComponent(c.artist));
        if (!lyricsBox.isConnected || lyricsTrackId !== c.id) return;
        lyrics = data.synced || [];
        if (lyrics.length) {
          lyricsBox.replaceChildren(...lyrics.map(line =>
            el('p', 'lyric-line', line.text || '♪')));
        } else if (data.plain) {
          lyricsBox.replaceChildren(...data.plain.split('\n').map(line =>
            el('p', 'lyric-line plain', line || ' ')));
        } else {
          lyricsBox.replaceChildren(el('p', 'muted', 'Letra no disponible para esta canción.'));
        }
        lyricsBox.scrollTop = 0;
        paintLyrics();
      } catch {
        if (!lyricsBox.isConnected || lyricsTrackId !== c.id) return;
        lyricsBox.replaceChildren(el('p', 'muted', 'No se pudo cargar la letra.'));
      }
    };
    lyricsBtn.onclick = () => {
      lyricsOn = !lyricsOn;
      lyricsBox.classList.toggle('hidden', !lyricsOn);
      lyricsBtn.setAttribute('aria-pressed', String(lyricsOn));
      if (lyricsOn) {
        lyricsActive = -1;
        lyricsHoldUntil = 0;
        if (lyricsTrackId === State.current?.id && lyrics.length) {
          paintLyrics();
        } else {
          loadLyrics();
        }
      }
    };

    // Ecualizador
    const eqBox = $q(root, '#eq-box');
    const presets = {
      'Plano': [0, 0, 0, 0, 0],
      'Graves': [7, 5, 1, 0, 0],
      'Fiesta': [6, 3, 0, 3, 6],
      'Vocal': [-2, 0, 5, 4, 1],
      'Chill': [3, 2, 0, -1, -3]
    };
    const gains = Player.eqGains();
    const slidersBox = $q(root, '#eq-sliders');
    const paintSliders = values => {
      slidersBox.replaceChildren(...Player.eqBands.map((freq, i) => {
        const wrap = el('label', 'eq-band');
        const input = el('input');
        input.type = 'range'; input.min = -12; input.max = 12; input.step = 1;
        input.value = values[i];
        input.setAttribute('aria-label', 'Banda ' + freq + ' Hz');
        input.oninput = () => {
          const next = [...slidersBox.querySelectorAll('input')].map(x => Number(x.value));
          Player.setEq(next);
        };
        wrap.append(el('span', 'muted', freq >= 1000 ? (freq / 1000) + 'k' : String(freq)), input);
        return wrap;
      }));
    };
    paintSliders(gains);
    $q(root, '#eq-presets').replaceChildren(...Object.entries(presets).map(([name, values]) => {
      const chip = el('button', 'chip', name);
      chip.type = 'button';
      chip.onclick = () => { Player.setEq(values); paintSliders(values); toast('Ecualizador: ' + name); };
      return chip;
    }));
    $q(root, '#fp-skip-back')?.addEventListener('click',
      () => Player.skip(-15));
    $q(root, '#fp-skip-fwd')?.addEventListener('click',
      () => Player.skip(30));
    root.querySelectorAll('[data-rate]').forEach(chip => {
      chip.onclick = () => { Player.setPodcastRate(chip.dataset.rate); paint(); };
    });
    $q(root, '#fp-dj-btn').onclick = () => Player.toggleDj();
    $q(root, '#fp-eq-btn').onclick = () => eqBox.classList.toggle('hidden');

    // Temporizador de sueño
    $q(root, '#fp-sleep-btn').onclick = () => {
      const wrap = el('div', 'picker');
      const close = openModal('🌙 Temporizador de sueño', wrap);
      [5, 10, 15, 30, 45, 60].forEach(min => {
        const btn = el('button', 'picker-item', min + ' minutos');
        btn.type = 'button';
        btn.onclick = () => { Player.sleepTimer(min); close(); };
        wrap.append(btn);
      });
      const off = el('button', 'picker-item', 'Desactivar');
      off.type = 'button';
      off.onclick = () => { Player.sleepTimer(0); close(); };
      wrap.append(off);
    };

    paint();
    const unsubscribe = Player.onChange(() => { paint(); paintLyrics(); });
    return () => {
      unsubscribe();
      document.removeEventListener('keydown', onCoverKey);
    };
  }

};

window.Views = Views;