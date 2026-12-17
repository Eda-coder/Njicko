'use strict';
// Konjic City – multiplayer relay server.
// Sobe (rooms) do 20 igrača. Server samo prosljeđuje stanje i događaje (nije autoritativan).
const http = require('http');

const CAP = 20, MAX_ROOMS = 200, MAX_CLIENTS = 500, MAX_PER_IP = 8;
const TOPICS = new Set(['shot', 'hit', 'chat', 'kill']);
const RNAME = /^[a-z0-9][a-z0-9_.-]{0,47}$/;
// dozvoljena polja prezence (sve ostalo se odbacuje)
const PK = { on: 'n', n: 's14', x: 'n', y: 'n', z: 'n', r: 'n', c: 'n', ct: 'n', cc: 'n', h: 'n', sk: 'a', w: 's8', hp: 'n', k: 'n', d: 'n', s: 'n' };
const num = v => typeof v === 'number' && isFinite(v);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

function cleanP(p) {
  const o = {};
  if (!p || typeof p !== 'object') return o;
  for (const k in PK) {
    if (!(k in p)) continue;
    const v = p[k], t = PK[k];
    if (t === 'n') { if (num(v)) o[k] = Math.max(-1e6, Math.min(1e6, v)); }
    else if (t[0] === 's') { if (typeof v === 'string') o[k] = v.slice(0, +t.slice(1)); }
    else if (t === 'a') { if (Array.isArray(v)) o[k] = v.slice(0, 4).map(x => (+x | 0) & 0xffffff); }
  }
  return o;
}
function cleanEv(k, d) {
  d = d && typeof d === 'object' ? d : {};
  switch (k) {
    case 'shot': {
      if (!Array.isArray(d.a) || !Array.isArray(d.b) || d.a.length < 3 || d.b.length < 3) return null;
      const v = a => a.slice(0, 3).map(x => (num(x) ? Math.max(-1e4, Math.min(1e4, x)) : 0));
      return { a: v(d.a), b: v(d.b), k: str(d.k, 8) };
    }
    case 'hit': return { to: str(d.to, 24), d: Math.max(1, Math.min(40, num(d.d) ? d.d : 5)), n: str(d.n, 14) };
    case 'chat': return { n: str(d.n, 14), t: str(d.t, 80) };
    case 'kill': return { k: str(d.k, 24), kn: str(d.kn, 14), vn: str(d.vn, 14) };
  }
  return null;
}

class Hub {
  constructor() { this.rooms = new Map(); this.clients = new Set(); this.nid = 1; }
  add(sock, ip) {
    if (this.clients.size >= MAX_CLIENTS) return null;
    const c = { sock, ip: ip || '', id: 'p' + (this.nid++).toString(36) + Math.random().toString(36).slice(2, 5), room: null, p: {}, dirty: null, tok: 120, last: Date.now(), lastChat: 0 };
    this.clients.add(c);
    return c;
  }
  remove(c) { this.leave(c); this.clients.delete(c); }
  send(c, m) { try { c.sock.send(JSON.stringify(m)); } catch (e) { /* zatvoreno */ } }
  stats() { const r = {}; for (const [n, s] of this.rooms) r[n] = s.size; return r; }
  broadcastStats() { const m = { t: 'stats', r: this.stats() }; for (const c of this.clients) this.send(c, m); }
  msg(c, raw) {
    const now = Date.now();
    c.tok = Math.min(120, c.tok + (now - c.last) / 1000 * 60); c.last = now;   // ~60 poruka/s, burst 120
    if (c.tok < 1) return;
    c.tok--;
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'join': return this.join(c, m);
      case 'leave': return this.leave(c);
      case 'p': {
        if (!c.room) return;
        const patch = cleanP(m.p);
        Object.assign(c.p, patch);
        c.dirty = Object.assign(c.dirty || {}, patch);
        return;
      }
      case 'e': return this.emit(c, m);
    }
  }
  join(c, m) {
    const name = typeof m.r === 'string' ? m.r : '';
    if (!RNAME.test(name)) return this.send(c, { t: 'err', c: 'invalid_argument' });
    if (c.room === name) return;
    this.leave(c);
    let room = this.rooms.get(name);
    if (!room) {
      if (this.rooms.size >= MAX_ROOMS) return this.send(c, { t: 'err', c: 'limit_reached' });
      room = new Map(); this.rooms.set(name, room);
    }
    if (room.size >= CAP) { if (!room.size) this.rooms.delete(name); return this.send(c, { t: 'err', c: 'limit_reached' }); }
    c.p = cleanP(m.p); c.dirty = null; c.room = name;
    const others = [...room.values()].map(o => ({ id: o.id, p: o.p }));
    room.set(c.id, c);
    this.send(c, { t: 'welcome', id: c.id, peers: others, cap: CAP });
    for (const o of room.values()) if (o !== c) this.send(o, { t: 'j', id: c.id, p: c.p });
    this.broadcastStats();
  }
  leave(c) {
    if (!c.room) return;
    const room = this.rooms.get(c.room);
    c.room = null;
    if (!room) return;
    room.delete(c.id);
    for (const o of room.values()) this.send(o, { t: 'l', id: c.id });
    if (!room.size) for (const [n, r] of this.rooms) if (r === room) this.rooms.delete(n);
    this.broadcastStats();
  }
  emit(c, m) {
    if (!c.room || !TOPICS.has(m.k)) return;
    if (m.k === 'chat') { const now = Date.now(); if (now - c.lastChat < 700) return; c.lastChat = now; }
    const d = cleanEv(m.k, m.d);
    if (!d) return;
    const room = this.rooms.get(c.room);
    if (!room) return;
    const out = { t: 'ev', k: m.k, from: c.id, d };
    if (m.k === 'hit') { const t = room.get(d.to); if (t && t !== c) this.send(t, out); return; }   // pogodak ide samo žrtvi
    for (const o of room.values()) if (o !== c) this.send(o, out);
  }
  tick() {   // grupisano slanje pozicija (10x u sekundi)
    for (const room of this.rooms.values()) {
      const ups = [];
      for (const c of room.values()) if (c.dirty) { ups.push([c.id, c.dirty]); c.dirty = null; }
      if (!ups.length) continue;
      for (const c of room.values()) { const u = ups.filter(x => x[0] !== c.id); if (u.length) this.send(c, { t: 'u', u }); }
    }
  }
}

module.exports = { Hub, CAP };

if (require.main === module) {
  const { WebSocketServer } = require('ws');
  const hub = new Hub();
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);   // npr. https://moja-igra.netlify.app
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Konjic City server OK\n' + JSON.stringify(hub.stats()) + '\n');
  });
  const wss = new WebSocketServer({ server, maxPayload: 4096 });
  const perIp = new Map();
  wss.on('connection', (ws, req) => {
    const origin = req.headers.origin || '';
    if (allowed.length && !allowed.includes(origin)) return ws.close(1008, 'origin');
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if ((perIp.get(ip) || 0) >= MAX_PER_IP) return ws.close(1013, 'too many');
    const c = hub.add({ send: s => { if (ws.readyState === 1) ws.send(s); } }, ip);
    if (!c) return ws.close(1013, 'full');
    perIp.set(ip, (perIp.get(ip) || 0) + 1);
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', d => hub.msg(c, d.toString()));
    ws.on('close', () => { hub.remove(c); perIp.set(ip, Math.max(0, (perIp.get(ip) || 1) - 1)); });
    ws.on('error', () => { try { ws.terminate(); } catch (e) {} });
    hub.send(c, { t: 'stats', r: hub.stats() });
  });
  setInterval(() => hub.tick(), 100);
  setInterval(() => hub.broadcastStats(), 2000);
  setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; try { ws.ping(); } catch (e) {} } }, 20000);
  const port = process.env.PORT || 8080;
  server.listen(port, () => console.log('Konjic City server na portu ' + port));
}
