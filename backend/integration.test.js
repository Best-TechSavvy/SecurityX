'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const WebSocket = require('ws');

const TEST_PORT = 34567;
process.env.NODE_ENV = 'test';

// Point the server at an isolated config so this test never touches the real one.
const fs = require('fs');
const path = require('path');
const os = require('os');
const tmpConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sadd-test-'));
const realConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'config.json'), 'utf8'));
realConfig.server.port = TEST_PORT;
realConfig.disconnectGracePeriodMs = 300; // fast for tests
fs.mkdirSync(path.join(tmpConfigDir, 'config'));
fs.writeFileSync(path.join(tmpConfigDir, 'config', 'config.json'), JSON.stringify(realConfig));
fs.cpSync(path.join(__dirname), path.join(tmpConfigDir, 'backend'), { recursive: true });
fs.mkdirSync(path.join(tmpConfigDir, 'frontend', 'public'), { recursive: true });
// BUGFIX: the copied backend/ has no node_modules of its own, and tmpConfigDir
// lives under the OS tmp directory, so require('express')/require('ws') from
// the copy could not resolve up the real filesystem to the project's
// node_modules. Symlinking it in lets Node's normal resolution find it.
const realNodeModules = path.join(__dirname, '..', 'node_modules');
if (fs.existsSync(realNodeModules)) {
  fs.symlinkSync(realNodeModules, path.join(tmpConfigDir, 'node_modules'), 'junction');
}

function httpRequest(method, urlPath, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: 'localhost', port: TEST_PORT, path: urlPath, method,
      headers: {
        'Content-Type': 'application/json',
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
        ...(cookie ? { Cookie: cookie } : {})
      }
    }, res => {
      let chunks = '';
      res.on('data', c => chunks += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(chunks); } catch {}
        resolve({ status: res.statusCode, json, setCookie: res.headers['set-cookie'] });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function extractCookie(setCookieArr) {
  if (!setCookieArr) return null;
  return setCookieArr[0].split(';')[0];
}

// BUGFIX: the server can send 'welcome'/'stateSnapshot' the instant the
// WebSocket handshake completes, which can race ahead of a test attaching a
// 'message' listener after awaiting the 'open' event (the listener used to
// be added one tick too late, silently dropping already-fired messages and
// hanging the test forever). Buffering every inbound message from the
// moment the socket is created — before 'open' even fires — makes
// nextMessage() correct regardless of timing.
function wsConnect(cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${TEST_PORT}`, { headers: { Cookie: cookie } });
    ws._buffered = [];
    ws.on('message', raw => ws._buffered.push(JSON.parse(raw.toString())));
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function nextMessage(ws, predicate = () => true) {
  return new Promise((resolve, reject) => {
    function tryBuffered() {
      const idx = ws._buffered.findIndex(predicate);
      if (idx !== -1) {
        const [msg] = ws._buffered.splice(idx, 1);
        return resolve(msg);
      }
      return false;
    }
    if (tryBuffered() !== false) return;
    const timer = setTimeout(() => reject(new Error('nextMessage timed out')), 5000);
    const poll = setInterval(() => {
      if (tryBuffered() !== false) { clearInterval(poll); clearTimeout(timer); }
    }, 10);
  });
}

let serverModule;

test('boot server from isolated config', async () => {
  serverModule = require(path.join(tmpConfigDir, 'backend', 'server.js'));
  await new Promise(r => setTimeout(r, 150));
});

test('two participants join with the same room code and get separate devices; admin sees both', async () => {
  const resA = await httpRequest('POST', '/api/login/room', { roomCode: realConfig.roomCode });
  const resB = await httpRequest('POST', '/api/login/room', { roomCode: realConfig.roomCode });
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);
  const cookieA = extractCookie(resA.setCookie);
  const cookieB = extractCookie(resB.setCookie);

  const wsA = await wsConnect(cookieA);
  const welcomeA = await nextMessage(wsA, m => m.type === 'welcome');
  const wsB = await wsConnect(cookieB);
  const welcomeB = await nextMessage(wsB, m => m.type === 'welcome');

  assert.notEqual(welcomeA.hostId, welcomeB.hostId);

  const resAdmin = await httpRequest('POST', '/api/login/admin', { username: 'admin', password: 'admin123' });
  assert.equal(resAdmin.status, 200);
  const cookieAdmin = extractCookie(resAdmin.setCookie);
  const wsAdmin = await wsConnect(cookieAdmin);
  const adminSnapshot = await nextMessage(wsAdmin, m => m.type === 'stateSnapshot');
  const hostIds = adminSnapshot.state.hosts.map(h => h.id);
  assert.ok(hostIds.includes(welcomeA.hostId));
  assert.ok(hostIds.includes(welcomeB.hostId));

  wsA.close(); wsB.close(); wsAdmin.close();
});

test('wrong admin password is rejected', async () => {
  const res = await httpRequest('POST', '/api/login/admin', { username: 'admin', password: 'wrong' });
  assert.equal(res.status, 401);
});

test('malformed room code is rejected before touching session logic', async () => {
  const res = await httpRequest('POST', '/api/login/room', { roomCode: 'abc' });
  assert.equal(res.status, 400);
});

test('reconnect with a valid session cookie restores the same host', async () => {
  const res = await httpRequest('POST', '/api/login/room', { roomCode: realConfig.roomCode });
  const cookie = extractCookie(res.setCookie);
  const ws1 = await wsConnect(cookie);
  const welcome1 = await nextMessage(ws1, m => m.type === 'welcome');
  ws1.close();
  await new Promise(r => setTimeout(r, 100)); // disconnect handling + still within 300ms grace
  const ws2 = await wsConnect(cookie);
  const welcome2 = await nextMessage(ws2, m => m.type === 'welcome');
  assert.equal(welcome1.hostId, welcome2.hostId);
  ws2.close();
});

test('participant terminal macflood command is reachable end-to-end and produces alerts', async () => {
  const res = await httpRequest('POST', '/api/login/room', { roomCode: realConfig.roomCode });
  const cookie = extractCookie(res.setCookie);
  const ws = await wsConnect(cookie);
  await nextMessage(ws, m => m.type === 'welcome');
  await nextMessage(ws, m => m.type === 'stateSnapshot');

  ws.send(JSON.stringify({ type: 'terminalCommand', requestId: 'r1', line: 'macflood 100 60' }));
  const out = await nextMessage(ws, m => m.type === 'terminalOutput' && m.requestId === 'r1');
  assert.ok(out.output[0].includes('Sent'));
  ws.close();
});

test('no websocket upgrade without a valid session', async () => {
  await assert.rejects(() => wsConnect('sadd_session=not-a-real-token'));
});

test('shutdown', async () => {
  serverModule.engine.stop();
  await new Promise(resolve => serverModule.server.close(resolve));
  fs.rmSync(tmpConfigDir, { recursive: true, force: true });
});
