'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SimState } = require('../simulation/state');
const { Engine } = require('../simulation/engine');
const { Host } = require('../simulation/devices/Host');
const { MonitoringCenter } = require('../monitoring/logs');
const macSpoofing = require('./macSpoofing');
const { runMacFloodBurst, MAX_RATE_PPS, MAX_DURATION_S } = require('./macFlooding');
const arpPoisoning = require('./arpPoisoning');
const dtpAbuse = require('./dtpAbuse');

function makeTestbed() {
  const simState = new SimState({ macTableDefaultAgingSeconds: 300, macTableDefaultCapacity: 8192 });
  const monitoring = new MonitoringCenter({ alertLogSize: 200, captureBufferSize: 1000 });
  const engine = new Engine({ simState, monitoring, sessions: null, tickMs: 1000 });
  const sw = simState.getDefaultSwitch();
  return { simState, monitoring, engine, sw };
}
function attachHost(simState, sw, ip) {
  const host = new Host({ ownerSessionToken: 't', ownerLabel: ip, ip });
  simState.addHost(host);
  const port = sw.findFreePort();
  sw.connectDevice(port.id, host.id);
  host.iface.switchPortId = port.id;
  return { host, port };
}

test('MAC spoofing: override stays configured-only until adapter is applied', () => {
  const { simState, sw } = makeTestbed();
  const { host } = attachHost(simState, sw, '10.0.0.5');
  const originalMac = host.iface.effectiveMac;
  macSpoofing.setRegistryOverride(host, 'DE:AD:BE:EF:00:01');
  assert.equal(host.iface.effectiveMac, originalMac); // not yet applied
  assert.equal(host.iface.configuredMacOverride, 'de:ad:be:ef:00:01');
  macSpoofing.applyAdapterCycle(host);
  assert.equal(host.iface.effectiveMac, 'de:ad:be:ef:00:01');
});

test('MAC spoofing rejects malformed MAC', () => {
  const { simState, sw } = makeTestbed();
  const { host } = attachHost(simState, sw, '10.0.0.5');
  assert.throws(() => macSpoofing.setRegistryOverride(host, 'not-a-mac'));
});

test('MAC flood burst is bounded by rate/duration resource limits', () => {
  const { simState, sw, engine } = makeTestbed();
  const { host } = attachHost(simState, sw, '10.0.0.5');
  const result = runMacFloodBurst({ engine, host, rate: 999999, count: 999999 });
  assert.ok(result.rate <= MAX_RATE_PPS);
  assert.ok(result.sent <= MAX_RATE_PPS * MAX_DURATION_S);
  assert.ok(sw.macTable.size <= sw.capacity);
});

test('ARP poisoning via attack module redirects victim cache entry', () => {
  const { simState, sw, engine } = makeTestbed();
  const { host: victim } = attachHost(simState, sw, '10.0.0.10');
  const { host: gateway } = attachHost(simState, sw, '10.0.0.1');
  const { host: attacker } = attachHost(simState, sw, '10.0.0.66');
  arpPoisoning.sendForgedReply({ engine, attackerHost: attacker, victimHost: victim, impersonatedIp: gateway.iface.ip });
  assert.equal(victim.iface.arpCache.get(gateway.iface.ip).mac, attacker.iface.effectiveMac);
});

test('DTP abuse module forms trunk on negotiable port', () => {
  const { simState, sw, engine } = makeTestbed();
  const { host: attacker, port } = attachHost(simState, sw, '10.0.0.66');
  port.dtp = 'dynamic-desirable';
  dtpAbuse.negotiateTrunk({ engine, attackerHost: attacker, dtpType: 'desirable' });
  assert.equal(port.trunkFormed, true);
});
