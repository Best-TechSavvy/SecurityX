'use strict';

let adminState = { switches: [], hosts: [] };
let mon = { alerts: [], eventLog: [], capture: [] };
let currentApp = 'dashboard';
let dashboardTab = 'main';
let selectedPortId = null;
const termLines = ['Switch CLI. Start with "enable".'];
let cliPrompt = 'Switch>';

const content = document.getElementById('content');

const client = createClient({
  onStatus(status) {
    const dot = document.getElementById('status-dot');
    const text = document.getElementById('status-text');
    dot.className = 'dot ' + (status === 'online' ? 'online' : 'offline');
    text.textContent = status === 'online' ? 'connected' : status === 'connecting' ? 'connecting…' : 'disconnected — retrying…';
  },
  onEvent(msg) {
    if (msg.type === 'stateSnapshot' && msg.state) {
      adminState = msg.state;
      render();
    } else if (msg.type === 'monitoringSnapshot') {
      mon.alerts = msg.alerts || [];
      mon.eventLog = msg.eventLog || [];
      mon.capture = msg.capture || [];
      render();
    } else if (msg.type === 'alert') {
      mon.alerts.push(msg.alert);
      if (mon.alerts.length > 300) mon.alerts.shift();
      if (currentApp === 'dashboard') render();
    } else if (msg.type === 'logEvent') {
      mon.eventLog.push(msg.event);
      if (mon.eventLog.length > 300) mon.eventLog.shift();
      if (currentApp === 'dashboard' && dashboardTab === 'main') render();
    } else if (msg.type === 'frameCaptured') {
      mon.capture.push(msg.frame);
      if (mon.capture.length > 300) mon.capture.shift();
      if (currentApp === 'dashboard' && dashboardTab === 'network') render();
    } else if (msg.type === 'cliOutput') {
      for (const line of msg.output) termLines.push(line);
      cliPrompt = msg.prompt;
      if (currentApp === 'terminal') render();
    } else if (msg.type === 'error') {
      termLines.push(`(error) ${msg.message}`);
      if (currentApp === 'terminal') render();
    }
  }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  await apiPost('/api/logout');
  location.href = '/index.html';
});

for (const btn of document.querySelectorAll('.app-btn')) {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.app-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentApp = btn.dataset.app;
    render();
  });
}

function sw0() { return adminState.switches[0] || null; }

function render() {
  const renderers = { dashboard: renderDashboard, terminal: renderTerminal, config: renderConfig };
  (renderers[currentApp] || renderDashboard)();
}

/* ============== Security Dashboard ============== */
function renderDashboard() {
  content.innerHTML = `
    <div class="app-header"><h1>Security Dashboard</h1></div>
    <div class="sub-tabs">
      <button data-tab="main" class="${dashboardTab === 'main' ? 'active' : ''}">Main</button>
      <button data-tab="network" class="${dashboardTab === 'network' ? 'active' : ''}">Network</button>
    </div>
    <div id="dashboard-body"></div>`;
  for (const b of content.querySelectorAll('.sub-tabs button')) {
    b.addEventListener('click', () => { dashboardTab = b.dataset.tab; render(); });
  }
  if (dashboardTab === 'main') renderDashboardMain();
  else renderDashboardNetwork();
}

function renderDashboardMain() {
  const body = document.getElementById('dashboard-body');
  const sw = sw0();
  const alertRows = [...mon.alerts].slice(-50).reverse().map(a => `
    <div class="alert-row">
      <div class="meta">${fmtTime(a.ts)}<br><span class="pill ${a.severity}">${a.severity}</span></div>
      <div class="indicator">
        ${a.indicators.map(i => escapeHtml(i)).join('<br>')}
        <div style="color:var(--text-faint); font-size:11px; margin-top:3px">${escapeHtml(JSON.stringify(a.evidence || {}))}</div>
      </div>
      <button class="ack-btn ${a.acknowledged ? '' : 'primary'}" data-ack="${a.id}" ${a.acknowledged ? 'disabled' : ''}>
        ${a.acknowledged ? 'Acked' : 'Acknowledge'}
      </button>
    </div>`).join('') || '<div class="empty-note">No alerts yet.</div>';

  const logRows = [...mon.eventLog].slice(-40).reverse().map(e => `
    <div class="alert-row"><div class="meta">${fmtTime(e.ts)}</div><div class="indicator">${escapeHtml(e.message)}</div></div>
  `).join('') || '<div class="empty-note">No log events yet.</div>';

  const portStatRows = sw ? sw.ports.map(p => `
    <tr>
      <td class="pname">${p.name}</td><td>${p.stats.framesIn}</td><td>${p.stats.framesOut}</td>
      <td>${p.stats.drops}</td><td>${p.stats.violations}</td><td>${p.stats.broadcastIn}</td>
    </tr>`).join('') : '';

  body.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title"><h3>Security Alerts</h3><span class="pill ${mon.alerts.some(a => !a.acknowledged) ? 'critical' : 'ok'}">${mon.alerts.filter(a => !a.acknowledged).length} open</span></div>
        <div style="max-height:360px; overflow-y:auto">${alertRows}</div>
      </div>
      <div class="card">
        <div class="card-title"><h3>Event Log</h3></div>
        <div style="max-height:360px; overflow-y:auto">${logRows}</div>
      </div>
    </div>
    <div class="card">
      <div class="card-title"><h3>Port Statistics — ${sw ? sw.name : ''}</h3></div>
      <div class="scroll-x"><table>
        <tr><th>Port</th><th>Frames In</th><th>Frames Out</th><th>Drops</th><th>Violations</th><th>Broadcast In</th></tr>
        ${portStatRows}
      </table></div>
    </div>`;

  for (const b of body.querySelectorAll('[data-ack]')) {
    b.addEventListener('click', () => client.request('adminAcknowledgeAlert', { alertId: b.dataset.ack }));
  }
}

function renderDashboardNetwork() {
  const body = document.getElementById('dashboard-body');
  const sw = sw0();
  const topoHtml = sw ? `
    <div class="topo-switch">
      <div class="card-title"><h3>${sw.name}</h3><span class="pill info">${sw.ports.filter(p => p.connectedDeviceId).length}/${sw.ports.length} ports in use</span></div>
      <div class="topo-ports">
        ${sw.ports.map(p => {
          const cls = ['port-chip'];
          if (p.errDisabled) cls.push('err');
          else if (p.mode === 'trunk' && p.trunkFormed) cls.push('trunk');
          else if (p.connectedDeviceId) cls.push('occupied');
          else cls.push('free');
          return `<div class="${cls.join(' ')}" data-port="${p.id}" title="${p.name}">
            <div class="pname">${p.name}</div>${p.errDisabled ? 'err-disabled' : p.mode === 'trunk' ? 'trunk' : 'vlan ' + p.accessVlan}
          </div>`;
        }).join('')}
      </div>
    </div>` : '<p>No switches.</p>';

  const macRows = sw ? sw.macTable.map(e => `
    <tr><td>${e.vlan}</td><td>${e.mac}</td><td>${e.secure ? 'STATIC' : 'DYNAMIC'}</td><td>${(sw.ports.find(p => p.id === e.portId) || {}).name || '?'}</td></tr>
  `).join('') : '';

  const captureRows = [...mon.capture].slice(-60).reverse().map(f => `
    <tr>
      <td>${fmtTime(f.ts)}</td><td>${f.etherType}</td><td>${f.srcMac}</td><td>${f.dstMac}</td><td>${f.vlan}</td>
      <td>${f.dropped ? `<span class="pill critical">drop: ${f.dropReason || ''}</span>` : '<span class="pill ok">ok</span>'}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="empty-note">No captured frames yet.</td></tr>';

  body.innerHTML = `
    ${topoHtml}
    <div class="grid-2">
      <div class="card">
        <div class="card-title"><h3>MAC Address Table</h3></div>
        <div class="scroll-x" style="max-height:300px; overflow-y:auto"><table>
          <tr><th>Vlan</th><th>Mac Address</th><th>Type</th><th>Port</th></tr>
          ${macRows}
        </table></div>
      </div>
      <div class="card">
        <div class="card-title"><h3>Packet Inspector</h3></div>
        <div class="scroll-x" style="max-height:300px; overflow-y:auto"><table>
          <tr><th>Time</th><th>Type</th><th>Src MAC</th><th>Dst MAC</th><th>Vlan</th><th>Result</th></tr>
          ${captureRows}
        </table></div>
      </div>
    </div>`;

  for (const chip of body.querySelectorAll('.port-chip')) {
    chip.addEventListener('click', () => {
      selectedPortId = chip.dataset.port;
      currentApp = 'config';
      document.querySelectorAll('.app-btn').forEach(b => b.classList.toggle('active', b.dataset.app === 'config'));
      render();
    });
  }
}

/* ============== Switch Terminal ============== */
function renderTerminal() {
  content.innerHTML = `
    <div class="app-header"><h1>Switch Terminal</h1><div class="desc">Cisco IOS-style CLI subset</div></div>
    <div class="term" style="height:calc(100vh - 170px)">
      <div class="term-output" id="term-out"></div>
      <div class="term-input-row">
        <span class="prompt" id="term-prompt">${cliPrompt}</span>
        <input id="term-in" type="text" autocomplete="off" placeholder="enable">
      </div>
    </div>`;
  const out = document.getElementById('term-out');
  out.textContent = termLines.join('\n');
  out.scrollTop = out.scrollHeight;
  const input = document.getElementById('term-in');
  input.focus();
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const line = input.value;
    if (line === '') return;
    termLines.push(`${cliPrompt} ${line}`);
    client.send('adminCliCommand', { line });
    input.value = '';
  });
}

/* ============== Configuration GUI ============== */
function renderConfig() {
  const sw = sw0();
  const ports = sw ? sw.ports : [];
  const portOptions = ports.map(p => `<option value="${p.id}" ${p.id === selectedPortId ? 'selected' : ''}>${p.name}${p.errDisabled ? ' (err-disabled)' : ''}</option>`).join('');
  const port = ports.find(p => p.id === selectedPortId) || ports[0] || null;
  if (port) selectedPortId = port.id;

  content.innerHTML = `
    <div class="app-header"><h1>Configuration GUI</h1><div class="desc">Calls the same configService as the CLI — changes apply immediately</div></div>
    <div class="card" style="max-width:720px">
      <label for="port-select">Interface</label>
      <select id="port-select">${portOptions}</select>
    </div>
    <div id="port-config"></div>
    <div class="card" style="max-width:720px">
      <div class="card-title"><h3>Global</h3></div>
      <button class="danger" id="clear-mac-table">Clear MAC address table</button>
    </div>`;

  document.getElementById('clear-mac-table').addEventListener('click', () => {
    client.request('adminConfig', { action: 'clearMacTable', args: [] });
  });

  document.getElementById('port-select').addEventListener('change', e => {
    selectedPortId = e.target.value;
    render();
  });

  if (port) renderPortConfig(port);
}

function renderPortConfig(port) {
  const el = document.getElementById('port-config');
  el.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-title"><h3>Mode &amp; DTP — ${port.name}</h3>
          <span class="pill ${port.errDisabled ? 'critical' : port.mode === 'trunk' && port.trunkFormed ? 'info' : 'ok'}">
            ${port.errDisabled ? 'err-disabled' : port.mode === 'trunk' && port.trunkFormed ? 'trunk formed' : port.mode}
          </span>
        </div>
        <label for="mode-select">switchport mode</label>
        <select id="mode-select">
          <option value="access" ${port.mode === 'access' ? 'selected' : ''}>access</option>
          <option value="trunk" ${port.mode === 'trunk' ? 'selected' : ''}>trunk</option>
        </select>
        <label for="vlan-input" style="margin-top:10px">access vlan</label>
        <input id="vlan-input" type="number" min="1" value="${port.accessVlan}">
        <div style="display:flex; gap:8px; margin-top:10px">
          <button class="primary" id="apply-mode">Apply mode / vlan</button>
          <button id="toggle-nonegotiate">${port.dtp === 'nonegotiate' ? 'Allow DTP negotiation' : 'switchport nonegotiate'}</button>
        </div>
        ${port.errDisabled ? '<button class="danger" id="clear-shutdown" style="margin-top:10px">Clear err-disabled (no shutdown)</button>' : ''}
      </div>

      <div class="card">
        <div class="card-title"><h3>Port Security</h3>
          <span class="pill ${port.portSecurity.enabled ? 'ok' : 'info'}">${port.portSecurity.enabled ? 'enabled' : 'disabled'}</span>
        </div>
        <label for="ps-max">maximum</label>
        <input id="ps-max" type="number" min="1" value="${port.portSecurity.maximum}">
        <label for="ps-mode" style="margin-top:10px">violation</label>
        <select id="ps-mode">
          ${['shutdown', 'restrict', 'protect'].map(m => `<option value="${m}" ${port.portSecurity.violationMode === m ? 'selected' : ''}>${m}</option>`).join('')}
        </select>
        <div style="display:flex; gap:8px; margin-top:10px">
          <button class="primary" id="ps-enable">${port.portSecurity.enabled ? 'Update settings' : 'Enable + apply'}</button>
          <span class="pill">${port.portSecurity.secureMacs.length} secured MAC(s), ${port.portSecurity.violationCount} violation(s)</span>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><h3>Dynamic ARP Inspection</h3></div>
        <label for="dai-vlan">VLAN</label>
        <input id="dai-vlan" type="number" min="1" value="${port.accessVlan}">
        <div style="display:flex; gap:8px; margin-top:10px">
          <button class="primary" id="dai-enable">Enable DAI on VLAN</button>
          <button id="dai-disable">Disable</button>
        </div>
        <div class="hairline" style="margin:12px 0"></div>
        <label><input type="checkbox" id="dai-trust" ${port.daiTrusted ? 'checked' : ''} style="width:auto; margin-right:8px">Trust this interface (uplink to a gateway/DHCP server)</label>
      </div>
      <div class="card">
        <div class="card-title"><h3>Static ARP / DHCP Snooping Binding</h3></div>
        <label for="bind-ip">IP address</label>
        <input id="bind-ip" placeholder="10.0.0.1">
        <label for="bind-mac" style="margin-top:8px">MAC address</label>
        <input id="bind-mac" placeholder="aa:bb:cc:dd:ee:ff">
        <label for="bind-vlan" style="margin-top:8px">VLAN</label>
        <input id="bind-vlan" type="number" value="${port.accessVlan}">
        <button class="primary" id="add-binding" style="margin-top:10px">Add static binding on ${port.name}</button>
      </div>
    </div>`;

  document.getElementById('apply-mode').addEventListener('click', () => {
    client.request('adminConfig', { action: 'setPortMode', args: [port.id, document.getElementById('mode-select').value] });
    client.request('adminConfig', { action: 'setAccessVlan', args: [port.id, Number(document.getElementById('vlan-input').value)] });
  });
  document.getElementById('toggle-nonegotiate').addEventListener('click', () => {
    client.request('adminConfig', { action: 'setNonegotiate', args: [port.id, port.dtp !== 'nonegotiate'] });
  });
  const clearBtn = document.getElementById('clear-shutdown');
  if (clearBtn) clearBtn.addEventListener('click', () => client.request('adminConfig', { action: 'clearPortSecurityShutdown', args: [port.id] }));

  document.getElementById('ps-enable').addEventListener('click', () => {
    client.request('adminConfig', {
      action: 'setPortSecurity',
      args: [port.id, { enabled: true, maximum: Number(document.getElementById('ps-max').value), violationMode: document.getElementById('ps-mode').value }]
    });
  });

  document.getElementById('dai-enable').addEventListener('click', () => {
    client.request('adminConfig', { action: 'setDai', args: [Number(document.getElementById('dai-vlan').value), true] });
  });
  document.getElementById('dai-disable').addEventListener('click', () => {
    client.request('adminConfig', { action: 'setDai', args: [Number(document.getElementById('dai-vlan').value), false] });
  });
  document.getElementById('dai-trust').addEventListener('change', e => {
    client.request('adminConfig', { action: 'setDaiTrust', args: [port.id, e.target.checked] });
  });
  document.getElementById('add-binding').addEventListener('click', () => {
    const ip = document.getElementById('bind-ip').value.trim();
    const mac = document.getElementById('bind-mac').value.trim();
    const vlan = Number(document.getElementById('bind-vlan').value);
    client.request('adminConfig', { action: 'addArpBinding', args: [ip, mac, vlan, port.id] });
  });
}

render();
