import { twox, twox128 } from './hash.js';
import { ChainError } from './rpc.js';
import { fromHex, reader, u16Hex } from './scale.js';

const PALLET = twox128('SubtensorModule');
const prefixes = new Map();

export function prefixOf(item) {
  if (!prefixes.has(item)) prefixes.set(item, `0x${PALLET}${twox128(item)}`);
  return prefixes.get(item);
}

const HASHED = new Set(['RevealPeriodEpochs', 'MechanismCountCurrent', 'MechanismEmissionSplit']);

export function keyOf(item, ...numbers) {
  const plain = numbers.map(u16Hex).join('');
  return prefixOf(item) + (HASHED.has(item) ? twox(fromHex(plain), 64) : '') + plain;
}

export const TYPES = Object.freeze({
  SubnetworkN: (r) => r.u16(), Tempo: (r) => r.u16(), Kappa: (r) => r.u16(), BondsPenalty: (r) => r.u16(),
  BondsMovingAverage: (r) => r.u64(), AlphaValues: (r) => r.pair(), AlphaSigmoidSteepness: (r) => r.i16(),
  CommitRevealWeightsEnabled: (r) => r.bool(), RevealPeriodEpochs: (r) => r.u64(), SubnetEpochConsensus: (r) => r.u8(),
  ActivityCutoffFactorMilli: (r) => r.u32(), LastMechansimStepBlock: (r) => r.u64(), LastYumaStepBlock: (r) => r.u64(),
  Yuma3On: (r) => r.bool(), LiquidAlphaOn: (r) => r.bool(), NetworksAdded: (r) => r.bool(),
  StakeWeight: (r) => r.list((x) => x.u16()), Incentive: (r) => r.list((x) => x.u16()), Dividends: (r) => r.list((x) => x.u16()),
  Consensus: (r) => r.list((x) => x.u16()), ValidatorTrust: (r) => r.list((x) => x.u16()),
  ValidatorPermit: (r) => r.list((x) => x.bool()), LastUpdate: (r) => r.list((x) => x.u64()),
  Weights: (r) => r.list((x) => x.pair()), Bonds: (r) => r.list((x) => x.pair()), BlockAtRegistration: (r) => r.u64(),
  SubnetOwnerHotkey: (r) => r.account(), Keys: (r) => r.account(),
  MechanismCountCurrent: (r) => r.u8(), MechanismEmissionSplit: (r) => r.list((x) => x.u16()),
});

export const DEFAULTS = Object.freeze({
  Tempo: 360, Kappa: 32767, BondsPenalty: 65535, BondsMovingAverage: 900000, AlphaValues: [45875, 58982], AlphaSigmoidSteepness: 1000,
  CommitRevealWeightsEnabled: true, RevealPeriodEpochs: 1, SubnetEpochConsensus: 0, Yuma3On: false, LiquidAlphaOn: false, ActivityCutoffFactorMilli: 13889, MechanismCountCurrent: 1,
});

const PAGE = 400;

async function pages(items, load) {
  const loaded = [];
  for (let start = 0; start < items.length; start += PAGE) loaded.push(await load(items.slice(start, start + PAGE)));
  return loaded;
}

export async function queryKeys(client, keys, at) {
  const loaded = await pages(keys, (part) => client.call('state_queryStorageAt', [part, at]));
  return new Map(loaded.flatMap(([{ changes }]) => changes));
}

export function decode(item, raw) {
  if (raw === null || raw === undefined) return DEFAULTS[item] ?? null;
  try {
    return TYPES[item](reader(raw));
  } catch (error) {
    throw new ChainError(`The network changed the shape of ${item}: ${error.message}`);
  }
}

export async function listKeys(client, prefix, at) {
  const keys = [];
  for (;;) {
    const page = await client.call('state_getKeysPaged', [prefix, 500, keys.at(-1) ?? null, at]);
    keys.push(...page);
    if (page.length < 500) return keys;
  }
}

const lastNumber = (key) => reader(key.slice(-4)).u16();

export async function readFlags(client, at, items = ['Yuma3On', 'LiquidAlphaOn']) {
  const flags = {};
  for (const item of items) {
    const raw = await queryKeys(client, await listKeys(client, prefixOf(item), at), at);
    flags[item] = new Set([...raw].filter(([, value]) => decode(item, value)).map(([key]) => lastNumber(key)));
  }
  return flags;
}

export async function readNetuids(client, at) {
  return (await listKeys(client, prefixOf('NetworksAdded'), at)).map(lastNumber).sort((a, b) => a - b);
}

export async function readItems(client, netuid, at, items, { rows = [], size = 0 } = {}) {
  const uids = Array.from({ length: size }, (_, uid) => uid);
  const raw = await queryKeys(client, [...items.map((item) => keyOf(item, netuid)), ...rows.flatMap((item) => uids.map((uid) => keyOf(item, netuid, uid)))], at);
  return Object.fromEntries([
    ...items.map((item) => [item, decode(item, raw.get(keyOf(item, netuid)))]),
    ...rows.map((item) => [item, uids.map((uid) => decode(item, raw.get(keyOf(item, netuid, uid))))]),
  ]);
}
