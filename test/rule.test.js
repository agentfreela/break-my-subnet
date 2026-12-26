import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RuleError, compileRule, signalFor } from '../src/rule/index.js';

const measurements = {
  quality: [0.9, 0.8, 0.3], latency: [2, 3, 0.2], volume: [1000, 1100, 5000], copies: [1, 1, 3], uptime: [1, 1, 1],
  age: [100, 90, 2], previous: [0.4, 0.4, 0.2], uids: [0, 1, 2],
};
const run = (source, options) => compileRule(source, options).run(measurements).scores;
const close = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-9, `${actual} instead of ${expected}`));
const breaks = (source, line, pattern) => assert.throws(() => run(source), (error) => {
  assert.ok(error instanceof RuleError, `${error.name}: ${error.message}`);
  assert.equal(error.line, line);
  assert.match(error.message, pattern);
  return true;
});

test('a function that scores everyone at once', () => {
  close(run('def score(quality, latency):\n    return quality / latency'), [0.45, 0.8 / 3, 1.5]);
});

test('a function that scores one miner at a time is called once per miner', () => {
  const rule = compileRule('def score(quality, latency):\n    if latency > 2.5:\n        return 0\n    return quality');
  assert.equal(rule.mode, 'one');
  close(rule.run(measurements).scores, [0.9, 0, 0.3]);
});

test('a bare formula works without a function around it', () => {
  close(run('0.5 * quality'), [0.45, 0.4, 0.15]);
  close(run('speed = 1 / latency\nscore = quality * speed'), [0.45, 0.8 / 3, 1.5]);
});

test('a method from the subnet template works with its indentation and self.scores', () => {
  close(run([
    '    def update_scores(self, rewards, uids):',
    '        scattered = np.zeros_like(self.scores)',
    '        scattered[uids] = rewards',
    '        self.scores = 0.1 * scattered + 0.9 * self.scores',
    '        bt.logging.debug(f"Updated: {self.scores}")',
  ].join('\n')), [0.45, 0.44, 0.21]);
});

test('self.scores is what the rule remembers, apart from what it pays', () => {
  const { scores, memory } = compileRule([
    'def update(self, quality):',
    '    self.scores = 0.5 * self.scores + 0.5 * quality',
    '    weights = np.zeros_like(self.scores)',
    '    weights[np.argmax(self.scores)] = 1',
    '    return weights',
  ].join('\n')).run(measurements);
  close(scores, [1, 0, 0]);
  close(memory, [0.65, 0.6, 0.25]);
});

test('torch code works', () => {
  close(run([
    'import torch',
    'def score(accuracy):',
    '    weights = torch.zeros_like(accuracy)',
    '    values, top = torch.topk(accuracy, 2)',
    '    weights[top] = torch.tensor([0.75, 0.25])',
    '    return weights',
  ].join('\n')), [0.75, 0.25, 0]);
});

test('names in real code are matched to what they measure', () => {
  const expected = {
    accuracy: 'quality', response_times: 'latency', process_time: 'latency', num_rows: 'volume', token_count: 'volume',
    duplicate_count: 'copies', response_rate: 'uptime', epochs_alive: 'age', prev_scores: 'previous', miner_uids: 'uids', foo: null,
  };
  Object.entries(expected).forEach(([name, signal]) => assert.equal(signalFor(name), signal, name));
});

test('a name nobody can guess is reported, and works once it is explained', () => {
  const source = 'def score(foo, quality):\n    return foo * quality';
  assert.deepEqual(compileRule(source).unknown.map(({ name }) => name), ['foo']);
  close(run(source, { signals: { foo: 'uptime' } }), [0.9, 0.8, 0.3]);
});

test('the function that calls the others is the one tested', () => {
  const rule = compileRule('def reward(q, t):\n    return q / t\n\ndef get_rewards(quality, latency):\n    return [reward(q, t) for q, t in zip(quality, latency)]');
  assert.equal(rule.name, 'get_rewards');
  close(rule.run(measurements).scores, [0.45, 0.8 / 3, 1.5]);
});

test('each line keeps what it computed for each miner', () => {
  const trace = new Map();
  compileRule('def score(quality, latency):\n    speed = 1 / latency\n    out = []\n    for q, s in zip(quality, speed):\n        bonus = q * s\n        out.append(bonus)\n    return out')
    .run(measurements, trace);
  close(trace.get(2), [0.5, 1 / 3, 5]);
  close(trace.get(5), [0.45, 0.8 / 3, 1.5]);
  close(trace.get(7), [0.45, 0.8 / 3, 1.5]);
});

test('one run leaves nothing behind for the next', () => {
  const rule = compileRule('def score(quality):\n    quality *= 2\n    return quality');
  close(rule.run(measurements).scores, [1.8, 1.6, 0.6]);
  close(rule.run(measurements).scores, [1.8, 1.6, 0.6]);
  assert.deepEqual(measurements.quality, [0.9, 0.8, 0.3]);
});

test('errors point at the line and say what to do', () => {
  breaks('def score(quality):\n    return quality +', 2, /ends too early/);
  breaks('def score(quality):\n    x = 1\n    return quality / missing', 3, /isn't defined/);
  breaks('import requests\ndef score(quality):\n    return quality', 1, /Only numpy, torch, math/);
  breaks('class Reward:\n    pass', 1, /only the function/);
  breaks('def score(quality):\n    return quality.sum()', 1, /one number|one score per miner/);
  breaks('def score(quality):\n    print(quality)', 1, /returns nothing/);
  breaks('def score(quality):\n    return np.random.rand(3)', 2, /same input has to give the same score/);
  breaks('def score(quality):\n    if quality > 0.5 and nothing:\n        return 1\n    return 0', 2, /one per miner/);
});

test('code that never ends, recursion and huge arrays are stopped', () => {
  breaks('def score(quality):\n    while True:\n        pass', 2, /never seems to end/);
  breaks('def score(quality):\n    return score(quality)', 2, /keeps calling itself/);
  breaks('def score(quality):\n    x = [0] * 10 ** 9\n    return quality', 2, /too long/);
  breaks('def score(quality):\n    x = np.zeros(10 ** 9)\n    return quality', 2, /up to/);
  for (const start of ['"a"', '[1]', '(1, 2)']) {
    breaks(`def score(quality):\n    x = ${start}\n    while True:\n        x = x + x\n    return quality`, 4, /too long/);
    breaks(`def score(quality):\n    x = ${start}\n    while True:\n        x += x\n    return quality`, 4, /too long/);
  }
  breaks('def score(quality):\n    x = [1]\n    while True:\n        x.extend(x)\n    return quality', 4, /too long/);
});

test('pasted code has no way out to the page', () => {
  for (const attempt of ['quality.__class__', 'quality.constructor', '"".constructor', 'np.constructor', 'np.__proto__', 'constructor',
    'globalThis', 'window', '__import__("os")', 'eval("1")', 'open("/etc/passwd")', '{}.__proto__', '[].constructor', 'len.constructor', 'toString']) {
    breaks(`def score(quality):\n    x = ${attempt}\n    return quality`, 2, /./);
  }
  for (const name of ['constructor', '__proto__', 'os', 'sys', 'subprocess', 'hasOwnProperty']) {
    breaks(`import ${name}\ndef score(quality):\n    return quality`, 1, /can't be used here/);
  }
});
