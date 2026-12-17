'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');

const { SessionManager } = require('./auth/sessions');
const { verifyPassword, verifyRoomCode } = require('./auth/credentials');
const { SimState } = require('./simulation/state');
const { Engine } = require('./simulation/engine');
const { MonitoringCenter } = require('./monitoring/logs');
const { RoomManager } = require('./rooms/roomManager');
const { createWsRouter } = require('./ws/handlers');
const { RateLimiterRegistry } = require('./ws/rateLimit');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));

const sessions = new SessionManager();
const simState = new SimState(config.simulation);
const monitoring = new MonitoringCenter(config.simulation);
const engine = new Engine({ simState, monitoring, sessions, tickMs: config.simulation.tickMs });
const rooms = new RoomManager({ simState, sessions, monitoring, graceMs: config.disconnectGracePeriodMs });
engine.start();

const app = express();
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, '..', 'frontend', 'public')));

const COOKIE_NAME = 'sadd_session';
function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/`);
}
function getTokenFromReq(req) {
  const header = req.headers.cookie || '';
  const match = header.split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE_NAME}=`));
  return match ? match.slice(COOKIE_NAME.length + 1) : null;
}

const authLimiter = new RateLimiterRegistry({ capacity: 10, refillPerSecond: 0.2 });

app.post('/api/login/admin', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!authLimiter.check(`admin:${ip}`, 1)) return res.status(429).json({ error: 'Too many attempts, try again later.' });
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'Invalid request' });
  if (username !== config.admin.username || !verifyPassword(password, config.admin.adminPasswordHash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const session = sessions.createSession({ role: 'admin' });
  setSessionCookie(res, session.token);
  res.json({ ok: true, role: 'admin' });
});

app.post('/api/login/room', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!authLimiter.check(`room:${ip}`, 1)) return res.status(429).json({ error: 'Too many attempts, try again later.' });
  const { roomCode } = req.body || {};
  if (typeof roomCode !== 'string' || !/^\d{6}$/.test(roomCode)) return res.status(400).json({ error: 'Room code must be 6 digits' });
  if (!verifyRoomCode(roomCode, config.roomCode)) return res.status(401).json({ error: 'Invalid room code' });
  const session = sessions.createSession({ role: 'participant' });
  setSessionCookie(res, session.token);
  res.json({ ok: true, role: 'participant' });
});

app.get('/api/me', (req, res) => {
  const token = getTokenFromReq(req);
  const session = token ? sessions.get(token) : null;
  if (!session) return res.status(401).json({ error: 'Not authenticated' });
  res.json({ role: session.role });
});

app.post('/api/logout', (req, res) => {
  const token = getTokenFromReq(req);
  if (token) sessions.destroy(token);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

// Educational RSA demo endpoint (see backend/rsa/rsa.js). Stateless: the
// client sends p/q/e and either plaintext or ciphertext, server does the
// (intentionally textbook) math and returns the result. Never used for auth.
app.post('/api/rsa', (req, res) => {
  const rsa = require('./rsa/rsa');
  try {
    const { p, q, e, mode, text, cipher } = req.body || {};
    const { n, d, blockSize } = rsa.computeKeyPair(p, q, e);
    if (mode === 'encrypt') {
      const blocks = rsa.encryptText(String(text ?? ''), e, n, blockSize);
      res.json({ ok: true, n: n.toString(), d: d.toString(), blockSize, cipher: rsa.blocksToHexString(blocks) });
    } else if (mode === 'decrypt') {
      const blocks = rsa.hexStringToBlocks(String(cipher ?? ''));
      const text = rsa.decryptText(blocks, d, n, blockSize);
      res.json({ ok: true, n: n.toString(), d: d.toString(), blockSize, text });
    } else {
      res.status(400).json({ error: 'mode must be "encrypt" or "decrypt"' });
    }
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const wsRouter = createWsRouter({ sessions, simState, engine, monitoring, rooms });

server.on('upgrade', (req, socket, head) => {
  const header = req.headers.cookie || '';
  const match = header.split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE_NAME}=`));
  const token = match ? match.slice(COOKIE_NAME.length + 1) : null;
  const session = token ? sessions.get(token) : null;
  if (!session) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => {
    wsRouter.handleConnection(ws, session);
  });
});

const PORT = config.server.port;
const HOST = config.server.host || '0.0.0.0'; // LAN-reachable by design; see README for safety notes
server.listen(PORT, HOST, () => {
  console.log(`Switch Attack Defense Dashboard listening on port ${PORT} (host: ${HOST}).`);
  console.log(`Participants on your LAN should browse to http://<this-computer's-LAN-IP>:${PORT}`);
  console.log(`Do NOT port-forward this server or otherwise expose it to the public internet.`);
});

module.exports = { app, server, simState, engine, monitoring, rooms, sessions };
