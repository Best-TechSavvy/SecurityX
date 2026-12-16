'use strict';
let ifaceCounter = 0;

function randomMac() {
  // Locally administered, unicast: set bit pattern xxxxxx10 on first octet.
  const bytes = Array.from({ length: 6 }, () => Math.floor(Math.random() * 256));
  bytes[0] = (bytes[0] & 0b11111100) | 0b00000010;
  return bytes.map(b => b.toString(16).padStart(2, '0')).join(':');
}

class Interface {
  constructor({ ownerId, hardwareMac = randomMac(), ip = null }) {
    this.id = `if-${++ifaceCounter}`;
    this.ownerId = ownerId;
    this.hardwareMac = hardwareMac;       // burned-in MAC, never changes
    this.configuredMacOverride = null;    // set via Registry Editor; not yet applied
    this.effectiveMac = hardwareMac;      // MAC actually used on the wire until "apply"
    this.ip = ip;
    this.enabled = true;
    this.switchPortId = null;             // which switch port this plugs into
    this.arpCache = new Map();            // ip -> { mac, learnedAt, source: 'reply'|'request'|'gratuitous' }
    this.counters = { framesSent: 0, framesReceived: 0 };
  }

  setRegistryOverride(mac) {
    this.configuredMacOverride = mac; // "configured" value only, per spec; NOT yet effective
  }

  /** Disable then re-enable adapter to apply the configured override — mirrors real NIC behavior. */
  applyOverride() {
    if (this.configuredMacOverride) {
      this.effectiveMac = this.configuredMacOverride;
    } else {
      this.effectiveMac = this.hardwareMac;
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
  }

  updateArpCache(ip, mac, source) {
    this.arpCache.set(ip, { mac, learnedAt: Date.now(), source });
  }
}

module.exports = { Interface, randomMac };
