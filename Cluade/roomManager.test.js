'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SimState } = require('../simulation/state');
const { SessionManager } = require('../auth/sessions');
const { MonitoringCenter } = require('../monitoring/logs');
const { RoomManager } = require('./roomManager');

function makeTestbed(graceMs = 100) {
  const simState = new SimState({ macTableDefaultAgingSeconds: 300, macTableDefaultCapacity: 8192 });
  const sessions = new SessionManager();
  const monitoring = new MonitoringCenter({ alertLogSize: 100, captureBufferSize: 100 });
  const rooms = new RoomManager({ simState, sessions, monitoring, graceMs });
  return { simState, sessions, monitoring, rooms };
}

test('two participants with the same room code get separate hosts/sessions', () => {
  const { sessions, rooms } = makeTestbed();
  const sA = sessions.createSession({ role: 'participant' });
  const sB = sessions.createSession({ role: 'participant' });
  const hostA = rooms.joinOrRestore(sA);
  const hostB = rooms.joinOrRestore(sB);
  assert.notEqual(hostA.id, hostB.id);
  assert.notEqual(hostA.iface.ip, hostB.iface.ip);
  assert.notEqual(sA.token, sB.token);
});

test('reconnect within grace period restores the same host', async () => {
  const { sessions, rooms, simState } = makeTestbed(500);
  const s = sessions.createSession({ role: 'participant' });
  const host1 = rooms.joinOrRestore(s);
  rooms.handleDisconnect(host1);
  assert.equal(host1.online, false);

  await new Promise(r => setTimeout(r, 50)); // well within 500ms grace
  const host2 = rooms.joinOrRestore(s);
  assert.equal(host1.id, host2.id);
  assert.equal(host2.online, true);
  assert.equal(simState.hosts.has(host1.id), true);
});

test('device is removed after grace period expires without reconnect', async () => {
  const { sessions, rooms, simState } = makeTestbed(80);
  const s = sessions.createSession({ role: 'participant' });
  const host = rooms.joinOrRestore(s);
  rooms.handleDisconnect(host);

  await new Promise(r => setTimeout(r, 200)); // past the 80ms grace
  assert.equal(simState.hosts.has(host.id), false);
});

test('administrator removal invalidates restoration even if reconnect is attempted', async () => {
  const { sessions, rooms, simState } = makeTestbed(5000);
  const s = sessions.createSession({ role: 'participant' });
  const host = rooms.joinOrRestore(s);
  rooms.handleDisconnect(host);
  rooms.adminRemove(host.id);

  assert.equal(simState.hosts.has(host.id), false);
  const newHost = rooms.joinOrRestore(s); // session still has old deviceId; should get a fresh host
  assert.notEqual(newHost.id, host.id);
});

test('selectPort moves a host to a different free port and rejects occupied ports', () => {
  const { sessions, rooms, simState } = makeTestbed();
  const sA = sessions.createSession({ role: 'participant' });
  const sB = sessions.createSession({ role: 'participant' });
  const hostA = rooms.joinOrRestore(sA);
  const hostB = rooms.joinOrRestore(sB);
  const sw = simState.getDefaultSwitch();
  const freePort = sw.findFreePort();

  rooms.selectPort(hostA, freePort.id);
  assert.equal(hostA.iface.switchPortId, freePort.id);

  const hostBPort = sw.getPortByDevice(hostB.id);
  assert.throws(() => rooms.selectPort(hostA, hostBPort.id));
});
