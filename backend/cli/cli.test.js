'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Switch } = require('../simulation/devices/Switch');
const { CliSession } = require('./parser');
const cfg = require('./configService');

test('spec transcript: enable -> configure terminal -> interface -> port-security -> show', () => {
  const sw = new Switch({ name: 'Switch', portCount: 8 });
  const cli = new CliSession(sw);

  assert.equal(cli.execute('enable').prompt, 'Switch#');
  assert.equal(cli.execute('configure terminal').prompt, 'Switch(config)#');
  assert.equal(cli.execute('interface fa0/3').prompt, 'Switch(config-if)#');
  cli.execute('switchport mode access');
  cli.execute('switchport port-security');
  cli.execute('switchport port-security maximum 2');
  cli.execute('switchport port-security violation restrict');
  cli.execute('end');

  const port = cfg.findPort(sw, 'Fa0/3');
  assert.equal(port.portSecurity.enabled, true);
  assert.equal(port.portSecurity.maximum, 2);
  assert.equal(port.portSecurity.violationMode, 'restrict');

  const show = cli.execute('show port-security interface fa0/3');
  assert.ok(show.output.some(l => l.includes('Maximum MAC Addresses') && l.includes('2')));
});

test('CLI and GUI (configService) changes are immediately visible to each other', () => {
  const sw = new Switch({ name: 'Switch', portCount: 8 });
  const cli = new CliSession(sw);
  cli.execute('enable'); cli.execute('configure terminal'); cli.execute('interface fa0/1');
  cli.execute('switchport nonegotiate');

  // "GUI" path uses the same configService directly
  const port = cfg.findPort(sw, 'Fa0/1');
  assert.equal(port.dtp, 'nonegotiate');
  cfg.setAccessVlan(sw, port.id, 20); // GUI-style call
  assert.equal(port.accessVlan, 20);

  const running = cli.execute('end').prompt && cli.execute('show running-config').output.join('\n');
  assert.ok(running.includes('switchport access vlan 20'));
  assert.ok(running.includes('switchport nonegotiate'));
});

test('DAI static-binding CLI command creates a binding usable by the engine', () => {
  const sw = new Switch({ name: 'Switch', portCount: 8 });
  const cli = new CliSession(sw);
  cli.execute('enable'); cli.execute('configure terminal');
  cli.execute('ip arp inspection static-binding 10.0.0.1 aa:bb:cc:dd:ee:ff vlan 1 interface Fa0/2');
  cli.execute('ip arp inspection vlan 1');
  assert.equal(sw.ipMacBindings.get('10.0.0.1').mac, 'aa:bb:cc:dd:ee:ff');
  assert.ok(sw.daiEnabledVlans.has(1));
});
