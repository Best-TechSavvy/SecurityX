'use strict';
const { Interface } = require('./Interface');

let hostCounter = 0;

class Host {
  constructor({ ownerSessionToken, ownerLabel, ip }) {
    this.id = `host-${++hostCounter}`;
    this.ownerSessionToken = ownerSessionToken; // which session owns this device
    this.ownerLabel = ownerLabel;               // display name, e.g. "Participant-3"
    this.iface = new Interface({ ownerId: this.id, ip });
    this.online = true;           // false while disconnected within grace period
    this.offlineSince = null;
    this.removed = false;         // true once admin removal invalidates restoration
    this.registry = {
      // minimal, relevant subset of the adapter registry hierarchy
      'HKLM\\...\\Class\\{4D36E972}\\0001\\NetworkAddress': null
    };
  }

  goOffline() {
    this.online = false;
    this.offlineSince = Date.now();
  }

  goOnline() {
    this.online = true;
    this.offlineSince = null;
  }
}

module.exports = { Host };
