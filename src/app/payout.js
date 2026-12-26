import { h, fill, icon, vary } from './dom.js';
import { DEFAULT_WORLD } from '../engine/world.js';
import { percent, times } from '../engine/report.js';

const whole = (value) => String(Math.round(value));

export const ATTACK_TEXT = {
  lazy: {
    title: 'Lazy miners', about: 'Send junk and hope it pays', takes: 'What lazy miners take',
    controls: [['lazyMiners', 'Lazy miners', 1, 12, 1, whole], ['junkPasses', 'Junk that passes a check', 0, 0.8, 0.05, percent]],
  },
  fake: {
    title: 'Fake accounts', about: 'One machine posing as many', takes: 'What fake accounts take',
    controls: [['accounts', 'Accounts on the machine', 2, 64, 1, whole], ['disguiseCaught', 'Altered copies you spot', 0, 1, 0.05, percent]],
  },
  ring: {
    title: 'Validators in a ring', about: 'Vote for friends, not for work', takes: 'What the ring’s friends take',
    controls: [['ringStake', 'Votes the ring holds', 0.05, 0.75, 0.05, percent]],
  },
  copy: {
    title: 'Weight copying', about: 'Copy votes, skip the checks', takes: 'Not a leak in the code',
    controls: [['copierStake', 'Votes of the copier', 0.05, 0.4, 0.05, percent], ['drift', 'How much miners change', 0, 0.3, 0.02, percent]],
  },
};

const PARTS = [['cheats', 'Cheaters'], ['miners', 'Honest miners'], ['validators', 'Validators'], ['owner', 'Subnet owner']];
const NOBODY = { cheats: 0, miners: 0.41, validators: 0.41, owner: 0.18 };

function bar() {
  const parts = PARTS.map(([id]) => h('span', { class: `part is-${id}` }, h('b')));
  const thin = h('b', { class: 'bar-thin' });
  const fair = h('i', { class: 'fair', hidden: true });
  return {
    node: h('span', { class: 'bar' }, thin, h('span', { class: 'bar-parts' }, parts), fair),
    draw(emission, honest = null) {
      PARTS.forEach(([id, name], i) => {
        const tokens = 100 * emission[id];
        parts[i].hidden = tokens < 0.2;
        vary(parts[i], { tokens: tokens.toFixed(2) });
        parts[i].dataset.tip = `${name}: ${tokens < 1 ? 'under 1' : Math.round(tokens)} of 100 tokens`;
        parts[i].classList.toggle('is-tight', tokens < 7);
        parts[i].firstChild.textContent = tokens >= (id === 'cheats' ? 7 : 4.5) ? String(Math.round(tokens)) : '';
      });
      const cheats = 100 * emission.cheats;
      thin.textContent = cheats >= 0.5 && cheats < 7 ? String(Math.round(cheats)) : '';
      fair.hidden = honest === null;
      if (honest !== null) { vary(fair, { at: (100 * honest).toFixed(2) }); fair.dataset.tip = `Honest work would pay them ${Math.round(100 * honest)}`; }
    },
  };
}

function slider([name, label, low, high, step, show], onWorld) {
  const value = h('output');
  const input = h('input', { type: 'range', min: low, max: high, step, oninput: () => { set(Number(input.value)); onWorld(name, Number(input.value)); } });
  const set = (next) => { input.value = next; value.textContent = show(next); vary(input, { filled: `${(100 * (Number(input.value) - low)) / (high - low)}%` }); };
  return { name, set, node: h('label', { class: 'slider' }, h('span', { class: 'slider-name' }, label), value, input) };
}

export function createPayout({ onSelect, onToggle, onWorld }) {
  const base = bar();
  base.draw(NOBODY);
  const rows = Object.entries(ATTACK_TEXT).map(([id, { title, about, controls }]) => {
    const drawn = bar();
    const toggle = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': title, onclick: () => onToggle(id) });
    const result = h('span', { class: 'row-result' });
    const text = h('p');
    const sliders = controls.map((control) => slider(control, onWorld));
    const head = h('button', { class: 'row-head', type: 'button', 'aria-controls': `about-${id}`, onclick: () => onSelect(id) },
      h('span', { class: 'row-name' }, h('strong', {}, title), h('small', {}, about)), drawn.node, result);
    const detail = h('div', { class: 'row-detail', id: `about-${id}` }, text, h('div', { class: 'sliders' }, sliders.map(({ node }) => node)));
    return { id, node: h('li', { class: 'row' }, toggle, head, detail), toggle, head, detail, drawn, result, text, sliders };
  });

  return {
    node: h('ul', { class: 'rows' }, h('li', { class: 'row is-base' }, h('span', { class: 'row-head' },
      h('span', { class: 'row-name' }, h('strong', {}, 'Nobody cheats')), base.node, h('span', { class: 'row-result' }))), rows.map(({ node }) => node)),
    update({ findings, before, off, selected, world }) {
      for (const row of rows) {
        const on = !off.has(row.id);
        const finding = findings.get(row.id);
        const open = row.id === selected;
        row.node.classList.toggle('is-off', !on);
        row.node.classList.toggle('is-open', open);
        row.toggle.setAttribute('aria-checked', String(on));
        row.head.setAttribute('aria-expanded', String(open));
        row.detail.hidden = !open;
        row.sliders.forEach(({ name, set }) => set(world[name] ?? DEFAULT_WORLD[name]));
        if (!on || !finding) {
          row.drawn.draw(NOBODY);
          fill(row.result, h('strong', {}, on ? '' : 'Off'));
          row.text.textContent = '';
          continue;
        }
        const { ratio, leaks, emission, fair, text, next } = finding;
        const old = before?.get(row.id);
        row.drawn.draw(emission, fair);
        fill(row.result, h('span', { class: 'row-ratio' }, old && times(old.ratio) !== times(ratio) ? h('s', { 'aria-label': 'before' }, times(old.ratio)) : null, h('strong', {}, ratio === 0 ? 'Nothing' : times(ratio))),
          h('small', { class: leaks ? 'is-leak' : 'is-hold' }, icon(leaks ? 'leak' : 'hold'), leaks ? 'Leaks' : 'Holds'));
        fill(row.text, text, before && next ? ` ${next}` : '');
      }
    },
  };
}
