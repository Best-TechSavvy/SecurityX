'use strict';
const cfg = require('./configService');

/**
 * Implements the relevant subset of Cisco IOS-style switch CLI needed for
 * this assignment's defenses (Port Security, DTP hardening, DAI/static
 * bindings) plus a few `show` commands. This is NOT a general IOS emulator
 * and does not claim full command coverage.
 */
class CliSession {
  constructor(sw) {
    this.sw = sw;
    this.mode = 'user';     // 'user' | 'privileged' | 'config' | 'config-if'
    this.currentIf = null;
    this.hostname = sw.name;
  }

  prompt() {
    switch (this.mode) {
      case 'user': return `${this.hostname}>`;
      case 'privileged': return `${this.hostname}#`;
      case 'config': return `${this.hostname}(config)#`;
      case 'config-if': return `${this.hostname}(config-if)#`;
      default: return `${this.hostname}>`;
    }
  }

  execute(line) {
    const raw = line.trim();
    if (!raw) return { output: [], prompt: this.prompt() };
    const tokens = raw.split(/\s+/);
    try {
      const output = this._dispatch(tokens, raw);
      return { output, prompt: this.prompt() };
    } catch (err) {
      return { output: [`% ${err.message}`], prompt: this.prompt() };
    }
  }

  _dispatch(t, raw) {
    const cmd = t[0]?.toLowerCase();

    if (this.mode === 'user') {
      if (cmd === 'enable') { this.mode = 'privileged'; return []; }
      return [`% Unknown command (try: enable)`];
    }

    if (cmd === 'exit') {
      if (this.mode === 'config-if') { this.mode = 'config'; return []; }
      if (this.mode === 'config') { this.mode = 'privileged'; return []; }
      if (this.mode === 'privileged') { this.mode = 'user'; return []; }
      return [];
    }
    if (cmd === 'end') { this.mode = 'privileged'; this.currentIf = null; return []; }

    if (this.mode === 'privileged') {
      if (raw.toLowerCase() === 'configure terminal' || raw.toLowerCase() === 'conf t') {
        this.mode = 'config';
        return ['Enter configuration commands, one per line.  End with CNTL/Z (or \'end\').'];
      }
      return this._handleShow(t) ?? [`% Unknown command.`];
    }

    if (this.mode === 'config') {
      if (cmd === 'interface') {
        const ifName = t[1];
        const port = cfg.findPort(this.sw, ifName);
        if (!port) return [`% Invalid interface: ${ifName}`];
        this.currentIf = port.id;
        this.mode = 'config-if';
        return [];
      }
      if (cmd === 'ip' && t[1] === 'arp' && t[2] === 'inspection') {
        if (t[3] === 'vlan') {
          cfg.setDai(this.sw, t[4], true);
          return [];
        }
        if (t[3] === 'static-binding') {
          // ip arp inspection static-binding <ip> <mac> vlan <n> interface <name>
          const ip = t[4], mac = t[5], vlan = t[7], iface = t[9];
          cfg.addArpBinding(this.sw, ip, mac, vlan, iface);
          return [];
        }
      }
      if (cmd === 'no' && t[1] === 'ip' && t[2] === 'arp' && t[3] === 'inspection' && t[4] === 'vlan') {
        cfg.setDai(this.sw, t[5], false);
        return [];
      }
      if (cmd === 'clear' && t[1] === 'mac' && t[2] === 'address-table') {
        cfg.clearMacTable(this.sw);
        return [];
      }
      return [`% Unknown configuration command.`];
    }

    if (this.mode === 'config-if') {
      const port = [...this.sw.ports.values()].find(p => p.id === this.currentIf);
      if (cmd === 'switchport') {
        if (t[1] === 'mode') { cfg.setPortMode(this.sw, port.id, t[2]); return []; }
        if (t[1] === 'access' && t[2] === 'vlan') { cfg.setAccessVlan(this.sw, port.id, t[3]); return []; }
        if (t[1] === 'nonegotiate') { cfg.setNonegotiate(this.sw, port.id, true); return []; }
        if (t[1] === 'port-security') {
          if (t.length === 2) { cfg.setPortSecurity(this.sw, port.id, { enabled: true }); return []; }
          if (t[2] === 'maximum') { cfg.setPortSecurity(this.sw, port.id, { maximum: t[3] }); return []; }
          if (t[2] === 'violation') { cfg.setPortSecurity(this.sw, port.id, { violationMode: t[3] }); return []; }
        }
      }
      if (cmd === 'no') {
        if (t[1] === 'switchport' && t[2] === 'nonegotiate') { cfg.setNonegotiate(this.sw, port.id, false); return []; }
        if (t[1] === 'shutdown') { cfg.clearPortSecurityShutdown(this.sw, port.id); return []; }
      }
      if (cmd === 'ip' && t[1] === 'arp' && t[2] === 'inspection' && t[3] === 'trust') {
        cfg.setDaiTrust(this.sw, port.id, true); return [];
      }
      if (cmd === 'no' && t[1] === 'ip' && t[2] === 'arp' && t[3] === 'inspection' && t[4] === 'trust') {
        cfg.setDaiTrust(this.sw, port.id, false); return [];
      }
      return this._handleShow(t) ?? [`% Unknown interface command.`];
    }

    return [`% Unknown command.`];
  }

  _handleShow(t) {
    if (t[0]?.toLowerCase() !== 'show') return null;
    const sub = t.slice(1).join(' ').toLowerCase();

    if (sub === 'mac address-table') {
      const lines = ['Vlan    Mac Address       Type       Port', '----    -----------       ----       ----'];
      for (const [mac, e] of this.sw.macTable) {
        const port = this.sw.ports.get(e.portId);
        lines.push(`${String(e.vlan).padEnd(8)}${mac.padEnd(18)}${(e.secure ? 'STATIC' : 'DYNAMIC').padEnd(11)}${port ? port.name : '?'}`);
      }
      return lines;
    }
    if (sub.startsWith('port-security interface')) {
      const ifName = t[t.length - 1];
      const port = cfg.findPort(this.sw, ifName);
      if (!port) return [`% Invalid interface: ${ifName}`];
      const ps = port.portSecurity;
      return [
        `Port Security              : ${ps.enabled ? 'Enabled' : 'Disabled'}`,
        `Port Status                : ${port.errDisabled ? 'Secure-shutdown' : 'Secure-up'}`,
        `Violation Mode              : ${ps.violationMode}`,
        `Maximum MAC Addresses       : ${ps.maximum}`,
        `Total MAC Addresses         : ${ps.secureMacs.size}`,
        `Security Violation Count    : ${ps.violationCount}`
      ];
    }
    if (sub === 'interfaces status' || sub === 'int status') {
      const lines = ['Port      Status       Mode       Vlan'];
      for (const p of this.sw.ports.values()) {
        lines.push(`${p.name.padEnd(10)}${(p.errDisabled ? 'err-disabled' : p.enabled ? 'connected' : 'notconnect').padEnd(13)}${p.mode.padEnd(11)}${p.mode === 'trunk' ? 'trunk' : p.accessVlan}`);
      }
      return lines;
    }
    if (sub === 'ip arp inspection' || sub === 'ip arp inspection vlan') {
      return [`DAI-enabled VLANs: ${[...this.sw.daiEnabledVlans].join(', ') || '(none)'}`];
    }
    if (sub === 'running-config') {
      const lines = [`hostname ${this.hostname}`, '!'];
      for (const p of this.sw.ports.values()) {
        lines.push(`interface ${p.name}`);
        lines.push(` switchport mode ${p.mode}`);
        if (p.mode === 'access') lines.push(` switchport access vlan ${p.accessVlan}`);
        if (p.dtp === 'nonegotiate') lines.push(' switchport nonegotiate');
        if (p.portSecurity.enabled) {
          lines.push(' switchport port-security');
          lines.push(` switchport port-security maximum ${p.portSecurity.maximum}`);
          lines.push(` switchport port-security violation ${p.portSecurity.violationMode}`);
        }
        if (p.daiTrusted) lines.push(' ip arp inspection trust');
        lines.push('!');
      }
      for (const vlan of this.sw.daiEnabledVlans) lines.push(`ip arp inspection vlan ${vlan}`);
      return lines;
    }
    return [`% Unrecognized show command.`];
  }
}

module.exports = { CliSession };
