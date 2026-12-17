'use strict';

class TokenBucket {
  constructor({ capacity = 20, refillPerSecond = 5 }) {
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }
  take(cost = 1) {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSecond);
    this.lastRefill = now;
    if (this.tokens >= cost) { this.tokens -= cost; return true; }
    return false;
  }
}

class RateLimiterRegistry {
  constructor(opts) {
    this.opts = opts;
    this.buckets = new Map();
  }
  check(key, cost = 1) {
    let bucket = this.buckets.get(key);
    if (!bucket) { bucket = new TokenBucket(this.opts); this.buckets.set(key, bucket); }
    return bucket.take(cost);
  }
}

module.exports = { TokenBucket, RateLimiterRegistry };
