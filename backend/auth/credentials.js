// Password hashing for the DEMO admin account.
// NOT used for RSA. RSA (backend/rsa/rsa.js) is a separate, intentionally
// weak-by-design educational feature and must never be used to protect
// real credentials. Passwords here are hashed with scrypt + a random salt.
'use strict';
const crypto = require('crypto');

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 32 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p
  });
  return `scrypt:N=${SCRYPT_PARAMS.N},r=${SCRYPT_PARAMS.r},p=${SCRYPT_PARAMS.p}:${salt.toString('hex')}:${derived.toString('hex')}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, paramsStr, saltHex, hashHex] = stored.split(':');
    if (scheme !== 'scrypt') return false;
    const params = Object.fromEntries(
      paramsStr.split(',').map(kv => {
        const [k, v] = kv.split('=');
        return [k, Number(v)];
      })
    );
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const derived = crypto.scryptSync(password, salt, expected.length, {
      N: params.N, r: params.r, p: params.p
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// Constant-time-ish room code comparison (fixed-length numeric strings).
function verifyRoomCode(candidate, actual) {
  if (typeof candidate !== 'string' || typeof actual !== 'string') return false;
  if (candidate.length !== actual.length) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(actual);
  return crypto.timingSafeEqual(a, b);
}

module.exports = { hashPassword, verifyPassword, verifyRoomCode };

if (require.main === module) {
  // CLI helper: node backend/auth/credentials.js <password>
  const pw = process.argv[2];
  if (!pw) {
    console.error('Usage: node credentials.js <password>');
    process.exit(1);
  }
  console.log(hashPassword(pw));
}
