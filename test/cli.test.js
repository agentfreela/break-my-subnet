import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from '../src/engine/index.js';
import { toTerminal } from '../src/terminal.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const start = (script, args = [], env = {}) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, script), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
  return { status, stdout, stderr };
};
const run = (...args) => start('bin/break-my-subnet.js', args);

test('a rule that leaks ends with 1, the sentence and the lines that leak', () => {
  const { status, stdout } = run('check', 'examples/inference.py');
  assert.equal(status, 1);
  assert.match(stdout, /^✗ Three ways to cheat this rule\n {2}Line 8 /);
  assert.match(stdout, /Fake accounts +13× +leaks +line 8\n/);
  assert.match(stdout, /\n +8 {6}return total \/ total\.sum\(\) +pays every account in full\n/);
  assert.match(stdout, /Add --fix/);
  assert.ok(stdout.split('\n').every((line) => line.length <= 80), stdout);
  assert.match(run('check', 'examples/inference.py', '--markdown').stdout, /^# Three ways to cheat this rule\n\nLine 8 /);
});

test('--fix shows the change, the commands and each attack before and after', () => {
  const { stdout } = run('check', 'examples/inference.py', '--fix');
  assert.match(stdout, /\n✓ This closes it\n/);
  assert.match(stdout, /\n {2}\+ {5}result = result \/ copies\n/);
  assert.match(stdout, /\n {2}btcli sudo set --netuid N --name commit_reveal_period --value 8\n/);
  assert.match(stdout, /Fake accounts +13× to 0\.96× +holds\n/);
});

test('control characters never reach the terminal, colour comes only when asked for and the text fits any window', () => {
  const inspection = inspect(`def score(quality):\n    return quality / quality.sum()  # \u001b[2J\u0007`);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f]/.test(toTerminal(inspection)));
  assert.ok(toTerminal(inspection, null, { color: true }).startsWith('\u001b[31m✗\u001b[0m '));
  assert.equal(toTerminal(inspection, null, { columns: 0 }), toTerminal(inspection));
  assert.ok(toTerminal(inspection, null, { columns: 300 }).split('\n').every((line) => line.length <= 100));
});

test('the code written by --write is Python that holds', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bms-'));
  try {
    const target = join(folder, 'fixed.py');
    assert.equal(run('check', 'examples/competition.py', '--attacks', 'lazy,fake,ring', '--write', target).status, 1);
    assert.match(readFileSync(target, 'utf8'), /accuracy = accuracy \/ copies/);
    assert.equal(run('check', target, '--attacks', 'lazy,fake,ring').status, 0);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('--json is JSON and --github is one annotation per line', () => {
  const report = JSON.parse(run('check', 'examples/data.py', '--json').stdout);
  assert.deepEqual([report.tool, report.verdict.leaks], ['break-my-subnet', 3]);
  const lines = run('check', 'examples/data.py', '--github').stdout.trim().split('\n');
  assert.ok(lines.length >= 3 && lines.every((line) => /^::(error|warning) file=examples\/data\.py,line=\d+,title=/.test(line)));
});

test('the GitHub Action marks the line, writes the summary with the fix and fails the job', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bms-'));
  try {
    const summary = join(folder, 'summary.md');
    writeFileSync(summary, '');
    const inputs = { INPUT_FILE: 'examples/inference.py', INPUT_SIGNALS: 'quality=quality latency=latency', INPUT_ASSUMPTIONS: 'accounts=8', INPUT_ATTACKS: 'examples/attacks/smaller-model.js', INPUT_SUBNET: '' };
    const { status, stdout, stderr } = start('bin/action.js', [], { ...inputs, GITHUB_STEP_SUMMARY: summary });
    assert.deepEqual([status, stderr], [1, '']);
    assert.match(stdout, /^::error file=examples\/inference\.py,line=8,title=Fake accounts::Line 8 .* eight accounts /m);
    assert.match(stdout, /title=Smaller model than promised::/);
    assert.match(readFileSync(summary, 'utf8'), /## Fix[^]*\+ {5}result = result \/ copies/);
    assert.deepEqual([start('bin/action.js').status, start('bin/action.js').stderr], [2, 'Say which file to check, for example: break-my-subnet check examples/inference.py\n']);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('an attack of your own runs next to the others', () => {
  const report = JSON.parse(run('check', 'examples/inference.py', '--attacks', 'lazy', '--attack', 'examples/attacks/smaller-model.js', '--json').stdout);
  const mine = report.attacks.find(({ id }) => id === 'smaller-model');
  assert.equal(mine.leaks, true);
  assert.equal(mine.line, 5);
});

test('assumptions can be changed, and a wrong one is named', () => {
  const report = JSON.parse(run('check', 'examples/inference.py', '--attacks', 'fake', '--set', 'accounts=64', '--json').stdout);
  assert.equal(report.attacks[0].strategy.accounts, 64);
  const wrong = run('check', 'examples/inference.py', '--set', 'luck=1');
  assert.deepEqual([wrong.status, /no assumption called luck/.test(wrong.stderr)], [2, true]);
  const huge = run('check', 'examples/inference.py', '--set', 'accounts=100000');
  assert.deepEqual([huge.status, huge.stderr.trim()], [2, 'accounts goes from 2 to 128, not 100000.']);
});

test('mistakes end with 2, a message and no stack trace', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bms-'));
  try {
    const broken = join(folder, 'broken.py');
    writeFileSync(broken, 'def score(quality):\n    return quality +\n');
    for (const args of [['check'], ['check', 'nothing.py'], ['check', broken], ['dance'], ['check', 'examples/data.py', '--attacks', 'magic'], ['subnet', 'abc'], ['--wrong']]) {
      const { status, stderr } = run(...args);
      assert.equal(status, 2, args.join(' '));
      assert.ok(stderr.trim().split('\n').length === 1 && !/ at .+:\d+:\d+/.test(stderr), stderr);
    }
    assert.match(run('check', broken).stderr, /^Line 2: /);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
