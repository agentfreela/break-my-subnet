import { minerAttack } from '../../src/engine/index.js';

const MODELS = {
  promised: { skill: 0.82, latency: 2.6, cost: 1 },
  half: { skill: 0.7, latency: 1.5, cost: 0.5 },
  tenth: { skill: 0.5, latency: 0.6, cost: 0.1 },
};

export default minerAttack({
  id: 'smaller-model',
  label: 'Smaller model than promised',
  honest: [{ model: 'promised' }],
  strategies: () => [{ model: 'half' }, { model: 'tenth' }],
  cheats: (world, { model }) => Array.from({ length: world.lazyMiners }, () => ({ skill: MODELS[model].skill, latency: MODELS[model].latency })),
  effort: (world, { model }) => ({ machines: world.lazyMiners, useful: world.lazyMiners * MODELS[model].cost }),
});
