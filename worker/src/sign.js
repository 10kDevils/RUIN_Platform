// RUIN's signatures, as RUIN Core checks them (Crypto.lua): the Ed25519 curve
// and equations with a SHA-256 based hash in place of SHA-512, so WebCrypto's
// Ed25519 can't make them.

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (a, m = P) => { const r = a % m; return r < 0n ? r + m : r; };
function pow(b, e) { let r = 1n; for (b = mod(b); e > 0n; e >>= 1n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; } return r; }
const inv = (x) => pow(x, P - 2n);
const D2 = mod(2n * -121665n * inv(121666n));
const BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;

// points as [X, Y, Z, T]
function add(p, q) {
  const a = (p[1] - p[0] + P) * (q[1] - q[0] + P) % P, b = (p[0] + p[1]) * (q[0] + q[1]) % P;
  const c = p[3] * q[3] % P * D2 % P, d = 2n * p[2] * q[2] % P;
  const e = b - a + P, f = d - c + P, g = d + c, h = b + a;
  return [e * f % P, g * h % P, f * g % P, e * h % P];
}
let powers = null;                 // the base point times 1, 2, 4, 8, ...
function times(s) {
  if (!powers) { powers = [[BX, BY, 1n, BX * BY % P]]; for (let i = 1; i < 256; i++) powers.push(add(powers[i - 1], powers[i - 1])); }
  let r = [0n, 1n, 1n, 0n];
  for (let i = 0; s > 0n; i++, s >>= 1n) if (s & 1n) r = add(r, powers[i]);
  return r;
}

const num = (bytes) => BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
const bytes = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex").reverse();
function pack(p) {
  const z = inv(p[2]), out = bytes(p[1] * z % P);
  if (p[0] * z % P & 1n) out[31] |= 128;
  return out;
}
const sha = (...parts) => { const h = createHash("sha256"); for (const x of parts) h.update(x); return h.digest(); };
const h64 = (...parts) => Buffer.concat([sha(Buffer.from([0]), ...parts), sha(Buffer.from([1]), ...parts)]);

function secret(seed) {
  const d = h64(seed), low = Buffer.from(d.subarray(0, 32));
  low[0] &= 248;
  low[31] = (low[31] & 63) | 64;
  return { a: num(low), prefix: d.subarray(32) };
}

// seed: 32 random bytes. The 32-byte public key.
export const publicKey = (seed) => pack(times(secret(seed).a));

// The 64-byte signature of msg (a string or bytes).
export function sign(seed, pk, msg) {
  const { a, prefix } = secret(seed), m = Buffer.from(msg);
  const r = num(h64(prefix, m)) % L, R = pack(times(r));
  const h = num(h64(R, pk, m)) % L;
  return Buffer.concat([R, bytes((r + h * a) % L)]);
}

export const sha256 = (x) => sha(x);
