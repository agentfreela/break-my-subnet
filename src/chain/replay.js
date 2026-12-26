import { yumaEpoch } from '../engine/yuma.js';
import { ChainError } from './rpc.js';
import { readFlags, readItems } from './storage.js';

const SETTINGS = ['SubnetworkN', 'Tempo', 'Kappa', 'BondsPenalty', 'BondsMovingAverage', 'AlphaValues', 'AlphaSigmoidSteepness',
  'CommitRevealWeightsEnabled', 'SubnetEpochConsensus', 'ActivityCutoffFactorMilli'];

export function paramsFrom({ SubnetEpochConsensus, Yuma3On, LiquidAlphaOn, Kappa, BondsPenalty, BondsMovingAverage, AlphaValues, AlphaSigmoidSteepness }) {
  return {
    consensus: SubnetEpochConsensus === 1 ? 'null' : Yuma3On ? 'yuma3' : 'yuma2',
    kappa: Kappa, bondsPenalty: BondsPenalty, bondsMovingAverage: BondsMovingAverage, liquidAlpha: LiquidAlphaOn,
    alphaLow: AlphaValues[0] / 65535, alphaHigh: AlphaValues[1] / 65535, alphaSteepness: AlphaSigmoidSteepness,
  };
}

const MECHANISM_STEP = 4096;

const sparse = (rows) => rows.map((pairs, uid) => [uid, pairs]).filter(([, pairs]) => pairs?.length);

export async function readEpoch(client, netuid, { flags = null } = {}) {
  const head = await client.call('chain_getFinalizedHead');
  const { LastMechansimStepBlock: block, SubnetworkN: size } = await readItems(client, netuid, head, ['LastMechansimStepBlock', 'SubnetworkN']);
  if (!block) throw new ChainError(`Subnet ${netuid} has not run an epoch yet.`);
  const after = await client.call('chain_getBlockHash', [block]);
  const before = await client.call('chain_getBlockHash', [block - 1]);
  const { Yuma3On, LiquidAlphaOn } = flags ?? await readFlags(client, before);
  const {
    ValidatorPermit, LastMechansimStepBlock, LastYumaStepBlock, SubnetOwnerHotkey, MechanismCountCurrent, MechanismEmissionSplit, BlockAtRegistration, Keys, ...settings
  } = await readItems(client, netuid, before,
    [...SETTINGS, 'ValidatorPermit', 'LastMechansimStepBlock', 'LastYumaStepBlock', 'SubnetOwnerHotkey', 'MechanismCountCurrent', 'MechanismEmissionSplit'],
    { rows: ['BlockAtRegistration', 'Keys'], size });
  const { StakeWeight, ...results } = await readItems(client, netuid, after, ['StakeWeight', 'Dividends', 'Consensus', 'ValidatorTrust']);
  const mechanisms = [];
  for (let i = 0; i < MechanismCountCurrent; i += 1) {
    const index = netuid + i * MECHANISM_STEP;
    const { LastUpdate, Bonds } = await readItems(client, index, before, ['LastUpdate'], { rows: ['Bonds'], size });
    const { Incentive, Weights } = await readItems(client, index, after, ['Incentive'], { rows: ['Weights'], size });
    mechanisms.push({
      share: MechanismCountCurrent === 1 ? 1 : MechanismEmissionSplit ? MechanismEmissionSplit[i] / 65535 : 1 / MechanismCountCurrent,
      lastUpdate: LastUpdate, bonds: sparse(Bonds), weights: sparse(Weights), incentive: Incentive,
    });
  }
  return {
    netuid, block, settings: { ...settings, Yuma3On: Yuma3On.has(netuid), LiquidAlphaOn: LiquidAlphaOn.has(netuid) },
    stakeWeight: StakeWeight, permit: ValidatorPermit, previousEpoch: LastYumaStepBlock ?? LastMechansimStepBlock,
    owner: Keys.indexOf(SubnetOwnerHotkey), joined: BlockAtRegistration.map((value) => value ?? 0), mechanisms,
    published: { dividends: results.Dividends, consensus: results.Consensus, trust: results.ValidatorTrust },
  };
}

function dense(rows, size, keep) {
  const matrix = Array.from({ length: size }, () => new Array(size).fill(0));
  rows.forEach(([from, pairs]) => pairs.forEach(([to, value]) => { if (from < size && to < size && keep(from, to)) matrix[from][to] = value; }));
  return matrix;
}

function replayMechanism({ block, settings, stakeWeight, permit, previousEpoch, owner, joined }, { lastUpdate, bonds, weights }) {
  const size = settings.SubnetworkN;
  const params = paramsFrom(settings);
  const cutoff = Math.floor((settings.ActivityCutoffFactorMilli * settings.Tempo) / 1000);
  const votes = (uid) => params.consensus === 'null' || permit[uid] || uid === owner;
  const active = (uid) => params.consensus === 'null' || lastUpdate[uid] + cutoff >= block;
  return yumaEpoch({
    stake: stakeWeight.map((value, uid) => (votes(uid) && active(uid) ? value : 0)),
    weights: dense(weights, size, (from, to) => votes(from) && (from !== to || from === owner) && lastUpdate[from] > joined[to]),
    bonds: dense(bonds, size, (_, to) => previousEpoch + 1 > joined[to]),
    params,
  });
}

export function replayEpoch(epoch) {
  const runs = epoch.mechanisms.map((mechanism) => ({ share: mechanism.share, ...replayMechanism(epoch, mechanism) }));
  const total = (name) => runs[0][name].map((_, uid) => runs.reduce((acc, run) => acc + run.share * run[name][uid], 0));
  return { incentive: runs.map(({ incentive }) => incentive), dividends: total('dividends'), consensus: total('consensus'), trust: total('trust') };
}

export function compareEpoch(epoch) {
  const mine = replayEpoch(epoch);
  const gap = (published, values, counts = () => true) => Math.max(...published.map((value, uid) => (counts(uid) ? Math.abs(value / 65535 - values[uid]) : 0)));
  return {
    incentive: Math.max(...epoch.mechanisms.map(({ incentive }, i) => gap(incentive, mine.incentive[i]))),
    dividends: gap(epoch.published.dividends, mine.dividends),
    consensus: gap(epoch.published.consensus, mine.consensus),
    trust: gap(epoch.published.trust, mine.trust, (uid) => epoch.permit[uid]),
  };
}
