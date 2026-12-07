// Mekong Forum Live: your own meeting server. No dependencies. Run: node server.js
const crypto = require('crypto');
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const PASS = process.env.MEETING_PASSWORD || '';
const MAX = parseInt(process.env.MAX_PEOPLE, 10) || 12;
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'));
const rooms = new Map();
const REQ = process.env.REQUIRE_LOGIN === '1';
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UF = path.join(DATA, 'users.json');
let users = {};
try { users = JSON.parse(fs.readFileSync(UF, 'utf8')); } catch (e) {}
const saveUsers = () => { try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(UF + '.tmp', JSON.stringify(users)); fs.renameSync(UF + '.tmp', UF); } catch (e) { console.log('Could not save users:', e.message); } };
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const mac = p => crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
const sign = o => { const p = Buffer.from(JSON.stringify(o)).toString('base64url'); return p + '.' + mac(p); };
const verify = t => { try { const [p, s] = String(t).split('.'); if (!crypto.timingSafeEqual(Buffer.from(s), Buffer.from(mac(p)))) return null; const o = JSON.parse(Buffer.from(p, 'base64url')); return o.x > Date.now() && users[o.e] ? o.e : null; } catch (e) { return null; } };
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const pubUser = u => ({ name: u.name, email: u.email, settings: u.settings || {}, av: u.av || null });
const readJSON = req => new Promise(r => { let b = ''; req.on('data', d => { b += d; if (b.length > 16384) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch (e) { r(null); } }); });
const tries = new Map();
const limited = ip => { const n = Date.now(), a = (tries.get(ip) || []).filter(t => n - t < 900000); a.push(n); tries.set(ip, a); return a.length > 20; };
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const authed = (!PASS || u.searchParams.get('key') === PASS) && (!REQ || !!verify(u.searchParams.get('t')));
  const authErr = () => json(res, 401, { error: (!PASS || u.searchParams.get('key') === PASS) ? 'login' : 'password' });

  if (u.pathname.startsWith('/api/')) {
    const ep = u.pathname.slice(5), ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0];
    const me = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
    const b = req.method === 'POST' ? await readJSON(req) : {};
    if (b === null) return json(res, 400, { error: 'Bad request' });
    const issue = e => json(res, 200, { token: sign({ e, x: Date.now() + 30 * 864e5 }), user: pubUser(users[e]) });
    if (ep === 'signup') {
      if (limited(ip)) return json(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const name = String(b.name || '').trim().slice(0, 40), email = String(b.email || '').trim().toLowerCase().slice(0, 120), pw = String(b.password || '');
      if (!name) return json(res, 400, { error: 'Enter your name.' });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, { error: 'Enter a valid email address.' });
      if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'Password must be at least 8 characters.' });
      if (users[email]) return json(res, 409, { error: 'That email is already registered. Try signing in.' });
      if (Object.keys(users).length >= 5000) return json(res, 503, { error: 'Sign ups are closed.' });
      const salt = crypto.randomBytes(16).toString('hex');
      users[email] = { name, email, salt, hash: hashPw(pw, salt), created: Date.now(), settings: {}, av: null };
      saveUsers(); return issue(email);
    }
    if (ep === 'login') {
      if (limited(ip)) return json(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const email = String(b.email || '').trim().toLowerCase(), us = users[email];
      if (!us || !sameHash(us.hash, hashPw(String(b.password || ''), us.salt))) return json(res, 401, { error: 'Wrong email or password.' });
      return issue(email);
    }
    if (!me) return json(res, 401, { error: 'Please sign in.' });
    const us = users[me];
    if (ep === 'me') return json(res, 200, { user: pubUser(us) });
    if (ep === 'settings') {
      if (b.settings && typeof b.settings === 'object' && JSON.stringify(b.settings).length < 2000) us.settings = b.settings;
      if (b.av && typeof b.av === 'object' && JSON.stringify(b.av).length < 200) us.av = b.av;
      saveUsers(); return json(res, 200, { ok: true });
    }
    if (ep === 'profile') { const n = String(b.name || '').trim().slice(0, 40); if (!n) return json(res, 400, { error: 'Enter your name.' }); us.name = n; saveUsers(); return json(res, 200, { user: pubUser(us) }); }
    if (ep === 'password') {
      if (!sameHash(us.hash, hashPw(String(b.old || ''), us.salt))) return json(res, 401, { error: 'Current password is wrong.' });
      const np = String(b.new || ''); if (np.length < 8 || np.length > 200) return json(res, 400, { error: 'New password must be at least 8 characters.' });
      us.salt = crypto.randomBytes(16).toString('hex'); us.hash = hashPw(np, us.salt); saveUsers(); return json(res, 200, { ok: true });
    }
    if (ep === 'delete') { delete users[me]; saveUsers(); return json(res, 200, { ok: true }); }
    return json(res, 404, { error: 'Not found' });
  }

  if (u.pathname === '/' || u.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)' });
    return res.end(HTML);
  }
  if (u.pathname === '/config') return json(res, 200, { requireLogin: REQ, protected: !!PASS, iceServers: await ice() });
  if (u.pathname === '/health') return json(res, 200, { ok: true });
  if (u.pathname === '/check') {
    if (!authed) return authErr();
    const r = rooms.get(room);
    if (r && r.size >= MAX) return json(res, 503, { error: 'full' });
    return json(res, 200, { ok: true });
  }
  if (u.pathname === '/events') {
    if (!authed) return authErr();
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
    if (!authed) return authErr();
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
