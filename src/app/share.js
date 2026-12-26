import { LIMITS } from '../engine/world.js';
import { SIGNALS } from '../rule/signals.js';

const LONGEST = 60000;
const MOST_BYTES = 200000;
const CHAIN = {
  consensus: (value) => ['yuma2', 'yuma3', 'null'].includes(value), liquidAlpha: (value) => typeof value === 'boolean', commitReveal: (value) => typeof value === 'boolean',
  revealPeriod: (value) => Number.isInteger(value) && value >= 1 && value <= 100, bondsPenalty: (value) => value >= 0 && value <= 65535,
  bondsMovingAverage: (value) => value >= 0 && value <= 1e6, alphaLow: (value) => value >= 0 && value <= 1, alphaHigh: (value) => value >= 0 && value <= 1,
  alphaSteepness: (value) => value >= 0 && value <= 1e6, kappa: (value) => value > 0 && value <= 65535,
};

const toText = (bytes) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const toBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
const through = async (bytes, stream) => {
  const parts = [];
  let size = 0;
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MOST_BYTES) { await reader.cancel(); throw new RangeError('This link holds too much.'); }
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
};
const keep = (source, allowed) => Object.fromEntries(Object.entries(source ?? {}).filter(([name, value]) => allowed(name, value)));

export function clean({ source, signals, entry, world, chain, off, attack, netuid }) {
  if (typeof source !== 'string') return null;
  const stake = world?.stake;
  const shares = Array.isArray(stake) && stake.length >= 2 && stake.length <= 12 && stake.every((value) => typeof value === 'number' && value > 0 && value <= 1);
  return {
    source,
    signals: keep(signals, (_, value) => Object.hasOwn(SIGNALS, value)),
    entry: typeof entry === 'string' ? entry : null,
    world: { ...keep(world, (name, value) => Object.hasOwn(LIMITS, name) && typeof value === 'number' && value >= LIMITS[name][0] && value <= LIMITS[name][1]), ...(shares ? { stake } : {}) },
    chain: keep(chain, (name, value) => Object.hasOwn(CHAIN, name) && CHAIN[name](value)),
    off: Array.isArray(off) ? off.filter((id) => typeof id === 'string') : [],
    attack: typeof attack === 'string' ? attack : null,
    netuid: Number.isInteger(netuid) && netuid > 0 && netuid <= 65535 ? netuid : null,
  };
}

export async function pack(state) {
  return toText(await through(new TextEncoder().encode(JSON.stringify(state)), new CompressionStream('deflate-raw')));
}

export async function unpack(text) {
  if (text.length > LONGEST) return null;
  try {
    return clean(JSON.parse(new TextDecoder().decode(await through(toBytes(text), new DecompressionStream('deflate-raw')))));
  } catch {
    return null;
  }
}
