'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SimState } = require('./state');
const { Engine } = require('./engine');
const { Host } = require('./devices/Host');
const { MonitoringCenter } = require('../monitoring/logs');

function makeTestbed() {
  const simState = new SimState({ macTableDefaultAgingSeconds: 300, macTableDefaultCapacity: 8192 });
  const monitoring = new MonitoringCenter({ alertLogSize: 100, captureBufferSize: 100 });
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

test('basic learning and unicast forwarding after both hosts seen', () => {
  const { simState, sw, engine } = makeTestbed();
  const { host: a, port: pa } = attachHost(simState, sw, '10.0.0.1');
  const { host: b, port: pb } = attachHost(simState, sw, '10.0.0.2');

  // A sends broadcast ARP request first so switch learns A's mac
  engine.processFrame({
    srcDeviceId: a.id, srcMac: a.iface.effectiveMac, dstMac: 'ff:ff:ff:ff:ff:ff',
    etherType: 'ARP', payload: { op: 'request', senderMac: a.iface.effectiveMac, senderIp: a.iface.ip, targetIp: b.iface.ip }
  });
  assert.equal(sw.macTable.has(a.iface.effectiveMac), true);
  assert.equal(sw.macTable.get(a.iface.effectiveMac).portId, pa.id);

  // B replies directly to A
  const result = engine.processFrame({
    srcDeviceId: b.id, srcMac: b.iface.effectiveMac, dstMac: a.iface.effectiveMac,
    etherType: 'ARP', payload: { op: 'reply', senderMac: b.iface.effectiveMac, senderIp: b.iface.ip, targetMac: a.iface.effectiveMac, targetIp: a.iface.ip }
  });
  assert.equal(result.delivered, true);
  assert.deepEqual(result.destPorts, [pa.id]); // unicast, not flooded
  assert.equal(a.iface.arpCache.get(b.iface.ip).mac, b.iface.effectiveMac);
});

test('MAC table ages out dynamic entries after agingSeconds', () => {
  const { simState, sw, engine } = makeTestbed();
  sw.agingSeconds = 1;
  const { host: a } = attachHost(simState, sw, '10.0.0.1');
  engine.processFrame({
    srcDeviceId: a.id, srcMac: a.iface.effectiveMac, dstMac: 'ff:ff:ff:ff:ff:ff',
    etherType: 'ARP', payload: { op: 'request', senderMac: a.iface.effectiveMac, senderIp: a.iface.ip, targetIp: '10.0.0.9' }
  });
  assert.equal(sw.macTable.has(a.iface.effectiveMac), true);
  const entry = sw.macTable.get(a.iface.effectiveMac);
  entry.learnedAt = Date.now() - 2000; // simulate elapsed time
  sw.ageMacTable();
  assert.equal(sw.macTable.has(a.iface.effectiveMac), false);
});

test('Port Security: max-exceeded triggers shutdown violation mode', () => {
  const { simState, sw, engine } = makeTestbed();
  const { host: a, port: pa } = attachHost(simState, sw, '10.0.0.1');
  pa.portSecurity.enabled = true;
  pa.portSecurity.maximum = 1;
  pa.portSecurity.violationMode = 'shutdown';

  // first mac: fine
  engine.processFrame({
    srcDeviceId: a.id, srcMac: 'aa:aa:aa:aa:aa:01', dstMac: 'ff:ff:ff:ff:ff:ff',
    etherType: 'ARP', payload: { op: 'request', senderMac: 'aa:aa:aa:aa:aa:01', senderIp: a.iface.ip, targetIp: '10.0.0.9' }
  });
  assert.equal(pa.errDisabled, false);

  // second, different mac on same port exceeds maximum -> shutdown
  const result = engine.processFrame({
    srcDeviceId: a.id, srcMac: 'aa:aa:aa:aa:aa:02', dstMac: 'ff:ff:ff:ff:ff:ff',
    etherType: 'ARP', payload: { op: 'request', senderMac: 'aa:aa:aa:aa:aa:02', senderIp: a.iface.ip, targetIp: '10.0.0.9' }
  });
  assert.equal(result.delivered, false);
  assert.equal(pa.errDisabled, true);
  assert.equal(pa.portSecurity.violationCount, 1);
});

test('MAC flooding heuristic raises a critical alert on rapid new-MAC growth', () => {
  const { simState, sw, engine, monitoring } = makeTestbed();
  const { host: a } = attachHost(simState, sw, '10.0.0.1');
  for (let i = 0; i < 35; i++) {
    const mac = `bb:bb:bb:bb:${i.toString(16).padStart(2, '0')}:00`;
    engine.processFrame({
      srcDeviceId: a.id, srcMac: mac, dstMac: 'ff:ff:ff:ff:ff:ff',
      etherType: 'ARP', payload: { op: 'request', senderMac: mac, senderIp: `10.0.0.${100 + i}`, targetIp: '10.0.0.9' }
    });
  }
  const floodAlerts = monitoring.alerts.all().filter(al => al.indicators[0].includes('Rapid MAC table growth'));
  assert.ok(floodAlerts.length >= 1);
});

test('ARP poisoning updates victim cache; DAI blocks it when enabled with a valid binding', () => {
  const { simState, sw, engine, monitoring } = makeTestbed();
  const { host: victim } = attachHost(simState, sw, '10.0.0.10');
  const { host: gateway, port: gwPort } = attachHost(simState, sw, '10.0.0.1');
  const { host: attacker } = attachHost(simState, sw, '10.0.0.66');

  // Without DAI: attacker sends a forged ARP reply claiming to be the gateway.
  engine.processFrame({
    srcDeviceId: attacker.id, srcMac: attacker.iface.effectiveMac, dstMac: victim.iface.effectiveMac,
    etherType: 'ARP',
    payload: { op: 'reply', senderMac: attacker.iface.effectiveMac, senderIp: gateway.iface.ip, targetMac: victim.iface.effectiveMac, targetIp: victim.iface.ip }
  });
  assert.equal(victim.iface.arpCache.get(gateway.iface.ip).mac, attacker.iface.effectiveMac); // poisoned

  // Now enable DAI with only the gateway's real binding trusted.
  sw.daiEnabledVlans.add(1);
  sw.addBinding(gateway.iface.ip, gateway.iface.effectiveMac, 1, gwPort.id, 'static');

  const result = engine.processFrame({
    srcDeviceId: attacker.id, srcMac: attacker.iface.effectiveMac, dstMac: victim.iface.effectiveMac,
    etherType: 'ARP',
    payload: { op: 'reply', senderMac: attacker.iface.effectiveMac, senderIp: gateway.iface.ip, targetMac: victim.iface.effectiveMac, targetIp: victim.iface.ip }
  });
  assert.equal(result.delivered, false);
  assert.equal(result.reason, 'dai-mac-mismatch');
});

test('DTP: dynamic-auto port trunks when peer claims desirable; nonegotiate blocks it', () => {
  const { simState, sw, engine, monitoring } = makeTestbed();
  const { host: attacker, port } = attachHost(simState, sw, '10.0.0.66');
  port.dtp = 'dynamic-auto';

  engine.processFrame({
    srcDeviceId: attacker.id, srcMac: attacker.iface.effectiveMac, dstMac: '01:00:0c:cc:cc:cc',
    etherType: 'DTP', payload: { dtpType: 'desirable', senderMac: attacker.iface.effectiveMac }
  });
  assert.equal(port.trunkFormed, true);
  assert.equal(port.mode, 'trunk');

  // Harden: static access + nonegotiate, then re-attempt
  sw.setStaticAccess(port.id, 10);
  sw.setNonegotiate(port.id, true);
  engine.processFrame({
    srcDeviceId: attacker.id, srcMac: attacker.iface.effectiveMac, dstMac: '01:00:0c:cc:cc:cc',
    etherType: 'DTP', payload: { dtpType: 'desirable', senderMac: attacker.iface.effectiveMac }
  });
  assert.equal(port.trunkFormed, false);
  assert.equal(port.mode, 'access');
});

test('BUGFIX: ARP poisoning redirects ping replies (frame must be L2-addressed to the replier)', () => {
  const { simState, sw, engine, monitoring } = makeTestbed();
  const { host: victim } = attachHost(simState, sw, '10.0.0.10');
  const { host: gateway } = attachHost(simState, sw, '10.0.0.1');
  const { host: attacker } = attachHost(simState, sw, '10.0.0.66');
  const arpPoisoning = require('../attacks/arpPoisoning');

  // Victim pings the gateway's IP, addressed to the gateway's real MAC.
  engine.processFrame({
    srcDeviceId: victim.id, srcMac: victim.iface.effectiveMac, dstMac: gateway.iface.effectiveMac,
    etherType: 'IPv4-ICMP', payload: { type: 'echo-request', srcIp: victim.iface.ip, dstIp: gateway.iface.ip, seq: 1 }
  });
  // Now poison the victim so it believes the gateway's IP is the attacker's MAC.
  arpPoisoning.sendForgedReply({ engine, attackerHost: attacker, victimHost: victim, impersonatedIp: gateway.iface.ip });
  assert.equal(victim.iface.arpCache.get(gateway.iface.ip).mac, attacker.iface.effectiveMac);

  // Victim pings "the gateway" again — but now addresses the frame to the
  // attacker's MAC (what its poisoned cache told it to use).
  const repliesBefore = monitoring.capture.all().filter(f =>
    f.etherType === 'IPv4-ICMP' && f.payload?.type === 'echo-reply' && f.srcMac === gateway.iface.effectiveMac
  ).length;
  engine.processFrame({
    srcDeviceId: victim.id, srcMac: victim.iface.effectiveMac, dstMac: attacker.iface.effectiveMac,
    etherType: 'IPv4-ICMP', payload: { type: 'echo-request', srcIp: victim.iface.ip, dstIp: gateway.iface.ip, seq: 2 }
  });
  // The real gateway must NOT have generated a *new* echo-reply, because this
  // frame was never L2-addressed to it — this is the redirection the attack
  // is meant to cause (and what DAI/static bindings exist to prevent).
  const repliesAfter = monitoring.capture.all().filter(f =>
    f.etherType === 'IPv4-ICMP' && f.payload?.type === 'echo-reply' && f.srcMac === gateway.iface.effectiveMac
  ).length;
  assert.equal(repliesAfter, repliesBefore);
});
