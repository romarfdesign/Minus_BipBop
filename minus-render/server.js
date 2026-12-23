// Minus — standalone server: serves the game and relays the duo (two devices, one game) over WebSocket.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
// The game files normally live in ./public, but a flat upload (everything at the root) works too.
const PUB = fs.existsSync(path.join(__dirname, 'public', 'index.html')) ? path.join(__dirname, 'public') : __dirname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' , '.mp4': 'video/mp4', '.mp3': 'audio/mpeg'};

const server = http.createServer((req, res) => {
  let url = '/';
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch (e) { /* keep / */ }
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  // /buffet -> /buffet/ so that the page's relative links keep working
  if (/^\/(buffet|cave)$/.test(url)) { res.writeHead(301, { Location: url + '/' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '') }); return res.end(); }
  // the site opens on the title screen
  if (url === '/') { res.writeHead(302, { Location: '/buffet/' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''), 'Cache-Control': 'no-store' }); return res.end(); }
  if (url.endsWith('/')) url += 'index.html';
  const file = path.normalize(path.join(PUB, url));
  if (!file.startsWith(PUB) || !TYPES[path.extname(file)] || /server\.js$|package|node_modules/.test(file)) { res.writeHead(404); return res.end('Not found'); }
  // films: streamed with byte ranges (Safari and iOS will not play a video without them)
  if (file.endsWith('.mp4')) {
    return fs.stat(file, (err, st) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      const head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
      if (!m) { res.writeHead(200, { ...head, 'Content-Length': st.size }); return fs.createReadStream(file).pipe(res); }
      let a = m[1] === '' ? st.size - Number(m[2]) : Number(m[1]), b = m[1] !== '' && m[2] !== '' ? Number(m[2]) : st.size - 1;
      a = Math.max(0, a); b = Math.min(st.size - 1, b);
      if (a > b) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 });
      fs.createReadStream(file, { start: a, end: b }).pipe(res);
    });
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      if (url === '/index.html') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Le fichier index.html du jeu est introuvable sur le serveur.\nAjoute le dossier public (index.html, buffet/, cave/, room-shim.js) dans le dépôt GitHub.\nFichiers présents : ' + fs.readdirSync(__dirname).join(', '));
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=86400' });
    res.end(data);
  });
});

// rooms: name -> Map(peer -> { ws, presence })
const rooms = new Map();
const ROOM_NAME = /^[a-z0-9][a-z0-9_.-]{0,47}$/;
const MAX_PER_ROOM = 16;

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(name, msg, exceptPeer) {
  const r = rooms.get(name);
  if (!r) return;
  const s = JSON.stringify(msg);
  for (const [peer, e] of r) if (peer !== exceptPeer && e.ws.readyState === 1) e.ws.send(s);
}
function cleanPresence(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return {};
  return JSON.stringify(p).length <= 4096 ? p : null;
}
function leave(ws, name) {
  const r = rooms.get(name);
  if (!r || !r.has(ws.peer) || r.get(ws.peer).ws !== ws) return;
  r.delete(ws.peer);
  ws.rooms.delete(name);
  broadcast(name, { t: 'left', room: name, peer: ws.peer });
  if (!r.size) rooms.delete(name);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', ws => {
  ws.peer = null; ws.rooms = new Set(); ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', buf => {
    let m;
    try { m = JSON.parse(buf); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      ws.peer = String(m.peer || '').replace(/[^a-z0-9]/g, '').slice(0, 24) || Math.random().toString(36).slice(2, 12);
      return send(ws, { t: 'welcome', peer: ws.peer });
    }
    if (!ws.peer) return;
    if (m.t === 'join') {
      if (!ROOM_NAME.test(m.room || '')) return send(ws, { t: 'joinErr', room: m.room });
      const r = rooms.get(m.room) || new Map();
      if (r.size >= MAX_PER_ROOM && !r.has(ws.peer)) return send(ws, { t: 'joinErr', room: m.room });
      rooms.set(m.room, r);
      const presence = cleanPresence(m.presence) || {};
      r.set(ws.peer, { ws, presence });
      ws.rooms.add(m.room);
      send(ws, { t: 'peers', room: m.room, peers: [...r].map(([peer, e]) => ({ peer, presence: e.presence })) });
      return broadcast(m.room, { t: 'pres', room: m.room, peer: ws.peer, presence }, ws.peer);
    }
    if (m.t === 'leave') return leave(ws, m.room);
    if (m.t === 'presence') {
      const r = rooms.get(m.room), e = r && r.get(ws.peer);
      if (!e || e.ws !== ws) return;
      const presence = cleanPresence(m.presence);
      if (!presence) return;
      e.presence = presence;
      broadcast(m.room, { t: 'pres', room: m.room, peer: ws.peer, presence }, ws.peer);
    }
  });
  ws.on('close', () => { for (const name of [...ws.rooms]) leave(ws, name); });
});

// drop connections that stopped answering (phone asleep, tab closed without a goodbye)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    try { ws.ping(); } catch (e) { /* ignore */ }
  }
}, 25000);

server.listen(PORT, () => console.log('Minus is running on port ' + PORT + ', serving ' + PUB + ' (index.html ' + (fs.existsSync(path.join(PUB, 'index.html')) ? 'found' : 'MISSING') + ')'));
