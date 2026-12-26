import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyPatches, candidates } from '../src/engine/patches.js';
import { DEFAULT_CHAIN } from '../src/engine/simulate.js';
import { compileRule } from '../src/rule/index.js';
import { patchCases } from '../scripts/reference/patch-cases.js';

const { inputs, cases, python, numpy } = JSON.parse(readFileSync(new URL('./fixtures/patched-results.json', import.meta.url)));
const measurements = {
  ...inputs, uptime: inputs.quality.map(() => 1), age: inputs.quality.map(() => 50), previous: inputs.quality.map(() => 0),
  uids: inputs.quality.map((_, i) => i),
};
const patchFor = (rule, id) => candidates(rule).find((patch) => patch.id === id);
const patched = (source, ...ids) => {
  const rule = compileRule(source);
  return applyPatches(rule, DEFAULT_CHAIN, ids.map((id) => patchFor(rule, id)));
};

for (const base of ['arrays', 'lists', 'numbers']) {
  test(`every fix written into a rule of ${base} gives what Python ${python} and numpy ${numpy} give`, () => {
    const mine = patchCases().filter((item) => item.base === base);
    const theirs = cases.filter((item) => item.base === base);
    assert.equal(mine.length, theirs.length);
    assert.ok(mine.length >= 12);
    mine.forEach(({ patch, source }, i) => {
      assert.equal(source, theirs[i].source, `${patch} changed: run write-patch-cases.js and make_patched_results.py in scripts/reference again`);
      compileRule(source).run(measurements).scores.forEach((score, miner) => {
        assert.ok(Math.abs(score - theirs[i].scores[miner]) < 1e-9, `${patch}, miner ${miner}: ${score} instead of ${theirs[i].scores[miner]}`);
      });
    });
  });
}

test('a fix keeps the comments and the spacing of the pasted code', () => {
  const source = '# my subnet\ndef score(quality, volume):\n    x = quality  # checked\n\n    return x * volume\n';
  const { rule } = patched(source, 'copies');
  assert.equal(rule.source, [
    '# my subnet', 'def score(quality, volume, copies):', '    x = quality  # checked', '',
    '    result = x * volume', '    result = result / copies', '    return result', '',
  ].join('\n'));
});

test('a fix lands on every return, and a name already in use is left alone', () => {
  const { rule } = patched('def score(quality, volume):\n    result = 2\n    if quality.max() == 0:\n        return quality\n    return volume * result', 'copies');
  assert.match(rule.source, /quality = quality \/ copies\n {8}return quality/);
  assert.match(rule.source, /final = volume \* result\n {4}final = final \/ copies\n {4}return final/);
});

test('a loose formula and a method can be fixed too', () => {
  assert.equal(patched('0.5 * quality', 'copies').rule.source, 'score = 0.5 * quality\nscore = score / copies\n');
  const method = patched('def update(self, accuracy):\n    self.scores = 0.9 * self.scores + 0.1 * accuracy\n    return self.scores', 'copies-first');
  assert.match(method.rule.source, /def update\(self, accuracy, copies\):\n {4}accuracy = accuracy \/ copies/);
});

test('a torch rule is fixed with torch', () => {
  const { rule } = patched('import torch\ndef score(quality):\n    return torch.softmax(quality, 0)', 'gate-0.5');
  assert.match(rule.source, /torch\.where\(quality >= 0\.5, result, 0\.0\)/);
});

test('two numbers that add up to one move together', () => {
  const rule = compileRule('def score(quality, latency):\n    return 0.7 * quality + 0.3 / latency');
  const titles = candidates(rule).filter(({ tune }) => tune).map(({ title }) => title);
  assert.ok(titles.includes('Change 0.7 and 0.3 to 0.85 and 0.15 on line 2'), titles.join('; '));
  const { rule: tuned } = applyPatches(rule, DEFAULT_CHAIN, candidates(rule).filter(({ title }) => title.includes('0.85')));
  assert.match(tuned.source, /0\.85 \* quality \+ 0\.15 \/ latency/);
});

test('chain settings come with the command that changes them and leave the code alone', () => {
  const { rule, chain } = patched('def score(quality):\n    return quality', 'reveal-8', 'liquid-alpha');
  assert.equal(rule.source, 'def score(quality):\n    return quality');
  assert.deepEqual([chain.revealPeriod, chain.consensus, chain.liquidAlpha], [8, 'yuma3', true]);
  assert.deepEqual(patchFor(rule, 'reveal-8').commands, ['btcli sudo set --netuid N --name commit_reveal_period --value 8']);
});

test('settings the subnet already has are not offered again', () => {
  const rule = compileRule('def score(quality):\n    return quality');
  const ids = candidates(rule, { ...DEFAULT_CHAIN, revealPeriod: 8, consensus: 'yuma3', liquidAlpha: true }).map(({ id }) => id);
  assert.ok(!ids.some((id) => id.startsWith('reveal') || id === 'liquid-alpha' || id === 'bonds-penalty'));
  const loose = candidates(rule, { ...DEFAULT_CHAIN, bondsPenalty: 0 }).map(({ id }) => id);
  assert.ok(loose.includes('bonds-penalty'));
});
