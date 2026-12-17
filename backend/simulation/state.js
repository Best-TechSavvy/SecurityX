'use strict';
const { Switch } = require('./devices/Switch');

class SimState {
  constructor(simConfig) {
    this.simConfig = simConfig;
    this.switches = new Map();
    this.hosts = new Map();
    const sw1 = new Switch({
      name: 'SW1',
      portCount: 24,
      agingSeconds: simConfig.macTableDefaultAgingSeconds,
      capacity: simConfig.macTableDefaultCapacity
    });
    this.switches.set(sw1.id, sw1);
    this.defaultSwitchId = sw1.id;
  }

  getDefaultSwitch() {
    return this.switches.get(this.defaultSwitchId);
  }

  addHost(host) {
    this.hosts.set(host.id, host);
  }

  removeHost(hostId) {
    const host = this.hosts.get(hostId);
    if (!host) return;
    for (const sw of this.switches.values()) {
      const port = sw.getPortByDevice(hostId);
      if (port) sw.disconnectDevice(port.id);
    }
    this.hosts.delete(hostId);
  }

  snapshotForAdmin() {
    return {
      switches: [...this.switches.values()].map(sw => ({
        id: sw.id,
        name: sw.name,
        ports: [...sw.ports.values()].map(p => ({
          ...p,
          portSecurity: { ...p.portSecurity, secureMacs: [...p.portSecurity.secureMacs.keys()] }
        })),
        macTable: [...sw.macTable.entries()].map(([mac, e]) => ({ mac, ...e })),
        bindings: [...sw.ipMacBindings.entries()].map(([ip, b]) => ({ ip, ...b })),
        daiEnabledVlans: [...sw.daiEnabledVlans]
      })),
      hosts: [...this.hosts.values()].map(h => ({
        id: h.id, ownerLabel: h.ownerLabel, online: h.online, removed: h.removed,
        ip: h.iface.ip, hardwareMac: h.iface.hardwareMac,
        configuredMacOverride: h.iface.configuredMacOverride,
        effectiveMac: h.iface.effectiveMac, enabled: h.iface.enabled,
        switchPortId: h.iface.switchPortId
      }))
    };
  }

  snapshotForParticipant(hostId) {
    const host = this.hosts.get(hostId);
    if (!host) return null;
    const sw = this.getDefaultSwitch();
    const currentPort = sw.getPortByDevice(hostId);
    // A participant may only see which ports are free to move to (spec
    // section 4: "choose which switch port to connect to"), never other
    // participants' device details.
    const availablePorts = [...sw.ports.values()]
      .filter(p => !p.connectedDeviceId && p.enabled && !p.errDisabled)
      .map(p => ({ id: p.id, name: p.name }));
    return {
      id: host.id,
      ip: host.iface.ip,
      hardwareMac: host.iface.hardwareMac,
      configuredMacOverride: host.iface.configuredMacOverride,
      effectiveMac: host.iface.effectiveMac,
      enabled: host.iface.enabled,
      switchPortId: host.iface.switchPortId,
      switchId: sw.id,
      portName: currentPort ? currentPort.name : null,
      availablePorts,
      arpCache: [...host.iface.arpCache.entries()].map(([ip, e]) => ({ ip, ...e })),
      counters: host.iface.counters
    };
  }
}

module.exports = { SimState };
