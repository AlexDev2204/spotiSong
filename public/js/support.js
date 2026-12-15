// Agente virtual de soporte spotiSong: resuelve lo básico al instante y
// escala al equipo (superadmin) solo cuando hace falta.
const Support = (() => {
  let tickets = [];
  let config = { donationUrl: '' };
  let agentLog = [];

  const $ = id => document.getElementById(id);
  const esc = text => {
    const d = document.createElement('div');
    d.textContent = text;
    return d.innerHTML;
  };

  const FAQ = [
    { q: 'Hice una donación y no se me ha activado el Premium 👑',
      a: '¡Gracias por apoyar spotiSong! 💚 La activación es manual: el administrador confirma tu donación y activa tu Premium, normalmente en menos de 24 h. Si ya donaste, pulsa el botón de abajo y te abrimos la solicitud con prioridad.',
      action: 'premium-claim', actionLabel: 'Ya doné, activar mi Premium' },
    { q: '¿Cómo consigo Premium?',
      a: 'Premium se activa donando para mantener el servicio: pulsa “Donar y activar Premium”, haz tu aporte y avísanos desde aquí. Al confirmarlo tendrás tu corona 👑 durante 30 días.',
      action: 'premium-claim', actionLabel: 'Donar y activar Premium' },
    { q: 'Una canción no suena o se corta',
      a: 'Prueba esto: 1) recarga la página, 2) revisa tu conexión, 3) salta a otra canción y vuelve. Algunas fuentes tardan unos segundos en resolver el audio. Si sigue fallando, cuéntanos qué canción es y lo revisamos.',
      action: 'human', actionLabel: 'Sigue sin sonar, hablar con soporte' },
    { q: 'Olvidé mi contraseña',
      a: 'De momento la recuperación por correo no está activa. Escríbenos desde aquí con el correo de tu cuenta y el administrador te generará una contraseña temporal.',
      action: 'human', actionLabel: 'Pedir contraseña temporal' },
    { q: '¿Cómo voto en un concurso? 🏆',
      a: 'Cuando haya un concurso activo verás el banner en el inicio y un aviso en notificaciones. Entra, elige tu artista favorito y pulsa Votar. Puedes cambiar tu voto hasta que cierre.' },
    { q: '¿Cómo comparto una lista?',
      a: 'Abre tu lista y pulsa “Invitar” para añadir a otra persona por su correo de spotiSong. Podrá verla en su biblioteca y añadir canciones contigo.' },
    { q: 'Mi cuenta está desactivada',
      a: 'Si al entrar te dice que tu cuenta está desactivada, el administrador debe reactivarla. Escríbenos indicando tu correo y lo revisamos.',
      action: 'human', actionLabel: 'Hablar con soporte' },
    { q: 'Hablar con una persona',
      a: 'Claro. Escríbenos tu caso en el cuadro de abajo y el equipo te responderá por aquí. Para cuidar el servicio, cada conversación admite hasta 20 mensajes y 3 conversaciones abiertas.',
      action: 'focus', actionLabel: 'Escribir mi caso' }
  ];

  async function load() {
    if (!State.token) return;
    // Chat limpio: sin historial, pero las respuestas nuevas del
    // administrador sí se muestran y notifican en la burbuja.
    try {
      [tickets, config] = await Promise.all([
        api('/admin/support/mine'),
        api('/music/config').catch(() => config)
      ]);
    } catch { tickets = []; }
    paintBadge();
    paint();
  }

  const unreadReplies = () => tickets
    .filter(t => !t.readByUser)
    .flatMap(t => t.messages
      .filter(m => m.from === 'admin')
      .map(m => ({ ticketId: t.id, subject: t.subject, text: m.text })));

  function paintBadge() {
    const unread = unreadReplies().length;
    const badge = $('support-badge');
    if (!badge) return;
    badge.textContent = String(unread);
    badge.classList.toggle('hidden', !unread);
  }

  function paint() {
    const box = $('support-messages');
    if (!box) return;
    const agent = '<article class="support-ticket agent">' +
      '<b>🤖 Asistente spotiSong</b>' +
      '<p class="support-msg admin">Hola 👋 Soy el asistente virtual. Elige una pregunta y te ayudo al instante:</p>' +
      '<div class="faq-list">' + FAQ.map((f, i) => ({ f, i })).filter(({ f }) => !State.user?.premium || f.action !== 'premium-claim').map(({ f, i }) =>
        '<button type="button" class="faq-btn" data-faq="' + i + '">' + esc(f.q) + '</button>'
      ).join('') + '</div>' +
      agentLog.map(entry =>
        '<p class="support-msg user">' + esc(entry.q) + '</p>' +
        '<p class="support-msg admin">' + esc(entry.a) + '</p>' +
        (entry.action
          ? '<button type="button" class="btn notif-action" data-agent-action="' +
            entry.action + '">' + esc(entry.actionLabel) + '</button>'
          : '')).join('') +
      '</article>';
    const replies = unreadReplies();
    const panel = $('support-panel');
    if (replies.length && panel && !panel.classList.contains('hidden')) {
      // Solo la respuesta, limpia: sin preguntas ni caja para responder.
      // Al cerrar y volver a abrir, cargan las preguntas predefinidas.
      box.innerHTML = '<article class="support-ticket replies">' +
        '<b>Respuesta de spotiSong</b>' +
        replies.map(r => '<p class="support-msg admin">' + esc(r.text) + '</p>')
          .join('') + '</article>';
      $('support-form')?.classList.add('hidden');
      $('support-premium')?.classList.add('hidden');
      $('support-counter')?.classList.add('hidden');
      return;
    }
    $('support-form')?.classList.remove('hidden');
    $('support-counter')?.classList.remove('hidden');
    $('support-premium')?.classList.toggle('hidden', !!State.user?.premium);
    box.innerHTML = agent;
    box.querySelectorAll('[data-faq]').forEach(btn => {
      btn.onclick = () => {
        const f = FAQ[Number(btn.dataset.faq)];
        agentLog = [{ q: f.q, a: f.a, action: f.action, actionLabel: f.actionLabel }];
        paint();
      };
    });
    box.querySelectorAll('[data-agent-action]').forEach(btn => {
      btn.onclick = () => handleAction(btn.dataset.agentAction);
    });
    box.scrollTop = box.scrollHeight;
    const input = $('support-input');
    if (input) input.maxLength = 500;
    const counter = $('support-counter');
    if (counter) {
      counter.textContent = 'Máx. 500 caracteres por mensaje';
    }
  }

  async function send(text, type = 'support', subject = '') {
    await api('/admin/support', { method: 'POST', body: { text, type, subject } });
    agentLog = [];
    paint();
  }

  async function handleAction(action) {
    if (action === 'focus' || action === 'human') {
      $('support-input')?.focus();
      if (action === 'human') toast('Cuéntanos tu caso y te responde el equipo');
      return;
    }
    if (action === 'premium-claim') {
      // Solo abre el flujo: la solicitud se crea al confirmar
      // "Ya doné" tras elegir método, no antes de donar.
      $('support-panel')?.classList.add('hidden');
      window.openDonation?.();
    }
  }

  function init() {
    const bubble = $('support-bubble');
    const panel = $('support-panel');
    if (!bubble || !panel) return;
    bubble.onclick = async () => {
      panel.classList.toggle('hidden');
      if (!panel.classList.contains('hidden')) {
        agentLog = []; // abre limpio, con preguntas y respuestas nuevas
        await load();
        // Al verlas quedan leídas y el contador de la burbuja se quita
        const unreadIds = [...new Set(unreadReplies().map(r => r.ticketId))];
        if (unreadIds.length) {
          await Promise.all(unreadIds.map(id =>
            api('/admin/support/' + id + '/read', { method: 'POST' })
              .catch(() => {})));
          tickets.forEach(t => { t.readByUser = true; });
          paintBadge();
        }
      }
    };
    $('support-close').onclick = () => panel.classList.add('hidden');
    $('support-form').onsubmit = async e => {
      e.preventDefault();
      const input = $('support-input');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      try { await send(text); toast('Mensaje enviado al equipo de soporte'); }
      catch (x) { toast(x.message); }
    };
    $('support-premium').onclick = () => handleAction('premium-claim');
    load();
    setInterval(load, 30000);
  }

  return { init, load };
})();
