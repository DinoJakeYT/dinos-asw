// Phone access: a small web server inside Dinos ASW that serves a phone-sized version of the app to the
// phone's browser, over the home network, Tailscale, or the user's own web address (a tunnel such as
// Cloudflare's pointed at this server). It's off until the user turns it on, and every request for
// data or actions needs the pairing key from the QR code.
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream';
import QRCode from 'qrcode';
import { APP_DIR, DATA_DIR, settings, saveSettings, getKey, setKey } from './config.mjs';

const WEB = path.join(APP_DIR, 'remote');
const MODULES = path.join(APP_DIR, 'node_modules');
const PREVIEWS = path.join(DATA_DIR, 'previews');
const FILES = {
  '/': [path.join(WEB, 'index.html'), 'text/html; charset=utf-8'],
  '/app.js': [path.join(WEB, 'app.js'), 'text/javascript; charset=utf-8'],
  '/style.css': [path.join(WEB, 'style.css'), 'text/css; charset=utf-8'],
  '/manifest.webmanifest': [path.join(WEB, 'manifest.webmanifest'), 'application/manifest+json'],
  '/logo.svg': [path.join(APP_DIR, 'assets', 'logo.svg'), 'image/svg+xml'],
  '/icon.png': [path.join(APP_DIR, 'assets', 'logo-256.png'), 'image/png'],
  '/vendor/marked.js': [path.join(MODULES, 'marked', 'lib', 'marked.umd.js'), 'text/javascript; charset=utf-8'],
  '/vendor/purify.js': [path.join(MODULES, 'dompurify', 'dist', 'purify.min.js'), 'text/javascript; charset=utf-8'],
};
const MAX_BODY = 1 << 20;
const MAX_FAILS = 10;               // wrong keys from one address before it's shut out for a while
const SHUT_OUT = 10 * 60e3;

// photos and videos the phone can be shown (no SVG: it can carry scripts)
const MEDIA = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg', '3gp': 'video/3gpp' };

let server = null;
let api = null;                     // what the phone can do, given by main.mjs
let lastError = '';
const clients = new Set();          // phones listening for live updates
const fails = new Map();            // address -> { count, since, until }
let onChange = () => {};

const config = () => ({ enabled: false, port: 7820, webUrl: '', lan: false, ...(settings.remote || {}) });

// Plain http is only accepted where something else encrypts it: this PC itself (a tunnel) and
// Tailscale. Other addresses need the "home Wi-Fi" box, which the user is told isn't encrypted.
function encrypted(req) {
  const plain = a => String(a || '').replace(/^::ffff:/, '');
  if (['127.0.0.1', '::1'].includes(plain(req.socket.remoteAddress))) return true;
  const here = plain(req.socket.localAddress);
  return addresses().some(a => a.kind === 'tailscale' && a.address === here);
}

// The user's own address for this server, like https://hatch.example.com (just the origin).
function cleanWebUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let u;
  try { u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { u = null; }
  if (!u || u.protocol !== 'https:' || !u.hostname.includes('.')) throw new Error('Use an https address, like https://dinos.example.com');
  return u.origin;
}

// ---------- the pairing key ----------

function key() {
  let k = getKey('remote');
  if (!k) {
    k = crypto.randomBytes(24).toString('base64url');
    setKey('remote', k);
  }
  return k;
}

// A new key: every paired phone is disconnected and has to scan the new QR code.
export function resetKey() {
  setKey('remote', crypto.randomBytes(24).toString('base64url'));
  for (const c of clients) c.end();
  clients.clear();
  onChange();
}

function keyOk(given) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(key());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- addresses the phone can use ----------

// IPv4 addresses of this PC; Tailscale's (100.64.0.0/10) work from anywhere.
function addresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const [x, y] = a.address.split('.').map(Number);
      const tailscale = /tailscale/i.test(name) && x === 100 && y >= 64 && y <= 127;
      // virtual machines' adapters (VirtualBox, Hyper-V/WSL, VMware, Docker) and link-local addresses can't reach a phone
      const virtual = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback|vbox|docker/i.test(name)
        || /^(0a:00:27|08:00:27|00:15:5d|00:50:56|00:0c:29|00:05:69|02:42)/i.test(a.mac) || (x === 169 && y === 254);
      if (!tailscale && virtual) continue;
      out.push({ kind: tailscale ? 'tailscale' : 'home', name, address: a.address });
    }
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'home' ? -1 : 1));
}

export async function status() {
  const c = config();
  const places = server ? addresses().filter(a => c.lan || a.kind === 'tailscale').map(a => ({ ...a, url: `http://${a.address}:${c.port}/#key=${key()}` })) : [];
  if (server && c.webUrl.startsWith('https:')) places.unshift({ kind: 'web', name: 'web', address: new URL(c.webUrl).host, url: `${c.webUrl}/#key=${key()}` });
  const urls = await Promise.all(places.map(async p => ({ ...p, qr: await QRCode.toString(p.url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) })));
  return { enabled: c.enabled, lan: c.lan, running: !!server, port: c.port, webUrl: c.webUrl, phones: clients.size, urls, error: lastError };
}

// ---------- the server ----------

// on a public web address too: no showing the page inside other sites, no leaking addresses to links it opens
const SAFE = {
  // a reply's picture links mustn't make the phone call out to other sites
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
  'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

function json(res, code, body) {
  res.writeHead(code, { ...SAFE, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body ?? null));
}

// Through a tunnel running on this PC (like Cloudflare's), every request comes from this PC, so the
// phone's own address is taken from the header the tunnel adds. Only trusted from this PC itself.
function clientAddress(req) {
  const a = req.socket.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(a)) return a;
  return req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || a;
}

// A file, or the part of it asked for: phones fetch videos in pieces.
function sendFile(req, res, file, type) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return json(res, 404, { error: 'missing' });
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let start = 0;
    let end = st.size - 1;
    if (range?.[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
    else if (range?.[2]) start = Math.max(0, st.size - Number(range[2]));
    const partial = !!(range && (range[1] || range[2]));
    if (partial && start > end) {
      res.writeHead(416, { ...SAFE, 'content-range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(partial ? 206 : 200, {
      ...SAFE, 'content-type': type, 'content-length': Math.max(0, end - start + 1), 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600',
      ...(partial ? { 'content-range': `bytes ${start}-${end}/${st.size}` } : {}),
    });
    if (!st.size) return res.end();
    pipeline(fs.createReadStream(file, { start, end }), res, () => {});   // closes the file if the phone goes away
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', d => {
      size += d.length;
      if (size > MAX_BODY) { reject(new Error('too big')); req.destroy(); return; }
      parts.push(d);
    });
    req.on('end', () => {
      try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (err) { reject(err); }
    });
  });
}

async function handle(req, res) {
  if (!config().lan && !encrypted(req)) return json(res, 403, { error: 'Unencrypted home Wi-Fi access is off. Use Tailscale or your https address, or turn on home Wi-Fi in Dinos ASW: Settings > Phone.' });
  const url = new URL(req.url, 'http://phone');
  const who = clientAddress(req);

  // the app's own files need no key: the key stays in the page's address (#key=...) and never comes here
  const file = req.method === 'GET' && FILES[url.pathname];
  if (file) {
    fs.readFile(file[0], (err, data) => {
      if (err) return json(res, 404, { error: 'missing' });
      res.writeHead(200, { ...SAFE, 'content-type': file[1], 'cache-control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  if (!url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not found' });

  const f = fails.get(who);
  if (f && f.until > Date.now()) return json(res, 429, { error: 'Too many wrong keys. Try again later.' });
  const given = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('key');
  if (!keyOk(given)) {
    const now = Date.now();
    const prev = f && now - f.since < SHUT_OUT ? f : { count: 0, since: now };
    const n = prev.count + 1;
    fails.set(who, { count: n, since: prev.since, until: n >= MAX_FAILS ? now + SHUT_OUT : 0 });
    // on a public address, bots try from many places: forget the ones that are over
    if (fails.size > 500) for (const [k, v] of fails) if (v.until < now && now - v.since > SHUT_OUT) fails.delete(k);
    return json(res, 401, { error: 'This phone isn\'t paired with Dinos ASW. Scan the QR code in Dinos ASW: Settings > Phone.' });
  }
  fails.delete(who);

  try {
    // live updates (server-sent events)
    if (url.pathname === '/api/events') {
      res.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      onChange();
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); onChange(); });
      return;
    }
    // screenshots the AIs took (only from Dinos ASW's own previews folder)
    if (url.pathname === '/api/image') {
      const p = path.resolve(url.searchParams.get('path') || '');
      if (!p.startsWith(PREVIEWS + path.sep) || !/\.(png|jpe?g)$/i.test(p)) return json(res, 403, { error: 'not allowed' });
      return fs.readFile(p, (err, data) => {
        if (err) return json(res, 404, { error: 'missing' });
        res.writeHead(200, { ...SAFE, 'content-type': /\.png$/i.test(p) ? 'image/png' : 'image/jpeg', 'cache-control': 'private, max-age=3600' });
        res.end(data);
      });
    }
    // a chat's own photos and videos, asked for by where they are in the chat, never by path
    if (req.method === 'GET' && url.pathname === '/api/media') {
      const n = url.searchParams.get('n');
      const p = await api.media(url.searchParams.get('chat'), Number(url.searchParams.get('item')), n === null ? null : Number(n));
      const type = p && MEDIA[path.extname(p).slice(1).toLowerCase()];
      if (!type) return json(res, 404, { error: 'missing' });
      return sendFile(req, res, p, type);
    }
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, await api.state());
    if (req.method === 'GET' && url.pathname === '/api/chat') return json(res, 200, await api.chat(url.searchParams.get('id')));
    const action = req.method === 'POST' && api.actions[url.pathname.slice(5)];
    if (action) return json(res, 200, (await action(await readBody(req))) ?? { ok: true });
    json(res, 404, { error: 'not found' });
  } catch (err) {
    json(res, 500, { error: String(err?.message || err) });
  }
}

function startServer() {
  const c = config();
  lastError = '';
  server = http.createServer((req, res) => { handle(req, res).catch(err => json(res, 500, { error: String(err?.message || err) })); });
  server.on('error', err => {
    lastError = err.code === 'EADDRINUSE' ? `Port ${c.port} is in use by another program. Pick another port.` : err.message;
    server = null;
    onChange();
  });
  // HATCH_PHONE_HOST=127.0.0.1 keeps it on this PC only (for testing)
  server.listen(c.port, process.env.HATCH_PHONE_HOST || '0.0.0.0', () => onChange());
}

function stopServer() {
  for (const c of clients) c.end();
  clients.clear();
  server?.close();
  server = null;
}

// handlers: { state(), chat(id), actions: { name: async body => result } }
export function init(handlers, changed) {
  api = handlers;
  onChange = changed;
  if (config().enabled) startServer();
}

export function configure({ enabled, port, webUrl, lan }) {
  const c = config();
  const next = {
    enabled: enabled ?? c.enabled,
    lan: lan ?? c.lan,
    port: Math.min(65535, Math.max(1024, Number(port) || c.port)),
    webUrl: webUrl === undefined ? c.webUrl : cleanWebUrl(webUrl),
  };
  settings.remote = next;
  saveSettings();
  if (server && (!next.enabled || next.port !== c.port)) stopServer();
  if (next.enabled && !server) startServer();
  onChange();
}

// Live updates for every connected phone.
export function broadcast(channel, payload) {
  if (!clients.size) return;
  const data = `event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const c of clients) c.write(data);
}
