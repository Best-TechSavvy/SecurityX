'use strict';
const EventEmitter = require('events');
const { makeFrame } = require('./protocols/ethernet');

/**
 * The authoritative frame pipeline. Every piece of simulated traffic —
 * normal traffic, attack tool output, and defense checks — passes through
 * here. Attacks never bypass switch processing; defenses are not cosmetic.
 */
class Engine extends EventEmitter {
  constructor({ simState, monitoring, sessions, tickMs = 1000 }) {
    super();
    this.simState = simState;
    this.monitoring = monitoring;
    this.sessions = sessions;
    this.tickMs = tickMs;
    this._macLearnWindow = new Map(); // switchId -> [{ts}] recent new-MAC learns, for flood heuristic
    this._arpSightings = new Map();   // "vlan|ip" -> [{mac, ts}] recent sightings, for poisoning heuristic
    this._timer = null;
  }

  start() {
    this._timer = setInterval(() => this.tick(), this.tickMs);
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
  }

  tick() {
    const now = Date.now();
    for (const sw of this.simState.switches.values()) {
      sw.ageMacTable(now);
    }
    // disconnect grace-period expiry is handled by rooms/roomManager.js, which
    // calls into this engine's host lifecycle hooks; nothing time-based beyond
    // aging needs to happen in the core protocol tick.
    this.emit('tick', { ts: now });
  }

  _hostByMac(mac) {
    for (const h of this.simState.hosts.values()) {
      if (h.iface.effectiveMac === mac) return h;
    }
    return null;
  }

  /**
   * Submit one Ethernet frame for processing. srcDeviceId/ingressPortId must
   * reflect the device's *actual* assigned ingress port, even when srcMac is
   * forged — the switch always knows the true ingress port.
   */
  processFrame({ srcDeviceId, srcMac, dstMac, etherType, payload, vlan = 1 }) {
    const sw = this.simState.getDefaultSwitch();
    const port = sw.getPortByDevice(srcDeviceId);
    if (!port) return { delivered: false, reason: 'no-ingress-port' };
    if (!port.enabled || port.errDisabled) return { delivered: false, reason: 'port-down' };

    const frame = makeFrame({ srcMac, dstMac, etherType, vlan, payload, ingressPortId: port.id, srcDeviceId });
    port.stats.framesIn++;
    if (dstMac === 'ff:ff:ff:ff:ff:ff') port.stats.broadcastIn++;

    // 1. Source learning + Port Security
    const learnResult = sw.learn(srcMac, port.id, vlan);
    this._trackLearnRateForFloodHeuristic(sw, learnResult);
    if (!learnResult.allowed) {
      port.stats.drops++;
      this._alertForLearnViolation(sw, port, learnResult, frame);
      this.monitoring.captureFrame(frame, { dropped: true, dropReason: learnResult.violation?.type });
      this.emit('frame', frame);
      return { delivered: false, reason: learnResult.violation?.type };
    }

    // 2. Protocol-specific handling
    let dropped = false, dropReason = null;
    if (etherType === 'ARP') {
      const result = this._handleArp(sw, port, frame);
      dropped = result.dropped; dropReason = result.reason;
    } else if (etherType === 'DTP') {
      this._handleDtp(sw, port, frame);
      // DTP frames are control traffic between the attacker and the switch; not forwarded.
      this.monitoring.captureFrame(frame);
      this.emit('frame', frame);
      return { delivered: true };
    } else if (etherType === 'IPv4-ICMP') {
      this._handleIcmp(sw, frame);
    }

    this.monitoring.captureFrame(frame, dropped ? { dropped: true, dropReason } : {});
    this.emit('frame', frame);

    if (dropped) {
      port.stats.drops++;
      return { delivered: false, reason: dropReason };
    }

    // 3. Forwarding
    const destPorts = sw.resolveDestinationPorts(dstMac, vlan, port.id);
    for (const dp of destPorts) {
      dp.stats.framesOut++;
      const destHost = this.simState.hosts.get(dp.connectedDeviceId);
      if (destHost) destHost.iface.counters.framesReceived++;
    }
    return { delivered: true, destPorts: destPorts.map(p => p.id) };
  }

  _handleArp(sw, port, frame) {
    const { op, senderMac, senderIp, targetIp } = frame.payload;
    const daiResult = sw.checkDai(frame.vlan, port.id, senderIp, senderMac);
    if (!daiResult.ok) {
      this.monitoring.raiseAlert({
        severity: 'warning',
        indicators: [`ARP packet rejected by Dynamic ARP Inspection on ${port.name}`],
        evidence: { senderIp, senderMac, reason: daiResult.reason, port: port.name },
        switchId: sw.id, portId: port.id
      });
      this.monitoring.logEvent('DAI drop', { senderIp, senderMac, reason: daiResult.reason, portId: port.id });
      return { dropped: true, reason: `dai-${daiResult.reason}` };
    }

    // ARP poisoning heuristic: multiple distinct MACs claiming the same IP in a short window
    this._trackArpSightingForPoisonHeuristic(frame.vlan, senderIp, senderMac, sw, port);

    // Deliver: for a reply/gratuitous, update the *target* host's ARP cache (or, for
    // gratuitous/broadcast, every host — mirroring how a real, unprotected host
    // accepts unsolicited ARP replies).
    if (op === 'reply') {
      if (frame.dstMac === 'ff:ff:ff:ff:ff:ff' || frame.payload.gratuitous) {
        for (const h of this.simState.hosts.values()) {
          h.iface.updateArpCache(senderIp, senderMac, 'gratuitous');
        }
      } else {
        const target = this._hostByMac(frame.dstMac);
        if (target) target.iface.updateArpCache(senderIp, senderMac, 'reply');
      }
    } else if (op === 'request') {
      // Any host sees requests and may opportunistically learn sender mapping (real hosts do this).
      const target = this._hostByMac(frame.dstMac) || this._hostByIp(targetIp);
      if (target) target.iface.updateArpCache(senderIp, senderMac, 'request');
    }
    return { dropped: false };
  }

  _hostByIp(ip) {
    for (const h of this.simState.hosts.values()) if (h.iface.ip === ip) return h;
    return null;
  }

  _handleIcmp(sw, frame) {
    const { type, dstIp } = frame.payload;
    if (type !== 'echo-request') return;
    const target = this._hostByIp(dstIp);
    if (!target || !target.online || !target.iface.enabled) return;
    // BUGFIX: only reply if this frame was actually L2-addressed to this host.
    // Without this check, ARP poisoning never affects ping outcomes, because
    // the "destination" would answer regardless of which MAC the frame was
    // sent to — defeating acceptance criterion 6 (poisoning must be able to
    // redirect traffic, and DAI must be able to stop it).
    if (frame.dstMac !== target.iface.effectiveMac) return;

    const requester = this._hostByMac(frame.srcMac);
    if (!requester) return;
    // The reply is addressed using whatever MAC the *target* currently
    // believes belongs to the requester's IP — i.e. its own (possibly
    // poisoned) ARP cache, not the frame's literal srcMac. This is what
    // makes ARP poisoning observably redirect the return path.
    const believedMac = target.iface.arpCache.get(frame.payload.srcIp)?.mac || frame.srcMac;
    this.processFrame({
      srcDeviceId: target.id,
      srcMac: target.iface.effectiveMac,
      dstMac: believedMac,
      etherType: 'IPv4-ICMP',
      vlan: frame.vlan,
      payload: { type: 'echo-reply', srcIp: dstIp, dstIp: frame.payload.srcIp, seq: frame.payload.seq }
    });
  }

  _handleDtp(sw, port, frame) {
    const formed = sw.receiveDtp(port.id, frame.payload.dtpType);
    if (formed) {
      this.monitoring.raiseAlert({
        severity: 'critical',
        indicators: [`Trunk formed on ${port.name} via DTP negotiation`],
        evidence: { port: port.name, dtpMode: port.dtp, negotiatedWith: frame.payload.dtpType, srcMac: frame.srcMac },
        switchId: sw.id, portId: port.id
      });
    }
  }

  _trackLearnRateForFloodHeuristic(sw, learnResult) {
    if (!learnResult.allowed) return;
    const key = sw.id;
    const arr = this._macLearnWindow.get(key) || [];
    const now = Date.now();
    arr.push(now);
    const windowed = arr.filter(ts => now - ts < 5000);
    this._macLearnWindow.set(key, windowed);
    if (windowed.length >= 30) { // 30 new MACs learned within 5s -> likely flooding
      this.monitoring.raiseAlert({
        severity: 'critical',
        indicators: [`Rapid MAC table growth on ${sw.name}: ${windowed.length} new addresses in 5s`],
        evidence: { newMacCount: windowed.length, windowMs: 5000, macTableSize: sw.macTable.size },
        switchId: sw.id
      });
      this._macLearnWindow.set(key, []); // avoid alert storm; reset window
    }
  }

  _trackArpSightingForPoisonHeuristic(vlan, ip, mac, sw, port) {
    const key = `${vlan}|${ip}`;
    const arr = this._arpSightings.get(key) || [];
    const now = Date.now();
    arr.push({ mac, ts: now });
    const windowed = arr.filter(s => now - s.ts < 10000);
    this._arpSightings.set(key, windowed);
    const distinctMacs = new Set(windowed.map(s => s.mac));
    if (distinctMacs.size >= 2) {
      this.monitoring.raiseAlert({
        severity: 'warning',
        indicators: [`Conflicting ARP mappings observed for ${ip}`],
        evidence: { ip, macsClaimed: [...distinctMacs], windowMs: 10000, port: port.name },
        switchId: sw.id, portId: port.id
      });
      this._arpSightings.set(key, []); // avoid alert storm
    }
  }

  _alertForLearnViolation(sw, port, learnResult, frame) {
    const v = learnResult.violation;
    if (!v) return;
    if (v.type === 'max-exceeded' || v.type === 'mac-moved') {
      this.monitoring.raiseAlert({
        severity: v.mode === 'shutdown' ? 'critical' : 'warning',
        indicators: [`Port Security violation on ${port.name} (${v.type}, mode=${v.mode})`],
        evidence: { mac: v.mac, port: port.name, violationMode: v.mode, totalViolations: port.portSecurity.violationCount },
        switchId: sw.id, portId: port.id
      });
    } else if (v.type === 'table-full') {
      this.monitoring.raiseAlert({
        severity: 'critical',
        indicators: [`MAC address table on ${sw.name} is full (capacity ${sw.capacity})`],
        evidence: { capacity: sw.capacity },
        switchId: sw.id
      });
    }
  }
}

module.exports = { Engine };
