const Player = (() => {
  const $ = id => document.getElementById(id);
  const audio1 = $('audio') || document.body.appendChild(Object.assign(document.createElement('audio'), { id: 'audio' }));
  const audio2 = new Audio();
  for (const a of [audio1, audio2]) { a.preload = 'auto'; a.playsInline = true; a.setAttribute('playsinline', ''); }
  let activeAudio = audio1, nextAudio = audio2;

  const fmt = s => isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '0:00';
  const listeners = new Set();
  const emit = () => listeners.forEach(f => f());

  const PRELOAD_SECONDS = 20;
  const crossfadeSeconds = () =>
    Math.max(0, Math.min(12, Number(State.user?.settings?.crossfadeSeconds ?? 4)));
  // Crossfade en todos los dispositivos: con rampa de volumen donde el
  // navegador lo permite (escritorio/Android) y con solape suave en iOS,
  // donde el volumen no es editable pero sí pueden sonar dos audios.
  const CAN_FADE = (() => { try { const t = new Audio(); t.volume = 0.5; return t.volume === 0.5; } catch { return false; } })();
  const USE_CROSSFADE = true;
  // Duración real de la canción: el stream de YouTube a veces trae minutos
  // de silencio al final; los metadatos de la pista mandan.
  const effectiveDuration = () => {
    if (podcastEpisode) {
      const meta = Number(podcastEpisode.duration) || 0;
      const real = isFinite(activeAudio.duration) && activeAudio.duration > 0
        ? activeAudio.duration : 0;
      return real || meta;
    }
    const meta = Number(State.current?.duration) || 0;
    const real = isFinite(activeAudio.duration) && activeAudio.duration > 0
      ? activeAudio.duration : 0;
    if (meta > 20 && real) return Math.min(meta, real);
    return meta || real;
  };

  let isCrossfading = false, preloadedTrackId = null, isFetchingQueue = false;
  // Radio en vivo: modo directo separado de la cola de canciones.
  // No entra en cola, historial, caché ni descargas; al reproducir
  // una canción se sale del modo y todo vuelve a la normalidad.
  let liveStation = null, liveUrl = '', liveError = false;
  // Podcast: modo episodio separado de la cola de canciones.
  // Sin cola, caché ni descargas; guarda la posición por cuenta y
  // episodio en este dispositivo para reanudar donde ibas.
  let podcastEpisode = null, podcastShow = null, podcastError = false;
  // Continuidad: episodios del programa en el orden del listado que
  // ve el usuario; al terminar uno sigue el siguiente de esa lista.
  let podcastQueue = [];
  const podcastUrl = episode => episode?.audioUrl || (episode?.proxyKey
    ? '/api/podcasts/stream/' + encodeURIComponent(episode.proxyKey) +
      '?token=' + encodeURIComponent(State.token || '')
    : '');
  const podcastPosKey = id => 'ss_podcast_pos_' +
    (State.user?.id || 'anon') + '_' + id;
  // Episodio en curso persistido por cuenta: al actualizar la página
  // el podcast vuelve en pausa en el mini-reproductor, igual que una
  // canción. Antes solo se guardaba la posición y el episodio
  // desaparecía al recargar.
  const podcastNowKey = () => 'ss_podcast_now_' +
    (State.user?.id || 'anon');
  const savePodcastNow = () => {
    try {
      if (!podcastEpisode) {
        localStorage.removeItem(podcastNowKey()); return;
      }
      const slimEp = e => e && ({
        id: e.id, title: e.title, duration: e.duration,
        publishedAt: e.publishedAt, cover: e.cover,
        audioUrl: e.audioUrl, proxyKey: e.proxyKey
      });
      localStorage.setItem(podcastNowKey(), JSON.stringify({
        episode: slimEp(podcastEpisode),
        show: podcastShow && {
          id: podcastShow.id, title: podcastShow.title,
          author: podcastShow.author, cover: podcastShow.cover,
          country: podcastShow.country
        },
        queue: podcastQueue.slice(0, 100).map(slimEp).filter(Boolean)
      }));
    } catch {}
  };
  const savePodcastPos = () => {
    if (!podcastEpisode) return;
    try {
      const t = activeAudio.currentTime || 0;
      const d = podcastEpisode.duration || activeAudio.duration || 0;
      if (d && t > d - 10) localStorage.removeItem(podcastPosKey(podcastEpisode.id));
      else if (t > 5) localStorage.setItem(podcastPosKey(podcastEpisode.id),
        String(Math.floor(t)));
    } catch {}
  };
  // Registro ligero de escucha de radios y podcasts para el Wrapped:
  // por cuenta y en este dispositivo, minutos reales sonando y
  // episodios empezados/terminados. Empieza a contar desde que esta
  // versión se usa; nunca inventa cifras anteriores.
  const listenKey = () => 'ss_listen_' + (State.user?.id || 'anon');
  const readListen = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(listenKey()) || '{}');
      return { radio: raw.radio || {}, podcast: raw.podcast || {} };
    } catch { return { radio: {}, podcast: {} }; }
  };
  const writeListen = data => {
    try { localStorage.setItem(listenKey(), JSON.stringify(data)); }
    catch {}
  };
  const listenRadioEntry = () => {
    if (!liveStation?.id) return null;
    const data = readListen();
    const id = String(liveStation.id);
    data.radio[id] = data.radio[id] || {
      name: String(liveStation.name || 'Emisora').slice(0, 80),
      country: String(liveStation.country || '').slice(0, 40),
      countrycode: String(liveStation.countrycode || '').slice(0, 2),
      logo: String(liveStation.logo || ''),
      seconds: 0, plays: 0, lastAt: 0
    };
    return { data, entry: data.radio[id] };
  };
  const listenPodcastEntry = () => {
    const showId = String(podcastShow?.id ?? '').trim();
    if (!showId || showId === 'undefined' || showId === 'null') return null;
    const data = readListen();
    data.podcast[showId] = data.podcast[showId] || {
      title: String(podcastShow.title || 'Podcast').slice(0, 120),
      author: String(podcastShow.author || '').slice(0, 80),
      cover: String(podcastShow.cover || ''),
      seconds: 0, started: {}, completed: {}, lastAt: 0
    };
    return { data, entry: data.podcast[showId] };
  };
  let listenTickAt = Date.now();
  setInterval(() => {
    const now = Date.now();
    const delta = Math.min(15, Math.max(0, (now - listenTickAt) / 1000));
    listenTickAt = now;
    if (activeAudio.paused || delta <= 0) return;
    const found = liveStation ? listenRadioEntry()
      : podcastEpisode ? listenPodcastEntry() : null;
    if (!found) return;
    found.entry.seconds = Math.round((found.entry.seconds || 0) + delta);
    found.entry.lastAt = now;
    writeListen(found.data);
  }, 5000);
  const markRadioPlay = () => {
    const found = listenRadioEntry(); if (!found) return;
    found.entry.plays = (found.entry.plays || 0) + 1;
    found.entry.lastAt = Date.now();
    writeListen(found.data);
  };
  const markPodcastStarted = () => {
    const found = listenPodcastEntry(); if (!found || !podcastEpisode) return;
    found.entry.started[String(podcastEpisode.id)] = 1;
    found.entry.lastAt = Date.now();
    writeListen(found.data);
  };
  const markPodcastCompleted = () => {
    const found = listenPodcastEntry(); if (!found || !podcastEpisode) return;
    found.entry.started[String(podcastEpisode.id)] = 1;
    found.entry.completed[String(podcastEpisode.id)] = 1;
    found.entry.lastAt = Date.now();
    writeListen(found.data);
  };
  // Intención del usuario: distingue "pausé a propósito" de "el
  // sistema/navegador suspendió o difirió el play remoto". Solo se
  // reanuda solo (al volver a la página) si el usuario pidió play.
  let wantPlaying = false, resumeTimer = null, resumeAttempts = 0;
  let podcastReloads = 0;
  let crossfadeTimer = null;
  let shuffle = localStorage.getItem('ss_shuffle') === '1';
  let djMode = localStorage.getItem('ss_dj') === '1';
  let repeat = ['off', 'all', 'one'].includes(localStorage.getItem('ss_repeat'))
    ? localStorage.getItem('ss_repeat') : 'off';
  const sequential = () => !shuffle && repeat !== 'one';
  function nextIndex(manual = true) {
    const len = State.queue.length;
    if (!len) return -1;
    if (!manual && repeat === 'one') return State.index;
    if (shuffle && len > 1) {
      let i;
      do { i = Math.floor(Math.random() * len); } while (i === State.index);
      return i;
    }
    if (State.index < len - 1) return State.index + 1;
    return repeat !== 'off' ? 0 : -1;
  }
  function paintModes() {
    for (const id of ['mini-shuffle', 'fp-shuffle']) {
      const b = $(id); if (!b) continue;
      b.classList.toggle('on', shuffle);
      b.setAttribute('aria-pressed', String(shuffle));
    }
    for (const id of ['mini-repeat', 'fp-repeat']) {
      const b = $(id); if (!b) continue;
      b.classList.toggle('on', repeat !== 'off');
      b.dataset.mode = repeat;
      b.setAttribute('aria-label', repeat === 'one' ? 'Repetir esta canción'
        : repeat === 'all' ? 'Repetir la cola' : 'Repetir desactivado');
    }
  }
  let lastSave = 0;
  let lastAdvanceAt = Date.now(), lastTimeSeen = 0;

  // Jamendo suena directo desde su origen (licencia: sin caché ni
  // descarga); el resto resuelve por el servidor como siempre.
  const trackStreamUrl = track =>
    track?.source === 'jamendo' && /^https:\/\//i.test(track.streamUrl || '')
      ? track.streamUrl : streamUrl(track.id);
  const streamUrl = id => '/api/music/stream/' + encodeURIComponent(id) +
    '?token=' + encodeURIComponent(State.token || '') +
    '&q=' + encodeURIComponent(State.user?.settings?.audioQuality || 'normal');
  const objectUrls = new WeakMap();
  const sourceSeq = new WeakMap();
  let listenedTrackId = null, listenedSeconds = 0, lastHeardAt = 0;
  const resetListened = id => {
    listenedTrackId = id || null; listenedSeconds = 0; lastHeardAt = 0;
  };
  async function setAudioSource(audio, track) {
    const seq = (sourceSeq.get(audio) || 0) + 1;
    sourceSeq.set(audio, seq);
    const cached = window.AudioCache && track.source !== 'jamendo'
      ? await AudioCache.getObjectUrl(track).catch(() => null) : null;
    if (sourceSeq.get(audio) !== seq) {
      if (cached) URL.revokeObjectURL(cached);
      return false;
    }
    const previous = objectUrls.get(audio);
    if (cached) objectUrls.set(audio, cached); else objectUrls.delete(audio);
    audio.src = cached || trackStreamUrl(track);
    if (previous && previous !== cached) URL.revokeObjectURL(previous);
    return !!cached;
  }
  const hasNext = () => State.index < State.queue.length - 1;

  // ---- Radio automática ----
  async function ensureNextTrack() {
    if (isFetchingQueue || hasNext() || repeat !== 'off') return;
    if (State.user?.settings?.autoplay === false) return;
    isFetchingQueue = true;
    try {
      const current = State.current;
      const excluded = JSON.parse(
        localStorage.getItem('ss_excluded_' + (State.user?.id || '')) || '[]');
      let cand = [];
      // Primero radio del mismo artista/género: nada de saltar de
      // reguetón a electrónica sin relación.
      if (current?.artist) {
        const radio = await api('/music/radio?artist=' +
          encodeURIComponent(current.artist)).catch(() => null);
        cand = (radio?.tracks || []).filter(t =>
          t.id !== current.id && !excluded.includes(t.id) &&
          !State.queue.some(q => q.id === t.id));
        const sameGenre = current.genre
          ? cand.filter(t => (t.genre || '').toLowerCase()
              .includes(current.genre.toLowerCase()))
          : [];
        if (sameGenre.length) cand = sameGenre;
      }
      if (!cand.length) {
        const feed = await api('/music/feed');
        cand = Array.isArray(feed) ? feed.filter(t =>
          t.id !== current?.id && !excluded.includes(t.id) &&
          (!current?.genre || !t.genre ||
            t.genre.toLowerCase().includes(current.genre.toLowerCase()))) : [];
      }
      if (cand.length) {
        State.queue.push(cand[Math.floor(Math.random() * cand.length)]);
        emit();
      }
    } catch { /* silencioso */ }
    finally { isFetchingQueue = false; }
  }

  // ---- Precarga ----
  function prepareNext() {
    if (!hasNext() || !sequential()) return;
    const n = State.queue[State.index + 1];
    if (!n || preloadedTrackId === n.id) return;
    preloadedTrackId = n.id;
    nextAudio.volume = CAN_FADE ? 0 : 1;
    setAudioSource(nextAudio, n).then(() => {
      if (preloadedTrackId === n.id) nextAudio.load();
    }).catch(() => {});
  }


  const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
  function paintPlayIcon() {
    const btn = $('mini-play');
    if (btn) btn.innerHTML = activeAudio.paused ? ICON_PLAY : ICON_PAUSE;
  }
  function paintLike() {
    const btn = $('mini-like'); const t = State.current;
    if (!btn || !t) return;
    const liked = State.favs.has(t.id);
    btn.textContent = liked ? '♥' : '♡';
    btn.classList.toggle('liked', liked);
    btn.setAttribute('aria-label', liked ? 'Quitar de Me gusta' : 'Añadir a Me gusta');
  }

  // ---- UI mini + Media Session ----
  function renderMini() {
    const img = $('mini-cover');
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
    document.body.classList.toggle('live-mode', !!liveStation);
    document.body.classList.toggle('podcast-mode', !!podcastEpisode);
    if (liveStation) {
      $('mini').classList.remove('hidden');
      $('mini-title').textContent = liveStation.name;
      $('mini-artist').textContent = '● EN VIVO' +
        (liveStation.country ? ' · ' + liveStation.country : '');
      img.src = liveStation.logo || '/image/ilogo.png';
      paintPlayIcon();
      return;
    }
    if (podcastEpisode) {
      $('mini').classList.remove('hidden');
      $('mini-title').textContent = podcastEpisode.title;
      $('mini-artist').textContent = '🎙️ ' +
        (podcastShow?.title || 'Podcast');
      img.src = podcastEpisode.cover || podcastShow?.cover ||
        '/image/ilogo.png';
      paintPlayIcon();
      return;
    }
    const t = State.current; if (!t) return;
    $('mini').classList.remove('hidden');
    $('mini-title').textContent = t.title;
    $('mini-artist').textContent = t.source === 'jamendo'
      ? t.artist + ' · Jamendo' : t.artist;
    setCover(img, t.cover, 112);
    paintPlayIcon(); paintLike();
  }
  function setPlaybackState() {
    if ('mediaSession' in navigator) try { navigator.mediaSession.playbackState = activeAudio.paused ? 'paused' : 'playing'; } catch { }
  }
  function updateMetadata() {
    if (!('mediaSession' in navigator)) return;
    if (liveStation) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: liveStation.name, artist: 'Radio en vivo',
        album: liveStation.country || 'spotiSong',
        artwork: liveStation.logo
          ? [{ src: liveStation.logo }]
          : [{ src: '/image/ilogo.png', sizes: '180x180', type: 'image/png' }]
      });
      bindMediaKeys(); setPlaybackState();
      return;
    }
    if (podcastEpisode) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: podcastEpisode.title,
        artist: podcastShow?.title || 'Podcast', album: 'Podcasts',
        artwork: podcastEpisode.cover
          ? [{ src: podcastEpisode.cover }]
          : [{ src: '/image/ilogo.png', sizes: '180x180', type: 'image/png' }]
      });
      bindMediaKeys(); setPlaybackState();
      return;
    }
    const t = State.current;
    if (!t) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title || 'Sin título', artist: t.artist || 'Desconocido', album: t.album || 'spotiSong',
      artwork: t.cover ? [{ src: coverUrl(t.cover, 512), sizes: '512x512' }] : [{ src: '/image/ilogo.png', sizes: '180x180', type: 'image/png' }]
    });
    bindMediaKeys();
    setPlaybackState();
  }

  // Reanudar de verdad, también desde audífono/pantalla de bloqueo:
  // algunos navegadores rechazan o difieren play() en segundo plano y
  // la conexión de un episodio largo (directa del origen) puede morir
  // durante la pausa. Reintento breve y, en podcast, recarga del
  // episodio en la misma posición si no arranca. Sin tocar la cola.
  function armPodcastWatchdog() {
    if (!podcastEpisode) return;
    const startAt = activeAudio.currentTime;
    setTimeout(() => {
      if (!wantPlaying || !podcastEpisode || podcastReloads >= 2) return;
      const stalled = activeAudio.paused ||
        (activeAudio.currentTime <= startAt + 0.1 &&
         activeAudio.readyState < 3);
      if (!stalled) return;
      podcastReloads++;
      const t = activeAudio.currentTime || startAt;
      const src = activeAudio.src;
      if (!src) return;
      savePodcastPos();
      activeAudio.src = src;
      activeAudio.load();
      if (t > 1) activeAudio.addEventListener('loadedmetadata',
        () => { try { activeAudio.currentTime = t; } catch {} },
        { once: true });
      tryPlay();
      armPodcastWatchdog();
    }, 3000);
  }
  function tryPlay() {
    let p;
    try { p = activeAudio.play(); } catch { p = null; }
    if (p && p.catch) p.catch(() => {
      // Play remoto diferido/rechazado: reintentos cortos mientras el
      // usuario siga queriendo escuchar; si el navegador lo retiene
      // hasta primer plano, visibilitychange lo completa al volver.
      if (!wantPlaying || !activeAudio.paused || resumeAttempts >= 3) return;
      resumeAttempts++;
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => { if (wantPlaying) tryPlay(); },
        400 * resumeAttempts);
    });
  }
  function resumePlayback() {
    wantPlaying = true;
    resumeAttempts = 0; podcastReloads = 0;
    if (podcastEpisode) podcastError = false;
    try { api_._eqCtx?.resume?.(); } catch {}
    if (liveStation) {
      // Reanudar un directo = reconectar al punto actual.
      liveError = false;
      activeAudio.src = liveUrl;
      activeAudio.load();
    }
    tryPlay();
    armPodcastWatchdog();
    setPlaybackState();
  }
  function pausePlayback() {
    wantPlaying = false;
    clearTimeout(resumeTimer);
    activeAudio.pause();
    savePodcastPos();
    setPlaybackState();
  }

  function bindMediaKeys() {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const set = (n, f) => { try { ms.setActionHandler(n, f); } catch {} };
  set('play', () => { if (activeAudio.paused) resumePlayback(); });
  set('pause', () => pausePlayback());
  set('nexttrack', () => { if (!liveStation) api_.next(true); });
  set('previoustrack', () => { if (!liveStation) api_.prev(); });
  set('seekto', d => { if (!liveStation && d && isFinite(d.seekTime)) api_.seek(d.seekTime); });
  if (podcastEpisode) {
    set('seekbackward', d => api_.skip(-(d?.seekOffset || 15)));
    set('seekforward', d => api_.skip(d?.seekOffset || 30));
  } else {
    set('seekbackward', null);   // quita los botones de ±10 s
    set('seekforward', null);
  }
}

  // ---- Carga ----
  function load() {
    const t = State.current; if (!t) return;
    savePodcastPos();
    podcastEpisode = null; podcastShow = null; podcastError = false;
    podcastQueue = []; savePodcastNow();
    activeAudio.playbackRate = 1;
    liveStation = null; liveUrl = ''; liveError = false;
    isCrossfading = false; preloadedTrackId = null;
    lastTimeSeen = 0; lastAdvanceAt = Date.now();
    nextAudio.pause(); nextAudio.removeAttribute('src'); nextAudio.load();
    activeAudio.volume = 1;
    resetListened(t.id);
    wantPlaying = true;
    setAudioSource(activeAudio, t)
      .then(() => activeAudio.play().catch(() => { }))
      .catch(() => { activeAudio.src = trackStreamUrl(t);
        activeAudio.play().catch(() => { }); });
    renderMini(); updateMetadata();
    api('/library/history', { method: 'POST', body: t }).catch(() => { });
    ensureNextTrack().then(prepareNext);
    State.savePlayback(0);
    emit();
  }
  // Tras un reinicio de la página: recupera la pista y la posición, en pausa (el navegador no permite autoplay)
  function restore() {
    // Podcast en curso primero: vuelve en pausa, listo para seguir.
    try {
      const saved = JSON.parse(
        localStorage.getItem(podcastNowKey()) || 'null');
      const url = saved?.episode && podcastUrl(saved.episode);
      if (saved?.episode?.id && url) {
        podcastEpisode = saved.episode;
        podcastShow = saved.show || null;
        podcastQueue = Array.isArray(saved.queue) && saved.queue.length
          ? saved.queue : [saved.episode];
        podcastError = false; wantPlaying = false;
        activeAudio.playbackRate =
          Number(localStorage.getItem('ss_podcast_rate') || 1) || 1;
        activeAudio.src = url; activeAudio.load();
        const startAt = Number(localStorage.getItem(
          podcastPosKey(saved.episode.id)) || 0) || 0;
        if (startAt > 5) {
          activeAudio.addEventListener('loadedmetadata', () => {
            try { activeAudio.currentTime = startAt; } catch {}
          }, { once: true });
        }
        renderMini(); updateMetadata(); emit();
        return true;
      }
    } catch {}
    const t = State.loadPlayback();
    if (t === null || !State.current) return false;
    resetListened(State.current.id);
    setAudioSource(activeAudio, State.current).catch(() => {
      activeAudio.src = trackStreamUrl(State.current);
    });
    activeAudio.addEventListener('loadedmetadata', () => { try { activeAudio.currentTime = t; } catch { } }, { once: true });
    renderMini(); updateMetadata(); emit();
    return true;
  }
  addEventListener('pagehide', () => { savePodcastPos(); if (!liveStation && !podcastEpisode) State.savePlayback(activeAudio.currentTime); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      savePodcastPos();
      if (!liveStation && !podcastEpisode) State.savePlayback(activeAudio.currentTime);
    } else if (wantPlaying && activeAudio.paused) {
      // El usuario pidió play (audífono/bloqueo) y el navegador lo
      // difirió: completarlo al volver. Si pausó a propósito,
      // wantPlaying es false y no suena nada solo.
      resumeAttempts = 0;
      tryPlay();
      armPodcastWatchdog();
    }
  });

  // ---- Crossfade (escritorio y móvil) ----
  async function triggerCrossfade() {
    if (isCrossfading || !hasNext() || !sequential()) return;
    isCrossfading = true;
    State.index++;
    const t = State.current;
    if (preloadedTrackId !== t.id) await setAudioSource(nextAudio, t);
    resetListened(t.id);
    nextAudio.volume = CAN_FADE ? 0 : 1;
    nextAudio.play().then(() => {
      renderMini(); updateMetadata(); emit();
      if (djMode && 'speechSynthesis' in window) {
        const voice = new SpeechSynthesisUtterance(
          'Seguimos en spotiSong con ' + t.title + ' de ' + t.artist);
        voice.lang = 'es-ES'; voice.rate = 1.05;
        speechSynthesis.cancel();
        speechSynthesis.speak(voice);
      }
      api('/library/history', { method: 'POST', body: t }).catch(() => { });
      ensureNextTrack();
      const steps = 20, every = (Math.max(crossfadeSeconds(), 0.5) * 1000) / steps;
      let n = 0;
      const timer = crossfadeTimer = setInterval(() => {
        n++;
        if (CAN_FADE) {
          activeAudio.volume = Math.max(0, 1 - n / steps);
          nextAudio.volume = Math.min(1, n / steps);
        }
        if (n >= steps) {
          clearInterval(timer); crossfadeTimer = null;
          activeAudio.pause(); activeAudio.removeAttribute('src'); activeAudio.load(); activeAudio.volume = 1;
          [activeAudio, nextAudio] = [nextAudio, activeAudio];
          isCrossfading = false; preloadedTrackId = null;
    lastTimeSeen = 0; lastAdvanceAt = Date.now();
          setPlaybackState(); emit();
        }
      }, every);
    }).catch(() => { isCrossfading = false; load(); });
  }

  // ---- Progreso ----
  function handleTimeUpdate() {
    if (podcastEpisode && !liveStation) {
      const d = effectiveDuration();
      const cur = activeAudio.currentTime;
      if (d) {
        const pct = Math.min(100, cur / d * 100);
        $('mini-bar').style.width = pct + '%';
        $('mini-cur').textContent = fmt(cur);
        $('mini-dur').textContent = fmt(d);
        $('mini-progress').setAttribute('aria-valuenow',
          String(Math.round(pct)));
        if ('mediaSession' in navigator) try {
          navigator.mediaSession.setPositionState({ duration: d,
            position: Math.min(cur, d),
            playbackRate: activeAudio.playbackRate || 1 });
        } catch { }
      }
      if (Date.now() - lastSave > 2000) { lastSave = Date.now(); savePodcastPos(); }
      emit();
      return;
    }
    const t = State.current;
    if (liveStation || !t || isCrossfading) return;
    if (listenedTrackId !== t.id) resetListened(t.id);
    if (!activeAudio.paused) {
      const now = performance.now();
      if (lastHeardAt) {
        listenedSeconds += Math.min(1, Math.max(0, (now - lastHeardAt) / 1000));
      }
      lastHeardAt = now;
      if (listenedSeconds >= 30 && window.AudioCache && t.source !== 'jamendo') {
        listenedSeconds = -Infinity; // una sola vez por reproducción
        AudioCache.maybeStore(t, streamUrl(t.id)).catch(() => {});
      }
    } else lastHeardAt = 0;
    const d = effectiveDuration();
    const cur = activeAudio.currentTime;
    if (d) {
      const pct = Math.min(100, cur / d * 100);
      $('mini-bar').style.width = pct + '%';
      $('mini-cur').textContent = fmt(cur);
      $('mini-dur').textContent = fmt(d);
      $('mini-progress').setAttribute('aria-valuenow', String(Math.round(pct)));
      const left = d - cur;
      if (left <= PRELOAD_SECONDS && left > 0) ensureNextTrack().then(prepareNext);
      if (sequential() && crossfadeSeconds() > 0 && left <= crossfadeSeconds() && left > 0 && hasNext()) { triggerCrossfade(); return; }
      if (left <= 0.25) { api_.next(false); return; }
      if ('mediaSession' in navigator) try {
        navigator.mediaSession.setPositionState({ duration: d, position: Math.min(cur, d), playbackRate: activeAudio.playbackRate || 1 });
      } catch { }
    }
    if (Date.now() - lastSave > 2000) { lastSave = Date.now(); State.savePlayback(cur); }
    emit();
  }

  // ---- Vigilante anti-silencio ----
  setInterval(() => {
    const t = State.current;
    if (liveStation || podcastEpisode || !t || activeAudio.paused || isCrossfading) return;
    const cur = activeAudio.currentTime;
    if (cur > lastTimeSeen + 0.2) { lastTimeSeen = cur; lastAdvanceAt = Date.now(); }
    const d = effectiveDuration();
    if (!d) return;
    // La canción ya terminó según sus metadatos: siguiente, sin esperar
    // a que el stream (con su silencio final) dispare 'ended'.
    if (cur >= d - 0.25) { api_.next(false); return; }
    // Atascado cerca del final (buffer/silencio): saltar a la siguiente
    if (d - cur <= 15 && Date.now() - lastAdvanceAt > 6000) {
      lastAdvanceAt = Date.now();
      api_.next(false);
    }
  }, 500);

  // ---- Eventos nativos ----
  for (const el of [audio1, audio2]) {
    el.addEventListener('play', () => { if (el !== activeAudio) return; resumeAttempts = 0; paintPlayIcon(); setPlaybackState(); emit(); });
    el.addEventListener('pause', () => { if (el !== activeAudio || isCrossfading) return; paintPlayIcon(); setPlaybackState(); emit(); });
    el.addEventListener('ended', () => {
      if (el !== activeAudio || liveStation || isCrossfading) return;
      if (podcastEpisode) {
        markPodcastCompleted();
        // Terminado = completado: no reanudar al final. Sigue el
        // siguiente capítulo del listado; si era el último, para.
        try { localStorage.removeItem(podcastPosKey(podcastEpisode.id)); } catch {}
        const i = podcastQueue.findIndex(e => e.id === podcastEpisode.id);
        const nextEp = i >= 0 ? podcastQueue[i + 1] : null;
        const nextUrl = nextEp ? podcastUrl(nextEp) : '';
        if (nextEp && nextUrl) {
          toast('🎙️ Siguiente capítulo: ' + nextEp.title);
          api_.playPodcast(nextEp, podcastShow, nextUrl, podcastQueue);
          return;
        }
        wantPlaying = false;
        podcastEpisode = null; podcastShow = null;
        podcastQueue = []; savePodcastNow();
        if (State.current) { renderMini(); updateMetadata(); }
        else $('mini').classList.add('hidden');
        document.body.classList.remove('podcast-mode');
        paintPlayIcon(); emit(); return;
      }
      api_.next(false);
    });
    el.addEventListener('timeupdate', () => { if (el === activeAudio) handleTimeUpdate(); });
    el.addEventListener('error', () => {
      if (el !== activeAudio) return;
      if (podcastEpisode && activeAudio.src) {
        if (!podcastError) {
          podcastError = true;
          toast('El episodio no respondió. Toca reproducir para reintentar.');
        }
        paintPlayIcon(); emit();
        return;
      }
      if (liveStation && activeAudio.src) {
        if (!liveError) {
          liveError = true;
          toast('La emisora no respondió. Toca reproducir para reintentar u elige otra.');
        }
        paintPlayIcon(); emit();
        return;
      }
      console.error('Audio error', el.error && el.error.code, el.error && el.error.message);
    });
  }

  // ---- API pública ----
  const api_ = {
    play(queue, i) { if (!queue || !queue.length) return; State.queue = queue.slice(); State.index = i; load(); },
    get live() { return liveStation; },
    get eqActive() { return !!api_._eqCtx; },
    get liveError() { return liveError; },
    // Carga una emisora en directo sin tocar cola ni historial.
    playRadio(station, url) {
      if (!station || !url) return;
      savePodcastPos();
      podcastEpisode = null; podcastShow = null; podcastError = false;
      podcastQueue = []; savePodcastNow();
      activeAudio.playbackRate = 1;
      if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
      isCrossfading = false; preloadedTrackId = null;
      nextAudio.pause(); nextAudio.removeAttribute('src'); nextAudio.load();
      liveStation = station; liveUrl = url; liveError = false;
      markRadioPlay();
      resetListened(null);
      activeAudio.volume = Number($('mini-volume')?.value ?? 1);
      activeAudio.src = url;
      activeAudio.load();
      wantPlaying = true;
      activeAudio.play().catch(() => { paintPlayIcon(); emit(); });
      renderMini(); updateMetadata(); emit();
    },
    stopRadio() {
      if (!liveStation) return;
      wantPlaying = false;
      liveStation = null; liveUrl = ''; liveError = false;
      activeAudio.pause(); activeAudio.removeAttribute('src'); activeAudio.load();
      document.body.classList.remove('live-mode');
      if (State.current) { renderMini(); updateMetadata(); }
      else $('mini').classList.add('hidden');
      emit();
    },
    toggle() {
      if (!activeAudio.paused) { pausePlayback(); return; }
      resumePlayback();
    },
    next(manual = true) {
      if (liveStation) return;
      if (podcastEpisode) { if (manual) api_.skip(30); return; }
      const i = nextIndex(manual);
      if (i >= 0) { State.index = i; load(); return; }
      ensureNextTrack().then(() => {
        const j = nextIndex(manual);
        if (j >= 0) { State.index = j; load(); }
      });
    },
    get shuffle() { return shuffle; },
    get dj() { return djMode; },
    toggleDj() {
      djMode = !djMode;
      localStorage.setItem('ss_dj', djMode ? '1' : '0');
      toast(djMode ? '🎙️ Modo DJ activado' : 'Modo DJ desactivado');
      emit();
      return djMode;
    },
    get repeat() { return repeat; },
    toggleShuffle() {
      shuffle = !shuffle;
      localStorage.setItem('ss_shuffle', shuffle ? '1' : '0');
      paintModes(); emit();
      toast(shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado');
      return shuffle;
    },
    cycleRepeat() {
      repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
      localStorage.setItem('ss_repeat', repeat);
      paintModes(); emit();
      toast(repeat === 'all' ? 'Repetir la cola' : repeat === 'one' ? 'Repetir esta canción' : 'Repetir desactivado');
      return repeat;
    },
    jumpTo(i) {
      if (i < 0 || i >= State.queue.length) return;
      // load() sale del modo directo y recupera la canción elegida
      State.index = i; load();
    },
    addToQueue(track) {
      if (!track) return;
      if (!State.current) { api_.play([track], 0); return; }
      State.queue.push(track); emit();
      toast('Añadida a la cola');
    },
    playNext(track) {
      if (!track) return;
      if (!State.current) { api_.play([track], 0); return; }
      State.queue.splice(State.index + 1, 0, track); emit();
      toast('Sonará a continuación');
    },
    removeFromQueue(i) {
      if (i < 0 || i >= State.queue.length || i === State.index) return;
      const removed = State.queue[i];
      // No volver a ponerla en ninguna cola automática
      const key = 'ss_excluded_' + (State.user?.id || '');
      const excluded = JSON.parse(localStorage.getItem(key) || '[]');
      if (removed?.id && !excluded.includes(removed.id)) {
        excluded.push(removed.id);
        localStorage.setItem(key, JSON.stringify(excluded.slice(-200)));
        api('/auth/excluded', { method: 'POST',
          body: { trackId: removed.id } }).catch(() => {});
      }
      State.queue.splice(i, 1);
      if (i < State.index) State.index--;
      emit();
    },
    moveQueue(from, to) {
      const len = State.queue.length;
      if (from < 0 || to < 0 || from >= len || to >= len || from === to) return;
      const current = State.current;
      const [track] = State.queue.splice(from, 1);
      State.queue.splice(to, 0, track);
      State.index = State.queue.indexOf(current);
      emit();
    },
    paintModes,
    // Temporizador de sueño
    sleepTimer(minutes) {
      clearTimeout(api_._sleep);
      if (!minutes) { toast('Temporizador desactivado'); return; }
      api_._sleep = setTimeout(() => {
        wantPlaying = false;
        activeAudio.pause(); savePodcastPos();
        toast('🌙 Buenas noches: reproducción pausada');
      }, minutes * 60 * 1000);
      toast('🌙 La música se pausará en ' + minutes + ' min');
    },
    // Ecualizador de 5 bandas (Web Audio, se activa al primer uso)
    eqBands: [60, 230, 910, 3600, 14000],
    eqGains() {
      try { return JSON.parse(localStorage.getItem('ss_eq') || '[0,0,0,0,0]'); }
      catch { return [0, 0, 0, 0, 0]; }
    },
    setEq(gains) {
      localStorage.setItem('ss_eq', JSON.stringify(gains));
      if (!api_._eqCtx) {
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          const filters = api_.eqBands.map(freq => {
            const f = ctx.createBiquadFilter();
            f.type = 'peaking'; f.frequency.value = freq; f.Q.value = 1;
            return f;
          });
          filters.forEach((f, i) => {
            if (filters[i + 1]) f.connect(filters[i + 1]);
          });
          filters[filters.length - 1].connect(ctx.destination);
          for (const audio of [audio1, audio2]) {
            ctx.createMediaElementSource(audio).connect(filters[0]);
          }
          api_._eqCtx = ctx;
          api_._eqFilters = filters;
        } catch { toast('Ecualizador no disponible en este navegador'); return; }
      }
      api_._eqCtx.resume?.();
      gains.forEach((g, i) => { api_._eqFilters[i].gain.value = g; });
    },
    prev() { if (liveStation) return; if (podcastEpisode) { api_.skip(-15); return; } if (activeAudio.currentTime > 3) activeAudio.currentTime = 0; else if (State.index > 0) { State.index--; load(); } },
    seek(s) {
      if (!liveStation && isFinite(s)) {
        activeAudio.currentTime = Math.max(0, s);
        savePodcastPos();
      }
    },
    skip(seconds) {
      if (!podcastEpisode || !isFinite(seconds)) return;
      const d = effectiveDuration();
      const target = activeAudio.currentTime + seconds;
      activeAudio.currentTime = d
        ? Math.min(d, Math.max(0, target)) : Math.max(0, target);
      savePodcastPos(); emit();
    },
    get podcast() { return podcastEpisode; },
    listenStats: readListen,
    get podcastShow() { return podcastShow; },
    get podcastError() { return podcastError; },
    // Carga un episodio sin tocar cola ni historial de canciones.
    playPodcast(episode, show, url, episodes) {
      if (!episode || !url) return;
      if (podcastEpisode?.id === episode.id) { api_.toggle(); return; }
      savePodcastPos();
      if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
      isCrossfading = false; preloadedTrackId = null;
      nextAudio.pause(); nextAudio.removeAttribute('src'); nextAudio.load();
      liveStation = null; liveUrl = ''; liveError = false;
      podcastEpisode = episode; podcastShow = show || null;
      podcastError = false;
      podcastQueue = Array.isArray(episodes) && episodes.length
        ? episodes.slice() : [episode];
      resetListened(null);
      activeAudio.volume = Number($('mini-volume')?.value ?? 1);
      activeAudio.playbackRate =
        Number(localStorage.getItem('ss_podcast_rate') || 1) || 1;
      let startAt = 0;
      try {
        startAt = Number(localStorage.getItem(
          podcastPosKey(episode.id)) || 0) || 0;
      } catch {}
      activeAudio.src = url;
      activeAudio.load();
      if (startAt > 5) {
        activeAudio.addEventListener('loadedmetadata', () => {
          try { activeAudio.currentTime = startAt; } catch {}
        }, { once: true });
      }
      wantPlaying = true; podcastReloads = 0;
      markPodcastStarted();
      savePodcastNow();
      activeAudio.play().catch(() => { paintPlayIcon(); emit(); });
      armPodcastWatchdog();
      renderMini(); updateMetadata(); emit();
    },
    stopPodcast() {
      if (!podcastEpisode) return;
      wantPlaying = false;
      savePodcastPos();
      podcastEpisode = null; podcastShow = null; podcastError = false;
      podcastQueue = []; savePodcastNow();
      activeAudio.pause(); activeAudio.removeAttribute('src');
      activeAudio.load(); activeAudio.playbackRate = 1;
      document.body.classList.remove('podcast-mode');
      if (State.current) { renderMini(); updateMetadata(); }
      else $('mini').classList.add('hidden');
      emit();
    },
    setPodcastRate(rate) {
      const allowed = [0.75, 1, 1.25, 1.5, 2];
      const value = allowed.includes(Number(rate)) ? Number(rate) : 1;
      activeAudio.playbackRate = value;
      try { localStorage.setItem('ss_podcast_rate', String(value)); } catch {}
      emit();
      return value;
    },
    get audio() { return activeAudio; },
    fmt,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    restore
  };

  $('mini-play')?.addEventListener('click', api_.toggle);
  $('mini-next')?.addEventListener('click', () => api_.next(true));
  $('mini-shuffle')?.addEventListener('click', api_.toggleShuffle);
  $('mini-repeat')?.addEventListener('click', api_.cycleRepeat);
  $('mini-prev')?.addEventListener('click', api_.prev);
  $('mini-open')?.addEventListener('click', () => {
    location.hash = liveStation ? '#/radios' : '#/player';
  });

  $('mini-like')?.addEventListener('click', async () => {
    const t = State.current; if (!t || liveStation || podcastEpisode) return;
    try {
      const { liked } = await api('/library/favorites/toggle', { method: 'POST', body: t });
      liked ? State.favs.add(t.id) : State.favs.delete(t.id);
      paintLike();
      toast(liked ? 'Añadida a Me gusta' : 'Eliminada de Me gusta');
    } catch { toast('No se pudo actualizar Me gusta'); }
  });
  $('mini-volume')?.addEventListener('input', e => {
    const v = Number(e.target.value);
    audio1.volume = v; audio2.volume = v;
  });
  const seekFromEvent = e => {
    if (liveStation) return;
    const bar = $('mini-progress');
    const d = isFinite(activeAudio.duration) && activeAudio.duration > 0
      ? activeAudio.duration
      : (podcastEpisode?.duration || State.current?.duration || 0);
    if (!bar || !d) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    api_.seek(ratio * d);
  };
  $('mini-progress')?.addEventListener('click', seekFromEvent);
  $('mini-open')?.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      location.hash = liveStation ? '#/radios' : '#/player';
    }
  });
  paintPlayIcon(); paintModes();

  bindMediaKeys();
  return api_;
})();