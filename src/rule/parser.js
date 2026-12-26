import { fail } from './errors.js';
import { dedent, tokenize } from './tokenizer.js';

const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or',
  'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);
const AUGMENTED = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=']);
const COMPARISONS = new Set(['<', '>', '==', '!=', '<=', '>=']);
const BINARY = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '//', '%', '@']];
const HINT = 'Paste only the function that turns measurements into scores.';

class Parser {
  constructor(source) {
    this.source = dedent(source);
    this.tokens = tokenize(this.source);
    this.position = 0;
  }

  get token() { return this.tokens[this.position]; }

  peek(offset = 1) { return this.tokens[Math.min(this.position + offset, this.tokens.length - 1)]; }

  next() {
    const { token } = this;
    if (token.type !== 'end') this.position += 1;
    return token;
  }

  is(value) { return (this.token.type === 'op' || this.token.type === 'name') && this.token.value === value; }

  accept(value) {
    if (!this.is(value)) return false;
    this.position += 1;
    return true;
  }

  expect(value) {
    if (this.accept(value)) return;
    const found = this.token.type === 'newline' || this.token.type === 'end' ? 'the end of the line' : `"${this.token.value}"`;
    fail(`Expected "${value}" and found ${found}.`, this.token.line);
  }

  name() {
    const { token } = this;
    if (token.type !== 'name' || KEYWORDS.has(token.value)) fail(`Expected a name and found "${String(token.value).trim() || 'the end of the line'}".`, token.line);
    this.position += 1;
    return token.value;
  }

  module() {
    const body = [];
    while (this.token.type !== 'end') {
      if (this.token.type === 'indent') fail('This line is indented for no reason.', this.token.line);
      body.push(...this.statement());
    }
    return { kind: 'Module', body, line: 1, source: this.source };
  }

  block() {
    this.expect(':');
    if (this.token.type !== 'newline') return this.simpleLine();
    this.next();
    if (this.token.type !== 'indent') fail('An indented block is missing here.', this.token.line);
    this.next();
    const body = [];
    while (this.token.type !== 'dedent' && this.token.type !== 'end') body.push(...this.statement());
    if (this.token.type === 'dedent') this.next();
    return body;
  }

  statement() {
    const { token } = this;
    const { line } = token;
    if (this.is('@')) {
      while (this.token.type !== 'newline') this.next();
      this.next();
      return this.statement();
    }
    if (token.type === 'name') {
      switch (token.value) {
        case 'def': return [this.definition()];
        case 'if': return [this.conditional()];
        case 'for': return [this.loop()];
        case 'while': {
          this.next();
          const test = this.expression();
          return [{ kind: 'While', test, body: this.block(), line }];
        }
        case 'try': return [this.attempt()];
        case 'with': {
          this.next();
          while (!this.is(':')) {
            if (this.token.type === 'newline') fail('Expected ":" at the end of this line.', line);
            this.next();
          }
          return this.block();
        }
        case 'class': return fail(`Classes aren't supported here. ${HINT}`, line);
        case 'async': return fail(`Async code isn't supported here. ${HINT}`, line);
        default:
      }
    }
    return this.simpleLine();
  }

  simpleLine() {
    const statements = [this.simple()];
    while (this.accept(';')) if (this.token.type !== 'newline') statements.push(this.simple());
    if (this.token.type !== 'newline') fail(`We can't read this line from "${this.token.value}" on.`, this.token.line);
    this.next();
    return statements;
  }

  simple() {
    const { line, value, type } = this.token;
    if (type === 'name') {
      switch (value) {
        case 'pass': this.next(); return { kind: 'Pass', line };
        case 'break': this.next(); return { kind: 'Break', line };
        case 'continue': this.next(); return { kind: 'Continue', line };
        case 'return': {
          this.next();
          const { start } = this.token;
          const result = this.token.type === 'newline' || this.is(';') ? null : this.expressionList();
          return { kind: 'Return', value: result, line, start, end: this.peek(-1).end };
        }
        case 'import': case 'from': return this.importing();
        case 'assert': {
          this.next();
          const test = this.expression();
          const message = this.accept(',') ? this.expression() : null;
          return { kind: 'Assert', test, message, line };
        }
        case 'raise': {
          this.next();
          const error = this.token.type === 'newline' ? null : this.expression();
          return { kind: 'Raise', error, line };
        }
        case 'global': case 'nonlocal': case 'del': case 'yield': case 'await':
          return fail(`"${value}" isn't supported here. ${HINT}`, line);
        default:
      }
    }
    const first = this.expressionList();
    if (this.token.type === 'op' && AUGMENTED.has(this.token.value)) {
      const operator = this.next().value.slice(0, -1);
      this.target(first);
      return { kind: 'AugAssign', target: first, operator, value: this.expressionList(), line };
    }
    if (this.is(':')) {
      this.next();
      this.expression();
      if (!this.accept('=')) return { kind: 'Pass', line };
      this.target(first);
      return { kind: 'Assign', targets: [first], value: this.expressionList(), line };
    }
    if (!this.is('=')) return { kind: 'Expression', value: first, line };
    const chain = [first];
    while (this.accept('=')) chain.push(this.expressionList());
    const assigned = chain.pop();
    chain.forEach((target) => this.target(target));
    return { kind: 'Assign', targets: chain, value: assigned, line };
  }

  target(node) {
    if (node.kind === 'Tuple' || node.kind === 'List') node.items.forEach((item) => this.target(item));
    else if (!['Name', 'Subscript', 'Attribute'].includes(node.kind)) fail("You can't assign to this.", node.line);
  }

  importing() {
    const { line } = this.token;
    const names = [];
    const dotted = () => {
      const parts = [this.name()];
      while (this.accept('.')) parts.push(this.name());
      return parts;
    };
    if (this.accept('import')) {
      do {
        const path = dotted();
        const alias = this.accept('as') ? this.name() : null;
        names.push({ path, alias: alias ?? path[0], whole: alias !== null });
      } while (this.accept(','));
    } else {
      this.expect('from');
      const path = this.accept('.') ? ['.'] : dotted();
      this.expect('import');
      const open = this.accept('(');
      if (this.accept('*')) names.push({ path, alias: '*', whole: true });
      else {
        do {
          if (this.is(')')) break;
          const member = this.name();
          names.push({ path: [...path, member], alias: this.accept('as') ? this.name() : member, whole: true });
        } while (this.accept(','));
      }
      if (open) this.expect(')');
    }
    return { kind: 'Import', names, line };
  }

  definition() {
    const { line } = this.token;
    this.expect('def');
    const name = this.name();
    this.expect('(');
    const params = this.parameters(')', true);
    const paramsEnd = this.token.start;
    this.expect(')');
    let returns = null;
    if (this.accept('->')) returns = this.expression();
    const headerEnd = this.token.line;
    const body = this.block();
    return { kind: 'Def', name, params, returns, body, line, headerEnd, paramsEnd };
  }

  parameters(end, annotated) {
    const params = [];
    while (!this.is(end)) {
      const { line } = this.token;
      if (this.accept('**') || this.accept('*')) {
        if (!this.is(',')) fail('"*args" and "**kwargs" say nothing about what is measured. Name each measurement.', line);
      } else if (!this.accept('/')) {
        const name = this.name();
        const annotation = annotated && this.accept(':') ? this.expression() : null;
        params.push({ name, annotation, fallback: this.accept('=') ? this.expression() : null, line });
      }
      if (!this.accept(',')) break;
    }
    return params;
  }

  conditional() {
    const { line } = this.next();
    const test = this.expression();
    const body = this.block();
    let otherwise = [];
    if (this.is('elif')) otherwise = [this.conditional()];
    else if (this.accept('else')) otherwise = this.block();
    return { kind: 'If', test, body, otherwise, line };
  }

  loop() {
    const { line } = this.next();
    const target = this.targetList();
    this.expect('in');
    const iterable = this.expressionList();
    const body = this.block();
    if (this.is('else')) fail('"for ... else" isn\'t supported here.', this.token.line);
    return { kind: 'For', target, iterable, body, line };
  }

  attempt() {
    const { line } = this.next();
    const body = this.block();
    let handler = [];
    while (this.accept('except')) {
      while (!this.is(':')) this.next();
      const block = this.block();
      if (handler.length === 0) handler = block;
    }
    if (this.accept('finally')) handler = [...handler, ...this.block()];
    return { kind: 'Try', body, handler, line };
  }

  targetList() {
    const { line } = this.token;
    const items = [this.postfix()];
    let tuple = false;
    while (this.accept(',')) {
      tuple = true;
      if (this.is('in')) break;
      items.push(this.postfix());
    }
    const node = tuple ? { kind: 'Tuple', items, line } : items[0];
    this.target(node);
    return node;
  }

  expressionList() {
    const { line } = this.token;
    const first = this.expression();
    if (!this.is(',')) return first;
    const items = [first];
    while (this.accept(',')) {
      if (this.token.type === 'newline' || this.is('=') || this.is(')') || this.is(']') || this.is('}')) break;
      items.push(this.expression());
    }
    return { kind: 'Tuple', items, line };
  }

  expression() {
    const { line } = this.token;
    if (this.accept('lambda')) {
      const params = this.parameters(':', false);
      this.expect(':');
      return { kind: 'Lambda', params, body: this.expression(), line };
    }
    const value = this.disjunction();
    if (this.is(':=')) fail('":=" isn\'t supported here. Assign on its own line.', line);
    if (!this.accept('if')) return value;
    const test = this.disjunction();
    this.expect('else');
    return { kind: 'Ternary', test, yes: value, no: this.expression(), line };
  }

  disjunction() { return this.boolean('or', () => this.conjunction()); }

  conjunction() { return this.boolean('and', () => this.negation()); }

  boolean(word, operand) {
    const { line } = this.token;
    const values = [operand()];
    while (this.accept(word)) values.push(operand());
    return values.length === 1 ? values[0] : { kind: 'Boolean', operator: word, values, line };
  }

  negation() {
    const { line } = this.token;
    if (this.accept('not')) return { kind: 'Not', value: this.negation(), line };
    return this.comparison();
  }

  comparison() {
    const { line } = this.token;
    const first = this.binary(0);
    const operators = [];
    const operands = [first];
    for (;;) {
      if (this.token.type === 'op' && COMPARISONS.has(this.token.value)) operators.push(this.next().value);
      else if (this.is('in')) { this.next(); operators.push('in'); }
      else if (this.is('not') && this.peek().value === 'in') { this.next(); this.next(); operators.push('not in'); }
      else if (this.is('is')) { this.next(); operators.push(this.accept('not') ? 'is not' : 'is'); }
      else break;
      operands.push(this.binary(0));
    }
    return operators.length ? { kind: 'Compare', operators, operands, line } : first;
  }

  binary(level) {
    if (level === BINARY.length) return this.unary();
    let left = this.binary(level + 1);
    while (this.token.type === 'op' && BINARY[level].includes(this.token.value)) {
      const { value: operator, line } = this.next();
      left = { kind: 'Binary', operator, left, right: this.binary(level + 1), line };
    }
    return left;
  }

  unary() {
    const { line } = this.token;
    for (const operator of ['-', '+', '~']) {
      if (this.token.type === 'op' && this.accept(operator)) return { kind: 'Unary', operator, value: this.unary(), line };
    }
    return this.power();
  }

  power() {
    const base = this.postfix();
    if (!(this.token.type === 'op' && this.is('**'))) return base;
    const { line } = this.next();
    return { kind: 'Binary', operator: '**', left: base, right: this.unary(), line };
  }

  postfix() {
    let node = this.atom();
    for (;;) {
      const { line } = this.token;
      if (this.token.type !== 'op') return node;
      if (this.accept('.')) node = { kind: 'Attribute', object: node, name: this.name(), line };
      else if (this.accept('(')) node = this.call(node, line);
      else if (this.accept('[')) {
        const index = this.subscript();
        this.expect(']');
        node = { kind: 'Subscript', object: node, index, line };
      } else return node;
    }
  }

  call(callee, line) {
    const args = [];
    const named = [];
    while (!this.is(')')) {
      if (this.is('**')) fail('Unpacking options with "**" isn\'t supported here.', this.token.line);
      if (this.accept('*')) args.push({ kind: 'Spread', value: this.expression(), line });
      else if (this.token.type === 'name' && this.peek().type === 'op' && this.peek().value === '=') {
        const name = this.name();
        this.next();
        named.push({ name, value: this.expression() });
      } else {
        const value = this.expression();
        args.push(this.is('for') ? this.comprehension('list', value, line) : value);
      }
      if (!this.accept(',')) break;
    }
    this.expect(')');
    return { kind: 'Call', callee, args, named, line };
  }

  subscript() {
    const { line } = this.token;
    const part = () => {
      const edge = () => (this.is(':') || this.is(']') || this.is(',') ? null : this.expression());
      const lower = edge();
      if (!this.accept(':')) return lower;
      const upper = edge();
      return { kind: 'Slice', lower, upper, step: this.accept(':') ? edge() : null, line };
    };
    const first = part();
    if (this.is(',')) fail('Tables aren\'t supported here: every measurement has one value per miner.', line);
    if (!first) fail('An index is missing between the brackets.', line);
    return first;
  }

  comprehension(shape, element, line) {
    const clauses = [];
    while (this.accept('for')) {
      const target = this.targetList();
      this.expect('in');
      const iterable = this.disjunction();
      const conditions = [];
      while (this.accept('if')) conditions.push(this.disjunction());
      clauses.push({ target, iterable, conditions });
    }
    return { kind: 'Comprehension', shape, element, clauses, line };
  }

  sequence(end, shape, line) {
    if (this.accept(end)) return { kind: shape === 'list' ? 'List' : 'Tuple', items: [], line };
    const first = this.expression();
    if (this.is('for')) {
      const node = this.comprehension('list', first, line);
      this.expect(end);
      return node;
    }
    const items = [first];
    let comma = false;
    while (this.accept(',')) {
      comma = true;
      if (this.is(end)) break;
      items.push(this.expression());
    }
    this.expect(end);
    if (shape === 'group' && !comma) return first;
    return { kind: shape === 'list' ? 'List' : 'Tuple', items, line };
  }

  braces(line) {
    const entries = [];
    if (this.accept('}')) return { kind: 'Dict', entries, line };
    const key = this.expression();
    if (!this.accept(':')) {
      if (this.is('for')) {
        const node = this.comprehension('set', key, line);
        this.expect('}');
        return node;
      }
      const items = [key];
      while (this.accept(',') && !this.is('}')) items.push(this.expression());
      this.expect('}');
      return { kind: 'Set', items, line };
    }
    const value = this.expression();
    if (this.is('for')) {
      const node = this.comprehension('dict', [key, value], line);
      this.expect('}');
      return node;
    }
    entries.push([key, value]);
    while (this.accept(',') && !this.is('}')) {
      const nextKey = this.expression();
      this.expect(':');
      entries.push([nextKey, this.expression()]);
    }
    this.expect('}');
    return { kind: 'Dict', entries, line };
  }

  atom() {
    const token = this.next();
    const { line, type, value } = token;
    if (type === 'number') return { kind: 'Constant', value, line, start: token.start, end: token.end };
    if (type === 'string') {
      let text = value;
      while (this.token.type === 'string') text += this.next().value;
      return { kind: 'Constant', value: text, line };
    }
    if (type === 'name') {
      if (value === 'True') return { kind: 'Constant', value: true, line };
      if (value === 'False') return { kind: 'Constant', value: false, line };
      if (value === 'None') return { kind: 'Constant', value: null, line };
      if (KEYWORDS.has(value)) fail(`"${value}" can't be used here.`, line);
      return { kind: 'Name', name: value, line };
    }
    if (type === 'op') {
      if (value === '(') return this.sequence(')', 'group', line);
      if (value === '[') return this.sequence(']', 'list', line);
      if (value === '{') return this.braces(line);
      if (value === '...') return { kind: 'Constant', value: null, line };
    }
    return fail(type === 'newline' || type === 'end' ? 'This line ends too early.' : `We can't read "${value}" here.`, line);
  }
}

export function parse(source) {
  return new Parser(source).module();
}
