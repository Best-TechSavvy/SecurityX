'use strict';
// Message shape: { type, requestId?, ...fields }
// Client -> server "intents" (validated server-side; never raw state writes).
const CLIENT_INTENTS = new Set([
  'ping',
  'selectPort',
  'registrySetOverride',
  'registryClearOverride',
  'adapterApplyOverride',
  'adapterSetEnabled',
  'terminalCommand',        // participant terminal: diagnostics + attack utilities
  'adminCliCommand',        // admin switch terminal
  'adminConfig',            // admin Configuration GUI actions
  'adminRemoveDevice',
  'adminAcknowledgeAlert'
]);

// Server -> client pushes.
const SERVER_EVENTS = new Set([
  'welcome',
  'stateSnapshot',
  'stateDelta',
  'alert',
  'logEvent',
  'frameCaptured',
  'error'
]);

module.exports = { CLIENT_INTENTS, SERVER_EVENTS };
