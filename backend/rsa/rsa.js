// Educational RSA, refactored from the author's original encrypt.js.
// Same algorithm and manual p/q/e workflow are preserved; the following
// bugs from the original were fixed:
//   1. Number-based math losing precision above 2^53  -> BigInt throughout.
//   2. blockSize could become 0 for small n, causing an infinite loop
//      -> validated minimum n, explicit error instead.
//   3. charCodeAt() silently corrupts non-Latin1 text  -> UTF-8 byte encoding.
//   4. Leading zero bytes in a block were dropped on decode -> each block is
//      now a fixed-width, length-prefixed byte array, never trimmed.
//   5. Wrapper-character padding broke on multi-char padding and mutated
//      the message via trim() -> removed; callers may still add their own
//      visible padding text if they want that demo behavior.
//
// SECURITY NOTE: this is intentionally textbook RSA (small keys, no OAEP,
// deterministic). It is an educational/portfolio feature only. It must
// never be used to protect real passwords or secrets; use HTTPS + scrypt
// (see backend/auth/credentials.js) for that.
'use strict';

function isPrime(num) {
  const n = BigInt(num);
  if (n < 2n) return false;
  if (n < 4n) return true;
  if (n % 2n === 0n) return false;
  for (let i = 3n; i * i <= n; i += 2n) {
    if (n % i === 0n) return false;
  }
  return true;
}

function gcd(a, b) {
  a = BigInt(a); b = BigInt(b);
  while (b) { [a, b] = [b, a % b]; }
  return a < 0n ? -a : a;
}

function modInverse(a, m) {
  a = ((BigInt(a) % BigInt(m)) + BigInt(m)) % BigInt(m);
  m = BigInt(m);
  let [old_r, r] = [a, m];
  let [old_s, s] = [1n, 0n];
  while (r !== 0n) {
    const q = old_r / r;
    [old_r, r] = [r, old_r - q * r];
    [old_s, s] = [s, old_s - q * s];
  }
  if (old_r !== 1n) throw new Error('e has no modular inverse mod phi(n); choose a different e');
  return ((old_s % m) + m) % m;
}

function modPow(base, exponent, modulus) {
  base = BigInt(base); exponent = BigInt(exponent); modulus = BigInt(modulus);
  if (modulus === 1n) return 0n;
  let result = 1n;
  base = base % modulus;
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % modulus;
    exponent >>= 1n;
    base = (base * base) % modulus;
  }
  return result;
}

/** Largest k such that 256^k <= n. */
function maxBlockSizeFor(n) {
  n = BigInt(n);
  let k = 0, test = 1n;
  while (test * 256n <= n) { test *= 256n; k++; }
  return k;
}

function computeKeyPair(p, q, e) {
  p = BigInt(p); q = BigInt(q); e = BigInt(e);
  if (!isPrime(p) || !isPrime(q)) throw new Error('p and q must both be prime');
  if (p === q) throw new Error('p and q must be different primes');
  const n = p * q;
  const phi = (p - 1n) * (q - 1n);
  if (e <= 1n || e >= phi) throw new Error('e must satisfy 1 < e < phi(n)');
  if (gcd(e, phi) !== 1n) throw new Error('e must be coprime with phi(n)');
  const blockSize = maxBlockSizeFor(n);
  if (blockSize < 2) {
    throw new Error('p*q is too small: need n > 65536 so each block can carry a length prefix plus data');
  }
  const d = modInverse(e, phi);
  return { n, phi, d, blockSize };
}

/**
 * Encrypt UTF-8 text into an array of ciphertext blocks (BigInt, caller formats as hex).
 * Each plaintext chunk is (blockSize - 1) bytes max, prefixed with 1 length byte,
 * so the fixed block width survives leading zero bytes.
 */
function encryptText(text, e, n, blockSize) {
  e = BigInt(e); n = BigInt(n);
  const bytes = Buffer.from(text, 'utf8');
  const chunkDataSize = blockSize - 1;
  const blocks = [];
  for (let i = 0; i < bytes.length; i += chunkDataSize) {
    const chunk = bytes.subarray(i, i + chunkDataSize);
    let value = BigInt(chunk.length); // length prefix
    for (const byte of chunk) value = value * 256n + BigInt(byte);
    // pad remaining (unused) chunk slots with zero bytes so every block is the same width
    for (let pad = chunk.length; pad < chunkDataSize; pad++) value = value * 256n;
    blocks.push(modPow(value, e, n));
  }
  if (bytes.length === 0) blocks.push(modPow(0n, e, n)); // empty-string case: one empty block
  return blocks;
}

/** Decrypt an array of ciphertext blocks (BigInt) back into the original UTF-8 text. */
function decryptText(cipherBlocks, d, n, blockSize) {
  d = BigInt(d); n = BigInt(n);
  const chunkDataSize = blockSize - 1;
  const outBytes = [];
  for (const c of cipherBlocks) {
    let value = modPow(BigInt(c), d, n);
    const raw = new Array(chunkDataSize + 1).fill(0);
    for (let i = raw.length - 1; i >= 0; i--) {
      raw[i] = Number(value % 256n);
      value /= 256n;
    }
    const length = raw[0];
    for (let i = 1; i <= length; i++) outBytes.push(raw[i]);
  }
  return Buffer.from(outBytes).toString('utf8');
}

function blocksToHexString(blocks) {
  return blocks.map(b => b.toString(16)).join(' ');
}

function hexStringToBlocks(str) {
  return str.trim().split(/\s+/).filter(Boolean).map(h => BigInt('0x' + h));
}

module.exports = {
  isPrime, gcd, modInverse, modPow, maxBlockSizeFor,
  computeKeyPair, encryptText, decryptText,
  blocksToHexString, hexStringToBlocks
};
