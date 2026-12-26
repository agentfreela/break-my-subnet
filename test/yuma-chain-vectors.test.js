import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixed, toU16, weightedMedian, yumaEpoch } from '../src/engine/yuma.js';

const U16 = 65535;
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not ${expected}`);

test('weighted median matches the chain test table', () => {
  const cases = [
    [[0.51], [1], 0.51, 1],
    [[0.49, 0.51], [0.5, 1], 0.51, 1],
    [[0.51, 0.49], [0.5, 1], 0.51, 0.5],
    [[0.49, 0, 0.51], [0.5, 0.7, 1], 0.51, 1],
    [[0.49, 0.01, 0.5], [0.5, 0.7, 1], 0.51, 0.7],
  ];
  for (const [stake, scores, majority, expected] of cases) {
    assert.equal(weightedMedian(stake, scores, fixed(majority)), expected);
  }
  const column = (stake, rows, majority) =>
    rows[0].map((_, j) => weightedMedian(stake, rows.map((row) => row[j]), fixed(majority)));
  const first = [[0, 0.1, 0], [0, 0.2, 0.4], [0, 0.3, 0.1], [0, 0.4, 0.5]];
  assert.deepEqual(column([0, 0.75, 0.25, 0], first, 0.24), [0, 0.3, 0.4]);
  assert.deepEqual(column([0, 0.75, 0.25, 0], first, 0.26), [0, 0.2, 0.4]);
  assert.deepEqual(column([0, 0.75, 0.25, 0], first, 0.76), [0, 0.2, 0.1]);
  const second = [[0, 0.1, 0], [0, 0.2, 0.4], [0, 0.3, 0.1], [0, 0, 0.5]];
  assert.deepEqual(column([0, 0.3, 0.2, 0.5], second, 0.51), [0, 0, 0.4]);
});

test('bonds follow the chain test_bonds sequence', () => {
  const full = [16383, 32767, 49149, 65535];
  const none = [0, 0, 0, 0];
  const last = [0, 0, 0, U16];
  const steps = [
    [[full, full, full, full], 0, [16383, 32767, 49151, 65535]],
    [[none, full, full, full], 0, [14582, 32767, 49151, 65535]],
    [[none, none, full, full], 0, [12603, 28321, 49151, 65535]],
    [[none, none, none, full], 3, [12602, 28320, 49150, 65535]],
    [[none, none, last, full], 3, [10951, 24609, 49150, 65535]],
    [[none, none, last, full], 3, [9559, 21482, 49150, 65535]],
    [[none, none, last, full], 3, [8376, 18824, 49150, 65535]],
  ];
  let bonds = null;
  steps.forEach(([weights, miner, expected], step) => {
    const epoch = yumaEpoch({ stake: [1, 2, 3, 4], weights, bonds });
    bonds = epoch.bonds;
    const got = bonds.map((row) => row[miner]);
    got.forEach((value, i) => near(value, expected[i], 1, `step ${step + 1}, validator ${i}`));
  });
});

test('dividends follow the chain test_active_stake sequence', () => {
  const weights = [[1, 1], [1, 1]];
  const first = yumaEpoch({ stake: [0.25, 0.25, 0.25, 0.25], weights: [...weights, [0, 0], [0, 0]] });
  assert.deepEqual(first.dividends.slice(0, 2).map(toU16), [32767, 32767]);
  const second = yumaEpoch({ stake: [1, 0, 0, 0], weights: [...weights, [0, 0], [0, 0]], bonds: first.bonds });
  assert.deepEqual(second.dividends.slice(0, 2).map(toU16), [36044, 29490]);
  assert.deepEqual(second.bonds.slice(0, 2).map((row) => row[0]), [65535, 53619]);
  const third = yumaEpoch({ stake: [0.5, 0.5, 0, 0], weights: [...weights, [0, 0], [0, 0]], bonds: second.bonds });
  assert.deepEqual(third.dividends.slice(0, 2).map(toU16), [35716, 29818]);
  assert.deepEqual(third.bonds.slice(0, 2).map((row) => row[0]), [65535, 54712]);
});

const A = [1, 0];
const B = [0, 1];
const yuma3 = { consensus: 'yuma3', bondsPenalty: 0, bondsMovingAverage: 975000, liquidAlpha: true, alphaLow: 0.1, alphaHigh: 0.3 };
const scenarios = {
  'the big validator moves first': {
    stake: [8, 1, 1],
    moves: [[A, A, A], [B, A, A], [B, B, A], [B, B, B], [B, B, B], [B, B, B]],
    bonds: [
      [[0.1013, 0], [0.1013, 0], [0.1013, 0]],
      [[0.0908, 0.1013], [0.3697, 0], [0.3697, 0]],
      [[0.0815, 0.1924], [0.3170, 0.1013], [0.5580, 0]],
      [[0.0731, 0.2742], [0.2765, 0.1924], [0.4306, 0.1013]],
      [[0.0656, 0.3478], [0.2435, 0.2742], [0.3589, 0.1924]],
      [[0.0588, 0.4139], [0.2157, 0.3478], [0.3089, 0.2742]],
    ],
    dividends: [[0.8, 0.1, 0.1], [1, 0, 0], [0.9382, 0.0618, 0], [0.8819, 0.0773, 0.0407], [0.8564, 0.0844, 0.0592], [0.8418, 0.0884, 0.0697]],
  },
  'the big validator moves second': {
    stake: [8, 1, 1],
    moves: [[A, A, A], [A, B, A], [B, B, A], [B, B, B], [B, B, B], [B, B, B]],
    bonds: [
      [[0.1013, 0], [0.1013, 0], [0.1013, 0]],
      [[0.1924, 0], [0.0908, 0.2987], [0.1924, 0]],
      [[0.1715, 0.1013], [0.0815, 0.3697], [0.4336, 0]],
      [[0.1531, 0.1924], [0.0731, 0.4336], [0.3608, 0.1013]],
      [[0.1369, 0.2742], [0.0656, 0.4910], [0.3103, 0.1924]],
      [[0.1225, 0.3478], [0.0588, 0.5426], [0.2712, 0.2742]],
    ],
    dividends: [[0.8, 0.1, 0.1], [0.8446, 0.0498, 0.1056], [0.6868, 0.3132, 0], [0.7421, 0.2090, 0.0489], [0.7625, 0.1706, 0.0669], [0.7730, 0.1508, 0.0762]],
  },
  'the big validator moves last': {
    stake: [8, 1, 1],
    moves: [[A, A, A], [A, B, A], [A, B, B], [B, B, B], [B, B, B], [B, B, B]],
    bonds: [
      [[0.1013, 0], [0.1013, 0], [0.1013, 0]],
      [[0.1924, 0], [0.0908, 0.2987], [0.1924, 0]],
      [[0.2742, 0], [0.0815, 0.5081], [0.1715, 0.2987]],
      [[0.2416, 0.1013], [0.0731, 0.5580], [0.1531, 0.3697]],
      [[0.2141, 0.1924], [0.0656, 0.6028], [0.1369, 0.4336]],
      [[0.1903, 0.2742], [0.0588, 0.6430], [0.1225, 0.4910]],
    ],
    dividends: [[0.8, 0.1, 0.1], [0.8446, 0.0498, 0.1056], [0.8966, 0.0333, 0.0701], [0.4663, 0.3210, 0.2127], [0.5976, 0.2340, 0.1683], [0.6592, 0.1932, 0.1475]],
  },
  'one validator switches for one epoch': {
    stake: [33, 33, 34],
    moves: [[A, A, A], [A, A, A], [A, A, B], [A, A, A], [A, A, A], [A, A, A]],
    bonds: [
      [[0.1013, 0], [0.1013, 0], [0.1013, 0]],
      [[0.1924, 0], [0.1924, 0], [0.1924, 0]],
      [[0.2742, 0], [0.2742, 0], [0.1715, 0.2987]],
      [[0.3478, 0], [0.3478, 0], [0.2554, 0.2618]],
      [[0.4139, 0], [0.4139, 0], [0.3309, 0.2312]],
      [[0.4733, 0], [0.4733, 0], [0.3987, 0.2051]],
    ],
    dividends: [[0.33, 0.33, 0.34], [0.33, 0.33, 0.34], [0.3782, 0.3782, 0.2436], [0.3628, 0.3628, 0.2745], [0.3541, 0.3541, 0.2917], [0.3487, 0.3487, 0.3026]],
  },
  'one validator switches, liquid alpha off': {
    stake: [33, 33, 34],
    params: { liquidAlpha: false },
    moves: [[A, A, A], [A, A, A], [A, A, B], [A, A, A], [A, A, A], [A, A, A]],
    bonds: [
      [[0.025, 0], [0.025, 0], [0.025, 0]],
      [[0.0494, 0], [0.0494, 0], [0.0494, 0]],
      [[0.0731, 0], [0.0731, 0], [0.0481, 0.025]],
      [[0.0963, 0], [0.0963, 0], [0.0719, 0.0244]],
      [[0.1189, 0], [0.1189, 0], [0.0951, 0.0238]],
      [[0.1409, 0], [0.1409, 0], [0.1178, 0.0232]],
    ],
    dividends: [[0.33, 0.33, 0.34], [0.33, 0.33, 0.34], [0.3734, 0.3734, 0.2532], [0.3611, 0.3611, 0.2779], [0.3541, 0.3541, 0.2919], [0.3495, 0.3495, 0.3009]],
  },
};

for (const [name, scenario] of Object.entries(scenarios)) {
  test(`Yuma3 matches the chain when ${name}`, () => {
    const params = { ...yuma3, ...scenario.params };
    let bonds = null;
    let previousConsensus = null;
    scenario.moves.forEach((weights, epoch) => {
      const result = yumaEpoch({ stake: scenario.stake, weights, bonds, previousConsensus, params });
      bonds = result.bonds;
      previousConsensus = result.consensus;
      bonds.forEach((row, i) => row.forEach((value, j) =>
        near(value / U16, scenario.bonds[epoch][i][j], 1e-3, `epoch ${epoch}, bond ${i}-${j}`)));
      result.dividends.forEach((value, i) =>
        near(value, scenario.dividends[epoch][i], 1e-3, `epoch ${epoch}, dividend ${i}`));
    });
  });
}

test('Yuma3 matches the chain with a stable third miner', () => {
  const first = [1, 0, 1];
  const second = [0, 1, 1];
  const moves = [[first, first, first], [first, second, first], [second, second, first], [second, second, second], [second, second, second], [second, second, second]];
  const dividends = [[0.8, 0.1, 0.1], [0.8226, 0.0745, 0.1028], [0.7750, 0.1685, 0.0565], [0.7864, 0.1372, 0.0764], [0.7912, 0.1241, 0.0847], [0.7937, 0.1173, 0.0890]];
  let bonds = null;
  moves.forEach((weights, epoch) => {
    const result = yumaEpoch({ stake: [8, 1, 1], weights, bonds, params: yuma3 });
    bonds = result.bonds;
    result.dividends.forEach((value, i) => near(value, dividends[epoch][i], 1e-3, `epoch ${epoch}, dividend ${i}`));
  });
});
