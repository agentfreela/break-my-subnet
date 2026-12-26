import { DEFAULT_CHAIN } from '../engine/simulate.js';
import { paramsFrom } from './replay.js';
import { ChainError } from './rpc.js';
import { readFlags, readItems } from './storage.js';

const ITEMS = ['SubnetworkN', 'Tempo', 'Kappa', 'BondsPenalty', 'BondsMovingAverage', 'AlphaValues', 'AlphaSigmoidSteepness', 'CommitRevealWeightsEnabled',
  'RevealPeriodEpochs', 'SubnetEpochConsensus', 'ActivityCutoffFactorMilli', 'StakeWeight', 'ValidatorPermit', 'LastUpdate', 'LastMechansimStepBlock'];
const MOST_VALIDATORS = 12;

export const SUBNET_ITEMS = ITEMS;

const sum = (row) => row.reduce((total, value) => total + value, 0);

export function describeSubnet(netuid, block, raw) {
  if (!raw.SubnetworkN) throw new ChainError(`There is no subnet ${netuid}.`);
  const cutoff = Math.floor((raw.ActivityCutoffFactorMilli * raw.Tempo) / 1000);
  const voting = (raw.StakeWeight ?? []).filter((value, uid) =>
    value > 0 && raw.ValidatorPermit[uid] && raw.LastUpdate[uid] + cutoff >= (raw.LastMechansimStepBlock || block));
  const total = sum(voting);
  return {
    netuid, block, miners: raw.SubnetworkN, tempo: raw.Tempo,
    stake: voting.map((value) => Number((value / total).toFixed(5))).sort((a, b) => b - a),
    chain: { ...paramsFrom(raw), commitReveal: raw.CommitRevealWeightsEnabled, revealPeriod: raw.RevealPeriodEpochs },
  };
}

export async function readSubnet(client, netuid) {
  if (!Number.isInteger(netuid) || netuid < 1 || netuid > 65535) throw new ChainError('A subnet number is a whole number, starting at 1.');
  const head = await client.call('chain_getFinalizedHead');
  const [{ number }, raw, flags] = await Promise.all([
    client.call('chain_getHeader', [head]), readItems(client, netuid, head, ITEMS), readFlags(client, head),
  ]);
  return describeSubnet(netuid, parseInt(number, 16), { ...raw, Yuma3On: flags.Yuma3On.has(netuid), LiquidAlphaOn: flags.LiquidAlphaOn.has(netuid) });
}

export function sceneFrom({ stake, chain }) {
  if (stake.length < 2) throw new ChainError('This subnet has fewer than two active validators, so there is nobody to disagree with.');
  const top = stake.slice(0, MOST_VALIDATORS);
  const all = sum(top);
  const shares = top.map((value) => value / all);
  return { world: { stake: shares, ringStake: Math.max(0.4, shares[0]) }, chain: { ...DEFAULT_CHAIN, ...chain } };
}
