import assert from 'node:assert/strict';
import test from 'node:test';
import { createRunner } from '../src/app/runner.js';
import { clean, pack, unpack } from '../src/app/share.js';

const RULE = 'def score(quality):\n    return quality  # "aspas" e acentuação';

function fakeWorkers() {
  const opened = [];
  const open = () => {
    const worker = { sent: [], closed: false, postMessage: (message) => worker.sent.push(message), terminate: () => { worker.closed = true; } };
    opened.push(worker);
    return worker;
  };
  const answer = (worker, kind, body = null, message = worker.sent.at(-1)) => worker.onmessage({ data: { id: message.id, job: message.job, kind, body } });
  return { opened, open, answer };
}

test('a shared link brings back the code and every setting', async () => {
  const state = {
    source: RULE, signals: { quality: 'quality' }, entry: 'score', world: { accounts: 32, ringStake: 0.55, stake: [0.6, 0.4] },
    chain: { consensus: 'yuma3', liquidAlpha: true, commitReveal: false, revealPeriod: 8 }, off: ['copy'], attack: 'fake', netuid: 12,
  };
  const text = await pack(state);
  assert.match(text, /^[\w-]+$/);
  assert.deepEqual(await unpack(text), state);
});

test('a link with values out of range or unknown names loses only those', () => {
  const state = clean({
    source: RULE, signals: { quality: 'constructor', speed: 'latency' }, entry: 7, world: { accounts: 1e9, drift: '0.1', miners: 20, stake: [1, 'x'], seed: NaN },
    chain: { consensus: 'other', revealPeriod: 0, liquidAlpha: 1, commitReveal: true, toString: 1 }, off: 'copy', attack: null, netuid: -3,
  });
  assert.deepEqual(state, { source: RULE, signals: { speed: 'latency' }, entry: null, world: { miners: 20 }, chain: { commitReveal: true }, off: [], attack: null, netuid: null });
  assert.equal(clean({ source: 5 }), null);
});

test('a broken, foreign or oversized link is ignored', async () => {
  assert.equal(await unpack('not a link'), null);
  assert.equal(await unpack(btoa('{"source":"x"}')), null);
  assert.equal(await unpack('A'.repeat(60001)), null);
  assert.equal(await unpack(await pack({ source: 'x'.repeat(3e6) })), null);
  assert.equal(await unpack(await pack([])), null);
});

test('jobs run one at a time and only the newest of each kind waits', () => {
  const { opened, open, answer } = fakeWorkers();
  const heard = [];
  const { run } = createRunner(({ kind, body }) => heard.push(body ?? kind), { open });
  run('inspect', { source: 'a' });
  run('choose', { ids: ['one'] });
  run('choose', { ids: ['two'] });
  const [worker] = opened;
  assert.equal(worker.sent.length, 1);
  answer(worker, 'verdict', 'first');
  answer(worker, 'done');
  assert.deepEqual(worker.sent.map(({ job, ids }) => [job, ids]), [['inspect', undefined], ['choose', ['two']]]);
  answer(worker, 'done');
  assert.deepEqual(heard, ['first', 'idle']);
});

test('an edit stops a search at once and silences an answer already on its way', () => {
  const { opened, open, answer } = fakeWorkers();
  const heard = [];
  const { run, cancel } = createRunner(({ kind }) => heard.push(kind), { open });
  run('fix');
  cancel();
  assert.ok(opened[0].closed);
  run('inspect', { source: 'b' });
  cancel();
  assert.equal(opened[1].closed, false);
  answer(opened[1], 'verdict');
  run('inspect', { source: 'c' });
  answer(opened[1], 'done');
  answer(opened[1], 'verdict');
  assert.deepEqual(heard, ['verdict']);
  assert.equal(opened[1].sent.at(-1).source, 'c');
});

test('a job that hangs or crashes is stopped and the next one gets a new worker', async () => {
  const { opened, open, answer } = fakeWorkers();
  const heard = [];
  const { run } = createRunner(({ job, kind }) => heard.push([job, kind]), { open, limit: 20 });
  run('inspect', { source: 'slow' });
  await new Promise((done) => { setTimeout(done, 60); });
  run('inspect', { source: 'bad' });
  opened[1].onerror({});
  run('inspect', { source: 'good' });
  answer(opened[2], 'done');
  assert.deepEqual(heard, [['inspect', 'slow'], [undefined, 'idle'], ['inspect', 'crash'], [undefined, 'idle'], [undefined, 'idle']]);
  assert.ok(opened[0].closed && opened[1].closed);
});
