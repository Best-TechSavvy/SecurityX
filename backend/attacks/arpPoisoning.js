'use strict';
const { arpReply, gratuitousArp } = require('../simulation/protocols/arp');

/** Attacker sends a forged ARP reply to a specific victim, claiming to be impersonatedIp. */
function sendForgedReply({ engine, attackerHost, victimHost, impersonatedIp }) {
  const msg = arpReply({
    senderMac: attackerHost.iface.effectiveMac,
    senderIp: impersonatedIp,
    targetMac: victimHost.iface.effectiveMac,
    targetIp: victimHost.iface.ip
  });
  return engine.processFrame({
    srcDeviceId: attackerHost.id,
    srcMac: attackerHost.iface.effectiveMac,
    dstMac: victimHost.iface.effectiveMac,
    etherType: 'ARP',
    payload: msg
  });
}

/** Broadcast (gratuitous) variant: poisons every host that currently has a cache entry for the IP. */
function sendGratuitous({ engine, attackerHost, impersonatedIp }) {
  const msg = gratuitousArp({ senderMac: attackerHost.iface.effectiveMac, senderIp: impersonatedIp });
  return engine.processFrame({
    srcDeviceId: attackerHost.id,
    srcMac: attackerHost.iface.effectiveMac,
    dstMac: 'ff:ff:ff:ff:ff:ff',
    etherType: 'ARP',
    payload: msg
  });
}

/** Bidirectional man-in-the-middle setup: poison victim<->gateway in both directions. */
function poisonBothDirections({ engine, attackerHost, hostA, hostB }) {
  const r1 = sendForgedReply({ engine, attackerHost, victimHost: hostA, impersonatedIp: hostB.iface.ip });
  const r2 = sendForgedReply({ engine, attackerHost, victimHost: hostB, impersonatedIp: hostA.iface.ip });
  return { r1, r2 };
}

module.exports = { sendForgedReply, sendGratuitous, poisonBothDirections };
