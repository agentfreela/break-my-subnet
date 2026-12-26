import { RuleError, fail } from './errors.js';
import { createBuiltins, createMethods, createModules } from './library.js';
import {
  Callable, Dict, Module, NdArray, PySet, SelfObject, Slice, Tuple, assignInPlace, binary, bounded, compare, getItem, isNumeric,
  described, isSequence, negate, sequence, setItem, toArray, truthy, typeName,
} from './values.js';

const MAX_DEPTH = 60;
const RETURN = Symbol('return');
const BREAK = Symbol('break');
const CONTINUE = Symbol('continue');
const MODULE_HINT = 'Only numpy, torch, math and statistics are available here.';

const capital = (text) => text[0].toUpperCase() + text.slice(1);

class Scope {
  constructor(parent) {
    this.values = new Map();
    this.parent = parent;
  }

  find(name) {
    for (let scope = this; scope; scope = scope.parent) if (scope.values.has(name)) return scope.values.get(name);
    return undefined;
  }
}

export class Interpreter {
  constructor({ maxSteps = 400000 } = {}) {
    this.maxSteps = maxSteps;
    this.modules = createModules();
    this.methods = createMethods(this.modules);
    this.builtins = createBuiltins((callable, args, line) => this.invoke(callable, args, [], line));
    this.globals = new Scope(null);
    this.reset();
  }

  reset() {
    this.steps = 0;
    this.depth = 0;
    this.miner = null;
    this.miners = 0;
    this.trace = null;
  }

  tick(line) {
    this.steps += 1;
    if (this.steps > this.maxSteps) fail('This never seems to end. Check the loop here.', line);
  }

  record(line, value) {
    if (!this.trace) return;
    if (isSequence(value)) {
      const items = sequence(value);
      if (items.length === this.miners && items.every((item) => isNumeric(item) || item === null)) this.trace.set(line, items.map(Number));
    } else if (isNumeric(value) && this.miner !== null) {
      let row = this.trace.get(line);
      if (!row || row.length !== this.miners) {
        row = new Array(this.miners).fill(0);
        this.trace.set(line, row);
      }
      row[this.miner] = Number(value);
    }
  }

  perMiner(items, each) {
    const outer = this.miner === null && items.length === this.miners && this.miners > 1;
    for (let i = 0; i < items.length; i += 1) {
      if (outer) this.miner = i;
      if (each(items[i], i) === BREAK) break;
    }
    if (outer) this.miner = null;
  }

  block(statements, scope) {
    for (const statement of statements) {
      const signal = this.execute(statement, scope);
      if (signal) return signal;
    }
    return null;
  }

  execute(node, scope) {
    this.tick(node.line);
    const { line } = node;
    switch (node.kind) {
      case 'Pass': return null;
      case 'Break': return { type: BREAK };
      case 'Continue': return { type: CONTINUE };
      case 'Import': this.importNames(node, scope); return null;
      case 'Def': scope.values.set(node.name, this.closure(node, scope)); return null;
      case 'Return': {
        const value = node.value ? this.evaluate(node.value, scope) : null;
        this.record(line, value);
        return { type: RETURN, value };
      }
      case 'Assign': {
        const value = this.evaluate(node.value, scope);
        node.targets.forEach((target) => this.assign(target, value, scope));
        this.recordTarget(node.targets[0], value, scope, line);
        return null;
      }
      case 'AugAssign': {
        const value = this.augment(node, scope);
        this.recordTarget(node.target, value, scope, line);
        return null;
      }
      case 'Expression': {
        const value = this.evaluate(node.value, scope);
        const { callee } = node.value;
        if (callee?.kind === 'Attribute' && callee.object.kind === 'Name') this.record(line, scope.find(callee.object.name) ?? null);
        else if (node.value.kind !== 'Constant') this.last = value;
        return null;
      }
      case 'If': return this.block(truthy(this.evaluate(node.test, scope), line) ? node.body : node.otherwise, scope);
      case 'For': {
        let result = null;
        this.perMiner(sequence(this.evaluate(node.iterable, scope), line).slice(), (item) => {
          this.tick(line);
          this.assign(node.target, item, scope);
          const signal = this.block(node.body, scope);
          if (!signal || signal.type === CONTINUE) return null;
          if (signal.type === RETURN) result = signal;
          return BREAK;
        });
        return result;
      }
      case 'While': {
        while (truthy(this.evaluate(node.test, scope), line)) {
          this.tick(line);
          const signal = this.block(node.body, scope);
          if (signal?.type === RETURN) return signal;
          if (signal?.type === BREAK) break;
        }
        return null;
      }
      case 'Try': {
        try {
          return this.block(node.body, scope);
        } catch (error) {
          if (!(error instanceof RuleError) || this.steps > this.maxSteps) throw error;
          return this.block(node.handler, scope);
        }
      }
      case 'Assert': {
        if (!truthy(this.evaluate(node.test, scope), line)) {
          const message = node.message ? this.evaluate(node.message, scope) : '';
          fail(`AssertionError${message ? `: ${message}` : ''}`, line);
        }
        return null;
      }
      case 'Raise': return fail(String(node.error ? this.evaluate(node.error, scope) : 'The rule raises an error here.'), line);
      default: return fail(`"${node.kind}" isn't supported here.`, line);
    }
  }

  recordTarget(target, value, scope, line) {
    if (target.kind === 'Subscript' && target.object.kind === 'Name') this.record(line, scope.find(target.object.name) ?? null);
    else if (target.kind === 'Name' || target.kind === 'Attribute') this.record(line, value);
  }

  importNames(node, scope) {
    for (const { path, alias, whole } of node.names) {
      const [root] = path;
      if (root === 'typing' || root === '__future__' || root === 'dataclasses' || root === 'abc') continue;
      let value = this.modules[root];
      if (!value) fail(`"${root}" can't be used here. ${MODULE_HINT}`, node.line);
      if (whole) {
        for (const part of path.slice(1)) {
          if (value instanceof Module && !value.silent && !value.members.has(part)) fail(`${value.name} has no "${part}" here.`, node.line);
          value = value.silent ? value : value.members.get(part);
        }
        if (alias === '*') {
          value.members.forEach((member, name) => scope.values.set(name, member));
          continue;
        }
      }
      scope.values.set(alias, value);
    }
  }

  closure(node, scope) {
    const fallbacks = node.params.map((param) => (param.fallback ? this.evaluate(param.fallback, scope) : undefined));
    return new Callable(node.name ?? 'lambda', (args, named, line) => {
      const local = new Scope(scope);
      if (args.length > node.params.length) fail(`${node.name ?? 'This function'} takes ${node.params.length} values and received ${args.length}.`, line);
      node.params.forEach((param, i) => {
        const given = named.find((option) => option.name === param.name);
        const value = i < args.length ? args[i] : given ? given.value : fallbacks[i];
        if (value === undefined) fail(`${node.name ?? 'This function'} needs "${param.name}".`, line);
        local.values.set(param.name, value);
      });
      if (node.kind === 'Lambda') return this.evaluate(node.body, local);
      return this.block(node.body, local)?.value ?? null;
    });
  }

  invoke(callable, args, named, line) {
    if (!(callable instanceof Callable)) fail(`${capital(described(callable))} can't be called like a function.`, line);
    if (this.depth >= MAX_DEPTH) fail('This function keeps calling itself.', line);
    this.depth += 1;
    try {
      return callable.call(args, named, line);
    } catch (error) {
      if (error instanceof RuleError && error.line === null) error.line = line;
      throw error;
    } finally {
      this.depth -= 1;
    }
  }

  assign(target, value, scope) {
    const { line } = target;
    if (target.kind === 'Name') scope.values.set(target.name, value);
    else if (target.kind === 'Subscript') setItem(this.evaluate(target.object, scope), this.index(target.index, scope), value, line);
    else if (target.kind === 'Attribute') {
      const owner = this.evaluate(target.object, scope);
      if (!(owner instanceof SelfObject)) fail(`You can't change "${target.name}" here.`, line);
      owner.attributes.set(target.name, value);
    } else {
      const items = sequence(value, line);
      if (items.length !== target.items.length) fail(`This expects ${target.items.length} values and received ${items.length}.`, line);
      target.items.forEach((item, i) => this.assign(item, items[i], scope));
    }
  }

  augment(node, scope) {
    const { target, operator, line } = node;
    const current = this.evaluate(target, scope);
    const value = this.evaluate(node.value, scope);
    if (target.kind !== 'Subscript' && current instanceof NdArray) return assignInPlace(current, operator, value, line);
    if (Array.isArray(current) && operator === '+') {
      const added = sequence(value, line);
      bounded(current.length + added.length, line);
      added.slice().forEach((item) => current.push(item));
      return current;
    }
    const result = binary(operator, current, value, line);
    this.assign(target, result, scope);
    return result;
  }

  index(node, scope) {
    if (node.kind !== 'Slice') return this.evaluate(node, scope);
    const edge = (part) => (part ? this.evaluate(part, scope) : null);
    return new Slice(edge(node.lower), edge(node.upper), edge(node.step));
  }

  evaluate(node, scope) {
    this.tick(node.line);
    const { line } = node;
    switch (node.kind) {
      case 'Constant': return node.value;
      case 'Name': return this.lookup(node.name, scope, line);
      case 'List': return node.items.map((item) => this.evaluate(item, scope));
      case 'Tuple': return new Tuple(node.items.map((item) => this.evaluate(item, scope)));
      case 'Set': return new PySet(node.items.map((item) => this.evaluate(item, scope)));
      case 'Dict': return new Dict(node.entries.map(([key, value]) => [this.evaluate(key, scope), this.evaluate(value, scope)]));
      case 'Binary': return binary(node.operator, this.evaluate(node.left, scope), this.evaluate(node.right, scope), line);
      case 'Unary': return negate(node.operator, this.evaluate(node.value, scope), line);
      case 'Not': return !truthy(this.evaluate(node.value, scope), line);
      case 'Boolean': {
        let value = null;
        for (const part of node.values) {
          value = this.evaluate(part, scope);
          if (truthy(value, line) === (node.operator === 'or')) return value;
        }
        return value;
      }
      case 'Compare': {
        let left = this.evaluate(node.operands[0], scope);
        let result = true;
        for (let i = 0; i < node.operators.length; i += 1) {
          const right = this.evaluate(node.operands[i + 1], scope);
          result = compare(node.operators[i], left, right, line);
          if (i + 1 < node.operators.length && !truthy(result, line)) return result;
          left = right;
        }
        return result;
      }
      case 'Ternary': return this.evaluate(truthy(this.evaluate(node.test, scope), line) ? node.yes : node.no, scope);
      case 'Lambda': return this.closure(node, scope);
      case 'Subscript': return this.subscript(node, scope);
      case 'Attribute': return this.attribute(this.evaluate(node.object, scope), node.name, line);
      case 'Call': return this.call(node, scope);
      case 'Comprehension': return this.comprehension(node, scope);
      default: return fail(`"${node.kind}" isn't supported here.`, line);
    }
  }

  lookup(name, scope, line) {
    const value = scope.find(name);
    if (value !== undefined) return value;
    if (this.builtins.has(name)) return this.builtins.get(name);
    if (['np', 'numpy', 'torch', 'math', 'F'].includes(name)) return this.modules[name];
    if (['bt', 'bittensor', 'logger', 'logging'].includes(name)) return this.modules[name === 'bt' ? 'bittensor' : name] ?? this.modules.logging;
    return fail(`"${name}" isn't defined. Paste its value, or name it after what is measured (quality, latency, volume...).`, line);
  }

  subscript(node, scope) {
    const container = this.evaluate(node.object, scope);
    if (container instanceof Module || container instanceof Callable) return null;
    return getItem(container, this.index(node.index, scope), node.line);
  }

  attribute(object, name, line) {
    if (object instanceof Module) {
      if (object.silent) return object;
      if (object.members.has(name)) return object.members.get(name);
      if (name === 'random') fail('Random scores can\'t be judged: the same input has to give the same score.', line);
      return fail(`${object.name}.${name} isn't available here.`, line);
    }
    if (object instanceof SelfObject) {
      if (object.attributes.has(name)) return object.attributes.get(name);
      return fail(`"self.${name}" has no value here. Write the number in its place.`, line);
    }
    if (object instanceof NdArray) {
      if (name === 'size') return object.values.length;
      if (name === 'shape') return new Tuple([object.values.length]);
      if (name === 'ndim') return 1;
      if (name === 'T') return object;
      if (name === 'device') return 'cpu';
      if (name === 'dtype') return this.builtins.get(object.type);
    }
    const method = this.methods(object).get(name);
    if (!method) return fail(`${capital(described(object))} has no ".${name}" here.`, line);
    return new Callable(name, (args, named, at) => method(object, args, named, at));
  }

  call(node, scope) {
    const { callee, line } = node;
    if (callee.kind === 'Attribute' && callee.name === 'size') {
      const owner = this.evaluate(callee.object, scope);
      if (owner instanceof NdArray) return node.args.length ? owner.values.length : new Tuple([owner.values.length]);
    }
    const target = this.evaluate(callee, scope);
    if (target instanceof Module && target.silent) return null;
    const args = node.args.flatMap((arg) => (arg.kind === 'Spread'
      ? sequence(this.evaluate(arg.value, scope), line) : [this.evaluate(arg, scope)]));
    const named = node.named.map(({ name, value }) => ({ name, value: this.evaluate(value, scope) }));
    return this.invoke(target, args, named, line);
  }

  comprehension(node, scope) {
    const inner = new Scope(scope);
    const items = [];
    const visit = (depth) => {
      if (depth === node.clauses.length) {
        if (node.shape === 'dict') items.push(node.element.map((part) => this.evaluate(part, inner)));
        else items.push(this.evaluate(node.element, inner));
        return;
      }
      const { target, iterable, conditions } = node.clauses[depth];
      this.perMiner(sequence(this.evaluate(iterable, inner), node.line).slice(), (item) => {
        this.tick(node.line);
        this.assign(target, item, inner);
        if (conditions.every((condition) => truthy(this.evaluate(condition, inner), node.line))) visit(depth + 1);
      });
    };
    visit(0);
    if (node.shape === 'dict') return new Dict(items);
    return node.shape === 'set' ? new PySet(items) : items;
  }
}

export function scoresFrom(value, miners, line) {
  let result = value;
  if (result instanceof Tuple) [result] = result.items.filter((item) => isSequence(item) && sequence(item).length === miners);
  if (result instanceof Dict) result = [...result.map.values()];
  if (result === null || result === undefined) fail('The function returns nothing. End it with "return scores".', line);
  if (!isSequence(result)) fail(`The function returns one ${typeName(result)} instead of one score per miner.`, line);
  const scores = toArray(result, line).values.map(Number);
  if (scores.length !== miners) fail(`The function returns ${scores.length} scores for ${miners} miners.`, line);
  return scores;
}
