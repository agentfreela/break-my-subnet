import { RuleError } from '../rule/index.js';
import { ATTACKS, attackRule, honestPay } from './attacks.js';
import { applyPatches, candidates } from './patches.js';
import { DEFAULT_CHAIN } from './simulate.js';
import { stressTest } from './stress.js';
import { createWorld } from './world.js';

const MAX_DEPTH = 3;
const MAX_PASSES = 3;
const BEAM = 3;
const MAX_HARM = 0.45;
const UNSEEN = [
  { seed: 101 }, { seed: 202 }, { seed: 303 }, { seed: 404 }, { seed: 505, junkPasses: 0.25 }, { seed: 606, junkPasses: 0.45 },
  { seed: 707, checks: 20 }, { seed: 808, drift: 0.12 },
];

const sum = (row) => row.reduce((total, value) => total + value, 0);
const nameOfSet = (patches) => patches.map(({ id }) => id).sort().join('+');
const paidMiners = (pay) => pay.filter((value) => value > 0.1 / pay.length).length;

export function harm(before, after) {
  return sum(before.map((value, i) => Math.abs(value - after[i]))) / 2;
}

export function findFix({ rule, world, chain = DEFAULT_CHAIN, attacks = Object.keys(ATTACKS), results = null, onProgress = () => {} }) {
  const few = createWorld({ ...world, stake: [0.4, 0.35, 0.25] });
  const some = createWorld({ ...world, copySamples: 2 });
  const plans = new Map(attacks.map((attack) => (typeof attack === 'string' ? [attack, ATTACKS[attack]] : [attack.id, attack])));
  const ids = [...plans.keys()];
  const scene = (attack) => (attack === 'ring' || attack === 'copy' ? some : few);
  const original = honestPay(rule, world, chain).pay;
  const failures = (candidate) => stressTest(candidate).filter(({ status }) => status === 'fail').length;
  const failuresBefore = failures(rule);
  const pool = candidates(rule, chain);
  const memory = new Map();
  let tested = 0;

  const remember = (name, make) => {
    if (!memory.has(name)) memory.set(name, make());
    return memory.get(name);
  };
  const patchedBy = (patches) => remember(`rule:${nameOfSet(patches)}`, () => {
    try {
      return applyPatches(rule, chain, patches);
    } catch (error) {
      if (error instanceof RuleError) return null;
      throw error;
    }
  });
  const attempt = (patches, attack, first) => remember(`${attack}:${nameOfSet(patches)}`, () => {
    const patched = patchedBy(patches);
    if (!patched) return null;
    try {
      const outcome = attackRule(patched.rule, scene(attack), plans.get(attack), patched.chain, { first, stopAtLeak: true });
      tested += outcome.tried;
      return outcome;
    } catch (error) {
      if (error instanceof RuleError) return null;
      throw error;
    }
  });
  const cost = (patches) => remember(`cost:${nameOfSet(patches)}`, () => {
    const patched = patchedBy(patches);
    const { pay } = honestPay(patched.rule, few, patched.chain);
    if (paidMiners(pay) < 0.6 * paidMiners(original)) return Infinity;
    if (failures(patched.rule) > failuresBefore) return Infinity;
    return harm(original, pay);
  });
  const allowed = (options) => options.map((option) => ({ ...option, harm: cost(option.patches) })).filter((option) => option.harm <= MAX_HARM);

  const solve = (attack, start, first) => {
    const useful = pool.filter(({ against }) => against.includes(ATTACKS[attack] ? attack : 'lazy'));
    const seen = new Set([nameOfSet(start)]);
    let beam = [{ patches: start, strategy: first }];
    for (let depth = 0; depth < MAX_DEPTH && beam.length; depth += 1) {
      const options = [];
      for (const { patches, strategy } of beam) {
        for (const patch of useful) {
          const trial = [...patches.filter(({ group }) => group !== patch.group), patch];
          if (seen.has(nameOfSet(trial))) continue;
          seen.add(nameOfSet(trial));
          const outcome = attempt(trial, attack, strategy);
          if (outcome) options.push({ patches: trial, last: patch, outcome });
        }
      }
      const holding = allowed(options.filter(({ outcome }) => !outcome.leaks))
        .sort((a, b) => Math.round(a.harm * 25) - Math.round(b.harm * 25) || Boolean(a.last.chain) - Boolean(b.last.chain)
          || a.outcome.ratio - b.outcome.ratio);
      if (holding.length) return holding[0].patches;
      beam = allowed(options.sort((a, b) => a.outcome.ratio - b.outcome.ratio).slice(0, BEAM * 2)).slice(0, BEAM)
        .map(({ patches, outcome }) => ({ patches, strategy: outcome.best.strategy }));
    }
    return null;
  };

  const found = results ?? ids.map((attack) => attackRule(rule, world, plans.get(attack), chain));
  const worst = new Map(found.map(({ attack, best }) => [attack, best.strategy]));
  const open = (patches) => ids.filter((attack) => attempt(patches, attack, worst.get(attack))?.leaks !== false);
  const severity = (attack) => found.find((item) => item.attack === attack).ratio;
  const held = new Set(found.filter(({ leaks }) => !leaks).map(({ attack }) => attack));
  const judge = (patches) => {
    const left = open(patches);
    return { patches, open: left, broken: left.filter((attack) => held.has(attack)).length };
  };
  const compare = (a, b) => a.broken - b.broken || a.open.length - b.open.length;
  const climb = (targets) => {
    let patches = [];
    let best = judge(patches);
    for (let pass = 0; pass < MAX_PASSES && best.open.length; pass += 1) {
      const before = best;
      for (const attack of [...targets].sort((a, b) => severity(b) - severity(a))) {
        onProgress({ stage: 'search', attack, pass, tested });
        if (attempt(patches, attack, worst.get(attack))?.leaks !== false) patches = solve(attack, patches, worst.get(attack)) ?? patches;
        const now = judge(patches);
        if (compare(now, best) < 0) best = now;
      }
      if (best === before) break;
    }
    return best;
  };
  let kept = climb(ids);
  for (const stubborn of kept.open) {
    const without = climb(ids.filter((attack) => attack !== stubborn));
    if (compare(without, kept) < 0) kept = without;
  }
  let { patches } = kept;

  onProgress({ stage: 'prune', tested });
  const worstRatio = (set) => Math.max(...ids.map((attack) => attempt(set, attack, worst.get(attack))?.ratio ?? Infinity));
  for (;;) {
    const smaller = patches.map((patch) => patches.filter((item) => item !== patch))
      .filter((set) => compare(judge(set), kept) <= 0)
      .sort((a, b) => worstRatio(a) - worstRatio(b))[0];
    if (!smaller) break;
    patches = smaller;
  }
  for (const guard of pool.filter((patch) => patch.guard)) {
    const trial = [...patches.filter(({ group }) => group !== guard.group), guard];
    const guarded = patchedBy(trial);
    if (guarded && failures(guarded.rule) < failures(patchedBy(patches).rule) && cost(trial) <= MAX_HARM && compare(judge(trial), kept) <= 0) patches = trial;
  }
  if (patches.length === 0) {
    return { patches, tested, rule, chain, results: found, harm: 0, checks: [], solved: found.every(({ leaks }) => !leaks) };
  }

  patches = [...patches].sort((a, b) => Boolean(a.chain) - Boolean(b.chain));
  const patched = patchedBy(patches);
  const after = ids.map((attack) => attackRule(patched.rule, world, plans.get(attack), patched.chain));
  tested += sum(after.map(({ tried }) => tried));
  const closed = after.filter(({ leaks }) => !leaks).map(({ attack }) => attack);
  const checks = UNSEEN.map((change, i) => {
    onProgress({ stage: 'verify', done: i + 1, total: UNSEEN.length, tested });
    const unseen = createWorld({ ...world, ...change });
    const outcomes = closed.map((attack) => attackRule(patched.rule, unseen, plans.get(attack), patched.chain, { stopAtLeak: true }));
    tested += sum(outcomes.map(({ tried }) => tried));
    return { change, holds: outcomes.every(({ leaks }) => !leaks), leaks: outcomes.filter(({ leaks }) => leaks).map(({ attack, ratio }) => [attack, ratio]) };
  });
  return {
    patches, tested, rule: patched.rule, chain: patched.chain, results: after, checks,
    harm: harm(original, honestPay(patched.rule, world, patched.chain).pay),
    solved: after.every(({ leaks }) => !leaks),
  };
}
