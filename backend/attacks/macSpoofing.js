'use strict';
const MAC_RE = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;

/** Mirrors the real workflow: Registry Editor sets NetworkAddress (configured only). */
function setRegistryOverride(host, mac) {
  if (!MAC_RE.test(mac)) throw new Error('Invalid MAC address format (expected aa:bb:cc:dd:ee:ff)');
  host.iface.setRegistryOverride(mac.toLowerCase());
  host.registry['HKLM\\...\\Class\\{4D36E972}\\0001\\NetworkAddress'] = mac.toLowerCase();
  return { configuredMacOverride: host.iface.configuredMacOverride, effectiveMac: host.iface.effectiveMac };
}

/** Disable/re-enable adapter in Network Connections to apply the configured override. */
function applyAdapterCycle(host) {
  host.iface.setEnabled(false);
  host.iface.applyOverride();
  host.iface.setEnabled(true);
  return { effectiveMac: host.iface.effectiveMac };
}

function clearOverride(host) {
  host.iface.setRegistryOverride(null);
  host.registry['HKLM\\...\\Class\\{4D36E972}\\0001\\NetworkAddress'] = null;
  return { configuredMacOverride: null };
}

module.exports = { setRegistryOverride, applyAdapterCycle, clearOverride, MAC_RE };
