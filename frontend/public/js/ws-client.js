'use strict';
/* Thin wrapper around the one WebSocket connection each client holds.
   Server intents/events are documented in backend/ws/protocol.js. */
function createClient({ onEvent, onStatus }) {
  let ws = null;
  let reqCounter = 0;
  const pending = new Map(); // requestId -> {resolve, reject}

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);
    onStatus && onStatus('connecting');

    ws.addEventListener('open', () => onStatus && onStatus('online'));
    ws.addEventListener('close', () => {
      onStatus && onStatus('offline');
      setTimeout(connect, 1500); // simple auto-reconnect; session cookie restores the same host
    });
    ws.addEventListener('error', () => {});
    ws.addEventListener('message', raw => {
      let msg;
      try { msg = JSON.parse(raw.data); } catch { return; }
      if (msg.requestId && pending.has(msg.requestId)) {
        pending.get(msg.requestId).resolve(msg);
        pending.delete(msg.requestId);
      }
      onEvent && onEvent(msg);
    });
  }

  function send(type, fields = {}) {
    const requestId = `r${++reqCounter}`;
    const payload = { type, requestId, ...fields };
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
    return requestId;
  }

  /** Send and resolve with the first response carrying the same requestId. */
  function request(type, fields = {}, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const requestId = send(type, fields);
      pending.set(requestId, { resolve, reject });
      setTimeout(() => {
        if (pending.has(requestId)) {
          pending.delete(requestId);
          reject(new Error('Request timed out'));
        }
      }, timeoutMs);
    });
  }

  connect();
  return { send, request };
}

async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour12: false });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
