'use strict';

const MAX_RATE_PPS = 200;     // resource limit: packets per second per attacker
const MAX_DURATION_S = 10;    // resource limit: max single synchronous burst

function randomForgedMac() {
  const bytes = Array.from({ length: 6 }, () => Math.floor(Math.random() * 256));
  bytes[0] = (bytes[0] & 0b11111100) | 0b00000010;
  return bytes.map(b => b.toString(16).padStart(2, '0')).join(':');
}

/**
 * Runs a bounded burst of forged-source frames through the real frame
 * pipeline (engine.processFrame), so MAC table growth, capacity limits,
 * and Port Security are genuinely exercised — not simulated by shortcut.
 */
function runMacFloodBurst({ engine, host, rate = 50, count = 200 }) {
  rate = Math.min(Math.max(1, rate), MAX_RATE_PPS);
  count = Math.min(Math.max(1, count), MAX_RATE_PPS * MAX_DURATION_S);
  const results = [];
  for (let i = 0; i < count; i++) {
    const mac = randomForgedMac();
    const r = engine.processFrame({
      srcDeviceId: host.id,
      srcMac: mac,
      dstMac: 'ff:ff:ff:ff:ff:ff',
      etherType: 'ARP',
      payload: { op: 'request', senderMac: mac, senderIp: `10.0.${Math.floor(i / 254)}.${(i % 254) + 1}`, targetIp: '0.0.0.0' }
    });
    results.push({ mac, delivered: r.delivered, reason: r.reason });
  }
  return { sent: count, rate, delivered: results.filter(r => r.delivered).length, dropped: results.filter(r => !r.delivered).length };
}

module.exports = { runMacFloodBurst, MAX_RATE_PPS, MAX_DURATION_S };
