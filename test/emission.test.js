import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payout, yumaEpoch } from '../src/engine/yuma.js';
import { simulate, DEFAULT_CHAIN } from '../src/engine/simulate.js';
import { createWorld, honestMiner } from '../src/engine/world.js';
import { compileRule } from '../src/rule/index.js';

const sum = (row) => row.reduce((total, value) => total + value, 0);
const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} instead of ${expected}`);

const stake = [0.5, 0.3, 0.2];
const weights = [[0.6, 0.3, 0.1], [0.5, 0.4, 0.1], [0, 0, 1]];

test('every unit of emission reaches someone: 18% owner, 41% validators, 41% miners', () => {
  const epoch = yumaEpoch({ stake, weights });
  const paid = payout({ ...epoch, stake });
  close(paid.owner, 0.18);
  close(sum(paid.validators), 0.41);
  close(sum(paid.miners), 0.41);
  close(paid.owner + sum(paid.validators) + sum(paid.miners), 1);
});

test('when no miner earns anything, their half goes to the validators', () => {
  const paid = payout({ incentive: [0, 0], dividends: [0.7, 0.3], stake: [0.6, 0.4] });
  assert.equal(paid.minersPaid, false);
  close(sum(paid.miners), 0);
  close(sum(paid.validators), 0.82);
});

test('without valid weights the validators are paid by stake', () => {
  const epoch = yumaEpoch({ stake, weights: weights.map((row) => row.map(() => 0)) });
  const paid = payout({ ...epoch, stake });
  close(paid.validators[0], 0.82 * 0.5);
  close(paid.validators[2], 0.82 * 0.2);
});

test('null consensus follows only the validator with the most stake', () => {
  const { incentive, dividends } = yumaEpoch({ stake, weights, params: { consensus: 'null' } });
  [0.6, 0.3, 0.1].forEach((value, i) => close(incentive[i], value));
  stake.forEach((value, i) => close(dividends[i], value));
  const blank = yumaEpoch({ stake, weights: [[0, 0, 0], ...weights.slice(1)], params: { consensus: 'null' } });
  blank.incentive.forEach((value) => close(value, 1 / 3));
});

test('a vote above what half of the stake agrees on is cut from 28% to 13%', () => {
  const { consensus, incentive, trust } = yumaEpoch({ stake, weights });
  const uncut = sum(stake.map((share, i) => share * weights[i][2]));
  close(uncut, 0.28);
  close(consensus[2], 0.1);
  close(incentive[2], 0.1 / 0.79);
  close(trust[2], 0.1);
  close(trust[0], 1);
});

test('a whole simulation pays exactly the two pools, in every consensus mode', () => {
  const rule = compileRule('def score(quality, latency):\n    return quality / latency');
  const world = createWorld({ warmup: 2, rounds: 6 });
  const roster = Array.from({ length: world.miners }, (_, i) => honestMiner(i, world.miners));
  for (const change of [{}, { consensus: 'yuma3' }, { consensus: 'yuma3', liquidAlpha: true }, { consensus: 'null' }, { commitReveal: false }]) {
    const { minerPay, validatorPay } = simulate({ rule, world, roster, chain: { ...DEFAULT_CHAIN, ...change } });
    close(sum(minerPay), 1);
    close(sum(validatorPay), 1);
    assert.ok([...minerPay, ...validatorPay].every((value) => value >= 0));
  }
});

test('the same seed always gives the same result', () => {
  const rule = compileRule('def score(quality):\n    return quality');
  const run = (seed) => {
    const world = createWorld({ seed, warmup: 2, rounds: 4 });
    return simulate({ rule, world, roster: Array.from({ length: 12 }, (_, i) => honestMiner(i, 12)) }).minerPay;
  };
  assert.deepEqual(run(5), run(5));
  assert.notDeepEqual(run(5), run(6));
});
