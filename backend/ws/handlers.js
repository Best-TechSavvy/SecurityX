'use strict';
const { CliSession } = require('../cli/parser');
const cfg = require('../cli/configService');
const participantTerminal = require('./participantTerminal');
const { RateLimiterRegistry } = require('./rateLimit');

// BUGFIX #3: adminConfig used `typeof cfg[action] === 'function'`, which also
// matches inherited properties (e.g. 'constructor'). An explicit allow-list
// is the only safe way to expose a module's functions to a network message.
const ADMIN_CONFIG_ACTIONS = new Set([
  'setPortMode', 'setAccessVlan', 'setNonegotiate', 'setPortSecurity',
  'clearPortSecurityShutdown', 'setDai', 'setDaiTrust', 'addArpBinding', 'clearMacTable'
]);

function safeSend(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

function createWsRouter({ sessions, simState, engine, monitoring, rooms }) {
  const limiter = new RateLimiterRegistry({ capacity: 20, refillPerSecond: 5 });
  const connections = new Map(); // ws -> { role }

  // BUGFIX #2: broadcast() used to fan every frame/alert/log out to every
  // connected socket, including participants — leaking every other
  // participant's traffic to them. Only the administrator's Security
  // Dashboard / Network Monitor / Packet Inspector get the global feed.
  // Participants still get their own state via their per-action
  // stateSnapshot pushes in handleParticipantMessage.
  function broadcastToAdmins(type, payload) {
    for (const [ws, meta] of connections) {
      if (meta.role === 'admin') safeSend(ws, { type, ...payload });
    }
  }

  engine.on('frame', frame => broadcastToAdmins('frameCaptured', { frame }));

  const originalRaiseAlert = monitoring.raiseAlert.bind(monitoring);
  monitoring.raiseAlert = (args) => {
    const alert = originalRaiseAlert(args);
    broadcastToAdmins('alert', { alert });
    return alert;
  };
  const originalLogEvent = monitoring.logEvent.bind(monitoring);
  monitoring.logEvent = (message, data) => {
    const ev = originalLogEvent(message, data);
    broadcastToAdmins('logEvent', { event: ev });
    return ev;
  };

  function handleConnection(ws, session) {
    connections.set(ws, { role: session.role });
    const cliSession = session.role === 'admin' ? new CliSession(simState.getDefaultSwitch()) : null;
    let host = null;
    if (session.role === 'participant') {
      host = rooms.joinOrRestore(session);
      session.connected = true;
      safeSend(ws, { type: 'welcome', role: 'participant', hostId: host.id });
      safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(host.id) });
    } else {
      safeSend(ws, { type: 'welcome', role: 'admin' });
      safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForAdmin() });
      // Give the admin console the alert/log/capture history that accumulated
      // before this connection existed; afterwards it tracks live via the
      // broadcastToAdmins hooks on raiseAlert/logEvent/'frame' above.
      safeSend(ws, {
        type: 'monitoringSnapshot',
        alerts: monitoring.alerts.all(),
        eventLog: monitoring.eventLog.all(),
        capture: monitoring.capture.all().slice(-200)
      });
    }

    ws.on('message', raw => {
      if (!limiter.check(session.token, 1)) {
        safeSend(ws, { type: 'error', message: 'Rate limit exceeded; slow down.' });
        return;
      }
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      sessions.touch(session.token);
      try {
        if (session.role === 'participant') handleParticipantMessage(msg, ws, session, host);
        else handleAdminMessage(msg, ws, session, cliSession);
      } catch (err) {
        safeSend(ws, { type: 'error', requestId: msg.requestId, message: err.message });
      }
    });

    ws.on('close', () => {
      connections.delete(ws);
      session.connected = false;
      if (session.role === 'participant' && host) rooms.handleDisconnect(host);
    });
  }

  function handleParticipantMessage(msg, ws, session, host) {
    const freshHost = simState.hosts.get(host.id) || host;
    switch (msg.type) {
      case 'ping':
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(freshHost.id) });
        return;
      case 'selectPort': {
        rooms.selectPort(freshHost, msg.portId);
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(freshHost.id), requestId: msg.requestId });
        return;
      }
      case 'registrySetOverride':
        require('../attacks/macSpoofing').setRegistryOverride(freshHost, msg.mac);
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(freshHost.id), requestId: msg.requestId });
        return;
      case 'registryClearOverride':
        require('../attacks/macSpoofing').clearOverride(freshHost);
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(freshHost.id), requestId: msg.requestId });
        return;
      case 'adapterApplyOverride':
        require('../attacks/macSpoofing').applyAdapterCycle(freshHost);
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(freshHost.id), requestId: msg.requestId });
        return;
      case 'adapterSetEnabled':
        freshHost.iface.setEnabled(!!msg.enabled);
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(freshHost.id), requestId: msg.requestId });
        return;
      case 'terminalCommand': {
        const output = participantTerminal.runCommand({ line: msg.line, engine, simState, host: freshHost });
        safeSend(ws, { type: 'terminalOutput', requestId: msg.requestId, output });
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForParticipant(freshHost.id) });
        return;
      }
      default:
        safeSend(ws, { type: 'error', message: `Unknown participant intent: ${msg.type}` });
    }
  }

  function handleAdminMessage(msg, ws, session, cliSession) {
    const sw = simState.getDefaultSwitch();
    switch (msg.type) {
      case 'ping':
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForAdmin() });
        return;
      case 'adminCliCommand': {
        const result = cliSession.execute(msg.line);
        safeSend(ws, { type: 'cliOutput', requestId: msg.requestId, output: result.output, prompt: result.prompt });
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForAdmin() });
        return;
      }
      case 'adminConfig': {
        const { action, args } = msg;
        if (!ADMIN_CONFIG_ACTIONS.has(action)) throw new Error(`Unknown config action: ${action}`);
        cfg[action](sw, ...(args || []));
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForAdmin(), requestId: msg.requestId });
        return;
      }
      case 'adminRemoveDevice':
        rooms.adminRemove(msg.hostId);
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForAdmin(), requestId: msg.requestId });
        return;
      case 'adminAcknowledgeAlert': {
        const alert = monitoring.alerts.all().find(a => a.id === msg.alertId);
        if (alert) alert.acknowledged = true;
        safeSend(ws, { type: 'stateSnapshot', state: simState.snapshotForAdmin(), requestId: msg.requestId });
        return;
      }
      default:
        safeSend(ws, { type: 'error', message: `Unknown admin intent: ${msg.type}` });
    }
  }

  return { handleConnection, broadcastToAdmins };
}

module.exports = { createWsRouter };
