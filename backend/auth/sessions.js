'use strict';
// New file (not supplied by the author): in-memory session store shared by
// the HTTP login routes and the WebSocket upgrade handshake. A session is
// deliberately lightweight — it is NOT the device/host itself (see
// rooms/roomManager.js), only the authenticated identity that a device gets
// attached to, so a browser refresh can reconnect to the same host.
const crypto = require('crypto');

class SessionManager {
  constructor({ ttlMs = 1000 * 60 * 60 * 12 } = {}) { // 12h idle expiry
    this.sessions = new Map();
    this.ttlMs = ttlMs;
  }

  createSession({ role }) {
    if (role !== 'admin' && role !== 'participant') throw new Error('Invalid role');
    const token = crypto.randomBytes(24).toString('hex');
    const session = {
      token,
      role,
      deviceId: null,     // the host id this session currently owns (participants only)
      connected: false,   // true while a websocket is live for this session
      createdAt: Date.now(),
      lastSeen: Date.now()
    };
    this.sessions.set(token, session);
    return session;
  }

  get(token) {
    if (!token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (Date.now() - session.lastSeen > this.ttlMs) {
      this.sessions.delete(token);
      return null;
    }
    return session;
  }

  touch(token) {
    const session = this.sessions.get(token);
    if (session) session.lastSeen = Date.now();
  }

  destroy(token) {
    this.sessions.delete(token);
  }
}

module.exports = { SessionManager };
