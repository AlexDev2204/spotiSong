'use strict';
/**
 * Salida de red exclusiva para YouTube (yt-dlp + stream de audio).
 * - YT_PROXY_URL manual manda sobre WARP.
 * - WARP local (wireproxy) expone SOCKS5 para yt-dlp y HTTP CONNECT
 *   para descargar el stream firmado desde la misma salida.
 * - Si WARP está activado pero no sano, no se cae a directo en silencio:
 *   eso renovaría el bloqueo 429 de la IP del centro de datos.
 * Nunca se registran credenciales del proxy ni URLs firmadas.
 */
const net = require('net');
const tls = require('tls');
const { Transform } = require('stream');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const truthy = v => ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
const falsy = v => ['0', 'false', 'no', 'off'].includes(String(v).toLowerCase());

function warpEnabled(env = process.env) {
  if (env.YT_WARP_ENABLED !== undefined && env.YT_WARP_ENABLED !== '') {
    if (truthy(env.YT_WARP_ENABLED)) return true;
    if (falsy(env.YT_WARP_ENABLED)) return false;
  }
  // Sensato: activado en Render/producción; en local directo salvo opt-in.
  return Boolean(env.RENDER || env.RENDER_SERVICE_ID ||
    env.NODE_ENV === 'production');
}

function parseProxyUrl(raw) {
  if (!raw) return null;
  let u;
  try { u = new URL(String(raw).trim()); } catch {
    throw new Error('YT_PROXY_URL no es una URL válida');
  }
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(u.protocol) ||
      !u.hostname || (u.pathname && u.pathname !== '/') || u.search || u.hash) {
    throw new Error('YT_PROXY_URL debe ser http://, https:// o socks5://host:puerto');
  }
  if (!u.port) u.port = u.protocol.startsWith('socks') ? '1080' : '8080';
  return u;
}

const port = (value, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : fallback;
};

function manualEgress(env = process.env) {
  const u = parseProxyUrl(env.YT_PROXY_URL);
  if (!u) return null;
  return { mode: 'manual', label: 'proxy manual',
    ytDlpProxy: u.protocol === 'socks5:' ? u.toString().replace(/^socks5:/, 'socks5h:') : u.toString(),
    streamProxy: u.toString() };
}
function warpEgress(env = process.env) {
  const socks = port(env.YT_WARP_SOCKS_PORT, 25344);
  const http = port(env.YT_WARP_HTTP_PORT, 25345);
  return { mode: 'warp', label: 'warp',
    ytDlpProxy: `socks5h://127.0.0.1:${socks}`,
    streamProxy: `http://127.0.0.1:${http}` };
}
const directEgress = () => ({ mode: 'direct', label: 'directo',
  ytDlpProxy: null, streamProxy: null });

// ---------- Cliente HTTP(S) vía proxy CONNECT / SOCKS5 (sin dependencias) --
class ChunkedDecoder extends Transform {
  constructor() { super(); this.buf = Buffer.alloc(0); this.left = null; this.done = false; }
  _transform(chunk, _enc, cb) {
    try {
      this.buf = Buffer.concat([this.buf, chunk]);
      for (;;) {
        if (this.done) { this.buf = Buffer.alloc(0); break; }
        if (this.left === null) {
          const i = this.buf.indexOf('\r\n');
          if (i < 0) break;
          const size = parseInt(this.buf.slice(0, i).toString().split(';')[0], 16);
          if (!Number.isFinite(size)) throw new Error('chunked inválido');
          this.buf = this.buf.slice(i + 2);
          if (size === 0) { this.done = true; this.push(null); break; }
          this.left = size;
        }
        if (!this.buf.length) break;
        const take = Math.min(this.left, this.buf.length);
        this.push(this.buf.slice(0, take));
        this.buf = this.buf.slice(take); this.left -= take;
        if (this.left === 0) {
          if (this.buf.length < 2) break;
          this.buf = this.buf.slice(2); this.left = null;
        }
      }
      cb();
    } catch (e) { cb(e); }
  }
}
class LengthLimiter extends Transform {
  constructor(left) { super(); this.left = left; }
  _transform(chunk, _enc, cb) {
    if (this.left <= 0) return cb();
    const out = chunk.slice(0, this.left); this.left -= out.length;
    if (out.length) this.push(out);
    if (this.left === 0) this.push(null);
    cb();
  }
}

function connectTcp(host, p, signal, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port: p });
    const timer = setTimeout(() => fail(new Error('timeout conectando al proxy')), timeoutMs);
    const onAbort = () => fail(Object.assign(new Error('AbortError'), { name: 'AbortError' }));
    const fail = e => { clearTimeout(timer); socket.destroy(); reject(e); };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.once('error', fail);
    socket.once('connect', () => {
      clearTimeout(timer); socket.removeListener('error', fail);
      signal?.removeEventListener('abort', onAbort);
      resolve(socket);
    });
  });
}
function readUntil(socket, marker, signal, timeoutMs = 15000, max = 65536) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => done(new Error('timeout esperando al proxy')), timeoutMs);
    const onAbort = () => done(Object.assign(new Error('AbortError'), { name: 'AbortError' }));
    const cleanup = () => { clearTimeout(timer); socket.off('data', onData);
      socket.off('error', done); socket.off('end', onEnd);
      signal?.removeEventListener('abort', onAbort); };
    const done = (err, value) => { cleanup(); err ? reject(err) : resolve(value); };
    const onEnd = () => done(new Error('el proxy cerró la conexión'));
    const onData = chunk => {
      buf = Buffer.concat([buf, chunk]);
      const i = buf.indexOf(marker);
      if (i >= 0) {
        const head = buf.slice(0, i); const rest = buf.slice(i + marker.length);
        done(null, head);
        if (rest.length) { socket.pause(); socket.unshift(rest); }
      } else if (buf.length > max) done(new Error('respuesta del proxy demasiado grande'));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.on('data', onData); socket.once('error', done); socket.once('end', onEnd);
  });
}
const authHeader = u => u.username
  ? 'Proxy-Authorization: Basic ' + Buffer.from(
      decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password || '')).toString('base64') + '\r\n'
  : '';

async function socksConnect(proxy, target, signal) {
  const socket = await connectTcp(proxy.hostname, Number(proxy.port), signal);
  try {
    const user = decodeURIComponent(proxy.username || '');
    const pass = decodeURIComponent(proxy.password || '');
    socket.write(Buffer.from([5, user ? 2 : 1, 0, ...(user ? [2] : [])]));
    const hello = await readExact(socket, 2, signal);
    if (hello[0] !== 5 || hello[1] === 0xff) throw new Error('SOCKS5 rechazó la autenticación');
    if (hello[1] === 2) {
      const ub = Buffer.from(user), pb = Buffer.from(pass);
      socket.write(Buffer.concat([Buffer.from([1, ub.length]), ub,
        Buffer.from([pb.length]), pb]));
      const auth = await readExact(socket, 2, signal);
      if (auth[1] !== 0) throw new Error('SOCKS5: credenciales rechazadas');
    }
    const host = Buffer.from(target.hostname);
    const p = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), host,
      Buffer.from([p >> 8, p & 255])]));
    const head = await readExact(socket, 4, signal);
    if (head[1] !== 0) throw new Error('SOCKS5 no pudo conectar (código ' + head[1] + ')');
    const addrLen = head[3] === 1 ? 4 : head[3] === 4 ? 16 : null;
    if (addrLen) await readExact(socket, addrLen + 2, signal);
    else if (head[3] === 3) {
      const len = (await readExact(socket, 1, signal))[0];
      await readExact(socket, len + 2, signal);
    } else throw new Error('SOCKS5: respuesta inválida');
    return socket;
  } catch (e) { socket.destroy(); throw e; }
}
function readExact(socket, n, signal, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => done(new Error('timeout SOCKS5')), timeoutMs);
    const onAbort = () => done(Object.assign(new Error('AbortError'), { name: 'AbortError' }));
    const cleanup = () => { clearTimeout(timer); socket.off('data', onData);
      socket.off('error', done); signal?.removeEventListener('abort', onAbort); };
    const done = (err, v) => { cleanup(); err ? reject(err) : resolve(v); };
    const onData = chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length >= n) {
        const rest = buf.slice(n); const out = buf.slice(0, n);
        done(null, out);
        if (rest.length) { socket.pause(); socket.unshift(rest); }
      }
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.on('data', onData); socket.once('error', done);
  });
}

async function tunnelSocket(proxy, target, signal) {
  if (proxy.protocol.startsWith('socks')) return socksConnect(proxy, target, signal);
  let socket = await connectTcp(proxy.hostname, Number(proxy.port), signal);
  if (proxy.protocol === 'https:') {
    socket = tls.connect({ socket, servername: proxy.hostname });
    await new Promise((res, rej) => { socket.once('secureConnect', res); socket.once('error', rej); });
  }
  if (target.protocol === 'http:') return { socket, absolute: true };
  const authority = target.hostname + ':' + (target.port || 443);
  socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n` +
    authHeader(proxy) + 'Proxy-Connection: keep-alive\r\n\r\n');
  const head = (await readUntil(socket, '\r\n\r\n', signal)).toString('latin1');
  const status = Number(head.split(' ')[1]);
  if (status !== 200) { socket.destroy(); throw new Error('proxy CONNECT respondió ' + status); }
  return { socket, absolute: false };
}

async function fetchViaProxy(url, { headers = {}, signal, proxyUrl } = {}, redirects = 0) {
  const target = new URL(url);
  const proxy = parseProxyUrl(proxyUrl);
  if (!proxy) throw new Error('proxy no configurado');
  const tun = await tunnelSocket(proxy, target, signal);
  let socket = tun.socket || tun;
  const absolute = Boolean(tun.absolute);
  try {
    if (target.protocol === 'https:' && !absolute) {
      socket = tls.connect({ socket, servername: target.hostname, ALPNProtocols: ['http/1.1'] });
      await new Promise((res, rej) => { socket.once('secureConnect', res); socket.once('error', rej); });
    }
    const path = absolute ? target.toString() : (target.pathname || '/') + target.search;
    const clean = Object.entries(headers)
      .filter(([k]) => !/^(host|connection|proxy-authorization|accept-encoding)$/i.test(k))
      .map(([k, v]) => `${k}: ${v}`).join('\r\n');
    socket.write(`GET ${path} HTTP/1.1\r\nHost: ${target.host}\r\n` +
      (absolute ? authHeader(proxy) : '') +
      (clean ? clean + '\r\n' : '') +
      'Accept-Encoding: identity\r\nConnection: close\r\n\r\n');
    const head = (await readUntil(socket, '\r\n\r\n', signal, 20000)).toString('latin1');
    const lines = head.split('\r\n');
    const status = Number(lines[0].split(' ')[1]);
    const map = new Map();
    for (const line of lines.slice(1)) {
      const i = line.indexOf(':');
      if (i > 0) map.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
    }
    const location = map.get('location');
    if ([301, 302, 303, 307, 308].includes(status) && location && redirects < 5) {
      socket.destroy();
      return fetchViaProxy(new URL(location, target).toString(),
        { headers, signal, proxyUrl }, redirects + 1);
    }
    let body = socket;
    if (/chunked/i.test(map.get('transfer-encoding') || '')) body = socket.pipe(new ChunkedDecoder());
    else if (map.has('content-length')) {
      body = socket.pipe(new LengthLimiter(Number(map.get('content-length')) || 0));
    }
    if (signal) {
      const abort = () => socket.destroy(Object.assign(new Error('AbortError'), { name: 'AbortError' }));
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    }
    return { status, ok: status >= 200 && status < 300,
      headers: { get: name => map.get(String(name).toLowerCase()) || null },
      body };
  } catch (e) { socket.destroy(); throw e; }
}

// ---------- Salud WARP y selección -----------------------------------------
let warpHealth = { ok: false, checkedAt: 0, logged: '', loc: '' };
let warpProbe = null;
async function probeWarpOnce() {
  if (warpProbe) return warpProbe;
  warpProbe = (async () => {
    try {
      const egress = warpEgress();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const r = await fetchViaProxy('https://www.cloudflare.com/cdn-cgi/trace',
          { signal: ctrl.signal, proxyUrl: egress.streamProxy,
            headers: { 'User-Agent': 'spotiSong-warp-health' } });
        let text = '';
        for await (const chunk of r.body) {
          text += chunk.toString();
          if (text.length > 4096) break;
        }
        warpHealth = { ...warpHealth,
          ok: r.ok && /^warp=(on|plus)\r?$/m.test(text), checkedAt: Date.now(),
          // Solo el país de salida (loc=XX), nunca la IP completa:
          // sirve para diagnosticar restricciones geográficas.
          loc: (text.match(/^loc=([A-Z]{2})\r?$/m) || [])[1] || '' };
      } finally { clearTimeout(timer); }
    } catch {
      warpHealth = { ...warpHealth, ok: false, checkedAt: Date.now() };
    }
    const state = warpHealth.ok ? 'ok:' + warpHealth.loc : 'down';
    if (warpHealth.logged !== state) {
      warpHealth.logged = state;
      console.log(warpHealth.ok
        ? 'YouTube egress: warp/disponible (yt-dlp, PO token y stream por WARP' +
          (warpHealth.loc ? ', salida ' + warpHealth.loc : '') + ')'
        : 'YouTube egress: warp/no disponible todavía');
    }
    return warpHealth.ok;
  })().finally(() => { warpProbe = null; });
  return warpProbe;
}

async function getEgress({ waitMs = 0 } = {}) {
  const manual = manualEgress();
  if (manual) return manual;
  if (!warpEnabled()) return directEgress();
  const deadline = Date.now() + Math.max(0, waitMs);
  for (;;) {
    const age = Date.now() - warpHealth.checkedAt;
    const freshFor = warpHealth.ok ? 60 * 1000 : 5 * 1000;
    if (warpHealth.checkedAt && age < freshFor &&
        (warpHealth.ok || Date.now() >= deadline)) break;
    const ok = await probeWarpOnce();
    if (ok || Date.now() >= deadline) break;
    await sleep(Math.min(750, Math.max(50, deadline - Date.now())));
  }
  if (warpHealth.ok) return warpEgress();
  const error = new Error('La salida WARP para YouTube no está disponible todavía; ' +
    'no se ha hecho ninguna petición directa para no renovar el bloqueo');
  error.code = 'YOUTUBE_EGRESS_UNAVAILABLE';
  error.retryAfterSeconds = 30;
  throw error;
}

async function fetchResolved(resolved, { headers = {}, signal } = {}) {
  const egress = resolved?.egress;
  if (!egress || egress.mode === 'direct' || !egress.streamProxy) {
    return fetch(resolved.url, { headers, signal });
  }
  return fetchViaProxy(resolved.url,
    { headers, signal, proxyUrl: egress.streamProxy });
}

module.exports = { getEgress, fetchResolved, fetchViaProxy, warpEnabled,
  parseProxyUrl, manualEgress, warpEgress, directEgress,
  __test: { ChunkedDecoder, LengthLimiter } };
