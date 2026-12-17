'use strict';

/** dtpType: 'desirable' | 'auto' | 'trunk' — what the (possibly spoofed) sender claims to be. */
function dtpFrame({ dtpType, senderMac }) {
  return { dtpType, senderMac };
}

module.exports = { dtpFrame };
