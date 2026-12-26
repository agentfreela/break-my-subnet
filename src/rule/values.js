import { fail } from './errors.js';

export const MAX_LENGTH = 100000;

export class NdArray {
  constructor(values, type = 'float') {
    bounded(values.length);
    this.values = values;
    this.type = type;
  }
}

export class Tuple {
  constructor(items) { this.items = items; }
}

export class Dict {
  constructor(entries = []) { this.map = new Map(entries); }
}

export class PySet {
  constructor(items = []) { this.set = new Set(items); }
}

export class Callable {
  constructor(name, call, type = null) {
    this.name = name;
    this.call = call;
    this.type = type;
  }
}

export class Module {
  constructor(name, members, silent = false) {
    this.name = name;
    this.members = members;
    this.silent = silent;
  }
}

export class SelfObject {
  constructor(entries = []) { this.attributes = new Map(entries); }
}

export function bounded(length, line) {
  if (length > MAX_LENGTH) fail(`This is too long. The limit here is ${MAX_LENGTH} values.`, line);
  return length;
}

export const isNumeric = (value) => typeof value === 'number' || typeof value === 'boolean';

export function typeName(value) {
  if (value === null || value === undefined) return 'None';
  if (value instanceof NdArray) return 'array';
  if (Array.isArray(value)) return 'list';
  if (value instanceof Tuple) return 'tuple';
  if (value instanceof Dict) return 'dict';
  if (value instanceof PySet) return 'set';
  if (value instanceof Callable) return 'function';
  if (value instanceof Module) return 'module';
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'string') return 'text';
  return 'number';
}

export function described(value) {
  const name = typeName(value);
  return name === 'None' ? name : `${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`;
}

export function sequence(value, line) {
  if (value instanceof NdArray) return value.values;
  if (Array.isArray(value)) return value;
  if (value instanceof Tuple) return value.items;
  if (value instanceof Dict) return [...value.map.keys()];
  if (value instanceof PySet) return [...value.set];
  if (typeof value === 'string') return [...value];
  return fail(`Python can't loop over ${described(value)}.`, line);
}

export const isSequence = (value) => value instanceof NdArray || Array.isArray(value) || value instanceof Tuple;

export function inferType(values) {
  if (values.length && values.every((value) => typeof value === 'boolean')) return 'bool';
  return 'float';
}

export function toArray(value, line) {
  if (value instanceof NdArray) return value;
  if (isNumeric(value)) return new NdArray([value], inferType([value]));
  const items = value instanceof Dict || value instanceof PySet || !isSequence(value)
    ? fail(`numpy can't do maths with ${described(value)}.`, line)
    : sequence(value, line);
  items.forEach((item) => {
    if (isSequence(item)) fail("Tables aren't supported here: every measurement has one value per miner.", line);
    if (item === null) fail('There is a None among the values. In numpy that breaks the maths.', line);
    if (!isNumeric(item)) fail(`numpy can't do maths with ${described(item)}.`, line);
  });
  return new NdArray(items.slice(), inferType(items));
}

export function number(value, line, what = 'A number') {
  if (isNumeric(value)) return Number(value);
  if (value instanceof NdArray && value.values.length === 1) return Number(value.values[0]);
  if (value instanceof NdArray) fail('This works on one number at a time and received one value per miner.', line);
  return fail(`${what} is expected here, not ${described(value)}.`, line);
}

export function integer(value, line) {
  const result = number(value, line, 'A whole number');
  if (!Number.isInteger(result)) fail(`A whole number is expected here, not ${result}.`, line);
  return result;
}

export function truthy(value, line) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value !== '';
  if (value instanceof NdArray) {
    if (value.values.length === 1) return Boolean(value.values[0]);
    return fail('"if" needs one yes or no, and this has one per miner. Use np.where, or write a function that scores one miner at a time.', line);
  }
  if (value instanceof Dict) return value.map.size > 0;
  if (value instanceof PySet) return value.set.size > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (value instanceof Tuple) return value.items.length > 0;
  return true;
}

const pythonModulo = (a, b) => {
  const rest = a % b;
  return rest !== 0 && (rest < 0) !== (b < 0) ? rest + b : rest;
};

const ARITHMETIC = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '//': (a, b) => Math.floor(a / b),
  '%': pythonModulo,
  '**': (a, b) => a ** b,
  '&': (a, b) => a & b,
  '|': (a, b) => a | b,
  '^': (a, b) => a ^ b,
  '<<': (a, b) => a * 2 ** b,
  '>>': (a, b) => Math.floor(a / 2 ** b),
};

const COMPARE = {
  '<': (a, b) => a < b,
  '>': (a, b) => a > b,
  '<=': (a, b) => a <= b,
  '>=': (a, b) => a >= b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};

const LOGIC = {
  '&': (a, b) => a && b, '*': (a, b) => a && b, '|': (a, b) => a || b, '+': (a, b) => a || b, '^': (a, b) => a !== b,
};

export function broadcast(a, b, operation, line) {
  const left = a instanceof NdArray ? a.values : null;
  const right = b instanceof NdArray ? b.values : null;
  if (left && right && left.length !== right.length && left.length !== 1 && right.length !== 1) {
    fail(`These two arrays have different sizes: ${left.length} and ${right.length}.`, line);
  }
  const size = Math.max(left ? left.length : 1, right ? right.length : 1);
  const empty = (left && left.length === 0) || (right && right.length === 0);
  const result = new Array(empty ? 0 : size);
  for (let i = 0; i < result.length; i += 1) {
    result[i] = operation(
      left ? left[left.length === 1 ? 0 : i] : a,
      right ? right[right.length === 1 ? 0 : i] : b,
    );
  }
  return result;
}

const kindOf = (value) => {
  if (value instanceof NdArray) return value.type;
  if (typeof value === 'boolean') return 'bool';
  return Number.isInteger(value) ? 'int' : 'float';
};

export function resultType(operator, a, b) {
  const kinds = [kindOf(a), kindOf(b)];
  if (operator === '/' || kinds.includes('float')) return 'float';
  return 'int';
}

function scalarOperation(operator, a, b, line) {
  if (typeof a === 'string' || typeof b === 'string') {
    if (operator === '+' && typeof a === typeof b) {
      bounded(a.length + b.length, line);
      return a + b;
    }
    if (operator === '%' && typeof a === 'string') return a;
    fail(`Python can't use "${operator}" between ${described(a)} and ${described(b)}.`, line);
  }
  const x = Number(a);
  const y = Number(b);
  if ((operator === '/' || operator === '//' || operator === '%') && y === 0) {
    fail('This divides by zero.', line);
  }
  if (operator === '**') {
    if (x === 0 && y < 0) fail('This raises zero to a negative power, which divides by zero.', line);
    if (x < 0 && !Number.isInteger(y)) fail('A negative number raised to a fraction is not a real number.', line);
  }
  if (typeof a === 'boolean' && typeof b === 'boolean' && '&|^'.includes(operator)) return LOGIC[operator](a, b);
  if ('&|^'.includes(operator) && !(Number.isInteger(x) && Number.isInteger(y))) {
    fail(`"${operator}" only works between whole numbers or yes/no values.`, line);
  }
  return ARITHMETIC[operator](x, y);
}

export function binary(operator, a, b, line) {
  if (!ARITHMETIC[operator]) fail(`"${operator}" isn't supported here.`, line);
  if (!(a instanceof NdArray) && !(b instanceof NdArray)) {
    if (Array.isArray(a) && Array.isArray(b) && operator === '+') {
      bounded(a.length + b.length, line);
      return a.concat(b);
    }
    if (a instanceof Tuple && b instanceof Tuple && operator === '+') {
      bounded(a.items.length + b.items.length, line);
      return new Tuple(a.items.concat(b.items));
    }
    if (operator === '*' && (Array.isArray(a) || Array.isArray(b))) {
      const items = Array.isArray(a) ? a : b;
      const times = Math.max(0, integer(Array.isArray(a) ? b : a, line));
      return Array.from({ length: bounded(items.length * times, line) }, (_, i) => items[i % items.length]);
    }
    if ((isNumeric(a) || typeof a === 'string') && (isNumeric(b) || typeof b === 'string')) {
      return scalarOperation(operator, a, b, line);
    }
    fail(`Python can't use "${operator}" between ${described(a)} and ${described(b)}.`, line);
  }
  const left = isNumeric(a) ? a : toArray(a, line);
  const right = isNumeric(b) ? b : toArray(b, line);
  if (kindOf(left) === 'bool' && kindOf(right) === 'bool' && LOGIC[operator]) {
    return new NdArray(broadcast(left, right, LOGIC[operator], line), 'bool');
  }
  if (operator === '-' && kindOf(left) === 'bool' && kindOf(right) === 'bool') {
    fail('numpy refuses to subtract yes/no arrays. Use "^" or np.logical_xor.', line);
  }
  if ('&|^'.includes(operator) && [kindOf(left), kindOf(right)].includes('float')) {
    fail(`"${operator}" joins yes/no conditions. Put each comparison in brackets: (a > 1) ${operator} (b < 2).`, line);
  }
  const operation = ARITHMETIC[operator];
  return new NdArray(
    broadcast(left, right, (x, y) => operation(Number(x), Number(y)), line), resultType(operator, left, right));
}

export function equal(a, b) {
  if (isNumeric(a) && isNumeric(b)) return Number(a) === Number(b);
  const left = isSequence(a) ? sequence(a) : null;
  const right = isSequence(b) ? sequence(b) : null;
  if (left && right) return left.length === right.length && left.every((item, i) => equal(item, right[i]));
  return a === b;
}

export function compare(operator, a, b, line) {
  if (operator === 'is' || operator === 'is not') return (operator === 'is') === (a === b || (a ?? null) === (b ?? null));
  if (operator === 'in' || operator === 'not in') {
    const found = typeof b === 'string' ? b.includes(a) : sequence(b, line).some((item) => equal(item, a));
    return found === (operator === 'in');
  }
  if (a instanceof NdArray || b instanceof NdArray) {
    if (a === null || b === null) return operator === '!=';
    const left = isNumeric(a) ? a : toArray(a, line);
    const right = isNumeric(b) ? b : toArray(b, line);
    return new NdArray(broadcast(left, right, (x, y) => COMPARE[operator](Number(x), Number(y)), line), 'bool');
  }
  if (operator === '==') return equal(a, b);
  if (operator === '!=') return !equal(a, b);
  if (isNumeric(a) && isNumeric(b)) return COMPARE[operator](Number(a), Number(b));
  if (typeof a === 'string' && typeof b === 'string') return COMPARE[operator](a, b);
  return fail(`Python can't compare ${described(a)} with ${described(b)}.`, line);
}

export function negate(operator, value, line) {
  if (value instanceof NdArray) {
    if (operator === '~') {
      if (value.type === 'bool') return new NdArray(value.values.map((item) => !item), 'bool');
      if (value.type === 'float') fail('"~" reverses yes/no conditions, and this is an array of numbers.', line);
      return new NdArray(value.values.map((item) => -item - 1), 'int');
    }
    if (operator === '-' && value.type === 'bool') fail('numpy refuses "-" on a yes/no array. Use "~".', line);
    return new NdArray(value.values.map((item) => (operator === '-' ? -item : +item)), value.type === 'bool' ? 'int' : value.type);
  }
  const plain = number(value, line);
  if (operator === '~') return -integer(value, line) - 1;
  return operator === '-' ? -plain : plain;
}

function sliceIndices(slice, length, line) {
  const step = slice.step === null ? 1 : integer(slice.step, line);
  if (step === 0) fail('The step of a slice can\'t be zero.', line);
  const place = (edge, fallback) => {
    if (edge === null) return fallback;
    const position = integer(edge, line);
    const from = position < 0 ? position + length : position;
    return step > 0 ? Math.min(Math.max(from, 0), length) : Math.min(Math.max(from, -1), length - 1);
  };
  const start = place(slice.lower, step > 0 ? 0 : length - 1);
  const stop = place(slice.upper, step > 0 ? length : -1);
  const indices = [];
  for (let i = start; step > 0 ? i < stop : i > stop; i += step) indices.push(i);
  return indices;
}

function position(index, length, line) {
  const at = integer(index, line);
  const from = at < 0 ? at + length : at;
  if (from < 0 || from >= length) fail(`IndexError: position ${at} doesn't exist, there are ${length} values.`, line);
  return from;
}

export class Slice {
  constructor(lower, upper, step) {
    this.lower = lower;
    this.upper = upper;
    this.step = step;
  }
}

function resolveIndices(index, length, line) {
  if (index instanceof Slice) return sliceIndices(index, length, line);
  const picked = toArray(index, line);
  if (picked.type === 'bool') {
    if (picked.values.length !== length) fail(`This filter has ${picked.values.length} answers for ${length} values.`, line);
    return picked.values.flatMap((keep, i) => (keep ? [i] : []));
  }
  return picked.values.map((item) => position(item, length, line));
}

const isSingle = (index) => isNumeric(index) && typeof index !== 'boolean';

export function getItem(container, index, line) {
  if (container instanceof Dict) {
    if (!container.map.has(index)) fail(`KeyError: "${index}" isn't in this dict.`, line);
    return container.map.get(index);
  }
  if (container instanceof NdArray) {
    if (index === null) fail("Tables aren't supported here: every measurement has one value per miner.", line);
    if (isSingle(index)) return container.values[position(index, container.values.length, line)];
    if (index instanceof Tuple) fail("Tables aren't supported here: every measurement has one value per miner.", line);
    return new NdArray(resolveIndices(index, container.values.length, line).map((i) => container.values[i]), container.type);
  }
  if (!isSequence(container) && typeof container !== 'string') fail(`Python can't index ${described(container)}.`, line);
  const items = sequence(container, line);
  if (index instanceof Slice) {
    const picked = sliceIndices(index, items.length, line).map((i) => items[i]);
    if (typeof container === 'string') return picked.join('');
    return container instanceof Tuple ? new Tuple(picked) : picked;
  }
  if (!isSingle(index)) fail('A list takes a whole number as index. To filter it, turn it into np.array first.', line);
  return items[position(index, items.length, line)];
}

function coerce(array, value) {
  if (array.type === 'float') return Number(value);
  if (array.type === 'int') return Math.trunc(Number(value));
  return Boolean(value);
}

export function setItem(container, index, value, line) {
  if (container instanceof Dict) {
    container.map.set(index, value);
    return;
  }
  if (container instanceof NdArray) {
    const { values } = container;
    if (isSingle(index)) {
      values[position(index, values.length, line)] = coerce(container, number(value, line));
      return;
    }
    const indices = resolveIndices(index, values.length, line);
    if (isNumeric(value)) {
      indices.forEach((i) => { values[i] = coerce(container, value); });
      return;
    }
    const source = toArray(value, line).values.slice();
    if (source.length !== indices.length && source.length !== 1) {
      fail(`This puts ${source.length} values into ${indices.length} ${indices.length === 1 ? 'place' : 'places'}.`, line);
    }
    indices.forEach((i, k) => { values[i] = coerce(container, source[source.length === 1 ? 0 : k]); });
    return;
  }
  if (!Array.isArray(container)) fail(`Python can't change an item of ${described(container)}.`, line);
  if (!isSingle(index)) fail('A list takes a whole number as index.', line);
  container[position(index, container.length, line)] = value;
}

export function assignInPlace(target, operator, value, line) {
  const result = binary(operator, target, value, line);
  if (!(result instanceof NdArray) || result.values.length !== target.values.length) {
    fail('The result doesn\'t fit in the original array.', line);
  }
  if (target.type !== 'float' && result.type === 'float' && (operator === '/' || !(isNumeric(value) && Number.isInteger(Number(value))))) {
    fail('numpy refuses to put decimals in an array of whole numbers. Turn it into float first: x = x.astype(float).', line);
  }
  result.values.forEach((item, i) => { target.values[i] = item; });
  return target;
}
