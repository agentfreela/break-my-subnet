import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ATTACKS, attackRule, minerAttack } from '../src/engine/attacks.js';
import { applyPatches } from '../src/engine/patches.js';
import { findFix, harm } from '../src/engine/search.js';
import { DEFAULT_CHAIN } from '../src/engine/simulate.js';
import { stressTest } from '../src/engine/stress.js';
import { createWorld } from '../src/engine/world.js';
import { compileRule } from '../src/rule/index.js';

const world = createWorld();
const attacks = Object.keys(ATTACKS);
const read = (name) => compileRule(readFileSync(new URL(`../examples/${name}.py`, import.meta.url), 'utf8'));
const fixes = new Map(['inference', 'data', 'competition'].map((name) => [name, { rule: read(name), fix: findFix({ rule: read(name), world }) }]));

for (const [name, { rule, fix }] of fixes) {
  test(`${name}: the fix closes every attack that was open`, () => {
    assert.ok(attacks.some((attack) => attackRule(rule, world, attack).leaks));
    assert.equal(fix.solved, true);
    for (const attack of attacks) {
      const again = attackRule(compileRule(fix.rule.source), world, attack, fix.chain);
      assert.ok(!again.leaks, `${attack} still pays ${again.ratio}`);
    }
  });

  test(`${name}: every part of the fix is needed`, () => {
    const broken = (candidate) => stressTest(candidate).filter(({ status }) => status === 'fail').length;
    for (const patch of fix.patches) {
      const less = applyPatches(rule, DEFAULT_CHAIN, fix.patches.filter((item) => item !== patch));
      const open = attacks.filter((attack) => attackRule(less.rule, world, attack, less.chain).leaks);
      assert.ok(open.length > 0 || broken(less.rule) > broken(fix.rule), `${patch.title} changes nothing`);
    }
  });

  test(`${name}: the fix mostly holds in worlds it was not tuned on, and says where it does not`, () => {
    assert.equal(fix.checks.length, 8);
    const holds = fix.checks.filter((check) => check.holds).length;
    assert.ok(holds >= 7, `holds in ${holds} of 8`);
    fix.checks.filter((check) => !check.holds).forEach(({ leaks }) => assert.ok(leaks.length > 0));
  });

  test(`${name}: honest miners keep most of their pay`, () => {
    assert.ok(fix.harm < 0.2, `${fix.harm} of the honest pay moved`);
  });
}

test('a rule with nothing to fix comes back as it was', () => {
  const { rule, chain } = fixes.get('competition').fix;
  const again = findFix({ rule, world, chain });
  assert.deepEqual([again.patches.length, again.solved, again.rule.source === rule.source], [0, true, true]);
});

test('when no fix is good enough the search says so', () => {
  const rule = compileRule('def score(uids):\n    return np.ones(len(uids))');
  const fix = findFix({ rule, world: createWorld({ disguiseCaught: 0 }), attacks: ['fake'] });
  assert.equal(fix.solved, false);
});

test('one cheat that nothing stops does not keep the others open, and the fix never opens what held', () => {
  const nearly = minerAttack({
    id: 'nearly', label: 'Nearly as good for a tenth of the cost', honest: [{ cheap: false }], strategies: () => [{ cheap: true }],
    cheats: () => [{ skill: 0.8, latency: 1 }], effort: (_, { cheap }) => ({ machines: 1, useful: cheap ? 0.1 : 1 }),
  });
  const { rule } = fixes.get('data');
  const fix = findFix({ rule, world, attacks: [...attacks, nearly] });
  assert.deepEqual([fix.solved, fix.results.filter(({ leaks }) => leaks).map(({ attack }) => attack)], [false, ['nearly']]);
});

test('a break in the edge cases is repaired even when no attack gets through', () => {
  const rule = compileRule('def score(quality):\n    return quality ** 4 - 0.01');
  assert.ok(stressTest(rule).some(({ status }) => status === 'fail'));
  const fix = findFix({ rule, world, attacks: ['lazy'] });
  assert.deepEqual(fix.patches.map(({ id }) => id), ['floor-0']);
  assert.ok(stressTest(fix.rule).every(({ status }) => status !== 'fail'));
});

test('harm is the share of the pool that changes hands', () => {
  assert.equal(harm([0.5, 0.5], [0.5, 0.5]), 0);
  assert.equal(harm([1, 0], [0, 1]), 1);
  assert.ok(Math.abs(harm([0.6, 0.4], [0.5, 0.5]) - 0.1) < 1e-12);
});
