import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yumaEpoch } from '../src/engine/yuma.js';
import { createRandom } from '../src/engine/random.js';

const NODES = 512;
const VALIDATORS = 64;
const SERVERS = NODES - VALIDATORS;
const STAKE_DEVIATION = 0.3;

const share = (ratio, total) => Math.min(total - 1, Math.max(1, Math.floor(ratio * total)));
const total = (row) => row.reduce((acc, value) => acc + value, 0);

function sampleQuadrant(random, size, deviation, weight) {
  const raw = Array.from({ length: size }, () => Math.max(0, random.normal(1, deviation)));
  const scale = weight / total(raw);
  return raw.map((value) => value * scale);
}

function honestEmission({ honestStake, honestUtility, cabalVote, deviation, params, validatorShare }) {
  const random = createRandom(7);
  const honestValidators = share(honestStake, VALIDATORS);
  const honestServers = share(honestStake, SERVERS);
  const stake = [
    ...sampleQuadrant(random, honestValidators, STAKE_DEVIATION, honestStake),
    ...sampleQuadrant(random, VALIDATORS - honestValidators, STAKE_DEVIATION, 1 - honestStake),
  ];
  const weights = stake.map((_, i) => {
    const toHonest = i < honestValidators ? honestUtility : 1 - cabalVote;
    return [
      ...sampleQuadrant(random, honestServers, deviation, toHonest),
      ...sampleQuadrant(random, SERVERS - honestServers, deviation, 1 - toHonest),
    ];
  });
  const { incentive, dividends } = yumaEpoch({ stake, weights, params });
  return validatorShare * total(dividends.slice(0, honestValidators))
    + (1 - validatorShare) * total(incentive.slice(0, honestServers));
}

function requiredUtility({ honestStake = 0.6, deviation = 0.4, params = {}, validatorShare = 0.5 }) {
  const holds = (honestUtility) => {
    for (let vote = 100; vote >= 0; vote -= 4) {
      const kept = honestEmission({ honestStake, honestUtility, cabalVote: vote / 100, deviation, params, validatorShare });
      if (kept < honestStake - 0.0005) return false;
    }
    return true;
  };
  let low = 40;
  let high = 101;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (holds(middle / 100)) high = middle; else low = middle;
  }
  return high;
}

const near = (measured, published, tolerance = 2) =>
  assert.ok(Math.abs(measured - published) <= tolerance, `measured ${measured}%, docs say ${published}%`);

test('60% honest stake survives with 60 / 67 / 73% honest utility as scores get noisier', () => {
  near(requiredUtility({ deviation: 0 }), 60);
  near(requiredUtility({ deviation: 0.2 }), 67);
  near(requiredUtility({ deviation: 0.4 }), 73);
});

test('bonds penalty of 0 / 0.5 / 1 needs 78 / 76 / 73% honest utility', () => {
  near(requiredUtility({ params: { bondsPenalty: 0 } }), 78);
  near(requiredUtility({ params: { bondsPenalty: 32767 } }), 76);
  near(requiredUtility({ params: { bondsPenalty: 65535 } }), 73);
});

test('validator share of 0 / 0.25 / 0.5 needs 82 / 78 / 73% honest utility', () => {
  near(requiredUtility({ validatorShare: 0 }), 82);
  near(requiredUtility({ validatorShare: 0.25 }), 78);
  near(requiredUtility({ validatorShare: 0.5 }), 73);
});

test('70% honest stake needs a little over 75% honest utility', () => {
  near(requiredUtility({ honestStake: 0.7 }), 76, 3);
});

test('kappa of 0.6 leaves 55% honest stake with no protection', () => {
  const kept = honestEmission({
    honestStake: 0.55, honestUtility: 1, cabalVote: 1, deviation: 0.4, validatorShare: 0.5,
    params: { kappa: Math.round(0.6 * 65535) },
  });
  assert.ok(kept < 0.55, `honest side kept ${kept}`);
});
