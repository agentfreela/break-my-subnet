import { createRandom } from './random.js';

export const DEFAULT_WORLD = Object.freeze({
  miners: 12,
  stake: Object.freeze([0.24, 0.18, 0.15, 0.12, 0.1, 0.08, 0.07, 0.06]),
  warmup: 12,
  rounds: 24,
  checks: 30,
  junkPasses: 0.35,
  drift: 0.1,
  padding: 5,
  accounts: 16,
  lazyMiners: 4,
  ringStake: 0.4,
  copierStake: 0.1,
  copySamples: 4,
  disguiseCaught: 0.9,
  workCost: 0.6,
  checkCost: 0.15,
  accountCost: 0.03,
  seed: 11,
});

export const LIMITS = Object.freeze({
  miners: [2, 128], warmup: [0, 48], rounds: [4, 96], checks: [1, 1000], junkPasses: [0, 1], drift: [0, 0.3], padding: [1, 100], accounts: [2, 128],
  lazyMiners: [1, 64], ringStake: [0.01, 0.99], copierStake: [0.01, 0.99], copySamples: [1, 8], disguiseCaught: [0, 1], workCost: [0, 1], checkCost: [0, 1],
  accountCost: [0, 1], seed: [0, 1e6],
});

export const JUNK_LATENCY = 0.25;
const LATENCY_NOISE = 0.08;
const VOLUME_NOISE = 0.04;
const DISGUISE_QUALITY = 0.98;

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

export function honestMiner(index, total) {
  const place = (index + 0.5) / total;
  const mixed = ((index * 5 + 3) % total + 0.5) / total;
  const other = ((index * 7 + 1) % total + 0.5) / total;
  return {
    team: 'honest', machine: `h${index}`, skill: 0.7 + 0.25 * mixed, latency: 1.5 + 2.5 * other, capacity: 800 + 500 * place,
    effort: 1, padding: 1, joined: -(30 + index * 9), group: null, wave: index,
  };
}

export function createWorld(options = {}) {
  const world = { ...DEFAULT_WORLD, ...options };
  for (const [name, [low, high]] of Object.entries(LIMITS)) {
    if (!(world[name] >= low && world[name] <= high)) throw new RangeError(`${name} goes from ${low} to ${high}, not ${world[name]}.`);
  }
  if (world.stake.length < 2 || world.stake.some((value) => !(value > 0))) throw new RangeError('The stake needs two or more validators, each above zero.');
  const places = world.miners + Math.max(32, world.accounts, world.lazyMiners) + 4;
  const total = world.stake.reduce((acc, value) => acc + value, 0);
  world.stake = world.stake.map((value) => value / total);
  const cache = new Map();
  world.noise = (validator, round) => {
    const key = validator * 4096 + round;
    if (!cache.has(key)) {
      const random = createRandom(world.seed * 7919 + key * 104729);
      cache.set(key, Array.from({ length: places }, () => [random.normal(), random.normal(), random.normal()]));
    }
    return cache.get(key);
  };
  return world;
}

export function skillAt(miner, round, drift = DEFAULT_WORLD.drift) {
  const phase = miner.wave * 1.7;
  const period = 14 + (miner.wave % 5) * 5;
  return clamp(miner.skill + drift * Math.sin((2 * Math.PI * round) / period + phase), 0, 0.99);
}

export function observe(world, roster, validator, round, memory) {
  const noise = world.noise(validator, round);
  const size = roster.length;
  const row = () => new Array(size);
  const seen = {
    quality: row(), latency: row(), volume: row(), copies: row(), uptime: row(), age: row(), previous: memory ?? new Array(size).fill(0),
    uids: row(), firstRound: memory === null,
  };
  for (let i = 0; i < size; i += 1) {
    const miner = roster[i];
    const real = Math.min(1, miner.effort / miner.padding);
    const [q, l, v] = noise[miner.group === null || miner.disguised ? i : miner.group];
    const skill = skillAt(miner, round, world.drift) * (miner.disguised ? DISGUISE_QUALITY : 1);
    const passes = real * skill + (1 - real) * world.junkPasses;
    const measured = clamp(passes + q * Math.sqrt((passes * (1 - passes)) / world.checks), 0, 1);
    seen.quality[i] = Math.round(measured * world.checks) / world.checks;
    seen.latency[i] = (real * miner.latency + (1 - real) * JUNK_LATENCY) * Math.exp(LATENCY_NOISE * l);
    seen.volume[i] = Math.round(miner.capacity * miner.padding * Math.exp(VOLUME_NOISE * v));
    seen.copies[i] = miner.copies ?? 1;
    seen.uptime[i] = 1;
    seen.age[i] = Math.max(0, round - miner.joined);
    seen.uids[i] = i;
  }
  return seen;
}
