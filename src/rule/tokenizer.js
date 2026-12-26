import { fail } from './errors.js';

const OPERATORS = [
  '**=', '//=', '>>=', '<<=', '...', '!=', '==', '<=', '>=', '->', ':=', '**', '//', '+=', '-=', '*=', '/=', '%=',
  '&=', '|=', '^=', '@=', '<<', '>>', '+', '-', '*', '/', '%', '@', '&', '|', '^', '~', '<', '>', '(', ')', '[', ']',
  '{', '}', ',', ':', '.', ';', '=',
];
const NUMBER = /^(?:0[xX][\da-fA-F_]+|(?:\d[\d_]*)?\.\d[\d_]*(?:[eE][+-]?\d+)?|\d[\d_]*\.?(?:[eE][+-]?\d+)?)/;
const NAME = /^[\p{L}_][\p{L}\p{N}_]*/u;
const STRING_START = /^([rRbBfFuU]{0,2})("""|'''|"|')/;
const ESCAPES = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '\n': '' };

function indentWidth(text) {
  let width = 0;
  for (const char of text) width = char === '\t' ? (Math.floor(width / 8) + 1) * 8 : width + 1;
  return width;
}

export function dedent(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const margins = lines
    .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'))
    .map((line) => line.match(/^[ \t]*/)[0]);
  if (margins.length === 0) return lines.join('\n');
  let margin = margins[0];
  for (const candidate of margins) while (!candidate.startsWith(margin)) margin = margin.slice(0, -1);
  return lines.map((line) => (line.startsWith(margin) ? line.slice(margin.length) : line)).join('\n');
}

export function tokenize(text) {
  const tokens = [];
  const indents = [0];
  let position = 0;
  let line = 1;
  let depth = 0;
  let lineStart = true;

  const push = (type, value, length = 0) => tokens.push({ type, value, line, start: position, end: position + length });

  const readString = (prefix, quote, start) => {
    const openedAt = line;
    let cursor = start;
    let value = '';
    for (;;) {
      if (cursor >= text.length) fail('This string is never closed.', openedAt);
      if (text.startsWith(quote, cursor)) break;
      const char = text[cursor];
      if (char === '\n' && quote.length === 1) fail('This string is never closed.', openedAt);
      if (char === '\\' && !/r/i.test(prefix)) {
        const next = text[cursor + 1];
        value += ESCAPES[next] ?? `\\${next}`;
        if (next === '\n') line += 1;
        cursor += 2;
        continue;
      }
      if (char === '\n') line += 1;
      value += char;
      cursor += 1;
    }
    tokens.push({ type: 'string', value, line: openedAt, start: position, end: cursor + quote.length });
    return cursor + quote.length;
  };

  while (position < text.length) {
    if (lineStart && depth === 0) {
      const blank = text.slice(position).match(/^[ \t]*(?:#[^\n]*)?(?:\n|$)/);
      if (blank) {
        position += blank[0].length;
        if (blank[0].endsWith('\n')) line += 1;
        if (blank[0].length === 0) break;
        continue;
      }
      const margin = text.slice(position).match(/^[ \t]*/)[0];
      const width = indentWidth(margin);
      position += margin.length;
      if (width > indents[indents.length - 1]) {
        indents.push(width);
        push('indent', width);
      }
      while (width < indents[indents.length - 1]) {
        indents.pop();
        push('dedent', width);
      }
      if (width !== indents[indents.length - 1]) fail('The indentation here does not match any line above.', line);
      lineStart = false;
    }
    const char = text[position];
    if (char === '\n') {
      position += 1;
      if (depth === 0) {
        push('newline', '\n');
        lineStart = true;
      }
      line += 1;
      continue;
    }
    if (char === ' ' || char === '\t' || char === '\f') { position += 1; continue; }
    if (char === '#') {
      while (position < text.length && text[position] !== '\n') position += 1;
      continue;
    }
    if (char === '\\' && text[position + 1] === '\n') { position += 2; line += 1; continue; }
    const rest = text.slice(position, position + 200);
    const string = rest.match(STRING_START);
    if (string) {
      position = readString(string[1], string[2], position + string[0].length);
      continue;
    }
    const number = /^[.\d]/.test(rest) && rest.match(NUMBER);
    if (number) {
      push('number', Number(number[0].replace(/_/g, '')), number[0].length);
      position += number[0].length;
      continue;
    }
    const name = rest.match(NAME);
    if (name) {
      push('name', name[0], name[0].length);
      position += name[0].length;
      continue;
    }
    const operator = OPERATORS.find((candidate) => rest.startsWith(candidate));
    if (!operator) fail(`This character isn't Python: ${char}`, line);
    if ('([{'.includes(operator)) depth += 1;
    if (')]}'.includes(operator)) depth -= 1;
    if (depth < 0) fail(`There is a "${operator}" with nothing to close.`, line);
    push('op', operator, operator.length);
    position += operator.length;
  }
  if (depth > 0) fail('A bracket is opened and never closed.', line);
  if (tokens.length && tokens[tokens.length - 1].type !== 'newline') push('newline', '\n');
  while (indents.length > 1) { indents.pop(); push('dedent', 0); }
  push('end', '');
  return tokens;
}
