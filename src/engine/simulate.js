import { DEFAULT_SPLIT, weightsToU16, yumaEpoch } from './yuma.js';
import { observe } from './world.js';

const sum = (row) => row.reduce((total, value) => total + value, 0);

export const DEFAULT_CHAIN = Object.freeze({
  consensus: 'yuma2', bondsPenalty: 65535, bondsMovingAverage: 900000, liquidAlpha: false, commitReveal: true, revealPeriod: 1,
});

export const usable = (scores) => scores.map((score) => (Number.isFinite(score) && score > 0 ? score : 0));

export function simulate({ rule, world, roster, chain = DEFAULT_CHAIN, ring = null, copier = null, onRound = null }) {
  const validators = world.stake.length;
  const miners = roster.length;
  const memories = new Array(validators).fill(null);
  const revealDelay = chain.commitReveal ? chain.revealPeriod : 0;
  const history = [];
  const minerPay = new Array(miners).fill(0);
  const validatorPay = new Array(validators).fill(0);
  let bonds = null;
  let previousConsensus = null;
  let brokenRounds = 0;

  for (let round = -world.warmup; round < world.rounds; round += 1) {
    const measured = round >= 0;
    const weights = [];
    const seenBy = [];
    for (let v = 0; v < validators; v += 1) {
      if (v === copier?.validator) { weights.push(null); seenBy.push(null); continue; }
      const seen = observe(world, roster, v, round + world.warmup, memories[v]);
      const { scores, memory } = rule.run(seen);
      memories[v] = memory.map((value) => (Number.isFinite(value) ? value : 0));
      if (measured && scores.some((score) => !Number.isFinite(score))) brokenRounds += 1;
      weights.push(weightsToU16(usable(scores)));
      seenBy.push(seen);
    }
    if (ring) {
      ring.validators.forEach((v) => {
        const own = weights[v];
        const honest = sum(own) || 1;
        const friends = ring.friends.length;
        weights[v] = weightsToU16(own.map((value, i) =>
          (1 - ring.vote) * (value / honest) + (ring.friends.includes(i) ? ring.vote / friends : 0)));
      });
    }
    if (copier) {
      const visible = history[history.length - revealDelay] ?? weights;
      const others = world.stake.map((_, v) => v).filter((v) => v !== copier.validator);
      const { consensus } = yumaEpoch({ stake: others.map((v) => world.stake[v]), weights: others.map((v) => visible[v]), params: chain });
      weights[copier.validator] = weightsToU16(sum(consensus) > 0 ? consensus : new Array(miners).fill(1));
    }
    history.push(weights);
    const epoch = yumaEpoch({ stake: world.stake, weights, bonds, previousConsensus, params: chain });
    bonds = epoch.bonds;
    previousConsensus = epoch.consensus;
    if (!measured) continue;
    epoch.incentive.forEach((value, i) => { minerPay[i] += value / world.rounds; });
    epoch.dividends.forEach((value, v) => { validatorPay[v] += value / world.rounds; });
    if (onRound) onRound({ round, seenBy, weights, epoch });
  }
  return { minerPay, validatorPay, brokenRounds: brokenRounds / (world.rounds * validators), split: DEFAULT_SPLIT };
}
