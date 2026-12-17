'use strict';
const macFlooding = require('../attacks/macFlooding');
const arpPoisoning = require('../attacks/arpPoisoning');
const dtpAbuse = require('../attacks/dtpAbuse');
const { arpRequest } = require('../simulation/protocols/arp');
const { echoRequest } = require('../simulation/protocols/icmp');

/**
 * Executes one participant terminal command against this participant's own
 * host only. All traffic still goes through engine.processFrame — commands
 * never write authoritative state directly.
 */
function runCommand({ line, engine, simState, host }) {
  const t = line.trim().split(/\s+/).filter(Boolean);
  const cmd = (t[0] || '').toLowerCase();

  if (!host.online) return ['Device is offline.'];

  switch (cmd) {
    case 'help':
      return [
        'Available commands:',
        '  ipconfig                         show adapter IP/MAC state',
        '  arp -a                           show ARP cache',
        '  ping <ip>                        send an ICMP echo request',
        '  macflood [rate] [count]          flood the switch with forged-source frames',
        '  arpspoof <target-ip> <spoof-ip>  send a forged ARP reply',
        '  dtpflood [desirable|auto|trunk]  attempt DTP trunk negotiation'
      ];
    case 'ipconfig':
      return [
        `Effective MAC : ${host.iface.effectiveMac}`,
        `Hardware MAC  : ${host.iface.hardwareMac}`,
        `Configured override : ${host.iface.configuredMacOverride || '(none)'}`,
        `IPv4 Address  : ${host.iface.ip}`,
        `Adapter       : ${host.iface.enabled ? 'enabled' : 'disabled'}`
      ];
    case 'arp':
      if (t[1] === '-a') {
        const lines = ['Internet Address      Physical Address      Type'];
        for (const [ip, e] of host.iface.arpCache) {
          lines.push(`${ip.padEnd(22)}${e.mac.padEnd(23)}${e.source}`);
        }
        return lines;
      }
      return ['Usage: arp -a'];
    case 'ping': {
      const target = t[1];
      if (!target) return ['Usage: ping <ip>'];
      // Resolve via ARP first if unknown (mirrors a real stack), then send ICMP.
      if (!host.iface.arpCache.has(target)) {
        const targetHost = [...simState.hosts.values()].find(h => h.iface.ip === target);
        if (targetHost) {
          engine.processFrame({
            srcDeviceId: host.id, srcMac: host.iface.effectiveMac, dstMac: 'ff:ff:ff:ff:ff:ff',
            etherType: 'ARP', payload: arpRequest({ senderMac: host.iface.effectiveMac, senderIp: host.iface.ip, targetIp: target })
          });
        }
      }
      const entry = host.iface.arpCache.get(target);
      if (!entry) return [`Request timed out. (no ARP resolution for ${target})`];
      engine.processFrame({
        srcDeviceId: host.id, srcMac: host.iface.effectiveMac, dstMac: entry.mac,
        etherType: 'IPv4-ICMP', payload: echoRequest({ srcIp: host.iface.ip, dstIp: target, seq: 1 })
      });
      return [`Reply attempt sent to ${target} via ${entry.mac} (check Network Monitor / packet inspector for delivery).`];
    }
    case 'macflood': {
      const rate = Number(t[1]) || 50;
      const count = Number(t[2]) || 200;
      const result = macFlooding.runMacFloodBurst({ engine, host, rate, count });
      return [`Sent ${result.sent} forged-source frames at ~${result.rate}/s. Delivered ${result.delivered}, dropped ${result.dropped}.`];
    }
    case 'arpspoof': {
      const targetIp = t[1], spoofIp = t[2];
      if (!targetIp || !spoofIp) return ['Usage: arpspoof <target-ip> <spoof-ip>'];
      const victim = [...simState.hosts.values()].find(h => h.iface.ip === targetIp);
      if (!victim) return [`No host at ${targetIp}`];
      arpPoisoning.sendForgedReply({ engine, attackerHost: host, victimHost: victim, impersonatedIp: spoofIp });
      return [`Sent forged ARP reply to ${targetIp}, claiming to be ${spoofIp}.`];
    }
    case 'dtpflood': {
      const dtpType = t[1] || 'desirable';
      dtpAbuse.negotiateTrunk({ engine, attackerHost: host, dtpType });
      return [`Sent DTP ${dtpType} negotiation frame.`];
    }
    default:
      return [`Unknown command: ${cmd}. Type 'help' for a list.`];
  }
}

module.exports = { runCommand };
