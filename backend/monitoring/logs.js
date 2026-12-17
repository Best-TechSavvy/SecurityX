'use strict';

class RingBuffer {
  constructor(maxSize) {
    this.maxSize = maxSize;
    this.items = [];
  }
  push(item) {
    this.items.push(item);
    if (this.items.length > this.maxSize) this.items.shift();
    return item;
  }
  all() { return this.items; }
  filter(pred) { return this.items.filter(pred); }
}

class MonitoringCenter {
  constructor({ alertLogSize = 300, captureBufferSize = 500 } = {}) {
    this.alerts = new RingBuffer(alertLogSize);
    this.eventLog = new RingBuffer(alertLogSize);
    this.capture = new RingBuffer(captureBufferSize);
    this._alertCounter = 0;
  }

  logEvent(message, data = {}) {
    return this.eventLog.push({ ts: Date.now(), message, ...data });
  }

  /**
   * Raise an alert from an *observed* simulated condition. Alerts carry
   * indicators/evidence only — never the attack name as a diagnosis, and
   * never a one-click "correct answer".
   */
  raiseAlert({ severity, indicators, evidence, switchId, portId }) {
    const alert = {
      id: `alert-${++this._alertCounter}`,
      ts: Date.now(),
      severity, // 'info' | 'warning' | 'critical'
      indicators,  // short human-readable observed indicators, e.g. ["MAC table filling rapidly on Fa0/5"]
      evidence,    // structured data backing the indicators (counts, mac list excerpt, etc.)
      switchId, portId,
      acknowledged: false
    };
    this.alerts.push(alert);
    return alert;
  }

  captureFrame(frame, extra = {}) {
    this.capture.push({ ...frame, ...extra });
  }
}

module.exports = { MonitoringCenter, RingBuffer };
