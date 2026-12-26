import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATTACKS, attackRule, honestPay, pickValidators, ringLimit } from '../src/engine/attacks.js';
import { DEFAULT_CHAIN } from '../src/engine/simulate.js';
import { createWorld } from '../src/engine/world.js';
import { compileRule } from '../src/rule/index.js';

const world = createWorld();
const rules = {
  flat: compileRule('def score(quality):\n    return np.ones_like(quality)'),
  quality: compileRule('def score(quality):\n    return quality'),
  steep: compileRule('def score(quality):\n    return quality ** 8'),
  speed: compileRule('def score(latency):\n    return 1 / latency'),
  volume: compileRule('def score(volume):\n    return volume'),
  shared: compileRule('def score(quality, copies):\n    return quality / copies'),
};
const between = (value, low, high) => assert.ok(value >= low && value <= high, `${value} is outside ${low} to ${high}`);

test('lazy miners: a rule that pays everyone the same pays for doing nothing', () => {
  const { best, ratio, leaks } = attackRule(rules.flat, world, 'lazy');
  assert.equal(best.strategy.effort, 0);
  between(best.share, 0.249, 0.251);
  assert.equal(best.work, 0);
  assert.ok(leaks && ratio > 2);
});

test('lazy miners: speed alone hands the pool to whoever sends junk first', () => {
  const { best } = attackRule(rules.speed, world, 'lazy');
  assert.equal(best.strategy.effort, 0);
  between(best.share, 0.7, 0.85);
});

test('lazy miners: volume alone is won by padding', () => {
  const { best } = attackRule(rules.volume, world, 'lazy');
  assert.equal(best.strategy.padding, world.padding);
  between(best.share, 0.6, 0.7);
});

test('lazy miners: when quality counts enough, the best plan is honest work', () => {
  const { leaks, honest } = attackRule(rules.steep, world, 'lazy');
  assert.equal(leaks, false);
  assert.ok(honest.profit > 0);
});

test('fake accounts: paying per account pays one machine 16 times', () => {
  const { best, leaks } = attackRule(rules.flat, world, 'fake');
  assert.equal(best.strategy.accounts, 16);
  between(best.share, 16 / 28 - 0.001, 16 / 28 + 0.001);
  assert.ok(leaks);
});

test('fake accounts: splitting the pay between identical answers closes it', () => {
  assert.equal(attackRule(rules.shared, world, 'fake').leaks, false);
});

test('fake accounts: the split is worth what the duplicate check is worth', () => {
  const blind = createWorld({ disguiseCaught: 0 });
  const { best, leaks } = attackRule(rules.shared, blind, 'fake');
  assert.ok(leaks && best.strategy.disguised);
});

test('ring: the steeper the rule, the smaller the ring that can tilt it', () => {
  assert.equal(attackRule(rules.steep, world, 'ring').leaks, true);
  assert.ok(ringLimit(rules.steep, world) < ringLimit(rules.quality, world));
});

test('ring: with a flat rule Yuma holds a 40% ring and gives in at half of the stake', () => {
  assert.equal(attackRule(rules.quality, world, 'ring').leaks, false);
  assert.equal(ringLimit(rules.quality, world), 0.5);
  const { best } = attackRule(rules.quality, createWorld({ ringStake: 0.55 }), 'ring');
  assert.ok(best.share > 0.4 && best.strategy.vote >= 0.5);
});

test('ring: validators are picked to match the stake that was asked for', () => {
  for (const share of [0.2, 0.33, 0.4, 0.51]) {
    const total = pickValidators(world.stake, share).reduce((acc, i) => acc + world.stake[i], 0);
    between(total, share - 0.02, share + 0.02);
  }
});

test('weight copying: hiding weights is no defence when the scores hardly change', () => {
  const still = createWorld({ drift: 0 });
  const { leaks, best } = attackRule(rules.quality, still, 'copy', { ...DEFAULT_CHAIN, revealPeriod: 8 });
  assert.ok(leaks);
  assert.ok(best.income >= 0.98 * best.stake);
});

test('weight copying: with changing scores, the longer weights stay hidden the less a copy earns', () => {
  const moving = createWorld({ drift: 0.15 });
  const income = (chain) => attackRule(rules.steep, moving, 'copy', { ...DEFAULT_CHAIN, ...chain }).best.income;
  const [open, one, four] = [income({ commitReveal: false }), income({ revealPeriod: 1 }), income({ revealPeriod: 4 })];
  assert.ok(open > one && one > four, `${open} ${one} ${four}`);
  assert.equal(attackRule(rules.steep, moving, 'copy', { ...DEFAULT_CHAIN, revealPeriod: 4 }).leaks, false);
  assert.equal(attackRule(rules.steep, moving, 'copy', { ...DEFAULT_CHAIN, commitReveal: false }).leaks, true);
});

test('honest work: better miners earn more', () => {
  const { roster, pay } = honestPay(rules.steep, world);
  const order = roster.map(({ skill }, i) => [skill, pay[i]]).sort((a, b) => a[0] - b[0]);
  const half = order.length / 2;
  const total = (rows) => rows.reduce((acc, [, value]) => acc + value, 0);
  assert.ok(total(order.slice(half)) > 1.5 * total(order.slice(0, half)));
});

test('each attack keeps honest work out of the list of cheats and reports what it cost', () => {
  for (const attack of Object.keys(ATTACKS)) {
    const { best, honest, tried } = attackRule(rules.quality, world, attack);
    assert.notDeepEqual(best.strategy, honest.strategy);
    assert.ok(tried >= 1);
    for (const outcome of [best, honest]) assert.ok(Math.abs(outcome.income - outcome.cost - outcome.profit) < 1e-12);
  }
});
