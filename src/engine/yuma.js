const SCALE = 2 ** 32;
const U16 = 65535;

export const DEFAULT_PARAMS = Object.freeze({
  consensus: 'yuma2',
  kappa: 32767,
  bondsPenalty: 65535,
  bondsMovingAverage: 900000,
  liquidAlpha: false,
  alphaLow: 0.7,
  alphaHigh: 0.9,
  alphaSteepness: 1000,
});

export const DEFAULT_SPLIT = Object.freeze({ owner: 0.18, validator: 0.41, miner: 0.41 });

export const fixed = (x) => Math.floor(x * SCALE) / SCALE;
const mul = (a, b) => fixed(a * b);
const div = (a, b) => (b === 0 ? 0 : fixed(a / b));
const sum = (row) => row.reduce((total, value) => total + value, 0);
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

export const toU16 = (x) => clamp(Math.floor(mul(x, U16)), 0, U16);

export function normalize(row) {
  const total = sum(row);
  return total === 0 ? row.slice() : row.map((value) => div(value, total));
}

export function weightsToU16(row) {
  const peak = Math.max(...row);
  if (!(peak > 0)) return row.map(() => 0);
  return row.map((value) => Math.round((Math.max(0, value) / peak) * U16));
}

export function weightedMedian(stake, scores, majority) {
  const voters = [];
  for (let i = 0; i < stake.length; i += 1) if (stake[i] > 0) voters.push([scores[i], stake[i]]);
  if (voters.length === 0) return 0;
  const total = voters.reduce((acc, [, s]) => acc + s, 0);
  const shares = voters.map(([score, s]) => [score, div(s, total)]).sort((a, b) => a[0] - b[0]);
  const minority = shares.reduce((acc, [, s]) => acc + s, 0) - majority;
  let below = 0;
  for (const [score, share] of shares) {
    below += share;
    if (below > minority) return score;
  }
  return shares[shares.length - 1][0];
}

function columnNormalize(matrix, columns) {
  const totals = new Array(columns).fill(0);
  for (const row of matrix) row.forEach((value, j) => { totals[j] += value; });
  return matrix.map((row) => row.map((value, j) => (totals[j] === 0 ? value : div(value, totals[j]))));
}

function columnUpscale(matrix, columns) {
  const peaks = new Array(columns).fill(0);
  for (const row of matrix) row.forEach((value, j) => { if (value > peaks[j]) peaks[j] = value; });
  return matrix.map((row) => row.map((value, j) => (peaks[j] === 0 ? value : div(value, peaks[j]))));
}

function blend(next, previous, alpha) {
  const keep = 1 - alpha;
  return next.map((row, i) => row.map((value, j) => mul(alpha, value) + mul(keep, previous[i][j])));
}

function liquidAlpha(consensus, weight, bond, { alphaLow, alphaHigh, alphaSteepness }) {
  const distance = weight >= bond
    ? clamp(weight - consensus, 0, 1)
    : clamp(bond - weight, 0, 1);
  const exponent = clamp((alphaSteepness / -100) * (distance - 0.5), -20, 20);
  const curve = 1 / (1 + Math.exp(exponent));
  return clamp(fixed(alphaLow + curve * (alphaHigh - alphaLow)), alphaLow, alphaHigh);
}

function blendLiquid(next, previous, consensus, params) {
  return next.map((row, i) => row.map((value, j) => {
    const old = previous[i][j];
    const alpha = liquidAlpha(consensus[j], value, old, params);
    return Math.min(1, mul(1 - alpha, old) + mul(alpha, value));
  }));
}

function emptyBonds(rows, columns) {
  return Array.from({ length: rows }, () => new Array(columns).fill(0));
}

function nullEpoch(stake, weights, columns) {
  const winner = stake.reduce((best, value, i) => (value > stake[best] ? i : best), 0);
  const row = weights[winner];
  const incentive = sum(row) > 0 ? normalize(row) : new Array(columns).fill(1 / columns);
  return {
    consensus: new Array(columns).fill(0),
    clipped: weights.map((r) => r.slice()),
    trust: stake.map(() => 0),
    incentive,
    dividends: normalize(stake),
    bonds: null,
  };
}

export function yumaEpoch({ stake, weights, bonds = null, previousConsensus = null, params = {} }) {
  const p = { ...DEFAULT_PARAMS, ...params };
  const columns = weights.length ? weights[0].length : 0;
  const active = normalize(stake);
  if (p.consensus === 'null') return nullEpoch(active, weights, columns);

  const rows = weights.map(normalize);
  const kappa = div(p.kappa, U16);
  const penalty = div(p.bondsPenalty, U16);
  const alpha = 1 - fixed(p.bondsMovingAverage / 1e6);
  const oldBonds = bonds ?? emptyBonds(rows.length, columns);

  const consensus = Array.from({ length: columns }, (_, j) =>
    weightedMedian(active, rows.map((row) => row[j]), kappa));
  const clipped = rows.map((row) => row.map((value, j) => Math.min(value, consensus[j])));
  const trust = clipped.map(sum);
  const ranks = consensus.map((_, j) =>
    clipped.reduce((total, row, i) => total + mul(row[j], active[i]), 0));
  const incentive = normalize(ranks);
  const bondWeights = penalty === 1
    ? clipped
    : rows.map((row, i) => row.map((value, j) => value + mul(penalty, clipped[i][j] - value)));

  let dividends;
  let nextBonds;
  if (p.consensus === 'yuma3') {
    const previous = oldBonds.map((row) => row.map((value) => div(value, U16)));
    const reference = previousConsensus && p.bondsPenalty === U16 ? previousConsensus : consensus;
    const ema = p.liquidAlpha && reference.some((value) => value !== 0)
      ? blendLiquid(bondWeights, previous, reference, p)
      : blend(bondWeights, previous, alpha);
    const held = columnNormalize(ema, columns);
    const perValidator = held.map((row) => row.reduce((total, value, j) => total + mul(value, incentive[j]), 0));
    dividends = normalize(perValidator.map((value, i) => mul(value, active[i])));
    nextBonds = ema.map((row) => row.map(toU16));
  } else {
    const previous = columnNormalize(oldBonds, columns);
    const instant = columnNormalize(
      bondWeights.map((row, i) => row.map((value) => mul(value, active[i]))), columns);
    const ema = columnNormalize(blend(instant, previous, alpha), columns);
    dividends = normalize(ema.map((row) => row.reduce((total, value, j) => total + mul(value, incentive[j]), 0)));
    nextBonds = columnUpscale(ema, columns).map((row) => row.map(toU16));
  }
  return { consensus, clipped, trust, incentive, dividends, bonds: nextBonds };
}

export function payout({ incentive, dividends, stake, split = DEFAULT_SPLIT }) {
  const minersPaid = sum(incentive) > 0;
  const validatorShares = sum(dividends) > 0 ? dividends : normalize(stake);
  const validatorPool = split.validator + (minersPaid ? 0 : split.miner);
  return {
    miners: incentive.map((value) => value * split.miner),
    validators: validatorShares.map((value) => value * validatorPool),
    owner: split.owner,
    minersPaid,
  };
}
