import { applyPatches, candidates } from '../../src/engine/patches.js';
import { DEFAULT_CHAIN } from '../../src/engine/simulate.js';
import { compileRule } from '../../src/rule/index.js';

export const BASES = Object.freeze({
  arrays: 'def score(quality, latency, volume):\n    return 0.7 * quality + 0.3 * volume / (volume.max() * latency)',
  lists: 'def score(quality, latency, volume):\n    return [0.7 * q + 0.3 * v / (1200 * t) for q, v, t in zip(quality, volume, latency)]',
  numbers: 'def score(quality, latency, volume):\n    if quality < 0.1:\n        return 0\n    return 0.7 * quality + 0.3 * volume / (1200 * latency)',
});

export function patchCases() {
  return Object.entries(BASES).flatMap(([base, source]) => {
    const rule = compileRule(source);
    return candidates(rule).filter(({ edit }) => edit).map((patch) => {
      const patched = applyPatches(rule, DEFAULT_CHAIN, [patch]).rule;
      return { base, patch: patch.id, title: patch.title, source: patched.source, params: patched.params.map(({ name }) => name) };
    });
  });
}
