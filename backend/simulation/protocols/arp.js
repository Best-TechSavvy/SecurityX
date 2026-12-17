'use strict';

function arpRequest({ senderMac, senderIp, targetIp }) {
  return { op: 'request', senderMac, senderIp, targetMac: '00:00:00:00:00:00', targetIp };
}

function arpReply({ senderMac, senderIp, targetMac, targetIp }) {
  return { op: 'reply', senderMac, senderIp, targetMac, targetIp };
}

/** Gratuitous ARP: sender announces its own mapping unsolicited (used legitimately and offensively). */
function gratuitousArp({ senderMac, senderIp }) {
  return { op: 'reply', senderMac, senderIp, targetMac: 'ff:ff:ff:ff:ff:ff', targetIp: senderIp, gratuitous: true };
}

module.exports = { arpRequest, arpReply, gratuitousArp };
