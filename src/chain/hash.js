const MASK = (1n << 64n) - 1n;
const P1 = 11400714785074694791n;
const P2 = 14029467366897019727n;
const P3 = 1609587929392839161n;
const P4 = 9650029242287828579n;
const P5 = 2870177450012600261n;

const turn = (x, bits) => ((x << bits) | (x >> (64n - bits))) & MASK;
const mix = (state, word) => (turn((state + word * P2) & MASK, 31n) * P1) & MASK;
const fold = (hash, state) => ((hash ^ mix(0n, state)) * P1 + P4) & MASK;

export function xxhash64(bytes, seed = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = BigInt(seed);
  let at = 0;
  let hash = (start + P5) & MASK;
  if (bytes.length >= 32) {
    const lanes = [start + P1 + P2, start + P2, start, start - P1].map((value) => value & MASK);
    for (; at + 32 <= bytes.length; at += 32) {
      for (let lane = 0; lane < 4; lane += 1) lanes[lane] = mix(lanes[lane], view.getBigUint64(at + lane * 8, true));
    }
    hash = (turn(lanes[0], 1n) + turn(lanes[1], 7n) + turn(lanes[2], 12n) + turn(lanes[3], 18n)) & MASK;
    lanes.forEach((state) => { hash = fold(hash, state); });
  }
  hash = (hash + BigInt(bytes.length)) & MASK;
  for (; at + 8 <= bytes.length; at += 8) hash = (turn(hash ^ mix(0n, view.getBigUint64(at, true)), 27n) * P1 + P4) & MASK;
  if (at + 4 <= bytes.length) {
    hash = (turn(hash ^ ((BigInt(view.getUint32(at, true)) * P1) & MASK), 23n) * P2 + P3) & MASK;
    at += 4;
  }
  for (; at < bytes.length; at += 1) hash = (turn(hash ^ ((BigInt(bytes[at]) * P5) & MASK), 11n) * P1) & MASK;
  hash = ((hash ^ (hash >> 33n)) * P2) & MASK;
  hash = ((hash ^ (hash >> 29n)) * P3) & MASK;
  return hash ^ (hash >> 32n);
}

const littleEndian = (value) => Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(8 * i)) & 255n).toString(16).padStart(2, '0')).join('');

export function twox(bytes, bits) {
  return Array.from({ length: bits / 64 }, (_, seed) => littleEndian(xxhash64(bytes, seed))).join('');
}

export const twox128 = (text) => twox(new TextEncoder().encode(text), 128);
