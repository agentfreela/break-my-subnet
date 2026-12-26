import { compileRule, walk } from '../rule/index.js';
import { fail } from '../rule/errors.js';
import { DEFAULT_CHAIN } from './simulate.js';

const indentAt = (source, offset) => {
  const start = source.lastIndexOf('\n', offset - 1) + 1;
  return { start, indent: source.slice(start).match(/^[ \t]*/)[0], lead: source.slice(start, offset) };
};

function ownNodes(statements, visit) {
  for (const node of statements) {
    visit(node);
    if (node.kind === 'Def') continue;
    ['body', 'otherwise', 'handler'].forEach((part) => { if (Array.isArray(node[part])) ownNodes(node[part], visit); });
  }
}

export function nameOf(rule, signal) {
  return rule.params.find((param) => param.signal === signal)?.name ?? null;
}

function dialectOf(rule) {
  if (rule.mode === 'one') return 'one';
  if (rule.returnsList) return 'list';
  let numpy = false;
  let torch = false;
  walk(rule.module, (node) => {
    if (node.kind === 'Name' && ['np', 'numpy'].includes(node.name)) numpy = true;
    if (node.kind === 'Name' && ['torch', 'F'].includes(node.name)) torch = true;
  });
  return torch && !numpy ? 'torch' : 'np';
}

function withParameter(rule, signal) {
  const existing = nameOf(rule, signal);
  if (existing) return { source: rule.source, name: existing };
  if (!rule.definition) return { source: rule.source, name: signal };
  const { paramsEnd, params } = rule.definition;
  const before = rule.source.slice(0, paramsEnd).replace(/[\s,]+$/, '');
  return { source: `${before}${params.length ? ', ' : ''}${signal}${rule.source.slice(paramsEnd)}`, name: signal };
}

function withImport(source, dialect, added) {
  if (dialect !== 'np' || !/\bnp\./.test(added) || /^\s*import numpy as np\b/m.test(source)) return source;
  return `import numpy as np\n${/^def /m.test(source) ? '\n\n' : '\n'}${source}`;
}

function atReturn(rule, signal, build) {
  const dialect = dialectOf(rule);
  const prepared = signal ? withParameter(rule, signal) : { source: rule.source, name: null };
  const target = prepared.source === rule.source ? rule : compileRule(prepared.source, rule.options);
  let { source } = target;
  let added = '';
  const lines = (variable) => {
    const text = build(dialect, variable, prepared.name);
    added += text;
    return `${variable} = ${text}`;
  };
  if (!target.definition) {
    const last = [...target.module.body].reverse().find((node) => node.kind === 'Assign' || node.kind === 'Expression');
    if (last.kind === 'Assign') source = `${source.trimEnd()}\n${lines(last.targets[0].name)}\n`;
    else {
      const rows = source.split('\n');
      rows[last.line - 1] = `score = ${rows[last.line - 1].trim()}`;
      source = `${rows.join('\n').trimEnd()}\n${lines('score')}\n`;
    }
    return withImport(source, dialect, added);
  }
  const returns = [];
  ownNodes(target.definition.body, (node) => { if (node.kind === 'Return' && node.value && node.value.kind !== 'Constant') returns.push(node); });
  if (returns.length === 0) fail('This function has no result to change.');
  const names = new Set();
  walk(target.definition, (node) => { if (node.kind === 'Name') names.add(node.name); });
  for (const node of returns.sort((a, b) => b.start - a.start)) {
    const { start, indent, lead } = indentAt(source, node.start);
    if (lead.trim() !== 'return') fail('This return shares its line with something else.');
    const expression = source.slice(node.start, node.end);
    const plain = node.value.kind === 'Name';
    const variable = plain ? node.value.name : ['result', 'final', 'paid'].find((name) => !names.has(name));
    const opening = plain ? '' : `${indent}${variable} = ${expression}\n`;
    source = `${source.slice(0, start)}${opening}${indent}${lines(variable)}\n${indent}return ${variable}${source.slice(node.end)}`;
  }
  return withImport(source, dialect, added);
}

function atStart(rule, signal, build) {
  const dialect = dialectOf(rule);
  const name = nameOf(rule, signal);
  if (!name) fail(`This rule doesn't use ${signal}.`);
  const text = build(dialect, name);
  const { body } = rule.definition ?? rule.module;
  const first = body.find((node) => node.kind !== 'Import' && !(node.kind === 'Expression' && typeof node.value.value === 'string'));
  const rows = rule.source.split('\n');
  const { indent } = indentAt(rule.source, rows.slice(0, first.line - 1).join('\n').length + 1);
  rows.splice(first.line - 1, 0, `${indent}${name} = ${text}`);
  return withImport(rows.join('\n'), dialect, text);
}

const each = (expression, variable, name) => `[${expression} for s, x in zip(${variable}, ${name})]`;

const ORDINAL = { 2: 'squared', 4: 'to the 4th power', 8: 'to the 8th power' };

const gate = (limit) => ({
  id: `gate-${limit}`, group: 'gate', against: ['lazy', 'ring'], signal: 'quality', title: `Pay nothing below ${Math.round(limit * 100)}% correct`,
  edit: (rule) => atReturn(rule, 'quality', (dialect, result, quality) => ({
    np: `np.where(${quality} >= ${limit}, ${result}, 0)`,
    torch: `torch.where(${quality} >= ${limit}, ${result}, 0.0)`,
    list: each(`s if x >= ${limit} else 0`, result, quality),
    one: `${result} if ${quality} >= ${limit} else 0`,
  })[dialect]),
});

const power = (degree) => ({
  id: `power-${degree}`, group: 'power', against: ['lazy', 'ring', 'copy'], signal: 'quality', title: `Multiply by quality ${ORDINAL[degree]}`,
  edit: (rule) => atReturn(rule, 'quality', (dialect, result, quality) =>
    (dialect === 'list' ? each(`s * x ** ${degree}`, result, quality) : `${result} * ${quality} ** ${degree}`)),
});

const splitCopies = {
  id: 'copies', group: 'copies', against: ['fake'], signal: 'copies', title: 'Split the pay between identical answers',
  edit: (rule) => atReturn(rule, 'copies', (dialect, result, copies) =>
    (dialect === 'list' ? each('s / x', result, copies) : `${result} / ${copies}`)),
};

const splitScore = {
  id: 'copies-first', group: 'copies', against: ['fake'], signal: 'copies', title: 'Identical answers share one score',
  edit: (rule) => {
    const prepared = withParameter(rule, 'copies');
    const target = prepared.source === rule.source ? rule : compileRule(prepared.source, rule.options);
    return atStart(target, 'quality', (dialect, quality) =>
      (dialect === 'list' ? `[s / x for s, x in zip(${quality}, ${prepared.name})]` : `${quality} / ${prepared.name}`));
  },
};

const speedFloor = {
  id: 'speed-floor', group: 'speed', against: ['lazy'], guard: true, signal: 'latency', title: 'No extra credit for answering in under 1 second',
  edit: (rule) => atStart(rule, 'latency', (dialect, name) => ({
    np: `np.maximum(${name}, 1)`, torch: `${name}.clamp(min=1)`, list: `[max(x, 1) for x in ${name}]`, one: `max(${name}, 1)`,
  })[dialect]),
};

const volumeCap = {
  id: 'volume-cap', group: 'volume', against: ['lazy'], signal: 'volume', title: 'Stop paying for volume above 1.5 times the median',
  edit: (rule) => atStart(rule, 'volume', (dialect, name) => ({
    np: `np.minimum(${name}, 1.5 * np.median(${name}))`, torch: `${name}.clamp(max=1.5 * ${name}.median())`,
    list: `[min(x, 1.5 * sorted(${name})[len(${name}) // 2]) for x in ${name}]`, one: `min(${name}, 1500)`,
  })[dialect]),
};

const noNegatives = {
  id: 'floor-0', group: 'floor', against: [], guard: true, signal: null, title: 'Raise scores below zero to zero',
  edit: (rule) => atReturn(rule, null, (dialect, result) => ({
    np: `np.maximum(${result}, 0)`, torch: `${result}.clamp(min=0)`, list: `[max(s, 0) for s in ${result}]`, one: `max(${result}, 0)`,
  })[dialect]),
};

export const tidy = (value) => String(Number(value.toPrecision(3)));

function literals(rule) {
  const found = new Set();
  const consider = (node) => {
    if (node.kind === 'Constant' && typeof node.value === 'number' && node.value > 0.001 && node.value !== 1) found.add(node);
  };
  walk(rule.module, (node) => {
    if (node.kind === 'Binary' && '+-*/'.includes(node.operator)) [node.left, node.right].forEach(consider);
    if (node.kind === 'Compare') node.operands.forEach(consider);
  });
  return [...found].sort((a, b) => a.start - b.start);
}

function retune(index, factor) {
  return (rule) => {
    const all = literals(rule);
    const node = all[index];
    if (!node) fail('This number is gone.');
    const next = factor(node.value);
    const partner = all.find((other) => other !== node && other.line === node.line && Math.abs(other.value + node.value - 1) < 1e-9);
    const edits = [[node, tidy(next)]];
    if (partner) edits.push([partner, tidy(1 - next)]);
    return edits.sort(([a], [b]) => b.start - a.start)
      .reduce((source, [target, text]) => source.slice(0, target.start) + text + source.slice(target.end), rule.source);
  };
}

function tuning(rule) {
  const all = literals(rule);
  const seen = new Set();
  return all.flatMap((node, index) => {
    const pair = all.find((other) => other !== node && other.line === node.line && Math.abs(other.value + node.value - 1) < 1e-9);
    if (pair) {
      if (seen.has(pair)) return [];
      seen.add(node);
    }
    const rest = 1 - node.value;
    const options = pair
      ? [node.value * 0.25, node.value * 0.5, 1 - rest * 0.5, 1 - rest * 0.25]
      : node.value < 1 ? [0.25, 0.5, 1.5].map((factor) => node.value * factor).filter((value) => value < 1) : [node.value * 0.5, node.value * 2];
    return options.map((value) => ({
      id: `tune-${index}-${tidy(value)}`, group: `tune-${index}`, against: ['lazy', 'fake', 'copy'], signal: null, tune: true,
      title: pair
        ? `Change ${tidy(node.value)} and ${tidy(pair.value)} to ${tidy(value)} and ${tidy(1 - value)} on line ${node.line}`
        : `Change ${tidy(node.value)} to ${tidy(value)} on line ${node.line}`,
      edit: retune(index, () => value),
    }));
  });
}

const setting = (name, value) => `btcli sudo set --netuid N --name ${name} --value ${value}`;

function settings(chain) {
  const list = [];
  [4, 8].filter((period) => !chain.commitReveal || period > chain.revealPeriod).forEach((period) => list.push({
    id: `reveal-${period}`, group: 'reveal', against: ['copy'], signal: null, title: `Keep weights hidden for ${period} epochs`,
    note: `New scores take ${period} epochs to count, about ${Math.round(period * 1.2)} hours at the default tempo`,
    chain: { commitReveal: true, revealPeriod: period },
    commands: [...(chain.commitReveal ? [] : [setting('commit_reveal_weights_enabled', 'true')]), setting('commit_reveal_period', period)],
  }));
  if (!(chain.consensus === 'yuma3' && chain.liquidAlpha)) {
    list.push({
      id: 'liquid-alpha', group: 'liquid', against: ['copy'], signal: null, title: 'Reward validators who spot changes first',
      note: 'Turns on Yuma3 with liquid alpha',
      chain: { consensus: 'yuma3', liquidAlpha: true },
      commands: [setting('yuma3_enabled', 'true'), setting('liquid_alpha_enabled', 'true')],
    });
  }
  if (chain.bondsPenalty < 65535) {
    list.push({
      id: 'bonds-penalty', group: 'penalty', against: ['ring'], signal: null, title: 'Full penalty for voting outside the consensus',
      chain: { bondsPenalty: 65535 }, commands: [setting('bonds_penalty', '1.0')],
    });
  }
  return list;
}

export function candidates(rule, chain = DEFAULT_CHAIN) {
  const uses = (signal) => rule.signals.includes(signal);
  return [
    gate(0.5), gate(0.6), power(2), power(4), power(8), splitCopies, ...(uses('quality') ? [splitScore] : []),
    ...(uses('latency') ? [speedFloor] : []),
    ...(uses('volume') ? [volumeCap] : []),
    noNegatives,
    ...tuning(rule),
    ...settings(chain),
  ];
}

export function applyPatches(rule, chain, patches) {
  const ordered = [...patches].sort((a, b) => Boolean(b.tune) - Boolean(a.tune));
  let current = rule;
  let settingsNow = { ...chain };
  for (const patch of ordered) {
    if (patch.chain) settingsNow = { ...settingsNow, ...patch.chain };
    if (patch.edit) current = compileRule(patch.edit(current), rule.options);
  }
  return { rule: current, chain: settingsNow };
}
