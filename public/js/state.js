// Estado global: sesión + cola de reproducción + favoritos (la reproducción se guarda para sobrevivir a reinicios)
// Apariencia por usuario: color, tema, logo Premium e idioma
function applyAppearance(user) {
  const cfg = user?.settings || {};
  const root = document.documentElement;
  if (cfg.themeColor) {
    root.style.setProperty('--ac', cfg.themeColor);
    root.style.setProperty('--ac-hover', cfg.themeColor);
  }
  const modes = {
    dark: { '--bg': '#000', '--bg-soft': '#121212', '--panel': '#1a1a1a',
      '--panel-2': '#232323', '--tx': '#fff', '--mute': '#b3b3b3' },
    midnight: { '--bg': '#050914', '--bg-soft': '#0b1226', '--panel': '#111a33',
      '--panel-2': '#182445', '--tx': '#eef2ff', '--mute': '#a5b4d4' },
    warm: { '--bg': '#140d08', '--bg-soft': '#1e150e', '--panel': '#2a1d13',
      '--panel-2': '#38271a', '--tx': '#fff4e6', '--mute': '#d4bda5' },
    light: { '--bg': '#f4f4f4', '--bg-soft': '#ffffff', '--panel': '#ffffff',
      '--panel-2': '#ececec', '--tx': '#121212', '--mute': '#555555' }
  };
  Object.entries(modes[cfg.themeMode] || modes.dark)
    .forEach(([key, value]) => root.style.setProperty(key, value));
  const logo = document.getElementById('brand-logo');
  if (logo) logo.src = cfg.logo || '/image/logo.svg';
  if (cfg.logo) {
    document.querySelector('link[rel="icon"]')?.setAttribute('href', cfg.logo);
  }
  if (window.I18n && cfg.language) I18n.apply(cfg.language);
}

const State = {
  token: localStorage.getItem('ss_token') || sessionStorage.getItem('ss_token'),
  user: JSON.parse(localStorage.getItem('ss_user') || sessionStorage.getItem('ss_user') || 'null'),
  queue: [], index: -1, favs: new Set(),
  setSession(token, user, remember = true) {
    this.token = token; this.user = user;
    localStorage.removeItem('ss_token'); localStorage.removeItem('ss_user');
    sessionStorage.removeItem('ss_token'); sessionStorage.removeItem('ss_user');
    if (token) {
      const store = remember ? localStorage : sessionStorage;
      store.setItem('ss_token', token);
      store.setItem('ss_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('ss_play');
    }
  },
  get current() { return this.queue[this.index] || null; },
  get displayName() { return this.user?.displayName || this.user?.username || ''; },

  // Guarda una ventana de la cola (50 pistas) y la posición
  savePlayback(time) {
    if (!this.current) return;
    const from = Math.max(0, this.index - 5);
    try {
      localStorage.setItem('ss_play', JSON.stringify({ q: this.queue.slice(from, from + 50), i: this.index - from, t: time || 0 }));
    } catch {}
  },
  // Devuelve la posición guardada (segundos) o null si no hay nada
  loadPlayback() {
    try {
      const d = JSON.parse(localStorage.getItem('ss_play') || 'null');
      if (d && Array.isArray(d.q) && d.q[d.i]) { this.queue = d.q; this.index = d.i; return d.t || 0; }
    } catch {}
    return null;
  }
};

async function api(path, opts = {}) {
  const r = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(State.token ? { Authorization: 'Bearer ' + State.token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && State.token) { State.setSession(null); location.hash = '#/auth'; }
  if (!r.ok) throw new Error(data.error || 'Error de red');
  return data;
}

let toastTimer = null;
function toast(message) {
  const box = document.getElementById('toast');
  if (!box) return;
  box.textContent = message;
  box.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add('hidden'), 3200);
}

// Carátulas nítidas sin disparar la caché: pide a cada origen el tamaño justo
// para el hueco donde se pinta (retina incluida), también para portadas
// antiguas guardadas en listas/historial con URLs pequeñas.
function coverUrl(url, size = 320) {
  if (!url) return '/image/ilogo.png';
  try {
    const u = new URL(url);
    if (u.hostname.endsWith('googleusercontent.com')) {
      // YouTube Music: ...=w120-h120-l90-rj -> tamaño pedido, cuadrado
      u.pathname = u.pathname.replace(/=w\d+-h\d+[^/]*$/, `=w${size}-h${size}-l90-rj`);
      return u.href;
    }
    if (u.hostname === 'i.ytimg.com') {
      // Miniatura de vídeo: hqdefault (480x360) en vez de default (120x90)
      return url.replace(/\/(default|mqdefault|hqdefault|sddefault)\.jpg/, '/hqdefault.jpg');
    }
    if (/audius|content\.audius/i.test(u.hostname) || /(150x150|480x480|1000x1000)(?=[./])/.test(u.pathname)) {
      const want = size > 480 ? '1000x1000' : '480x480';
      return url.replace(/(150x150|480x480|1000x1000)(?=[./])/, want);
    }
  } catch {}
  return url;
}
function setCover(img, url, size = 320) {
  img.referrerPolicy = 'no-referrer';
  img.decoding = 'async';
  img.width = size;
  img.height = size;
  img.src = coverUrl(url, size);
  img.onerror = () => { img.onerror = null; img.src = '/image/ilogo.png'; };
}

// Reporta errores del navegador al panel de soporte del administrador
addEventListener('error', e => {
  if (!State.token) return;
  fetch('/api/admin/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + State.token },
    body: JSON.stringify({ message: e.message, path: location.hash })
  }).catch(() => {});
});


// Flujo de donación enrutado: método -> pago -> confirmación ligada
// a la cuenta. Al confirmar se crea la solicitud Premium en soporte.
window.openDonation = async () => {
  const modal = document.getElementById('donation-modal');
  const box = document.getElementById('donation-methods');
  if (!modal || !box) return;
  const config = await api('/music/config').catch(() => ({}));
  const methods = config.donationMethods?.length ? config.donationMethods : [
    { group: '🌍 General', label: 'Tarjeta con Ko-fi', url: 'https://ko-fi.com/spotisong' },
    { group: '🌍 General', label: 'PayPal', url: 'https://paypal.me/spotisong' },
    { group: '🇪🇸 España', label: 'Bizum', phone: '' },
    { group: '🇨🇴 Colombia', label: 'Nequi', phone: '' }
  ];
  document.getElementById('donation-close').onclick =
    () => modal.classList.add('hidden');
  modal.classList.remove('hidden');

  const btn = (label, cls, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = label;
    b.onclick = fn; return b;
  };
  const note = text => {
    const p = document.createElement('p');
    p.className = 'muted donation-thanks'; p.textContent = text; return p;
  };

  // Paso 1: elegir método
  const step1 = () => {
    const nodes = [note('💚 Elige cómo quieres donar. Tu donación quedará ' +
      'ligada a tu cuenta para activar tu Premium 👑')];
    let lastGroup = '';
    methods.forEach(m => {
      if (m.group && m.group !== lastGroup) {
        lastGroup = m.group;
        const head = document.createElement('h3');
        head.className = 'donation-group'; head.textContent = m.group;
        nodes.push(head);
      }
      nodes.push(btn(
        m.phone ? m.label + ' · ' + m.phone
          : m.url ? m.label : m.label + ' · próximamente',
        'btn ghost detail-btn',
        () => (!m.url && !m.phone)
          ? toast(m.label + ' aún no está configurado') : step2(m)));
    });
    box.replaceChildren(...nodes);
  };

  // Paso 2: pagar y confirmar
  const step2 = m => {
    const nodes = [
      note((m.group || '') + ' · ' + m.label),
      note(m.phone
        ? 'Envía tu donación por ' + m.label + ' al número ' + m.phone +
          ' y escribe en el concepto tu correo de spotiSong.'
        : 'Completa tu donación en ' + m.label +
          ' y escribe tu correo de spotiSong si te deja un mensaje.')
    ];
    if (m.phone) {
      nodes.push(btn('Copiar número ' + m.label, 'btn ghost detail-btn',
        async () => {
          try { await navigator.clipboard.writeText(m.phone); } catch {}
          toast('Número copiado: ' + m.phone);
        }));
    } else {
      nodes.push(btn('Abrir ' + m.label, 'btn ghost detail-btn',
        () => window.open(m.url, '_blank', 'noopener')));
    }
    const confirmBtn = btn('Ya doné, activar mi Premium 👑',
      'btn detail-btn', async () => {
        if (confirmBtn.disabled) return;
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Enviando solicitud…';
        try {
          await api('/admin/support', { method: 'POST', body: {
            type: 'premium',
            subject: 'Activar Premium por donación (' + m.label + ')',
            text: 'Hola, acabo de donar por ' + m.label +
              ' para apoyar spotiSong y quiero activar mi Premium. ' +
              'Mi cuenta es ' + (State.user?.email || '')
          } });
          step3();
        } catch (x) {
          confirmBtn.disabled = false;
          confirmBtn.textContent = 'Ya doné, activar mi Premium 👑';
          toast(x.message);
        }
      });
    nodes.push(confirmBtn);
    nodes.push(btn('← Volver', 'btn ghost detail-btn', step1));
    box.replaceChildren(...nodes);
  };

  // Paso 3: confirmación ligada a la cuenta
  const step3 = () => {
    box.replaceChildren(
      note('💚 ¡Muchísimas gracias! Tu solicitud quedó ligada a tu cuenta ' +
        (State.user?.email || '') + '. Revisaremos tu donación y ' +
        'activaremos tu Premium enseguida; te avisaremos en la burbuja ' +
        'de soporte 👑'),
      btn('Entendido', 'btn detail-btn',
        () => modal.classList.add('hidden')));
  };

  step1();
};
