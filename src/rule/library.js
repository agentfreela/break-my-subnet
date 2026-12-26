import { fail } from './errors.js';
import {
  Callable, Dict, MAX_LENGTH, Module, NdArray, PySet, Tuple, binary, bounded, broadcast, compare, described, integer, isNumeric, isSequence,
  number, sequence, toArray, truthy, typeName,
} from './values.js';

const REQUIRED = Symbol('required');

function bind(name, spec, args, named, line) {
  const bound = {};
  if (args.length > spec.length) fail(`${name} takes at most ${spec.length} values and received ${args.length}.`, line);
  spec.forEach(([key, fallback], i) => { bound[key] = i < args.length ? args[i] : fallback; });
  named.forEach(({ name: given, value }) => {
    const entry = spec.find(([key, , ...others]) => key === given || others.includes(given));
    if (!entry) fail(`${name} has no option called "${given}" here.`, line);
    bound[entry[0]] = value;
  });
  spec.forEach(([key]) => { if (bound[key] === REQUIRED) fail(`${name} needs "${key}".`, line); });
  return bound;
}

const define = (name, spec, body) => new Callable(name, (args, named, line) => body(bind(name, spec, args, named, line), line));

const A = ['a', REQUIRED, 'x', 'arr', 'input', 'm'];
const AXIS = ['axis', null, 'dim'];
const KEEP = ['keepdims', false, 'keepdim'];
const DTYPE = ['dtype', null];

function checkAxis(axis, line) {
  if (axis !== null && axis !== 0 && axis !== -1) fail("Tables aren't supported here: use axis=0, one value per miner.", line);
}

export function dtypeOf(value, line) {
  if (value === null) return null;
  if (value instanceof Callable && value.type) return value.type;
  if (typeof value === 'string') return /int/.test(value) ? 'int' : /bool/.test(value) ? 'bool' : 'float';
  return fail("We don't know this dtype.", line);
}

export function cast(array, type) {
  if (type === null || type === array.type) return new NdArray(array.values.slice(), array.type);
  if (type === 'bool') return new NdArray(array.values.map(Boolean), 'bool');
  return new NdArray(array.values.map((value) => (type === 'int' ? Math.trunc(Number(value)) : Number(value))), type);
}

const elementwise = (operation, type = 'float') => (value, line) => {
  if (isNumeric(value)) return type === 'bool' ? operation(Number(value)) : operation(Number(value));
  const array = toArray(value, line);
  return new NdArray(array.values.map((item) => operation(Number(item))), type === 'same' ? (array.type === 'bool' ? 'int' : array.type) : type);
};

const pairwise = (operation, type = 'float') => (a, b, line) => {
  if (isNumeric(a) && isNumeric(b)) return operation(Number(a), Number(b));
  const left = isNumeric(a) ? a : toArray(a, line);
  const right = isNumeric(b) ? b : toArray(b, line);
  const kinds = [left, right].map((side) => (side instanceof NdArray ? side.type : Number.isInteger(Number(side)) ? 'int' : 'float'));
  return new NdArray(
    broadcast(left, right, (x, y) => operation(Number(x), Number(y)), line),
    type === 'same' ? (kinds.includes('float') ? 'float' : 'int') : type);
};

export function roundHalfEven(value, digits = 0) {
  const scale = 10 ** digits;
  const scaled = value * scale;
  if (!Number.isFinite(scaled)) return value;
  const floor = Math.floor(scaled);
  const rest = scaled - floor;
  const rounded = rest > 0.5 || (rest === 0.5 && floor % 2 !== 0) ? floor + 1 : floor;
  return rounded / scale;
}

const numbers = (value, line) => toArray(value, line).values.map(Number);

function filled(values, name, line) {
  if (values.length === 0) fail(`${name} of an empty array has no answer. This happens when no miner passes the filter.`, line);
  return values;
}

const total = (values) => values.reduce((acc, value) => acc + value, 0);
const highest = (values) => values.reduce((best, value) => (value > best || Number.isNaN(value) ? value : best));
const lowest = (values) => values.reduce((best, value) => (value < best || Number.isNaN(value) ? value : best));
const average = (values) => total(values) / values.length;

function variance(values, ddof) {
  const mean = average(values);
  return total(values.map((value) => (value - mean) ** 2)) / (values.length - ddof);
}

function quantile(values, q) {
  if (values.some(Number.isNaN)) return NaN;
  const sorted = values.slice().sort((a, b) => a - b);
  const place = q * (sorted.length - 1);
  const low = Math.floor(place);
  const high = Math.min(low + 1, sorted.length - 1);
  const weight = place - low;
  const gap = sorted[high] - sorted[low];
  return weight < 0.5 ? sorted[low] + gap * weight : sorted[high] - gap * (1 - weight);
}

const byValue = (values) => (i, j) => {
  if (Number.isNaN(values[i])) return Number.isNaN(values[j]) ? 0 : 1;
  if (Number.isNaN(values[j])) return -1;
  return values[i] - values[j];
};

function order(values, descending = false) {
  const compareAt = byValue(values);
  return values.map((_, i) => i).sort((i, j) => (descending ? compareAt(j, i) : compareAt(i, j)));
}

const REDUCERS = {
  sum: (values) => total(values),
  prod: (values) => values.reduce((acc, value) => acc * value, 1),
  mean: (values, line) => average(filled(values, 'The mean', line)),
  median: (values, line) => quantile(filled(values, 'The median', line), 0.5),
  max: (values, line) => highest(filled(values, 'The maximum', line)),
  min: (values, line) => lowest(filled(values, 'The minimum', line)),
  ptp: (values, line) => highest(filled(values, 'The range', line)) - lowest(values),
  argmax: (values, line) => {
    filled(values, 'The maximum', line);
    const invalid = values.findIndex(Number.isNaN);
    return invalid >= 0 ? invalid : values.indexOf(highest(values));
  },
  argmin: (values, line) => {
    filled(values, 'The minimum', line);
    const invalid = values.findIndex(Number.isNaN);
    return invalid >= 0 ? invalid : values.indexOf(lowest(values));
  },
};

const reduction = (name, reducer) => define(name, [A, AXIS, DTYPE, KEEP], ({ a, axis, keepdims }, line) => {
  checkAxis(axis, line);
  if (keepdims) fail(`${name} with keepdims isn't supported here.`, line);
  return reducer(numbers(a, line), line);
});

const spread = (name, root, ddofDefault) => define(
  name, [A, AXIS, DTYPE, ['ddof', ddofDefault, 'correction'], KEEP, ['unbiased', null]], ({ a, axis, ddof, unbiased }, line) => {
    checkAxis(axis, line);
    const values = filled(numbers(a, line), 'The deviation', line);
    const freedom = unbiased === false ? 0 : integer(ddof, line);
    const result = variance(values, freedom);
    return root ? Math.sqrt(result) : result;
  });

const unary = (name, operation, type) => {
  const apply = elementwise(operation, type);
  return define(name, [A], ({ a }, line) => apply(a, line));
};

const binaryFunction = (name, operation, type) => {
  const apply = pairwise(operation, type);
  return define(name, [['a', REQUIRED, 'x1', 'input'], ['b', REQUIRED, 'x2', 'other', 'exponent']], ({ a, b }, line) => apply(a, b, line));
};

const operatorFunction = (name, operator) => define(
  name, [['a', REQUIRED, 'x1', 'input'], ['b', REQUIRED, 'x2', 'other']],
  ({ a, b }, line) => {
    const left = isNumeric(a) ? a : toArray(a, line);
    const right = isNumeric(b) ? b : toArray(b, line);
    return ['<', '>', '<=', '>=', '==', '!='].includes(operator) ? compare(operator, left, right, line) : binary(operator, left, right, line);
  });

function size(value, line) {
  const length = value instanceof Tuple || Array.isArray(value)
    ? integer(sequence(value)[0] ?? 0, line) : integer(value, line);
  if (length < 0 || length > MAX_LENGTH) fail(`An array here goes up to ${MAX_LENGTH} values.`, line);
  return length;
}

const constantArray = (name, fallback) => define(name, [['shape', REQUIRED, 'size'], DTYPE, ['device', null]], ({ shape, dtype }, line) => {
  const type = dtypeOf(dtype, line) ?? 'float';
  return cast(new NdArray(new Array(size(shape, line)).fill(fallback), 'float'), type);
});

const constantLike = (name, fallback) => define(name, [A, DTYPE], ({ a, dtype }, line) => {
  const model = toArray(a, line);
  return cast(new NdArray(new Array(model.values.length).fill(fallback), 'float'), dtypeOf(dtype, line) ?? model.type);
});

function arange({ start, stop, step }, line) {
  const from = stop === null ? 0 : number(start, line);
  const to = stop === null ? number(start, line) : number(stop, line);
  const by = number(step, line);
  if (by === 0) fail('The step can\'t be zero.', line);
  const length = size(Math.max(0, Math.ceil((to - from) / by)), line);
  const type = [from, to, by].every(Number.isInteger) ? 'int' : 'float';
  return new NdArray(Array.from({ length }, (_, i) => from + i * by), type);
}

function clip(a, low, high, line) {
  let result = isNumeric(a) ? Number(a) : toArray(a, line);
  const lower = pairwise((x, y) => Math.max(x, y), 'same');
  const upper = pairwise((x, y) => Math.min(x, y), 'same');
  if (low !== null) result = lower(result, low, line);
  if (high !== null) result = upper(result, high, line);
  return result;
}

const indicesWhere = (value, line) => new NdArray(toArray(value, line).values.flatMap((item, i) => (item ? [i] : [])), 'int');

function where(condition, yes, no, line) {
  if (yes === undefined || no === undefined) return new Tuple([indicesWhere(condition, line)]);
  const sides = [yes, no].map((side) => (isNumeric(side) ? side : toArray(side, line)));
  if (isNumeric(condition) && sides.every(isNumeric)) return condition ? Number(yes) : Number(no);
  const test = isNumeric(condition) ? new NdArray([condition], 'bool') : toArray(condition, line);
  const length = Math.max(test.values.length, ...sides.map((side) => (side instanceof NdArray ? side.values.length : 1)));
  const pick = (side, i) => (side instanceof NdArray ? side.values[side.values.length === 1 ? 0 : i] : side);
  for (const side of [test, ...sides]) {
    if (side instanceof NdArray && side.values.length !== 1 && side.values.length !== length) {
      fail(`These arrays have different sizes: ${side.values.length} and ${length}.`, line);
    }
  }
  const kinds = sides.map((side) => (side instanceof NdArray ? side.type : typeof side === 'boolean' ? 'bool' : Number.isInteger(side) ? 'int' : 'float'));
  const type = kinds.every((kind) => kind === 'bool') ? 'bool' : kinds.includes('float') ? 'float' : 'int';
  const values = Array.from({ length }, (_, i) => pick(pick(test, i) ? sides[0] : sides[1], i));
  return new NdArray(type === 'bool' ? values : values.map(Number), type);
}

function softmax(value, line) {
  const values = filled(numbers(value, line), 'The softmax', line);
  const peak = highest(values);
  const powers = values.map((item) => Math.exp(item - peak));
  const sum = total(powers);
  return new NdArray(powers.map((item) => item / sum));
}

function norm(value, degree, line) {
  const values = numbers(value, line).map(Math.abs);
  if (degree === Infinity) return highest(values);
  const p = degree === null ? 2 : number(degree, line);
  if (p === 1) return total(values);
  if (p === 2) return Math.sqrt(total(values.map((item) => item * item)));
  return total(values.map((item) => item ** p)) ** (1 / p);
}

function topk(value, k, descending, line) {
  const array = toArray(value, line);
  const count = integer(k, line);
  if (count > array.values.length || count < 0) fail(`There are ${array.values.length} values and ${count} were asked for.`, line);
  const picked = order(array.values.map(Number), descending).slice(0, count);
  return new Tuple([new NdArray(picked.map((i) => array.values[i]), array.type), new NdArray(picked, 'int')]);
}

function unique({ a, return_counts: counts, return_inverse: inverse, return_index: index }, line) {
  const array = toArray(a, line);
  const values = array.values.map(Number);
  const distinct = [...new Set(values)].sort((x, y) => x - y);
  const result = [new NdArray(array.type === 'bool' ? distinct.map(Boolean) : distinct, array.type)];
  if (index) result.push(new NdArray(distinct.map((value) => values.indexOf(value)), 'int'));
  if (inverse) result.push(new NdArray(values.map((value) => distinct.indexOf(value)), 'int'));
  if (counts) result.push(new NdArray(distinct.map((value) => values.filter((item) => item === value).length), 'int'));
  return result.length === 1 ? result[0] : new Tuple(result);
}

function accumulate(value, operation, line) {
  const array = toArray(value, line);
  let running = null;
  return new NdArray(array.values.map((item) => {
    running = running === null ? Number(item) : operation(running, Number(item));
    return running;
  }), array.type === 'bool' ? 'int' : array.type);
}

const dot = (a, b, line) => {
  if (isNumeric(a) || isNumeric(b)) return binary('*', a, b, line);
  const left = numbers(a, line);
  const right = numbers(b, line);
  if (left.length !== right.length) fail(`These two arrays have different sizes: ${left.length} and ${right.length}.`, line);
  return total(left.map((item, i) => item * right[i]));
};

const TYPES = {
  float: new Callable('float', ([value], named, line) => toFloat(value, line), 'float'),
  int: new Callable('int', ([value], named, line) => toInt(value, line), 'int'),
  bool: new Callable('bool', ([value], named, line) => truthy(value ?? null, line), 'bool'),
};

function toFloat(value, line) {
  if (value === undefined) return 0;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (/^[+-]?inf(inity)?$/.test(text)) return text.startsWith('-') ? -Infinity : Infinity;
    if (text === 'nan') return NaN;
    if (text !== '' && Number.isFinite(Number(text))) return Number(text);
    return fail(`"${value}" isn't a number.`, line);
  }
  return number(value, line);
}

function toInt(value, line) {
  const result = toFloat(value, line);
  if (Number.isNaN(result)) fail('ValueError: NaN can\'t become a whole number.', line);
  if (!Number.isFinite(result)) fail('OverflowError: infinity can\'t become a whole number.', line);
  return Math.trunc(result);
}

const numpyType = (name, type) => [name, new Callable(name, ([value], named, line) => {
  if (isSequence(value)) return cast(toArray(value, line), type);
  return TYPES[type].call([value], named, line);
}, type)];

const ELEMENTWISE = {
  abs: [Math.abs, 'same'], absolute: [Math.abs, 'same'], fabs: [Math.abs], exp: [Math.exp], expm1: [Math.expm1],
  log: [Math.log], log2: [Math.log2], log10: [Math.log10], log1p: [Math.log1p], sqrt: [Math.sqrt], square: [(x) => x * x, 'same'],
  sin: [Math.sin], cos: [Math.cos], tan: [Math.tan], arctan: [Math.atan], tanh: [Math.tanh], floor: [Math.floor],
  ceil: [Math.ceil], trunc: [Math.trunc], sign: [Math.sign, 'same'], reciprocal: [(x) => 1 / x], cbrt: [Math.cbrt],
  negative: [(x) => -x, 'same'], isnan: [Number.isNaN, 'bool'], isfinite: [Number.isFinite, 'bool'],
  isinf: [(x) => x === Infinity || x === -Infinity, 'bool'], logical_not: [(x) => x === 0, 'bool'],
  sigmoid: [(x) => 1 / (1 + Math.exp(-x))], relu: [(x) => Math.max(0, x)],
};

const PAIRWISE = {
  maximum: [(x, y) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : Math.max(x, y)), 'same'],
  minimum: [(x, y) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : Math.min(x, y)), 'same'],
  fmax: [(x, y) => (Number.isNaN(x) ? y : Number.isNaN(y) ? x : Math.max(x, y))],
  fmin: [(x, y) => (Number.isNaN(x) ? y : Number.isNaN(y) ? x : Math.min(x, y))],
  logical_and: [(x, y) => x !== 0 && y !== 0, 'bool'], logical_or: [(x, y) => x !== 0 || y !== 0, 'bool'],
  logical_xor: [(x, y) => (x !== 0) !== (y !== 0), 'bool'], hypot: [Math.hypot],
};

const OPERATORS = {
  add: '+', subtract: '-', multiply: '*', divide: '/', true_divide: '/', floor_divide: '//', mod: '%', remainder: '%',
  power: '**', pow: '**', float_power: '**', greater: '>', greater_equal: '>=', less: '<', less_equal: '<=', equal: '==', not_equal: '!=',
  gt: '>', ge: '>=', lt: '<', le: '<=', eq: '==', ne: '!=', sub: '-', mul: '*', div: '/',
};

function shared(prefix) {
  const members = new Map();
  const add = (name, callable) => members.set(name, callable);
  Object.entries(ELEMENTWISE).forEach(([name, [operation, type]]) => add(name, unary(`${prefix}.${name}`, operation, type)));
  Object.entries(PAIRWISE).forEach(([name, [operation, type]]) => add(name, binaryFunction(`${prefix}.${name}`, operation, type)));
  Object.entries(OPERATORS).forEach(([name, operator]) => add(name, operatorFunction(`${prefix}.${name}`, operator)));
  Object.entries(REDUCERS).forEach(([name, reducer]) => add(name, reduction(`${prefix}.${name}`, reducer)));
  add('amax', members.get('max'));
  add('amin', members.get('min'));
  [['float32', 'float'], ['float64', 'float'], ['float16', 'float'], ['float', 'float'], ['double', 'float'], ['int64', 'int'],
    ['int32', 'int'], ['int16', 'int'], ['int8', 'int'], ['uint8', 'int'], ['uint16', 'int'], ['int', 'int'], ['long', 'int'],
    ['bool_', 'bool'], ['bool', 'bool']]
    .forEach(([name, type]) => { const [key, callable] = numpyType(name, type); add(key, callable); });
  const fromList = define(`${prefix}.array`, [A, DTYPE, ['device', null], ['copy', null]], ({ a, dtype }, line) => cast(toArray(a, line), dtypeOf(dtype, line)));
  ['array', 'asarray', 'tensor', 'as_tensor', 'copy', 'ascontiguousarray', 'from_numpy', 'FloatTensor'].forEach((name) => add(name, fromList));
  add('zeros', constantArray(`${prefix}.zeros`, 0));
  add('empty', constantArray(`${prefix}.empty`, 0));
  add('ones', constantArray(`${prefix}.ones`, 1));
  add('zeros_like', constantLike(`${prefix}.zeros_like`, 0));
  add('empty_like', constantLike(`${prefix}.empty_like`, 0));
  add('ones_like', constantLike(`${prefix}.ones_like`, 1));
  add('full', define(`${prefix}.full`, [['shape', REQUIRED, 'size'], ['fill_value', REQUIRED], DTYPE], ({ shape, fill_value: value, dtype }, line) =>
    cast(new NdArray(new Array(size(shape, line)).fill(number(value, line)), 'float'), dtypeOf(dtype, line) ?? 'float')));
  add('full_like', define(`${prefix}.full_like`, [A, ['fill_value', REQUIRED], DTYPE], ({ a, fill_value: value, dtype }, line) => {
    const model = toArray(a, line);
    return cast(new NdArray(new Array(model.values.length).fill(number(value, line)), 'float'), dtypeOf(dtype, line) ?? model.type);
  }));
  add('arange', define(`${prefix}.arange`, [['start', REQUIRED], ['stop', null, 'end'], ['step', 1], DTYPE], (options, line) =>
    cast(arange(options, line), dtypeOf(options.dtype, line))));
  add('linspace', define(`${prefix}.linspace`, [['start', REQUIRED], ['stop', REQUIRED, 'end'], ['num', 50, 'steps']], ({ start, stop, num }, line) => {
    const length = size(num, line);
    const from = number(start, line);
    const gap = length > 1 ? (number(stop, line) - from) / (length - 1) : 0;
    return new NdArray(Array.from({ length }, (_, i) => (i === length - 1 && length > 1 ? number(stop, line) : from + gap * i)));
  }));
  add('clip', define(`${prefix}.clip`, [A, ['a_min', null, 'min'], ['a_max', null, 'max']], ({ a, a_min: low, a_max: high }, line) => clip(a, low, high, line)));
  add('clamp', members.get('clip'));
  add('where', define(`${prefix}.where`, [['condition', REQUIRED], ['yes', undefined, 'x'], ['no', undefined, 'y']], ({ condition, yes, no }, line) => where(condition, yes, no, line)));
  add('round', define(`${prefix}.round`, [A, ['decimals', 0]], ({ a, decimals }, line) => elementwise((x) => roundHalfEven(x, integer(decimals, line)), 'same')(a, line)));
  add('around', members.get('round'));
  add('rint', members.get('round'));
  add('any', define(`${prefix}.any`, [A, AXIS], ({ a }, line) => toArray(a, line).values.some(Boolean)));
  add('all', define(`${prefix}.all`, [A, AXIS], ({ a }, line) => toArray(a, line).values.every(Boolean)));
  add('count_nonzero', define(`${prefix}.count_nonzero`, [A, AXIS], ({ a }, line) => toArray(a, line).values.filter(Boolean).length));
  add('quantile', define(`${prefix}.quantile`, [A, ['q', REQUIRED], AXIS], ({ a, q }, line) => elementwise((x) => quantile(filled(numbers(a, line), 'The quantile', line), x))(q, line)));
  add('percentile', define(`${prefix}.percentile`, [A, ['q', REQUIRED], AXIS], ({ a, q }, line) => elementwise((x) => quantile(filled(numbers(a, line), 'The percentile', line), x / 100))(q, line)));
  add('average', define(`${prefix}.average`, [A, AXIS, ['weights', null]], ({ a, weights }, line) => {
    const values = filled(numbers(a, line), 'The average', line);
    if (weights === null) return average(values);
    const share = numbers(weights, line);
    if (total(share) === 0) fail('The weights of this average add up to zero.', line);
    return dot(a, weights, line) / total(share);
  }));
  add('dot', define(`${prefix}.dot`, [A, ['b', REQUIRED, 'other']], ({ a, b }, line) => dot(a, b, line)));
  add('inner', members.get('dot'));
  add('cumsum', define(`${prefix}.cumsum`, [A, AXIS], ({ a }, line) => accumulate(a, (x, y) => x + y, line)));
  add('cumprod', define(`${prefix}.cumprod`, [A, AXIS], ({ a }, line) => accumulate(a, (x, y) => x * y, line)));
  add('diff', define(`${prefix}.diff`, [A], ({ a }, line) => {
    const { values, type } = toArray(a, line);
    return new NdArray(values.slice(1).map((value, i) => value - values[i]), type);
  }));
  add('flip', define(`${prefix}.flip`, [A, ['axis', null, 'dims']], ({ a }, line) => new NdArray(toArray(a, line).values.slice().reverse(), toArray(a, line).type)));
  add('flatnonzero', define(`${prefix}.flatnonzero`, [A], ({ a }, line) => indicesWhere(a, line)));
  add('unique', define(`${prefix}.unique`, [A, ['return_index', false], ['return_inverse', false], ['return_counts', false]], unique));
  add('isin', define(`${prefix}.isin`, [A, ['b', REQUIRED, 'test_elements']], ({ a, b }, line) => {
    const set = new Set(numbers(b, line));
    return new NdArray(numbers(a, line).map((item) => set.has(item)), 'bool');
  }));
  add('concatenate', define(`${prefix}.concatenate`, [['arrays', REQUIRED, 'tensors'], AXIS], ({ arrays }, line) => {
    const parts = sequence(arrays, line).map((part) => toArray(part, line));
    return new NdArray(parts.flatMap((part) => part.values), parts.every((part) => part.type === parts[0].type) ? parts[0].type : 'float');
  }));
  add('cat', members.get('concatenate'));
  add('append', define(`${prefix}.append`, [A, ['values', REQUIRED], AXIS], ({ a, values }, line) => new NdArray([...numbers(a, line), ...numbers(values, line)])));
  add('isclose', define(`${prefix}.isclose`, [A, ['b', REQUIRED, 'other'], ['rtol', 1e-5], ['atol', 1e-8]], ({ a, b, rtol, atol }, line) =>
    pairwise((x, y) => x === y || Math.abs(x - y) <= atol + rtol * Math.abs(y), 'bool')(a, b, line)));
  add('softmax', define(`${prefix}.softmax`, [A, AXIS], ({ a }, line) => softmax(a, line)));
  [['pi', Math.PI], ['e', Math.E], ['inf', Infinity], ['Inf', Infinity], ['nan', NaN], ['NaN', NaN]].forEach(([name, value]) => add(name, value));
  return members;
}

function numpyModule() {
  const members = shared('np');
  members.set('std', spread('np.std', true, 0));
  members.set('var', spread('np.var', false, 0));
  members.set('sort', define('np.sort', [A, AXIS, ['kind', null]], ({ a }, line) => {
    const array = toArray(a, line);
    return new NdArray(order(array.values.map(Number)).map((i) => array.values[i]), array.type);
  }));
  members.set('argsort', define('np.argsort', [A, AXIS, ['kind', null]], ({ a }, line) => new NdArray(order(numbers(a, line)), 'int')));
  members.set('argpartition', define('np.argpartition', [A, ['kth', REQUIRED], AXIS], ({ a }, line) => new NdArray(order(numbers(a, line)), 'int')));
  members.set('nonzero', define('np.nonzero', [A], ({ a }, line) => new Tuple([indicesWhere(a, line)])));
  members.set('nan_to_num', define('np.nan_to_num', [A, ['copy', true], ['nan', 0], ['posinf', null], ['neginf', null]], ({ a, nan, posinf, neginf }, line) =>
    elementwise((x) => {
      if (Number.isNaN(x)) return Number(nan);
      if (x === Infinity) return posinf === null ? Number.MAX_VALUE : Number(posinf);
      if (x === -Infinity) return neginf === null ? -Number.MAX_VALUE : Number(neginf);
      return x;
    })(a, line)));
  [['nansum', 'sum'], ['nanmean', 'mean'], ['nanmax', 'max'], ['nanmin', 'min'], ['nanmedian', 'median']].forEach(([name, base]) => {
    members.set(name, define(`np.${name}`, [A, AXIS], ({ a }, line) => REDUCERS[base](numbers(a, line).filter((value) => !Number.isNaN(value)), line)));
  });
  members.set('linalg', new Module('np.linalg', new Map([
    ['norm', define('np.linalg.norm', [A, ['ord', null], AXIS], ({ a, ord }, line) => norm(a, ord, line))],
  ])));
  members.set('ndarray', new Callable('np.ndarray', (args, named, line) => fail('Use np.array to create an array.', line), 'array'));
  return new Module('numpy', members);
}

function torchModule() {
  const members = shared('torch');
  members.set('std', spread('torch.std', true, 1));
  members.set('var', spread('torch.var', false, 1));
  members.set('median', define('torch.median', [A, AXIS], ({ a }, line) => {
    const values = filled(numbers(a, line), 'The median', line).sort((x, y) => x - y);
    return values[Math.floor((values.length - 1) / 2)];
  }));
  members.set('sort', define('torch.sort', [A, AXIS, ['descending', false]], ({ a, descending }, line) => topk(a, toArray(a, line).values.length, truthy(descending), line)));
  members.set('argsort', define('torch.argsort', [A, AXIS, ['descending', false]], ({ a, descending }, line) => new NdArray(order(numbers(a, line), truthy(descending)), 'int')));
  members.set('topk', define('torch.topk', [A, ['k', REQUIRED], AXIS, ['largest', true]], ({ a, k, largest }, line) => topk(a, k, truthy(largest), line)));
  members.set('nonzero', define('torch.nonzero', [A, ['as_tuple', false]], ({ a }, line) => indicesWhere(a, line)));
  members.set('nan_to_num', numpyModule().members.get('nan_to_num'));
  members.set('norm', define('torch.norm', [A, ['p', null]], ({ a, p }, line) => norm(a, p, line)));
  const functional = new Module('torch.nn.functional', new Map([
    ['softmax', members.get('softmax')], ['relu', members.get('relu')], ['sigmoid', members.get('sigmoid')],
    ['normalize', define('F.normalize', [A, ['p', 2], AXIS, ['eps', 1e-12]], ({ a, p, eps }, line) =>
      binary('/', toArray(a, line), Math.max(norm(a, p, line), eps), line))],
  ]));
  members.set('nn', new Module('torch.nn', new Map([['functional', functional]])));
  members.set('Tensor', new Callable('torch.Tensor', ([value], named, line) => cast(toArray(value, line), 'float'), 'array'));
  return new Module('torch', members);
}

function mathModule() {
  const domain = (name, operation, allowed) => define(`math.${name}`, [['x', REQUIRED]], ({ x }, line) => {
    const value = number(x, line);
    if (!allowed(value)) fail(`ValueError: math.${name}(${value}) has no answer.`, line);
    const result = operation(value);
    if (!Number.isFinite(result) && Number.isFinite(value)) fail(`OverflowError: math.${name}(${value}) is too big.`, line);
    return result;
  });
  const any = () => true;
  const members = new Map([
    ['exp', domain('exp', Math.exp, any)], ['expm1', domain('expm1', Math.expm1, any)], ['sqrt', domain('sqrt', Math.sqrt, (x) => !(x < 0))],
    ['log2', domain('log2', Math.log2, (x) => !(x <= 0))], ['log10', domain('log10', Math.log10, (x) => !(x <= 0))],
    ['log1p', domain('log1p', Math.log1p, (x) => !(x <= -1))], ['floor', domain('floor', Math.floor, Number.isFinite)],
    ['ceil', domain('ceil', Math.ceil, Number.isFinite)], ['trunc', domain('trunc', Math.trunc, Number.isFinite)],
    ['fabs', domain('fabs', Math.abs, any)], ['tanh', domain('tanh', Math.tanh, any)], ['sin', domain('sin', Math.sin, any)],
    ['cos', domain('cos', Math.cos, any)], ['atan', domain('atan', Math.atan, any)],
    ['isnan', define('math.isnan', [['x', REQUIRED]], ({ x }, line) => Number.isNaN(number(x, line)))],
    ['isinf', define('math.isinf', [['x', REQUIRED]], ({ x }, line) => Math.abs(number(x, line)) === Infinity)],
    ['isfinite', define('math.isfinite', [['x', REQUIRED]], ({ x }, line) => Number.isFinite(number(x, line)))],
    ['log', define('math.log', [['x', REQUIRED], ['base', null]], ({ x, base }, line) => {
      const value = number(x, line);
      if (value <= 0) fail(`ValueError: math.log(${value}) has no answer.`, line);
      return base === null ? Math.log(value) : Math.log(value) / Math.log(number(base, line));
    })],
    ['pow', define('math.pow', [['x', REQUIRED], ['y', REQUIRED]], ({ x, y }, line) => binary('**', number(x, line), number(y, line), line))],
    ['hypot', define('math.hypot', [['x', REQUIRED], ['y', REQUIRED]], ({ x, y }, line) => Math.hypot(number(x, line), number(y, line)))],
    ['fsum', define('math.fsum', [['x', REQUIRED]], ({ x }, line) => total(numbers(x, line)))],
    ['isclose', define('math.isclose', [['a', REQUIRED], ['b', REQUIRED], ['rel_tol', 1e-9], ['abs_tol', 0]], ({ a, b, rel_tol: relative, abs_tol: absolute }) =>
      Math.abs(a - b) <= Math.max(relative * Math.max(Math.abs(a), Math.abs(b)), absolute))],
    ['pi', Math.PI], ['e', Math.E], ['inf', Infinity], ['nan', NaN],
  ]);
  return new Module('math', members);
}

function statisticsModule() {
  const over = (name, reducer) => [name, define(`statistics.${name}`, [['data', REQUIRED]], ({ data }, line) => reducer(filled(numbers(data, line), 'This', line)))];
  return new Module('statistics', new Map([
    over('mean', average), over('fmean', average), over('median', (values) => quantile(values, 0.5)),
    over('pstdev', (values) => Math.sqrt(variance(values, 0))), over('stdev', (values) => Math.sqrt(variance(values, 1))),
    over('pvariance', (values) => variance(values, 0)), over('variance', (values) => variance(values, 1)),
  ]));
}

export function createModules() {
  const numpy = numpyModule();
  const torch = torchModule();
  const silent = new Module('logging', new Map(), true);
  const typing = new Module('typing', new Map(), true);
  return {
    __proto__: null,
    numpy, np: numpy, torch, math: mathModule(), statistics: statisticsModule(), logging: silent, typing,
    F: torch.members.get('nn').members.get('functional'),
    bittensor: new Module('bittensor', new Map([['logging', silent], ['Synapse', silent]])),
  };
}

const methodOf = (table, name) => {
  const callable = table.get(name);
  return (self, args, named, line) => callable.call([self, ...args], named, line);
};

function arrayMethods(modules) {
  const table = modules.numpy.members;
  const torch = modules.torch.members;
  const methods = new Map();
  ['sum', 'mean', 'median', 'prod', 'max', 'min', 'ptp', 'argmax', 'argmin', 'std', 'var', 'any', 'all', 'cumsum', 'cumprod', 'clip', 'clamp',
    'round', 'dot', 'nonzero', 'argsort', 'copy', 'nan_to_num', 'abs', 'exp', 'log', 'log2', 'log10', 'log1p', 'sqrt', 'square', 'floor', 'ceil', 'tanh', 'sign',
    'sigmoid', 'pow', 'softmax', 'isnan', 'isfinite', 'isinf', 'quantile', 'unique', 'gt', 'ge', 'lt', 'le', 'eq', 'ne', 'add', 'sub', 'mul', 'div']
    .forEach((name) => methods.set(name, methodOf(table, name)));
  ['topk', 'norm'].forEach((name) => methods.set(name, methodOf(torch, name)));
  const same = (self) => new NdArray(self.values.slice(), self.type);
  ['flatten', 'ravel', 'squeeze', 'clone', 'detach', 'cpu', 'numpy', 'view', 'reshape', 'contiguous'].forEach((name) => methods.set(name, same));
  methods.set('to', (self, args, named, line) => cast(self, args[0] instanceof Callable ? dtypeOf(args[0], line) : null));
  methods.set('float', (self) => cast(self, 'float'));
  methods.set('double', (self) => cast(self, 'float'));
  methods.set('int', (self) => cast(self, 'int'));
  methods.set('long', (self) => cast(self, 'int'));
  methods.set('bool', (self) => cast(self, 'bool'));
  methods.set('astype', (self, args, named, line) => cast(self, dtypeOf(args[0] ?? named[0]?.value ?? null, line)));
  methods.set('tolist', (self) => self.values.slice());
  methods.set('numel', (self) => self.values.length);
  methods.set('item', (self, args, named, line) => (args.length ? self.values[integer(args[0], line)] : number(self, line)));
  methods.set('fill', (self, [value], named, line) => { self.values.fill(number(value, line)); return null; });
  methods.set('sort', (self) => {
    const sorted = order(self.values.map(Number)).map((i) => self.values[i]);
    sorted.forEach((value, i) => { self.values[i] = value; });
    return null;
  });
  return methods;
}

const listMethods = new Map([
  ['append', (self, [value], named, line) => {
    bounded(self.length + 1, line);
    self.push(value);
    return null;
  }],
  ['extend', (self, [items], named, line) => {
    const added = sequence(items, line).slice();
    bounded(self.length + added.length, line);
    added.forEach((item) => self.push(item));
    return null;
  }],
  ['insert', (self, [at, value], named, line) => {
    bounded(self.length + 1, line);
    self.splice(integer(at, line), 0, value);
    return null;
  }],
  ['pop', (self, [at = -1], named, line) => {
    if (self.length === 0) fail('IndexError: pop from an empty list.', line);
    return self.splice(integer(at, line), 1)[0];
  }],
  ['index', (self, [value], named, line) => {
    const at = self.indexOf(value);
    return at >= 0 ? at : fail(`ValueError: ${value} isn't in the list.`, line);
  }],
  ['count', (self, [value]) => self.filter((item) => item === value).length],
  ['reverse', (self) => { self.reverse(); return null; }],
  ['copy', (self) => self.slice()],
  ['clear', (self) => { self.length = 0; return null; }],
]);

const dictMethods = new Map([
  ['get', (self, [key, fallback = null]) => (self.map.has(key) ? self.map.get(key) : fallback)],
  ['keys', (self) => [...self.map.keys()]],
  ['values', (self) => [...self.map.values()]],
  ['items', (self) => [...self.map.entries()].map((entry) => new Tuple(entry))],
  ['update', (self, [other]) => { other.map.forEach((value, key) => self.map.set(key, value)); return null; }],
  ['pop', (self, [key, fallback], named, line) => {
    if (!self.map.has(key)) return fallback === undefined ? fail(`KeyError: "${key}" isn't in this dict.`, line) : fallback;
    const value = self.map.get(key);
    self.map.delete(key);
    return value;
  }],
  ['setdefault', (self, [key, fallback = null]) => {
    if (!self.map.has(key)) self.map.set(key, fallback);
    return self.map.get(key);
  }],
  ['copy', (self) => new Dict([...self.map.entries()])],
]);

const setMethods = new Map([['add', (self, [value]) => { self.set.add(value); return null; }]]);
const textMethods = new Map([['format', (self) => self], ['lower', (self) => self.toLowerCase()], ['upper', (self) => self.toUpperCase()], ['strip', (self) => self.trim()]]);

export function createMethods(modules) {
  const arrays = arrayMethods(modules);
  return (value) => {
    if (value instanceof NdArray) return arrays;
    if (Array.isArray(value)) return listMethods;
    if (value instanceof Dict) return dictMethods;
    if (value instanceof PySet) return setMethods;
    if (typeof value === 'string') return textMethods;
    if (isNumeric(value)) {
      return new Map([['item', (self) => self], ['item_', (self) => self], ['float', (self) => Number(self)],
        ['round', (self, args, named, line) => roundHalfEven(Number(self), args.length ? integer(args[0], line) : 0)]]);
    }
    return new Map();
  };
}

export function createBuiltins(callFunction) {
  const builtins = new Map(Object.entries(TYPES));
  const add = (name, spec, body) => builtins.set(name, define(name, spec, body));
  const extreme = (name, better) => builtins.set(name, new Callable(name, (args, named, line) => {
    const key = named.find((option) => option.name === 'key')?.value ?? null;
    const fallback = named.find((option) => option.name === 'default');
    const items = args.length === 1 ? sequence(args[0], line) : args;
    if (items.length === 0) return fallback ? fallback.value : fail(`ValueError: ${name}() of nothing.`, line);
    const rank = (item) => (key ? callFunction(key, [item], line) : item);
    return items.reduce((best, item) => (truthy(compare(better, rank(item), rank(best), line), line) ? item : best));
  }));
  extreme('max', '>');
  extreme('min', '<');
  add('len', [['value', REQUIRED]], ({ value }, line) => {
    if (isNumeric(value) || value === null) fail(`TypeError: ${described(value)} has no len().`, line);
    return sequence(value, line).length;
  });
  builtins.set('range', new Callable('range', (args, named, line) => arange({ start: args[0], stop: args[1] ?? null, step: args[2] ?? 1 }, line).values));
  add('sum', [['values', REQUIRED], ['start', 0]], ({ values, start }, line) => sequence(values, line).reduce((acc, value) => binary('+', acc, value, line), start));
  add('abs', [['x', REQUIRED]], ({ x }, line) => elementwise(Math.abs, 'same')(x, line));
  add('round', [['x', REQUIRED], ['ndigits', 0]], ({ x, ndigits }, line) => elementwise((value) => roundHalfEven(value, ndigits === null ? 0 : integer(ndigits, line)), 'same')(x, line));
  add('pow', [['x', REQUIRED], ['y', REQUIRED]], ({ x, y }, line) => binary('**', x, y, line));
  add('divmod', [['x', REQUIRED], ['y', REQUIRED]], ({ x, y }, line) => new Tuple([binary('//', x, y, line), binary('%', x, y, line)]));
  add('sorted', [['values', REQUIRED], ['key', null], ['reverse', false]], ({ values, key, reverse }, line) => {
    const ranked = sequence(values, line).map((item) => [key ? callFunction(key, [item], line) : item, item]);
    const less = (a, b) => truthy(compare('<', a, b, line), line);
    ranked.sort(([a], [b]) => {
      const [x, y] = [a, b].map((item) => (item instanceof Tuple ? item.items : [item]));
      const at = x.findIndex((item, i) => item !== y[i]);
      if (at < 0) return 0;
      return (less(x[at], y[at]) ? -1 : less(y[at], x[at]) ? 1 : 0) * (reverse ? -1 : 1);
    });
    return ranked.map(([, item]) => item);
  });
  add('enumerate', [['values', REQUIRED], ['start', 0]], ({ values, start }, line) => sequence(values, line).map((item, i) => new Tuple([i + start, item])));
  builtins.set('zip', new Callable('zip', (args, named, line) => {
    const lists = args.map((value) => sequence(value, line));
    const length = lists.length ? Math.min(...lists.map((list) => list.length)) : 0;
    return Array.from({ length }, (_, i) => new Tuple(lists.map((list) => list[i])));
  }));
  builtins.set('map', new Callable('map', ([fn, ...lists], named, line) => {
    const rows = builtins.get('zip').call(lists, [], line);
    return rows.map((row) => callFunction(fn, row.items, line));
  }));
  add('filter', [['fn', REQUIRED], ['values', REQUIRED]], ({ fn, values }, line) => sequence(values, line).filter((item) => truthy(fn === null ? item : callFunction(fn, [item], line), line)));
  add('list', [['values', []]], ({ values }, line) => sequence(values, line).slice());
  add('tuple', [['values', []]], ({ values }, line) => new Tuple(sequence(values, line).slice()));
  add('set', [['values', []]], ({ values }, line) => new PySet(sequence(values, line)));
  add('dict', [['values', []]], ({ values }, line) => new Dict(values instanceof Dict ? [...values.map] : sequence(values, line).map((pair) => sequence(pair, line))));
  add('reversed', [['values', REQUIRED]], ({ values }, line) => sequence(values, line).slice().reverse());
  add('any', [['values', REQUIRED]], ({ values }, line) => sequence(values, line).some((item) => truthy(item, line)));
  add('all', [['values', REQUIRED]], ({ values }, line) => sequence(values, line).every((item) => truthy(item, line)));
  add('str', [['value', '']], ({ value }) => (typeof value === 'string' ? value : isNumeric(value) ? String(value) : typeName(value)));
  add('isinstance', [['value', REQUIRED], ['kind', REQUIRED]], ({ value, kind }) => {
    const kinds = kind instanceof Tuple ? kind.items : [kind];
    return kinds.some((item) => {
      if (item === builtins.get('list')) return Array.isArray(value);
      if (item === builtins.get('dict')) return value instanceof Dict;
      if (item === builtins.get('tuple')) return value instanceof Tuple;
      if (item === builtins.get('str')) return typeof value === 'string';
      if (item?.type === 'array') return value instanceof NdArray;
      if (item?.type === 'bool') return typeof value === 'boolean';
      if (item?.type === 'int') return typeof value === 'number' && Number.isInteger(value);
      return item?.type === 'float' && typeof value === 'number';
    });
  });
  builtins.set('print', new Callable('print', () => null));
  ['ValueError', 'TypeError', 'Exception', 'RuntimeError', 'AssertionError', 'ZeroDivisionError'].forEach((name) => {
    builtins.set(name, new Callable(name, ([message = '']) => `${name}: ${message}`));
  });
  return builtins;
}
