'use strict';

let switchCounter = 0;
let portCounter = 0;

function makePort(number) {
  return {
    id: `port-${++portCounter}`,
    number,
    name: `Fa0/${number}`,
    connectedDeviceId: null,     // host id or null
    enabled: true,               // administratively up/down (err-disabled uses this too)
    errDisabled: false,
    mode: 'access',               // 'access' | 'trunk'
    accessVlan: 1,
    trunkAllowedVlans: [1],
    dtp: 'dynamic-auto',          // 'access' | 'trunk' | 'dynamic-auto' | 'dynamic-desirable' | 'nonegotiate'
    trunkFormed: false,           // actual negotiated/static state
    portSecurity: {
      enabled: false,
      maximum: 1,
      violationMode: 'shutdown',  // 'shutdown' | 'restrict' | 'protect'
      secureMacs: new Map(),      // mac -> learnedAt
      violationCount: 0
    },
    daiTrusted: false,            // Dynamic ARP Inspection: trust this port's ARP traffic
    dhcpSnoopingTrusted: false,
    stats: { framesIn: 0, framesOut: 0, drops: 0, violations: 0, broadcastIn: 0 }
  };
}

class Switch {
  constructor({ name = 'SW1', portCount = 24, agingSeconds = 300, capacity = 8192 } = {}) {
    this.id = `sw-${++switchCounter}`;
    this.name = name;
    this.ports = new Map();
    for (let i = 1; i <= portCount; i++) {
      const p = makePort(i);
      this.ports.set(p.id, p);
    }
    this.macTable = new Map(); // mac -> { port_id, vlan, learnedAt, secure }
    this.agingSeconds = agingSeconds;
    this.capacity = capacity;
    // DAI / DHCP snooping bindings, keyed by ip -> {mac, vlan, port_id, type}
    this.ipMacBindings = new Map();
    this.daiEnabledVlans = new Set();
    this.dhcpSnoopingEnabledVlans = new Set();
  }

  getPortByDevice(deviceId) {
    for (const p of this.ports.values()) if (p.connectedDeviceId === deviceId) return p;
    return null;
  }

  connectDevice(portId, deviceId) {
    const p = this.ports.get(portId);
    if (!p) throw new Error('No such port');
    if (p.connectedDeviceId && p.connectedDeviceId !== deviceId) {
      throw new Error('Port already in use');
    }
    p.connectedDeviceId = deviceId;
  }

  disconnectDevice(portId) {
    const p = this.ports.get(portId);
    if (p) p.connectedDeviceId = null;
  }

  findFreePort() {
    for (const p of this.ports.values()) {
      if (!p.connectedDeviceId && p.enabled && !p.errDisabled) return p;
    }
    return null;
  }

  /** Learn a source MAC on an ingress port, applying Port Security rules. Returns {allowed, violation}. */
  learn(srcMac, portId, vlan) {
    const port = this.ports.get(portId);
    if (!port) return { allowed: false, violation: null };

    const existing = this.macTable.get(srcMac);

    if (port.portSecurity.enabled) {
      const alreadySecuredHere = port.portSecurity.secureMacs.has(srcMac);
      if (!alreadySecuredHere) {
        if (port.portSecurity.secureMacs.size >= port.portSecurity.maximum) {
          return this._violate(port, srcMac, 'max-exceeded');
        }
        // if this mac is secured on a DIFFERENT port, that's a movement/spoof violation
        for (const other of this.ports.values()) {
          if (other.id !== port.id && other.portSecurity.secureMacs.has(srcMac)) {
            return this._violate(port, srcMac, 'mac-moved');
          }
        }
        port.portSecurity.secureMacs.set(srcMac, Date.now());
      } else {
        port.portSecurity.secureMacs.set(srcMac, Date.now());
      }
    }

    if (this.capacity && this.macTable.size >= this.capacity && !existing) {
      return { allowed: false, violation: { type: 'table-full' } };
    }

    this.macTable.set(srcMac, { portId, vlan, learnedAt: Date.now(), secure: port.portSecurity.enabled });
    return { allowed: true, violation: null };
  }

  _violate(port, mac, reason) {
    port.portSecurity.violationCount++;
    port.stats.violations++;
    const mode = port.portSecurity.violationMode;
    if (mode === 'shutdown') {
      port.errDisabled = true;
      port.enabled = false;
    }
    // 'restrict' and 'protect' both drop the offending frame; 'restrict' also logs/alerts (handled by caller).
    return { allowed: false, violation: { type: reason, mode, portId: port.id, mac } };
  }

  /** Decide destination port(s) for a frame: unicast known -> single port; else flood within VLAN. */
  resolveDestinationPorts(dstMac, vlan, ingressPortId) {
    if (dstMac === 'ff:ff:ff:ff:ff:ff') {
      return this._vlanPorts(vlan).filter(p => p.id !== ingressPortId);
    }
    const entry = this.macTable.get(dstMac);
    if (entry && entry.vlan === vlan) {
      return entry.portId === ingressPortId ? [] : [this.ports.get(entry.portId)];
    }
    // unknown unicast: flood within VLAN
    return this._vlanPorts(vlan).filter(p => p.id !== ingressPortId);
  }

  _vlanPorts(vlan) {
    return [...this.ports.values()].filter(p => {
      if (p.errDisabled || !p.enabled) return false;
      if (p.mode === 'trunk' && p.trunkFormed) return p.trunkAllowedVlans.includes(vlan);
      return p.accessVlan === vlan;
    });
  }

  ageMacTable(nowMs = Date.now()) {
    for (const [mac, entry] of this.macTable) {
      if (!entry.secure && (nowMs - entry.learnedAt) / 1000 > this.agingSeconds) {
        this.macTable.delete(mac);
      }
    }
  }

  /** DTP negotiation: decide whether a received DTP frame forms a trunk on this port. */
  receiveDtp(portId, dtpType) {
    const port = this.ports.get(portId);
    if (!port) return false;
    if (port.dtp === 'nonegotiate' || port.dtp === 'access') return false;
    if (port.dtp === 'trunk') { port.mode = 'trunk'; port.trunkFormed = true; return true; }
    if (port.dtp === 'dynamic-auto') {
      if (dtpType === 'desirable' || dtpType === 'trunk') {
        port.mode = 'trunk'; port.trunkFormed = true; return true;
      }
      return false;
    }
    if (port.dtp === 'dynamic-desirable') {
      port.mode = 'trunk'; port.trunkFormed = true; return true;
    }
    return false;
  }

  setStaticAccess(portId, vlan) {
    const port = this.ports.get(portId);
    if (!port) return;
    port.mode = 'access';
    port.accessVlan = vlan;
    port.trunkFormed = false;
  }

  setNonegotiate(portId, enabled) {
    const port = this.ports.get(portId);
    if (!port) return;
    port.dtp = enabled ? 'nonegotiate' : 'dynamic-auto';
    if (enabled) port.trunkFormed = (port.mode === 'trunk'); // static trunk only, no dynamic renegotiation
  }

  addBinding(ip, mac, vlan, portId, type = 'static') {
    this.ipMacBindings.set(ip, { mac, vlan, portId, type, addedAt: Date.now() });
  }

  checkDai(vlan, portId, senderIp, senderMac) {
    const port = this.ports.get(portId);
    if (!this.daiEnabledVlans.has(vlan)) return { ok: true, reason: 'dai-not-enabled' };
    if (port && port.daiTrusted) return { ok: true, reason: 'trusted-port' };
    const binding = this.ipMacBindings.get(senderIp);
    if (!binding) return { ok: false, reason: 'no-binding' };
    if (binding.mac !== senderMac) return { ok: false, reason: 'mac-mismatch' };
    if (binding.vlan !== vlan) return { ok: false, reason: 'vlan-mismatch' };
    return { ok: true, reason: 'binding-valid' };
  }
}

module.exports = { Switch, makePort };
