import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RuleError, compileRule } from '../src/rule/index.js';

const { inputs, rules, python, numpy } = JSON.parse(readFileSync(new URL('./fixtures/python-results.json', import.meta.url)));
const SPECIAL = { nan: NaN, inf: Infinity, '-inf': -Infinity };
const HEADER = 'import math\nimport numpy as np\n\n';

for (const { name, source, results } of rules) {
  test(`${name} gives what Python ${python} and numpy ${numpy} give`, () => {
    results.forEach((expected, i) => {
      const measurements = { uids: inputs[i].quality.map((_, uid) => uid), ...inputs[i] };
      if (expected.error) {
        assert.throws(() => compileRule(HEADER + source).run(measurements), RuleError);
        return;
      }
      const { scores } = compileRule(HEADER + source).run(measurements);
      assert.equal(scores.length, expected.scores.length);
      scores.forEach((score, miner) => {
        const wanted = expected.scores[miner];
        if (typeof wanted === 'string') assert.equal(score, SPECIAL[wanted]);
        else assert.ok(Math.abs(score - wanted) <= 1e-9 * Math.max(1, Math.abs(wanted)), `miner ${miner}: ${score} instead of ${wanted}`);
      });
    });
  });
}
