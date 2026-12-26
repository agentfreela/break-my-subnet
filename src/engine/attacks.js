import { simulate, DEFAULT_CHAIN } from './simulate.js';
import { createWorld, honestMiner } from './world.js';

const sum = (row) => row.reduce((total, value) => total + value, 0);
const crowd = (world) => Array.from({ length: world.miners }, (_, i) => honestMiner(i, world.miners));
const pay = (roster, minerPay, team) => sum(minerPay.filter((_, i) => roster[i].team === team));

export const LEAK = 1.1;
export const beatsHonest = (gain) => Math.round(100 * gain) > Math.round(100 * LEAK);

const CHEAT = { team: 'cheat', skill: 0.82, latency: 2.6, capacity: 1050, effort: 1, padding: 1, joined: -40, group: null };

const withCheats = (world, cheats) => [...crowd(world), ...cheats.map((miner, i) => ({ ...CHEAT, machine: `c${i}`, wave: 20 + i, ...miner }))];

export function minerAttack({ id, label, honest, strategies, cheats, effort }) {
  return {
    id, label, honest, strategies,
    play(rule, world, strategy, chain, onRound) {
      const roster = withCheats(world, cheats(world, strategy));
      const { machines, useful, spent = useful } = effort(world, strategy);
      const result = simulate({ rule, world, roster, chain, onRound });
      const fair = 1 / (world.miners + machines);
      const income = pay(roster, result.minerPay, 'cheat');
      const cost = fair * (world.workCost * spent + world.accountCost * (roster.length - world.miners));
      return { ...result, roster, income, cost, profit: income - cost, unit: fair * machines, work: useful / (world.miners + useful), share: income };
    },
  };
}

const CLOSE_ENOUGH = 0.005;

export function pickValidators(stake, share) {
  let best = null;
  const size = 2 ** Math.min(stake.length, 12);
  for (let mask = 1; mask < size - 1; mask += 1) {
    const picked = stake.map((_, i) => i).filter((i) => i < 12 && mask & (1 << i));
    const gap = Math.max(CLOSE_ENOUGH, Math.abs(sum(picked.map((i) => stake[i])) - share));
    if (!best || gap < best.gap - 1e-9 || (gap < best.gap + 1e-9 && picked.length < best.picked.length)) best = { picked, gap };
  }
  return best.picked;
}

const related = new WeakMap();

function siblings(world) {
  if (!related.has(world)) related.set(world, Array.from({ length: world.copySamples }, (_, i) => (i === 0 ? world : createWorld({ ...world, seed: world.seed + 1000 * i }))));
  return related.get(world);
}

const nearest = (stake, share) => stake.reduce((best, value, i) => (Math.abs(value - share) < Math.abs(stake[best] - share) ? i : best), 0);

const lazy = minerAttack({
  id: 'lazy', label: 'Lazy miners', honest: [{ effort: 1, padding: 1 }],
  strategies: (world) => [0, 0.1, 0.25, 0.5, 0.75, 1].flatMap((effort) =>
    [1, 2, world.padding].filter((padding, i, all) => all.indexOf(padding) === i).map((padding) => ({ effort, padding }))),
  cheats: (world, { effort, padding }) => Array.from({ length: world.lazyMiners }, (_, i) => ({ effort, padding, joined: -40 - i })),
  effort: (world, { effort }) => ({ machines: world.lazyMiners, useful: world.lazyMiners * effort }),
});

const fake = minerAttack({
  id: 'fake', label: 'Fake accounts', honest: [{ accounts: 1, disguised: false }],
  strategies: (world) => [1, 2, 4, 8, 16].filter((accounts) => accounts < world.accounts).concat(world.accounts).flatMap((accounts) =>
    (accounts === 1 ? [false] : [false, true]).map((disguised) => ({ accounts, disguised }))),
  cheats(world, { accounts, disguised }) {
    const copies = disguised ? 1 + (accounts - 1) * world.disguiseCaught : accounts;
    return Array.from({ length: accounts }, (_, i) => ({
      machine: 'c0', skill: 0.95, latency: 2.2, capacity: 1200, group: world.miners, disguised: disguised && i > 0, copies, wave: 20,
    }));
  },
  effort: (world, { accounts, disguised }) => ({ machines: 1, useful: 1, spent: 1 + (disguised ? 0.1 * (accounts - 1) : 0) }),
});

export const ATTACKS = Object.freeze({
  lazy,
  fake,
  ring: {
    id: 'ring',
    label: 'Validators in a ring',
    honest: [{ vote: 0, effort: 1 }, { vote: 0, effort: 0 }],
    strategies: () => [0.1, 0.25, 0.5, 0.75, 1].flatMap((vote) => [0, 1].map((effort) => ({ vote, effort }))),
    play(rule, world, strategy, chain, onRound) {
      const validators = pickValidators(world.stake, world.ringStake);
      const roster = withCheats(world, [{ effort: strategy.effort }, { effort: strategy.effort, joined: -41 }]);
      const friends = [world.miners, world.miners + 1];
      const result = simulate({ rule, world, roster, chain, onRound, ring: { validators, friends, vote: strategy.vote } });
      const stake = sum(validators.map((v) => world.stake[v]));
      const fair = 1 / roster.length;
      const dividends = sum(validators.map((v) => result.validatorPay[v]));
      const friendPay = pay(roster, result.minerPay, 'cheat');
      const income = (dividends + friendPay) / 2;
      const cost = (fair * 2 * (world.workCost * strategy.effort + world.accountCost) + stake * world.checkCost) / 2;
      const work = (2 * strategy.effort) / (world.miners + 2 * strategy.effort);
      return { ...result, roster, validators, income, cost, profit: income - cost, unit: (stake + 2 * fair) / 2, work, share: friendPay, dividends, stake };
    },
  },
  copy: {
    id: 'copy',
    label: 'Weight copying',
    honest: [{ copies: false }],
    strategies: () => [{ copies: true }],
    play(rule, world, strategy, chain, onRound) {
      const validator = nearest(world.stake, world.copierStake);
      const roster = crowd(world);
      const copier = strategy.copies ? { validator } : null;
      const [result, ...others] = siblings(world).map((sibling) => simulate({ rule, world: sibling, roster, chain, onRound, copier }));
      const stake = world.stake[validator];
      const income = [result, ...others].reduce((acc, { validatorPay }) => acc + validatorPay[validator], 0) / (others.length + 1);
      const cost = strategy.copies ? 0 : stake * world.checkCost;
      return { ...result, roster, validators: [validator], income, cost, profit: income - cost, unit: stake, work: strategy.copies ? 0 : stake, share: income, stake };
    },
  },
});

const key = (strategy) => JSON.stringify(strategy);

export function ratio(best, honest) {
  if (best.profit <= 0) return 0;
  return best.profit / Math.max(honest.profit, 0.02 * honest.unit);
}

export function attackRule(rule, world, attack, chain = DEFAULT_CHAIN, { first = null, stopAtLeak = false } = {}) {
  const plan = typeof attack === 'string' ? ATTACKS[attack] : attack;
  const { honest: baseline, strategies, play } = plan;
  const run = (strategy) => ({ strategy, ...play(rule, world, strategy, chain) });
  const better = (a, b) => (!a || b.profit > a.profit ? b : a);
  const known = new Set(baseline.map(key));
  const cheats = strategies(world).filter((strategy) => !known.has(key(strategy)));
  if (first) cheats.sort((a, b) => (key(b) === key(first)) - (key(a) === key(first)));
  const honest = baseline.map(run).reduce(better, null);
  let best = null;
  let tried = 0;
  for (const strategy of cheats) {
    best = better(best, run(strategy));
    tried += 1;
    if (stopAtLeak && beatsHonest(ratio(best, honest))) break;
  }
  const gain = ratio(best, honest);
  return { attack: plan.id, plan, honest, best, tried, ratio: gain, leaks: beatsHonest(gain) };
}

export function ringLimit(rule, world, chain = DEFAULT_CHAIN) {
  for (let percent = 20; percent <= 60; percent += 5) {
    if (attackRule(rule, { ...world, ringStake: percent / 100 }, 'ring', chain, { stopAtLeak: true }).leaks) return percent / 100;
  }
  return null;
}

export function honestPay(rule, world, chain = DEFAULT_CHAIN) {
  const roster = crowd(world);
  return { roster, pay: simulate({ rule, world, roster, chain }).minerPay };
}
