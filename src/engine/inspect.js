import { compileRule } from '../rule/index.js';
import { ATTACKS, attackRule } from './attacks.js';
import { blame } from './blame.js';
import { explain, verdictOf, whoGets } from './report.js';
import { DEFAULT_CHAIN } from './simulate.js';
import { stressTest } from './stress.js';
import { createWorld } from './world.js';

export function examine({ rule, world, chain, result }) {
  const blamed = result.leaks ? blame({ rule, world, chain, result }) : { shares: new Map(), signal: null, line: null, removed: 0 };
  const explained = explain({ rule, world, chain, result, blamed });
  return { ...result, label: result.plan.label, blamed: explained.line ? blamed : { ...blamed, shares: new Map() }, explained, emission: whoGets(result) };
}

export function inspect(source, { signals = {}, entry = null, world = {}, chain = {}, attacks = Object.keys(ATTACKS), onProgress = () => {} } = {}) {
  const rule = compileRule(source, { signals, entry });
  const scene = createWorld(world);
  const settings = { ...DEFAULT_CHAIN, ...chain };
  const findings = attacks.map((attack, i) => {
    onProgress({ stage: 'attack', attack: attack.id ?? attack, done: i, total: attacks.length });
    return examine({ rule, world: scene, chain: settings, result: attackRule(rule, scene, attack, settings) });
  });
  return { rule, world: scene, chain: settings, findings, cases: stressTest(rule), verdict: verdictOf(findings) };
}
