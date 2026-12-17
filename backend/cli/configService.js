'use strict';
// Both the CLI (cli/parser.js) and the admin Configuration GUI call these same
// functions, so changes from either surface take effect identically and
// immediately on subsequent traffic (spec section 6/9 integration contract).

function findPort(sw, portRef) {
  for (const p of sw.ports.values()) {
    if (p.id === portRef || p.name.toLowerCase() === String(portRef).toLowerCase()) return p;
  }
  return null;
}

function setPortMode(sw, portRef, mode) {
  const p = findPort(sw, portRef);
  if (!p) throw new Error(`No such interface: ${portRef}`);
  if (mode === 'access') { p.mode = 'access'; p.trunkFormed = false; }
  else if (mode === 'trunk') { p.mode = 'trunk'; p.trunkFormed = true; }
  else throw new Error('mode must be access or trunk');
  return p;
}

function setAccessVlan(sw, portRef, vlan) {
  const p = findPort(sw, portRef);
  if (!p) throw new Error(`No such interface: ${portRef}`);
  p.accessVlan = Number(vlan);
  return p;
}

function setNonegotiate(sw, portRef, enabled) {
  const p = findPort(sw, portRef);
  if (!p) throw new Error(`No such interface: ${portRef}`);
  sw.setNonegotiate(p.id, enabled);
  return p;
}

function setPortSecurity(sw, portRef, { enabled, maximum, violationMode } = {}) {
  const p = findPort(sw, portRef);
  if (!p) throw new Error(`No such interface: ${portRef}`);
  if (enabled !== undefined) p.portSecurity.enabled = enabled;
  if (maximum !== undefined) p.portSecurity.maximum = Number(maximum);
  if (violationMode !== undefined) {
    if (!['shutdown', 'restrict', 'protect'].includes(violationMode)) throw new Error('invalid violation mode');
    p.portSecurity.violationMode = violationMode;
  }
  return p;
}

function clearPortSecurityShutdown(sw, portRef) {
  const p = findPort(sw, portRef);
  if (!p) throw new Error(`No such interface: ${portRef}`);
  p.errDisabled = false;
  p.enabled = true;
  return p;
}

function setDai(sw, vlan, enabled) {
  if (enabled) sw.daiEnabledVlans.add(Number(vlan));
  else sw.daiEnabledVlans.delete(Number(vlan));
}

function setDaiTrust(sw, portRef, trusted) {
  const p = findPort(sw, portRef);
  if (!p) throw new Error(`No such interface: ${portRef}`);
  p.daiTrusted = trusted;
  return p;
}

function addArpBinding(sw, ip, mac, vlan, portRef) {
  const p = findPort(sw, portRef);
  if (!p) throw new Error(`No such interface: ${portRef}`);
  sw.addBinding(ip, mac.toLowerCase(), Number(vlan), p.id, 'static');
}

function clearMacTable(sw) {
  sw.macTable.clear();
}

module.exports = {
  findPort, setPortMode, setAccessVlan, setNonegotiate, setPortSecurity,
  clearPortSecurityShutdown, setDai, setDaiTrust, addArpBinding, clearMacTable
};
