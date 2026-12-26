import { h, fill, vary } from './dom.js';
import { ChainError, createClient } from '../chain/rpc.js';
import { readSubnet, sceneFrom } from '../chain/subnet.js';
import { count, percent } from '../engine/report.js';
import { DEFAULT_CHAIN } from '../engine/simulate.js';
import { DEFAULT_WORLD } from '../engine/world.js';

const start = (text) => text[0].toUpperCase() + text.slice(1);
const day = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

let snapshot = null;
async function stored(netuid) {
  snapshot ??= await (await fetch('data/subnets.json')).json();
  const found = snapshot.subnets.find((subnet) => subnet.netuid === netuid);
  return found ? { ...found, block: snapshot.block, date: snapshot.date } : null;
}

export async function loadSubnet(netuid, client = createClient({ timeout: 8000 })) {
  try {
    return { ...await readSubnet(client, netuid), date: null };
  } catch (error) {
    if (error instanceof ChainError && error.message.startsWith('There is no subnet')) throw error;
    const found = await stored(netuid);
    if (!found) throw error;
    return found;
  }
}

function describeVotes(stake, voting) {
  const big = stake[0];
  if (voting > stake.length) return `${voting} validators vote, and we keep the ${count(stake.length)} largest. The first holds ${percent(big)}.`;
  if (big > 0.5) return `${start(count(stake.length))} validators vote. One of them holds ${percent(big)}, more than half.`;
  let held = 0;
  const majority = stake.findIndex((share) => { held += share; return held > 0.5; }) + 1;
  return `${start(count(stake.length))} validators vote. The largest holds ${percent(big)}, and it takes ${count(majority)} to pass half.`;
}

export function createSubnet({ onScene, onChain, onClear }) {
  const votes = h('div', { class: 'votes-parts' });
  const caption = h('p', { class: 'votes-text' });
  const source = h('p', { class: 'votes-source' });
  const number = h('input', { type: 'number', min: 1, max: 65535, step: 1, inputmode: 'numeric', placeholder: '64', id: 'netuid', required: true });
  const button = h('button', { type: 'submit', class: 'button' }, 'Load');
  const problem = h('p', { class: 'field-problem', role: 'alert', hidden: true });
  const clear = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => { number.value = ''; onClear(); } }, 'Back to the made-up one');

  const form = h('form', {
    class: 'load',
    onsubmit: async (event) => {
      event.preventDefault();
      const netuid = Number(number.value);
      button.disabled = true;
      button.textContent = 'Reading';
      problem.hidden = true;
      try {
        const subnet = await loadSubnet(netuid);
        onScene(subnet, sceneFrom(subnet));
      } catch (error) {
        problem.textContent = error instanceof ChainError ? error.message : 'The network did not answer. Try again in a minute.';
        problem.hidden = false;
      }
      button.disabled = false;
      button.textContent = 'Load';
    },
  }, h('label', { for: 'netuid' }, 'Test it on a live subnet, number'), number, button);

  const toggle = (label, name, note) => {
    const control = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-label': label, onclick: () => onChain({ [name]: control.getAttribute('aria-checked') !== 'true' }) });
    const small = h('small', {}, note);
    return { control, small, node: h('div', { class: 'setting' }, control, h('span', {}, label, small)) };
  };
  const yuma3 = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-label': 'Yuma3', onclick: () => onChain({ consensus: yuma3.getAttribute('aria-checked') === 'true' ? 'yuma2' : 'yuma3' }) });
  const yumaNote = h('small');
  const liquid = toggle('Liquid alpha', 'liquidAlpha', 'Pays validators who see changes first');
  const hidden = toggle('Commit-reveal', 'commitReveal', 'Hides the weights for a while');
  const period = h('input', { type: 'number', min: 1, max: 100, step: 1, inputmode: 'numeric', id: 'period', onchange: () => {
    const value = Math.min(100, Math.max(1, Math.round(Number(period.value)) || 1));
    period.value = value;
    onChain({ revealPeriod: value });
  } });

  return {
    node: h('div', { class: 'subnet' },
      h('div', { class: 'votes', role: 'img', 'aria-label': 'How the votes are split between validators' }, votes, h('span', { class: 'votes-half' }, h('span', {}, 'half'))),
      caption, source, form, problem, clear,
      h('div', { class: 'settings' },
        h('div', { class: 'setting' }, yuma3, h('span', {}, 'Yuma3', yumaNote)),
        liquid.node, hidden.node,
        h('label', { class: 'setting is-number', for: 'period' }, period, h('span', {}, 'Epochs hidden', h('small', {}, 'About 72 minutes each'))))),
    update({ world, chain, ring, loaded }) {
      const stake = world.stake ?? DEFAULT_WORLD.stake;
      const settings = { ...DEFAULT_CHAIN, ...chain };
      const members = new Set(ring ?? []);
      fill(votes, stake.map((share, i) => vary(h('span', {
        class: `vote${members.has(i) ? ' is-ring' : ''}`, 'data-tip': `Validator ${i + 1}: ${(100 * share).toFixed(1)}% of the votes${members.has(i) ? ', in the ring' : ''}`,
      }), { share: share.toFixed(5) })));
      caption.textContent = `${describeVotes(stake, loaded?.stake.length ?? stake.length)}${members.size ? ` In red, the ring we test with, ${percent(stake.reduce((held, share, i) => held + (members.has(i) ? share : 0), 0))}.` : ''}`;
      source.textContent = !loaded ? 'A made-up subnet, with the settings a new one starts with.'
        : loaded.shared ? `Subnet ${loaded.netuid}, as it was when this link was made.`
        : loaded.date ? `The network did not answer, so this is subnet ${loaded.netuid} as it was on ${day(loaded.date)}.`
          : `Subnet ${loaded.netuid}, read from the network at block ${loaded.block.toLocaleString('en-US')}.`;
      clear.hidden = !loaded;
      if (loaded && document.activeElement !== number) number.value = loaded.netuid;
      yuma3.setAttribute('aria-checked', String(settings.consensus === 'yuma3'));
      yumaNote.textContent = settings.consensus === 'null' ? 'This subnet runs with no consensus at all' : 'The newer way to pay validators';
      liquid.control.setAttribute('aria-checked', String(settings.liquidAlpha));
      liquid.small.textContent = settings.liquidAlpha && settings.consensus !== 'yuma3' ? 'Does nothing until Yuma3 is on' : 'Pays validators who see changes first';
      hidden.control.setAttribute('aria-checked', String(settings.commitReveal));
      period.disabled = !settings.commitReveal;
      if (document.activeElement !== period) period.value = settings.revealPeriod;
    },
  };
}
