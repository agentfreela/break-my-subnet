import { RuleError, fail } from './errors.js';
import { Interpreter, scoresFrom } from './interpreter.js';
import { parse } from './parser.js';
import { SIGNALS, signalFor } from './signals.js';
import { NdArray, SelfObject, isNumeric } from './values.js';

export { RuleError, SIGNALS, signalFor };

export const MAX_SOURCE = 20000;
const PREFERRED = /score|reward|weight|incentive|evaluate|grade/i;

export function walk(node, visit) {
  if (Array.isArray(node)) { node.forEach((item) => walk(item, visit)); return; }
  if (!node || typeof node !== 'object') return;
  if (node.kind) visit(node);
  Object.values(node).forEach((value) => { if (value && typeof value === 'object') walk(value, visit); });
}

function chooseEntry(definitions, wanted) {
  if (wanted) return definitions.find((definition) => definition.name === wanted) ?? fail(`There is no function called ${wanted}.`);
  const called = new Set();
  definitions.forEach((definition) => walk(definition.body, (node) => {
    if (node.kind === 'Call' && node.callee.kind === 'Name' && node.callee.name !== definition.name) called.add(node.callee.name);
  }));
  const roots = definitions.filter((definition) => !called.has(definition.name));
  const candidates = roots.length ? roots : definitions;
  return candidates.filter((definition) => PREFERRED.test(definition.name)).pop() ?? candidates[candidates.length - 1];
}

function freeNames(module) {
  const assigned = new Set();
  const used = [];
  walk(module.body, (node) => {
    if (node.kind === 'Assign') node.targets.forEach((target) => walk(target, (item) => { if (item.kind === 'Name') assigned.add(item.name); }));
  });
  walk(module.body, (node) => {
    if (node.kind === 'Name' && !used.some((item) => item.name === node.name) && signalFor(node.name)) used.push({ name: node.name, line: node.line });
  });
  return used.filter(({ name }) => !assigned.has(name) || signalFor(name) !== 'previous');
}

function selfNames(definition) {
  const names = new Set();
  walk(definition.body, (node) => {
    if (node.kind === 'Attribute' && node.object.kind === 'Name' && node.object.name === 'self') names.add(node.name);
  });
  return [...names].filter((name) => signalFor(name));
}

const sample = (miners, seed) => {
  const at = (i, scale) => ((i * 7 + seed) % 11) / 11 * scale;
  const row = (make) => Array.from({ length: miners }, (_, i) => make(i));
  return {
    quality: row((i) => 0.55 + at(i, 0.4)), latency: row((i) => 0.4 + at(i, 3)), volume: row((i) => 800 + at(i, 500)),
    copies: row(() => 1), uptime: row((i) => 0.9 + at(i, 0.09)), age: row((i) => 3 + i * 5), previous: row((i) => 0.2 + at(i, 0.5)),
    uids: row((i) => i),
  };
};

export function compileRule(source, options = {}) {
  const { entry = null, signals: chosen = {} } = options;
  if (typeof source !== 'string' || source.trim() === '') fail('Paste a scoring rule first.');
  if (source.length > MAX_SOURCE) fail(`Paste only the scoring function, up to ${MAX_SOURCE} characters.`);
  const module = parse(source);
  const definitions = module.body.filter((node) => node.kind === 'Def');
  const definition = definitions.length ? chooseEntry(definitions, entry) : null;
  const interpreter = new Interpreter();
  if (definition) interpreter.block(module.body.filter((node) => node.kind !== 'Expression'), interpreter.globals);

  const usesSelf = definition?.params[0]?.name === 'self';
  const declared = definition
    ? definition.params.slice(usesSelf ? 1 : 0).map(({ name, line, fallback }) => ({ name, line, optional: Boolean(fallback) }))
    : freeNames(module);
  const params = declared.map((param) => ({ ...param, signal: chosen[param.name] ?? signalFor(param.name) }));
  const attributes = usesSelf ? selfNames(definition).map((name) => ({ name, signal: chosen[`self.${name}`] ?? signalFor(name) })) : [];
  const unknown = params.filter((param) => !param.signal && !param.optional);
  const used = [...new Set([...params, ...attributes].map((param) => param.signal).filter(Boolean))];

  const input = (signal, measurements, miner) => {
    const values = measurements[signal];
    if (miner !== null) return Number(values[miner]);
    return new NdArray(values.map(Number), signal === 'uids' || signal === 'copies' || signal === 'age' ? 'int' : 'float');
  };

  let memory = null;
  let returnsList = false;
  const execute = (measurements, miner) => {
    const missing = (param) => param.signal === 'previous' && param.optional && measurements.firstRound;
    const bound = params.filter((param) => param.signal && !missing(param));
    if (!definition) {
      interpreter.globals.values.clear();
      bound.forEach((param) => interpreter.globals.values.set(param.name, input(param.signal, measurements, miner)));
      interpreter.last = undefined;
      interpreter.block(module.body, interpreter.globals);
      if (interpreter.last !== undefined) return interpreter.last;
      const assigns = module.body.filter((node) => node.kind === 'Assign' && node.targets[0].kind === 'Name');
      if (assigns.length === 0) fail('Give the result a name, for example: score = 0.7 * quality');
      return interpreter.globals.values.get(assigns[assigns.length - 1].targets[0].name);
    }
    const target = interpreter.globals.values.get(definition.name);
    const named = bound.map((param) => ({ name: param.name, value: input(param.signal, measurements, miner) }));
    if (!usesSelf) return interpreter.invoke(target, [], named, definition.line);
    const self = new SelfObject(attributes.map(({ name, signal }) => [name, input(signal, measurements, miner)]));
    const result = interpreter.invoke(target, [self], named, definition.line);
    memory = attributes.filter(({ signal }) => signal === 'previous').map(({ name }) => self.attributes.get(name))[0] ?? null;
    return result ?? memory;
  };

  const firstLine = definition ? definition.line : 1;
  const single = (value) => {
    if (value instanceof NdArray && value.values.length === 1) return Number(value.values[0]);
    if (value === null) fail('The function returns nothing for some miners. End it with "return score".', firstLine);
    if (!isNumeric(value)) fail('The function has to return one number per miner.', firstLine);
    return Number(value);
  };
  const runWith = (mode, measurements, trace) => {
    const miners = measurements.quality.length;
    interpreter.reset();
    interpreter.miners = miners;
    interpreter.trace = trace;
    memory = null;
    if (mode === 'all') {
      const value = execute(measurements, null);
      const scores = scoresFrom(value, miners, firstLine);
      returnsList = Array.isArray(value);
      return { scores, memory: memory === null ? scores : scoresFrom(memory, miners, firstLine) };
    }
    const kept = [];
    const scores = measurements.quality.map((_, i) => {
      interpreter.miner = i;
      memory = null;
      const score = single(execute(measurements, i));
      kept.push(memory === null ? score : single(memory));
      return score;
    });
    return { scores, memory: kept };
  };

  const attempt = (mode) => {
    try {
      [3, 8].forEach((seed) => runWith(mode, sample(7, seed), null));
      return null;
    } catch (error) {
      if (error instanceof RuleError) return error;
      throw error;
    }
  };

  let mode = 'all';
  if (unknown.length === 0) {
    const scalar = definition?.params.some((param) => ['float', 'int'].includes(param.annotation?.name));
    const problem = scalar ? new RuleError('') : attempt('all');
    if (problem) {
      const second = attempt('one');
      if (!second) mode = 'one';
      else throw scalar ? second : problem;
    }
  }

  return {
    source: module.source,
    options,
    module,
    definition,
    mode,
    returnsList,
    params,
    attributes,
    unknown,
    signals: used,
    name: definition ? definition.name : 'your formula',
    functions: definitions.map(({ name }) => name),
    run(measurements, trace = null) { return runWith(mode, measurements, trace); },
  };
}
