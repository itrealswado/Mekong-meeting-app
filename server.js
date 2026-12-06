// Mekong Forum Live: your own meeting server. No dependencies. Run: node server.js
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const PASS = process.env.MEETING_PASSWORD || '';
const MAX = parseInt(process.env.MAX_PEOPLE, 10) || 12;
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'));
const rooms = new Map();
const clean = s => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
let cache = { t: 0, v: null };
const base = () => {
  const s = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) s.push({ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER || '', credential: process.env.TURN_PASS || '' });
  return s;
};
// Optional: METERED_URL = https://YOURAPP.metered.live/api/v1/turn/credentials?apiKey=YOURKEY
async function ice() {
  if (!process.env.METERED_URL) return base();
  if (cache.v && Date.now() - cache.t < 600000) return cache.v;
  try {
    const r = await fetch(process.env.METERED_URL), j = await r.json();
    if (Array.isArray(j) && j.length) { cache = { t: Date.now(), v: base().concat(j) }; return cache.v; }
  } catch (e) { console.log('TURN fetch failed:', e.message); }
  return base();
}
const out = (c, o) => { try { c.res.write('data: ' + JSON.stringify(o) + '\n\n'); } catch (e) {} };
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const room = clean(u.searchParams.get('room')) || 'main';
  const id = clean(u.searchParams.get('id'));
  res.setHeader('Access-Control-Allow-Origin', ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const authed = !PASS || u.searchParams.get('key') === PASS;

  if (u.pathname === '/' || u.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)' });
    return res.end(HTML);
  }
  if (u.pathname === '/config') return json(res, 200, { protected: !!PASS, iceServers: await ice() });
  if (u.pathname === '/health') return json(res, 200, { ok: true });
  if (u.pathname === '/check') {
    if (!authed) return json(res, 401, { error: 'password' });
    const r = rooms.get(room);
    if (r && r.size >= MAX) return json(res, 503, { error: 'full' });
    return json(res, 200, { ok: true });
  }
  if (u.pathname === '/events') {
    if (!authed) return json(res, 401, { error: 'password' });
    if (!id) return json(res, 400, { error: 'id' });
    let r = rooms.get(room);
    if (!r) rooms.set(room, r = new Map());
    if (r.size >= MAX && !r.has(id)) return json(res, 503, { error: 'full' });
    const old = r.get(id);
    if (old) { try { old.res.end(); } catch (e) {} }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const c = { id, res, state: {} };
    out(c, { type: 'welcome', peers: [...r.values()].filter(x => x.id !== id).map(x => ({ id: x.id, state: x.state })) });
    r.set(id, c);
    r.forEach(x => { if (x.id !== id) out(x, { type: 'join', id, state: c.state }); });
    req.on('close', () => {
      const cur = rooms.get(room);
      if (cur && cur.get(id) === c) {
        cur.delete(id);
        cur.forEach(x => out(x, { type: 'leave', id }));
        if (!cur.size) rooms.delete(room);
      }
    });
    return;
  }
  if (u.pathname === '/send' && req.method === 'POST') {
    if (!authed) return json(res, 401, { error: 'password' });
    const r = rooms.get(room), me = r && r.get(id);
    if (!me) return json(res, 404, { error: 'not in room' });
    let body = '';
    req.on('data', d => { body += d; if (body.length > 65536) req.destroy(); });
    req.on('end', () => {
      let m; try { m = JSON.parse(body); } catch (e) { return json(res, 400, { error: 'json' }); }
      const topic = String(m.topic || '').slice(0, 32);
      if (!topic) return json(res, 400, { error: 'topic' });
      if (topic === '__state') {
        if (JSON.stringify(m.data || {}).length > 2048) return json(res, 400, { error: 'big' });
        me.state = m.data || {};
      }
      const msg = { type: 'msg', from: id, topic, data: m.data };
      const to = m.to && r.get(clean(m.to));
      if (m.to) { if (to) out(to, msg); }
      else r.forEach(x => { if (x.id !== id) out(x, msg); });
      res.writeHead(204); res.end();
    });
    return;
  }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, () => console.log('Forum Live running on http://localhost:' + PORT));

setInterval(() => rooms.forEach(r => r.forEach(c => { try { c.res.write(': ping\n\n'); } catch (e) {} })), 15000);
