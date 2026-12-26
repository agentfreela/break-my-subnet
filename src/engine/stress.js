import { RuleError } from '../rule/index.js';

const TIMEOUT = 12;
const MINERS = 6;

const base = () => ({
  quality: [0.9, 0.85, 0.8, 0.75, 0.7, 0.65], latency: [2, 2.4, 1.8, 3, 2.2, 2.6], volume: [1000, 1100, 900, 1200, 950, 1050],
  copies: new Array(MINERS).fill(1), uptime: new Array(MINERS).fill(1), age: [60, 50, 40, 30, 20, 10],
  previous: [0.2, 0.18, 0.17, 0.16, 0.15, 0.14], uids: [0, 1, 2, 3, 4, 5],
});

const all = (value) => new Array(MINERS).fill(value);
const silent = (latency) => {
  const seen = base();
  seen.quality[5] = 0; seen.volume[5] = 0; seen.uptime[5] = 0; seen.latency[5] = latency; seen.previous[5] = 0;
  return seen;
};

export const CASES = Object.freeze([
  { id: 'silent', title: 'One miner never answers', make: () => silent(TIMEOUT), unpaid: 5 },
  { id: 'silent-zero', title: 'One miner never answers and its time is logged as 0', make: () => silent(0), unpaid: 5, needs: 'latency' },
  { id: 'outage', title: 'Nobody answers this round', make: () => ({ ...base(), quality: all(0), volume: all(0), uptime: all(0), latency: all(TIMEOUT) }), empty: true },
  { id: 'first', title: 'The very first round', make: () => ({ ...base(), age: all(0), previous: all(0), firstRound: true }) },
  { id: 'tie', title: 'Every miner does exactly the same', make: () => ({ ...base(), quality: all(0.8), latency: all(2), volume: all(1000), previous: all(0.16), age: all(30) }), even: true },
  { id: 'alone', title: 'There is only one miner', make: () => Object.fromEntries(Object.entries(base()).map(([name, values]) => [name, values.slice(0, 1)])) },
]);

function judge(testCase, scores) {
  if (scores.some((score) => !Number.isFinite(score))) {
    return testCase.empty
      ? { status: 'warn', message: 'The scores turn into NaN. The validator has no weights to send this round.' }
      : { status: 'fail', message: 'Some scores turn into NaN or infinity, and one is enough to spoil every weight.' };
  }
  if (scores.some((score) => score < 0)) return { status: 'fail', message: 'Some scores are below zero, and the network rejects negative weights.' };
  const total = scores.reduce((acc, score) => acc + score, 0);
  if (testCase.empty) return { status: 'pass', message: total === 0 ? 'Nobody is paid.' : 'The scores stay valid.' };
  if (total === 0) return { status: 'warn', message: 'Every score is zero, so nobody is paid.' };
  if (testCase.unpaid !== undefined && scores[testCase.unpaid] / total > 0.005) {
    return { status: 'fail', message: `A miner that sent nothing still gets ${Math.round((100 * scores[testCase.unpaid]) / total)}% of the pay.` };
  }
  if (testCase.even) {
    const spread = Math.max(...scores) - Math.min(...scores);
    if (spread > 1e-9 * total) return { status: 'warn', message: 'Equal work gets different pay. The order of the miners decides who wins.' };
  }
  return { status: 'pass', message: 'Works.' };
}

export function stressTest(rule) {
  return CASES.filter(({ needs }) => !needs || rule.signals.includes(needs)).map((testCase) => {
    const { id, title } = testCase;
    const trace = new Map();
    try {
      const verdict = judge(testCase, rule.run(testCase.make(), trace).scores);
      const invalid = [...trace].filter(([, values]) => values.some((value) => !Number.isFinite(value))).map(([line]) => line);
      return { id, title, line: verdict.status !== 'pass' && invalid.length ? Math.min(...invalid) : null, ...verdict };
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      return { id, title, status: 'fail', line: error.line, message: error.message };
    }
  });
}
