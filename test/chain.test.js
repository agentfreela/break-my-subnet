import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { twox128, xxhash64 } from '../src/chain/hash.js';
import { compareEpoch, replayEpoch } from '../src/chain/replay.js';
import { ChainError, createClient } from '../src/chain/rpc.js';
import { reader } from '../src/chain/scale.js';
import { keyOf } from '../src/chain/storage.js';
import { describeSubnet, readSubnet, sceneFrom } from '../src/chain/subnet.js';

const epochs = JSON.parse(readFileSync(new URL('./fixtures/live-epochs.json', import.meta.url)));
const KIND = ({ settings, mechanisms }) => (settings.SubnetEpochConsensus === 1 ? 'Null consensus' : settings.Yuma3On ? `Yuma3${settings.LiquidAlphaOn ? ' with liquid alpha' : ''}` : 'Yuma') + (mechanisms.length > 1 ? ' with two mechanisms' : '');

for (const epoch of epochs) {
  test(`${KIND(epoch)}: the epoch subnet ${epoch.netuid} ran at block ${epoch.block} comes out the same here`, () => {
    for (const [name, gap] of Object.entries(compareEpoch(epoch))) assert.ok(gap < 0.001, `${name} is off by ${gap}`);
  });
}

test('the replay really depends on the votes: change one and the numbers part', () => {
  const [epoch] = epochs;
  const [biggest] = epoch.stakeWeight.map((value, uid) => [value, uid]).sort((a, b) => b[0] - a[0]);
  const paid = replayEpoch(epoch).incentive[0].findIndex((value) => value > 0.05);
  const [mechanism] = epoch.mechanisms;
  const weights = mechanism.weights.map(([uid, row]) => (uid === biggest[1] ? [uid, row.map(([to, value]) => [to, to === paid ? 0 : value])] : [uid, row]));
  assert.ok(compareEpoch({ ...epoch, mechanisms: [{ ...mechanism, weights }] }).incentive > 0.01);
});

test('storage names are hashed the way the chain hashes them', () => {
  assert.equal(twox128('System'), '26aa394eea5630e07c48ae0c9558cef7');
  assert.equal(twox128('Account'), 'b99d880ec681799c0cf30e8886371da9');
  assert.equal(xxhash64(new Uint8Array(0)).toString(16), 'ef46db3751d8e999');
  assert.equal(xxhash64(new TextEncoder().encode('Nobody inspects the spammish repetition')).toString(16), 'fbcea83c8a378bf1');
  assert.ok(keyOf('Weights', 1, 258).endsWith('01000201'));
});

test('compact numbers and lists are read in all three sizes', () => {
  assert.equal(reader('0x04').compact(), 1);
  assert.equal(reader('0x1501').compact(), 69);
  assert.equal(reader('0x02000100').compact(), 16384);
  assert.deepEqual(reader('0x0c0100ffff0201').list((r) => r.u16()), [1, 65535, 258]);
  assert.throws(() => reader('0x0801').list((r) => r.u16()), RangeError);
});

const raw = {
  SubnetworkN: 5, Tempo: 360, Kappa: 32767, BondsPenalty: 65535, BondsMovingAverage: 900000, AlphaValues: [45875, 58982], AlphaSigmoidSteepness: 1000,
  CommitRevealWeightsEnabled: false, RevealPeriodEpochs: 1, SubnetEpochConsensus: 0, ActivityCutoffFactorMilli: 13889, LastMechansimStepBlock: 9000,
  StakeWeight: [40000, 10000, 9000, 6000, 535], ValidatorPermit: [true, true, false, true, true], LastUpdate: [8900, 8800, 8900, 3000, 8999],
  Yuma3On: false, LiquidAlphaOn: true,
};

test('only validators with a permit and a recent vote count', () => {
  const { stake, chain } = describeSubnet(7, 9010, raw);
  assert.deepEqual(stake, [40000, 10000, 535].map((value) => Number((value / 50535).toFixed(5))));
  assert.deepEqual([chain.consensus, chain.commitReveal, chain.liquidAlpha], ['yuma2', false, true]);
});

test('the ring on a live subnet starts with its biggest validator when that one has the most votes', () => {
  const { world } = sceneFrom(describeSubnet(7, 9010, raw));
  assert.ok(Math.abs(world.stake.reduce((acc, value) => acc + value, 0) - 1) < 1e-9);
  assert.equal(world.ringStake, world.stake[0]);
  assert.equal(sceneFrom({ stake: [0.3, 0.3, 0.2, 0.2], chain: {} }).world.ringStake, 0.4);
  assert.throws(() => sceneFrom({ stake: [1], chain: {} }), ChainError);
});

const answer = (result) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));

test('when a node fails the next one answers', async () => {
  const asked = [];
  const client = createClient({ endpoints: ['https://one.test', 'https://two.test'], send: async (url) => {
    asked.push(new URL(url).host);
    if (url.includes('one')) return new Response('', { status: 429 });
    return answer('0x01');
  } });
  assert.equal(await client.call('chain_getFinalizedHead'), '0x01');
  assert.equal(await client.call('chain_getFinalizedHead'), '0x01');
  assert.deepEqual(asked, ['one.test', 'two.test', 'two.test']);
});

test('a busy node is asked again after a pause', async () => {
  let turns = 0;
  const client = createClient({ endpoints: ['https://one.test'], retries: 2, pause: 1, send: async () => {
    turns += 1;
    return turns < 3 ? new Response('', { status: 429 }) : answer('0x02');
  } });
  assert.equal(await client.call('chain_getFinalizedHead'), '0x02');
  assert.equal(turns, 3);
});

test('when no node answers the error says so without a stack trace', async () => {
  const refused = createClient({ endpoints: ['https://one.test'], send: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(refused.call('chain_getHeader'), (error) => error instanceof ChainError && /No Bittensor node answered/.test(error.message));
  const angry = createClient({ endpoints: ['https://one.test'], send: async () => new Response(JSON.stringify({ error: { message: 'Method not found' } })) });
  await assert.rejects(angry.call('nope'), /one\.test refused nope: Method not found/);
});

test('a subnet number has to be a whole number above zero', async () => {
  for (const netuid of [0, -1, 1.5, Number.NaN]) await assert.rejects(readSubnet(createClient({ send: async () => answer(null) }), netuid), ChainError);
});
