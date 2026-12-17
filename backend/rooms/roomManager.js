'use strict';
// New file (not supplied by the author). Owns the participant <-> virtual
// host lifecycle described in Master_prompt.md section 3-4: join-with-room-
// code, disconnect grace period (default 5 minutes), reconnect restoration,
// and administrator-initiated removal that invalidates restoration.
const { Host } = require('../simulation/devices/Host');

class RoomManager {
  constructor({ simState, sessions, monitoring, graceMs = 5 * 60 * 1000 }) {
    this.simState = simState;
    this.sessions = sessions;
    this.monitoring = monitoring;
    this.graceMs = graceMs;
    this._ipCounter = 1;
    this._graceTimers = new Map(); // hostId -> Timeout
  }

  _nextIp() {
    const n = this._ipCounter++;
    return `10.0.${Math.floor((n - 1) / 254)}.${((n - 1) % 254) + 1}`;
  }

  /** Participant joins fresh, or restores their previous device if the session already owns one. */
  joinOrRestore(session) {
    if (session.deviceId) {
      const existing = this.simState.hosts.get(session.deviceId);
      if (existing && !existing.removed) {
        this._clearGraceTimer(existing.id);
        existing.goOnline();
        return existing;
      }
      session.deviceId = null; // stale reference (removed or expired) — issue a fresh host below
    }

    const host = new Host({
      ownerSessionToken: session.token,
      ownerLabel: `Participant-${session.token.slice(0, 6)}`,
      ip: this._nextIp()
    });
    this.simState.addHost(host);

    const sw = this.simState.getDefaultSwitch();
    const port = sw.findFreePort();
    if (port) {
      sw.connectDevice(port.id, host.id);
      host.iface.switchPortId = port.id;
    }

    session.deviceId = host.id;
    this.monitoring.logEvent('Participant joined', { hostId: host.id });
    return host;
  }

  /** Called when a participant's websocket closes: start the disconnect grace period. */
  handleDisconnect(host) {
    host.goOffline();
    this._clearGraceTimer(host.id);
    const timer = setTimeout(() => {
      this._graceTimers.delete(host.id);
      if (!host.online) {
        this.simState.removeHost(host.id);
        this.monitoring.logEvent('Participant device removed after grace period expired', { hostId: host.id });
      }
    }, this.graceMs);
    if (typeof timer.unref === 'function') timer.unref();
    this._graceTimers.set(host.id, timer);
  }

  /** Administrator removes a device; its owning session can no longer restore it. */
  adminRemove(hostId) {
    const host = this.simState.hosts.get(hostId);
    if (host) host.removed = true;
    this._clearGraceTimer(hostId);
    this.simState.removeHost(hostId);
    this.monitoring.logEvent('Administrator removed device', { hostId });
  }

  /** Normal User chooses which switch port to connect to (spec section 4). */
  selectPort(host, portId) {
    const sw = this.simState.getDefaultSwitch();
    const port = sw.ports.get(portId);
    if (!port) throw new Error('No such port');
    if (port.connectedDeviceId && port.connectedDeviceId !== host.id) {
      throw new Error('Port already in use by another device');
    }
    const currentPort = sw.getPortByDevice(host.id);
    if (currentPort) sw.disconnectDevice(currentPort.id);
    sw.connectDevice(port.id, host.id);
    host.iface.switchPortId = port.id;
    return port;
  }

  _clearGraceTimer(hostId) {
    const t = this._graceTimers.get(hostId);
    if (t) {
      clearTimeout(t);
      this._graceTimers.delete(hostId);
    }
  }
}

module.exports = { RoomManager };
