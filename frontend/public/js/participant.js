'use strict';

let snapshot = null;
let currentApp = 'registry';
const termLines = [
  'Participant terminal. Type "help" for available commands.',
];

const content = document.getElementById('content');
const hostIdEl = document.getElementById('host-id');

const client = createClient({
  onStatus(status) {
    const dot = document.getElementById('status-dot');
    const text = document.getElementById('status-text');
    dot.className = 'dot ' + (status === 'online' ? 'online' : 'offline');
    text.textContent = status === 'online' ? 'connected' : status === 'connecting' ? 'connecting…' : 'disconnected — retrying…';
  },
  onEvent(msg) {
    if (msg.type === 'stateSnapshot' && msg.state) {
      snapshot = msg.state;
      hostIdEl.textContent = snapshot.id;
      render();
    } else if (msg.type === 'terminalOutput') {
      for (const line of msg.output) termLines.push(line);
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

function render() {
  if (!snapshot && currentApp !== 'encrypt') {
    content.innerHTML = '<p>Waiting for the server to assign a virtual computer…</p>';
    return;
  }
  const renderers = {
    registry: renderRegistry,
    network: renderNetwork,
    terminal: renderTerminal,
    monitor: renderMonitor,
    encrypt: renderEncrypt
  };
  (renderers[currentApp] || renderRegistry)();
}

/* ---------------- Registry Editor ---------------- */
function renderRegistry() {
  content.innerHTML = `
    <div class="app-header">
      <div><h1>Registry Editor</h1><div class="desc">HKEY_LOCAL_MACHINE\\SYSTEM\\...\\Class\\{4D36E972}\\0001</div></div>
    </div>
    <div class="card" style="max-width:560px">
      <div class="card-title"><h3>NetworkAddress</h3></div>
      <p>Setting this value only stores a <b>configured</b> override. It does not take effect on the wire
      until the adapter is disabled and re-enabled from Network Connections — exactly like the real
      Windows registry workflow this mirrors.</p>
      <label for="mac-input">New MAC address (aa:bb:cc:dd:ee:ff)</label>
      <input id="mac-input" type="text" placeholder="de:ad:be:ef:00:01" value="${snapshot.configuredMacOverride || ''}">
      <div style="display:flex; gap:8px; margin-top:12px">
        <button class="primary" id="set-override">Modify value</button>
        <button id="clear-override">Clear override</button>
      </div>
      <div class="hairline" style="margin:14px 0"></div>
      <table>
        <tr><th>Configured override</th><td>${snapshot.configuredMacOverride || '(none)'}</td></tr>
        <tr><th>Effective MAC (on the wire)</th><td>${snapshot.effectiveMac}</td></tr>
        <tr><th>Hardware MAC</th><td>${snapshot.hardwareMac}</td></tr>
      </table>
    </div>`;

  document.getElementById('set-override').addEventListener('click', async () => {
    const mac = document.getElementById('mac-input').value.trim();
    try { await client.request('registrySetOverride', { mac }); }
    catch (e) { alert(e.message); }
  });
  document.getElementById('clear-override').addEventListener('click', () => {
    client.request('registryClearOverride');
  });
}

/* ---------------- Network Connections ---------------- */
function renderNetwork() {
  const portOptions = (snapshot.availablePorts || [])
    .map(p => `<option value="${p.id}">${p.name}</option>`).join('');
  content.innerHTML = `
    <div class="app-header"><h1>Network Connections</h1></div>
    <div class="grid-2">
      <div class="card">
        <div class="card-title"><h3>Ethernet Adapter</h3>
          <span class="pill ${snapshot.enabled ? 'ok' : 'critical'}">${snapshot.enabled ? 'Enabled' : 'Disabled'}</span>
        </div>
        <table>
          <tr><th>Effective MAC</th><td>${snapshot.effectiveMac}</td></tr>
          <tr><th>Configured override</th><td>${snapshot.configuredMacOverride || '(none)'}</td></tr>
          <tr><th>IPv4 address</th><td>${snapshot.ip}</td></tr>
          <tr><th>Connected to</th><td>${snapshot.portName || '(unassigned)'}</td></tr>
        </table>
        <p style="margin-top:12px">Disabling then re-enabling applies any pending registry override to the wire.</p>
        <div style="display:flex; gap:8px">
          <button id="toggle-adapter">${snapshot.enabled ? 'Disable adapter' : 'Enable adapter'}</button>
          <button class="primary" id="apply-cycle">Disable → Apply → Re-enable</button>
        </div>
      </div>
      <div class="card">
        <div class="card-title"><h3>Switch Port Selection</h3></div>
        <p>Choose a free port on SW1 to move this virtual computer's connection.</p>
        <label for="port-select">Available ports</label>
        <select id="port-select">${portOptions || '<option disabled>No free ports</option>'}</select>
        <button class="primary" id="connect-port" style="margin-top:10px">Connect to selected port</button>
      </div>
    </div>`;

  document.getElementById('toggle-adapter').addEventListener('click', () => {
    client.request('adapterSetEnabled', { enabled: !snapshot.enabled });
  });
  document.getElementById('apply-cycle').addEventListener('click', () => {
    client.request('adapterApplyOverride');
  });
  const connectBtn = document.getElementById('connect-port');
  if (connectBtn) connectBtn.addEventListener('click', async () => {
    const portId = document.getElementById('port-select').value;
    try { await client.request('selectPort', { portId }); }
    catch (e) { alert(e.message); }
  });
}

/* ---------------- Terminal ---------------- */
function renderTerminal() {
  content.innerHTML = `
    <div class="app-header"><h1>Terminal</h1><div class="desc">${snapshot.ip} — ${snapshot.effectiveMac}</div></div>
    <div class="term" style="height:calc(100vh - 220px)">
      <div class="term-output" id="term-out"></div>
      <div class="term-input-row">
        <span class="prompt">$</span>
        <input id="term-in" type="text" autocomplete="off" placeholder="help">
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
    if (!line.trim()) return;
    termLines.push(`$ ${line}`);
    client.send('terminalCommand', { line });
    input.value = '';
  });
}

/* ---------------- Network Monitor ---------------- */
function renderMonitor() {
  const arpRows = (snapshot.arpCache || []).map(e => `
    <tr><td>${e.ip}</td><td>${e.mac}</td><td>${e.source}</td><td>${fmtTime(e.learnedAt)}</td></tr>
  `).join('') || '<tr><td colspan="4" class="empty-note">ARP cache is empty — try pinging another host first.</td></tr>';

  content.innerHTML = `
    <div class="app-header"><h1>Network Monitor</h1><div class="desc">This virtual computer's own interface only</div></div>
    <div class="grid-2">
      <div class="card">
        <div class="card-title"><h3>Interface</h3></div>
        <table>
          <tr><th>IPv4 address</th><td>${snapshot.ip}</td></tr>
          <tr><th>Effective MAC</th><td>${snapshot.effectiveMac}</td></tr>
          <tr><th>Switch port</th><td>${snapshot.portName || '(unassigned)'}</td></tr>
          <tr><th>Frames sent</th><td>${snapshot.counters.framesSent}</td></tr>
          <tr><th>Frames received</th><td>${snapshot.counters.framesReceived}</td></tr>
        </table>
      </div>
      <div class="card">
        <div class="card-title"><h3>ARP Cache</h3></div>
        <div class="scroll-x"><table>
          <tr><th>IP</th><th>MAC</th><th>Source</th><th>Learned</th></tr>
          ${arpRows}
        </table></div>
      </div>
    </div>`;
}

/* ---------------- RSA demo ---------------- */
function renderEncrypt() {
  content.innerHTML = `
    <div class="app-header"><h1>RSA Encryption (demo)</h1><div class="desc">Educational textbook RSA — not used for real authentication</div></div>
    <div class="card" style="max-width:640px">
      <div class="grid-2">
        <div><label for="rsa-p">p (prime)</label><input id="rsa-p" value="61"></div>
        <div><label for="rsa-q">q (prime)</label><input id="rsa-q" value="53"></div>
        <div><label for="rsa-e">e</label><input id="rsa-e" value="17"></div>
        <div></div>
      </div>
      <label for="rsa-text" style="margin-top:10px">Plaintext</label>
      <textarea id="rsa-text" rows="2">hello switch</textarea>
      <div style="display:flex; gap:8px; margin:10px 0">
        <button class="primary" id="rsa-encrypt">Encrypt</button>
        <button id="rsa-decrypt">Decrypt result</button>
      </div>
      <label for="rsa-cipher">Ciphertext (hex blocks)</label>
      <textarea id="rsa-cipher" rows="2"></textarea>
      <div class="error-text" id="rsa-error"></div>
    </div>`;

  document.getElementById('rsa-encrypt').addEventListener('click', () => rsaCall('encrypt'));
  document.getElementById('rsa-decrypt').addEventListener('click', () => rsaCall('decrypt'));
}

async function rsaCall(mode) {
  const p = Number(document.getElementById('rsa-p').value);
  const q = Number(document.getElementById('rsa-q').value);
  const e = Number(document.getElementById('rsa-e').value);
  const text = document.getElementById('rsa-text').value;
  const cipher = document.getElementById('rsa-cipher').value;
  const errEl = document.getElementById('rsa-error');
  errEl.textContent = '';
  try {
    const result = await apiPost('/api/rsa', { p, q, e, mode, text, cipher });
    if (mode === 'encrypt') document.getElementById('rsa-cipher').value = result.cipher;
    else document.getElementById('rsa-text').value = result.text;
  } catch (err) {
    errEl.textContent = err.message;
  }
}

render();
