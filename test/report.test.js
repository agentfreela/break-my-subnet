import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyPatches, attackRule, diffLines, findFix, inspect, toAnnotations, toJson, toMarkdown } from '../src/engine/index.js';

const read = (name) => readFileSync(new URL(`../examples/${name}.py`, import.meta.url), 'utf8');
const inference = inspect(read('inference'));
const fix = findFix({ ...inference, results: inference.findings });
const finding = (inspection, attack) => inspection.findings.find((item) => item.attack === attack);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} instead of ${expected}`);

test('the verdict says in one sentence where the rule breaks', () => {
  const { verdict } = inference;
  assert.equal(verdict.ok, false);
  assert.equal(verdict.title, 'Three ways to cheat this rule');
  assert.equal(verdict.line, 8);
  assert.match(verdict.text, /^Line 8 [^.]+, so one machine with 16 accounts takes \d+% of the miner pay for 8% of the work\.$/);
});

test('each leak has its own sentence with its line, its share of the pay and its work', () => {
  assert.match(finding(inference, 'lazy').explained.text, /^Line 5 pays for speed .+, so four miners who send junk at once take 22% of the miner pay for none of the work\.$/);
  assert.match(finding(inspect(read('data')), 'lazy').explained.text, /^Line 6 pays for volume, which is free to inflate, so four miners who pad .+ take 39% .+ for 14% of the work\.$/);
  assert.match(finding(inspect(read('competition')), 'fake').explained.text, /^Line 8 pays the top places and never asks who fills them, so one machine with four accounts takes 77% /);
});

test('a ring with more than half of the votes is not blamed on a line of code', () => {
  const alone = inspect('def score(quality, copies):\n    return quality ** 4 / copies', { world: { stake: [0.76, 0.1, 0.08, 0.06], ringStake: 0.76 } });
  const { explained, leaks } = finding(alone, 'ring');
  assert.ok(leaks);
  assert.equal(explained.line, null);
  assert.match(explained.text, /^One validator holds 76% of the votes, and past half Yuma follows whatever they say/);
});

test('a rule that holds says how much was tried', () => {
  const calm = inspect(fix.rule.source, { chain: fix.chain });
  assert.deepEqual([calm.verdict.ok, calm.verdict.title, calm.verdict.line], [true, 'Nothing we tried beats honest work', null]);
  assert.match(calm.verdict.text, new RegExp(`^We tried ${calm.verdict.tried} cheats`));
});

test('the emission of every attack adds up to the whole', () => {
  for (const { emission, attack } of inference.findings) {
    near(Object.values(emission).reduce((acc, value) => acc + value, 0), 1);
    assert.ok(emission.cheats > 0, attack);
    near(emission.owner, 0.18);
  }
});

test('the JSON report survives a round trip and carries the numbers', () => {
  const report = JSON.parse(JSON.stringify(toJson(inference, fix)));
  assert.deepEqual(report.attacks.map(({ id }) => id), ['lazy', 'fake', 'ring', 'copy']);
  assert.equal(report.attacks[1].line, 8);
  assert.ok(report.attacks[1].ratio > 10);
  assert.equal(report.fix.solved, true);
  assert.match(report.fix.code, /copies/);
  assert.deepEqual(Object.values(report.fix.after).map(({ leaks }) => leaks), [false, false, false, false]);
});

test('the Markdown report has the sentence, the diff and the commands', () => {
  const text = toMarkdown(inference, fix);
  assert.ok(text.startsWith(`# ${inference.verdict.title}\n\n${inference.verdict.text}`));
  assert.match(text, /\n\+ {5}result = result \/ copies\n/);
  assert.match(text, /btcli sudo set --netuid N --name commit_reveal_period --value 8/);
  assert.match(text, /Every attack is closed\./);
  assert.match(toMarkdown(inference, fix, 12), /btcli sudo set --netuid 12 --name commit_reveal_period --value 8/);
  assert.ok(toJson(inference, fix, 12).fix.changes.flatMap(({ commands = [] }) => commands).every((command) => command.includes(' --netuid 12 ')));
});

test('when a change is switched off, the report says the change exists instead of saying nothing closes the leak', () => {
  const patches = fix.patches.filter(({ id }) => id !== 'copies');
  const patched = applyPatches(inference.rule, inference.chain, patches);
  const results = [attackRule(patched.rule, inference.world, 'fake', patched.chain)];
  assert.equal(results[0].leaks, true);
  const version = { ...fix, ...patched, patches, results, solved: false, checks: [] };
  assert.match(toMarkdown(inference, { ...version, closable: ['fake'] }), /Fake accounts: A change you switched off holds this back\./);
  assert.match(toMarkdown(inference, version), /Fake accounts: No change we know closes this\./);
});

test('GitHub annotations point at the line of the file, even when the rule starts further down', () => {
  const lines = toAnnotations(inference, 'validator/reward.py', 100);
  assert.ok(lines.some((line) => line.startsWith('::error file=validator/reward.py,line=105,title=Lazy miners::Line 5')));
  assert.ok(lines.every((line) => !/%(?!25|0A|0D)/.test(line.split('::')[2])));
  assert.ok(toAnnotations(inference, 'a,b:c.py').every((line) => line.includes(' file=a%2Cb%3Ac.py,line=')));
});

test('the diff keeps what is equal and marks what came in and went out', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\nc\nd').map(({ kind, text }) => kind + text), ['samea', 'outb', 'inx', 'samec', 'ind']);
});
