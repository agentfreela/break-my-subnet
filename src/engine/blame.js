import { walk } from '../rule/index.js';
import { usable } from './simulate.js';

const sum = (row) => row.reduce((total, value) => total + value, 0);
const SAMPLED_ROUNDS = 6;

function sample(rule, world, plan, strategy, chain) {
  const scenes = [];
  const step = Math.max(1, Math.floor(world.rounds / SAMPLED_ROUNDS));
  const { roster } = plan.play(rule, world, strategy, chain, ({ round, seenBy }) => {
    if (round % step === step - 1) scenes.push(...seenBy.filter(Boolean));
  });
  return { roster, scenes };
}

function lineShares(rule, scenes, cheats) {
  const totals = new Map();
  for (const seen of scenes) {
    const trace = new Map();
    rule.run(seen, trace);
    trace.forEach((values, line) => {
      const clean = usable(values);
      const all = sum(clean);
      if (all <= 0) return;
      const row = totals.get(line) ?? { share: 0, count: 0 };
      row.share += sum(clean.filter((_, i) => cheats[i])) / all;
      row.count += 1;
      totals.set(line, row);
    });
  }
  return new Map([...totals].map(([line, { share, count }]) => [line, share / count]).sort((a, b) => a[0] - b[0]));
}

function shareWithout(rule, scenes, cheats, signal) {
  let total = 0;
  for (const seen of scenes) {
    const values = seen[signal];
    const honest = values.filter((_, i) => !cheats[i]);
    const typical = sum(honest) / honest.length;
    const scores = usable(rule.run({ ...seen, [signal]: values.map((value, i) => (cheats[i] ? typical : value)) }).scores);
    total += sum(scores) > 0 ? sum(scores.filter((_, i) => cheats[i])) / sum(scores) : 0;
  }
  return total / scenes.length;
}

function readsSignal(rule, signal) {
  const names = new Set(rule.params.filter((param) => param.signal === signal).map(({ name }) => name));
  const fields = new Set(rule.attributes.filter((attribute) => attribute.signal === signal).map(({ name }) => name));
  const lines = [];
  const body = rule.definition ? rule.definition.body : rule.module.body;
  walk(body, (node) => {
    if (node.kind === 'Name' && names.has(node.name)) lines.push(node.line);
    if (node.kind === 'Attribute' && node.object.kind === 'Name' && node.object.name === 'self' && fields.has(node.name)) lines.push(node.line);
  });
  return lines.length ? Math.min(...lines) : null;
}

function resultLine(rule) {
  let line = null;
  walk(rule.definition ? rule.definition.body : rule.module.body, (node) => {
    if (node.kind === 'Return' && node.value) line = node.line;
  });
  return line ?? rule.module.body[rule.module.body.length - 1].line;
}

function biggestJump(shares, start) {
  let previous = start;
  let jump = { line: null, size: 0 };
  shares.forEach((share, line) => {
    if (share - previous > jump.size) jump = { line, size: share - previous };
    previous = share;
  });
  return jump;
}

export function blame({ rule, world, chain, result }) {
  const { attack, plan, best } = result;
  if (attack === 'copy') return { shares: new Map(), signal: 'previous', line: readsSignal(rule, 'previous'), removed: 0 };
  const { roster, scenes } = sample(rule, world, plan, best.strategy, chain);
  const cheats = roster.map(({ team }) => team === 'cheat');
  const handed = lineShares(rule, scenes, cheats);
  const shares = new Map(handed).set(resultLine(rule), best.share);
  if (attack === 'fake') {
    const crowd = sum(cheats.map(Number)) / cheats.length;
    const jump = biggestJump(handed, crowd);
    return jump.size > 0.12
      ? { shares, signal: 'places', line: jump.line, removed: jump.size }
      : { shares, signal: 'copies', line: resultLine(rule), removed: 0 };
  }
  const before = sum(scenes.map((seen) => {
    const scores = usable(rule.run(seen).scores);
    return sum(scores) > 0 ? sum(scores.filter((_, i) => cheats[i])) / sum(scores) : 0;
  })) / scenes.length;
  const culprits = rule.signals.filter((signal) => signal !== 'uids')
    .map((signal) => ({ signal, removed: before - shareWithout(rule, scenes, cheats, signal) }))
    .sort((a, b) => b.removed - a.removed);
  const [worst] = culprits;
  if (!worst || worst.removed < 0.01) {
    return { shares, signal: rule.signals.includes('quality') ? 'quality' : null, line: readsSignal(rule, 'quality') ?? resultLine(rule), removed: 0 };
  }
  return { shares, signal: worst.signal, line: readsSignal(rule, worst.signal) ?? resultLine(rule), removed: worst.removed };
}
