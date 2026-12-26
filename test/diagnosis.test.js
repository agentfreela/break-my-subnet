import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attackRule } from '../src/engine/attacks.js';
import { blame } from '../src/engine/blame.js';
import { examine } from '../src/engine/inspect.js';
import { percent } from '../src/engine/report.js';
import { DEFAULT_CHAIN } from '../src/engine/simulate.js';
import { stressTest } from '../src/engine/stress.js';
import { createWorld } from '../src/engine/world.js';
import { compileRule } from '../src/rule/index.js';

const world = createWorld();
const example = (name) => compileRule(readFileSync(new URL(`../examples/${name}.py`, import.meta.url), 'utf8'));
const lineWith = (rule, text) => rule.source.split('\n').findIndex((row) => row.includes(text)) + 1;
const culprit = (rule, attack) => blame({ rule, world, chain: DEFAULT_CHAIN, result: attackRule(rule, world, attack) });
const caseOf = (rule, id) => stressTest(rule).find((item) => item.id === id);

test('the line that pays for speed takes the blame when junk is fast', () => {
  const rule = example('inference');
  const { line, signal, shares } = culprit(rule, 'lazy');
  assert.equal(signal, 'latency');
  assert.equal(line, lineWith(rule, '1 / latency'));
  assert.ok(shares.get(line) > 0.7);
});

test('the line that pays for volume takes the blame when answers are padded', () => {
  const rule = example('data');
  const { line, signal } = culprit(rule, 'lazy');
  assert.equal(signal, 'volume');
  assert.equal(line, lineWith(rule, 'rows * good'));
});

test('fixed prizes by place take the blame when one machine fills the podium', () => {
  const rule = example('competition');
  const { line, signal } = culprit(rule, 'fake');
  assert.equal(signal, 'places');
  assert.equal(line, lineWith(rule, '[0.6, 0.3, 0.1]'));
});

test('a rule that never looks at identical answers is blamed at its result', () => {
  const rule = example('inference');
  const { line, signal } = culprit(rule, 'fake');
  assert.equal(signal, 'copies');
  assert.equal(line, lineWith(rule, 'return'));
});

test('the last line shows the share that is paid, the same one the sentence gives', () => {
  for (const [name, attack] of [['inference', 'lazy'], ['inference', 'fake'], ['data', 'lazy'], ['data', 'fake'], ['competition', 'fake']]) {
    const rule = example(name);
    const { best, blamed, explained } = examine({ rule, world, chain: DEFAULT_CHAIN, result: attackRule(rule, world, attack) });
    const last = Math.max(...blamed.shares.keys());
    assert.equal(blamed.shares.get(last), best.share);
    assert.match(explained.text, new RegExp(` ${percent(blamed.shares.get(last))} of the miner pay`));
  }
});

test('votes past half have no line to blame, so no line gets a bar', () => {
  const rule = example('inference');
  const crowded = createWorld({ ringStake: 0.55 });
  const { leaks, blamed, explained } = examine({ rule, world: crowded, chain: DEFAULT_CHAIN, result: attackRule(rule, crowded, 'ring') });
  assert.deepEqual([leaks, explained.line, blamed.shares.size], [true, null, 0]);
});

test('the blame survives other names for the same measurements', () => {
  const rule = compileRule('def reward(acc, process_times):\n    fast = process_times.min() / process_times\n    return acc * 0.5 + fast * 0.5');
  assert.deepEqual([culprit(rule, 'lazy').signal, culprit(rule, 'lazy').line], ['latency', 2]);
});

test('edge cases: a division by a time of zero is caught at its line', () => {
  const rule = example('inference');
  const zero = caseOf(rule, 'silent-zero');
  assert.deepEqual([zero.status, zero.line], ['fail', lineWith(rule, '1 / latency')]);
  const silent = caseOf(rule, 'silent');
  assert.equal(silent.status, 'fail');
  assert.match(silent.message, /still gets 1% of the pay/);
});

test('edge cases: a round without answers leaves no weights to send', () => {
  const rule = example('data');
  const outage = caseOf(rule, 'outage');
  assert.deepEqual([outage.status, outage.line], ['warn', lineWith(rule, 'points / points.sum()')]);
});

test('edge cases: a podium with one miner breaks, and a tie is settled by the order', () => {
  const rule = example('competition');
  assert.deepEqual([caseOf(rule, 'alone').status, caseOf(rule, 'alone').line], ['fail', lineWith(rule, '[0.6, 0.3, 0.1]')]);
  assert.equal(caseOf(rule, 'tie').status, 'warn');
});

test('edge cases: a careful rule passes all of them', () => {
  const rule = compileRule('def score(quality):\n    total = quality.sum()\n    return quality / total if total > 0 else quality');
  assert.deepEqual(stressTest(rule).filter(({ status }) => status !== 'pass'), []);
});

test('edge cases: scores below zero are refused', () => {
  const rule = compileRule('def score(quality):\n    return quality - quality.mean()');
  assert.match(caseOf(rule, 'first').message, /below zero/);
});
