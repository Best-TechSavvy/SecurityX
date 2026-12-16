'use strict';

function echoRequest({ srcIp, dstIp, seq }) {
  return { type: 'echo-request', srcIp, dstIp, seq };
}

function echoReply({ srcIp, dstIp, seq }) {
  return { type: 'echo-reply', srcIp, dstIp, seq };
}

module.exports = { echoRequest, echoReply };
