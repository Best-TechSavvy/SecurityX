'use strict';
const { dtpFrame } = require('../simulation/protocols/dtp');

/** Attacker's host pretends to be a switch requesting 'desirable' trunking. */
function negotiateTrunk({ engine, attackerHost, dtpType = 'desirable' }) {
  const msg = dtpFrame({ dtpType, senderMac: attackerHost.iface.effectiveMac });
  return engine.processFrame({
    srcDeviceId: attackerHost.id,
    srcMac: attackerHost.iface.effectiveMac,
    dstMac: '01:00:0c:cc:cc:cc', // Cisco DTP/CDP multicast
    etherType: 'DTP',
    payload: msg
  });
}

module.exports = { negotiateTrunk };
