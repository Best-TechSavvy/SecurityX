'use strict';
let frameCounter = 0;

/**
 * Structured, protocol-aware frame object (not serialized bytes; byte
 * serialization/PCAP export is an optional later step per spec).
 */
function makeFrame({ srcMac, dstMac, etherType, vlan = 1, payload, ingressPortId, srcDeviceId }) {
  return {
    id: `frame-${++frameCounter}`,
    ts: Date.now(),
    srcMac,
    dstMac,
    etherType, // 'ARP' | 'IPv4-ICMP' | 'DTP'
    vlan,
    payload,
    ingressPortId,
    srcDeviceId
  };
}

module.exports = { makeFrame };
