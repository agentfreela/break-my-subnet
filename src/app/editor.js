import { h, fill, vary } from './dom.js';

const TOKEN = /(#.*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(def|return|import|from|as|if|elif|else|for|while|in|and|or|not|is|lambda|class|with|pass|None|True|False|self)\b|(?<![\w.])(\d[\d_]*\.?\d*(?:e[+-]?\d+)?|\.\d+)/g;
const KINDS = ['note', 'text', 'word', 'number'];
const QUOTES = ['"""', "'''"];

function paint(text) {
  const nodes = [];
  let at = 0;
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > at) nodes.push(text.slice(at, match.index));
    nodes.push(h('span', { class: `t-${KINDS[match.slice(1).findIndex((part) => part !== undefined)]}` }, match[0]));
    at = match.index + match[0].length;
  }
  return [...nodes, text.slice(at)];
}

export function paintLines(lines) {
  let open = null;
  return lines.map((text) => {
    const nodes = [];
    let rest = text;
    while (rest) {
      if (open) {
        const end = rest.indexOf(open);
        const upTo = end < 0 ? rest.length : end + 3;
        nodes.push(h('span', { class: 't-note' }, rest.slice(0, upTo)));
        rest = rest.slice(upTo);
        if (end >= 0) open = null;
      } else {
        const starts = QUOTES.map((quote) => [rest.indexOf(quote), quote]).filter(([index]) => index >= 0).sort((a, b) => a[0] - b[0]);
        if (!starts.length || /^[^"']*#/.test(rest.slice(0, starts[0][0]))) { nodes.push(...paint(rest)); break; }
        const [index, quote] = starts[0];
        nodes.push(...paint(rest.slice(0, index)), h('span', { class: 't-note' }, quote));
        rest = rest.slice(index + 3);
        open = quote;
      }
    }
    return nodes;
  });
}

const SIGNS = { in: '+', out: '−', same: '' };

export function createEditor({ onInput }) {
  const numbers = h('div', { class: 'code-numbers', 'aria-hidden': 'true' });
  const painted = h('pre', { class: 'code-paint' });
  const meters = h('div', { class: 'code-meters' });
  const back = h('div', { class: 'code-back', 'aria-hidden': 'true' });
  const field = h('textarea', {
    class: 'code-field', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off', 'aria-label': 'Scoring code, in Python',
    oninput: () => { edit(field.value); onInput(field.value); },
    onkeydown: (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      const before = field.value.slice(0, field.selectionStart);
      const line = before.slice(before.lastIndexOf('\n') + 1);
      const indent = line.match(/^[ \t]*/)[0] + (/:\s*$/.test(line) ? '    ' : '');
      if (!indent) return;
      event.preventDefault();
      document.execCommand('insertText', false, `\n${indent}`);
    },
  });
  const scroll = h('div', { class: 'code-scroll' }, h('div', { class: 'code-sheet' }, painted, field));
  const node = h('div', { class: 'code' }, back, numbers, scroll, meters);
  let rows = [];
  let lens = null;
  const fit = () => {
    if (!lens) return;
    lens.hidden = false;
    lens.hidden = lens.offsetLeft + lens.offsetWidth > scroll.clientWidth;
  };
  new ResizeObserver(fit).observe(scroll);

  function draw(list, editable) {
    rows = list;
    const widest = Math.max(...rows.map(({ text }) => text.length), 20);
    vary(node, { widest });
    fill(back, rows.map(({ kind }) => h('div', { class: `is-${kind}` })));
    lens = null;
    fill(numbers, rows.map(({ kind, line }) => h('div', { class: `is-${kind}` }, kind === 'same' ? String(line) : SIGNS[kind])));
    const indents = rows.map(({ kind, text }) => (kind === 'out' ? text.match(/^\s*/)[0] : ''));
    fill(painted, paintLines(rows.map(({ text }, i) => text.slice(indents[i].length))).map((parts, i) => h('div', { class: `is-${rows[i].kind}` }, indents[i], h('span', { class: 'code-text' }, parts))));
    field.hidden = !editable;
    painted.setAttribute('aria-hidden', String(editable));
  }

  const edit = (source) => draw(source.split('\n').map((text, i) => ({ kind: 'same', text, line: i + 1 })), true);
  const indexOf = (line) => rows.findIndex((row) => row.kind !== 'out' && row.line === line);

  return {
    node, field,
    edit(source) {
      if (field.value !== source) field.value = source;
      edit(source);
    },
    compare(diff) { draw(diff, false); },
    point({ line, text, kind }) {
      lens?.remove();
      lens = null;
      back.querySelectorAll('.is-leak, .is-warn').forEach((row) => row.classList.remove('is-leak', 'is-warn'));
      const at = line ? indexOf(line) : -1;
      if (at < 0) return;
      back.children[at].classList.add(kind);
      if (!text) return;
      lens = h('span', { class: `code-lens ${kind}` }, text);
      painted.children[at].append(lens);
      fit();
    },
    measure(shares) {
      const byLine = new Map(shares);
      node.classList.toggle('has-meters', byLine.size > 0);
      fill(meters, rows.map((row) => {
        const share = row.kind === 'out' ? undefined : byLine.get(row.line);
        if (share === undefined) return h('div');
        return h('div', { class: 'code-meter', 'data-tip': `Of what line ${row.line} gives out, ${Math.round(100 * share)}% goes to the cheaters` },
          vary(h('span', { class: 'meter' }), { share }), h('span', { class: 'meter-value' }, `${Math.round(100 * share)}%`));
      }));
    },
  };
}
