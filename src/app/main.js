import { h, fill, icon, vary } from './dom.js';
import { createEditor } from './editor.js';
import { ATTACK_TEXT, createPayout } from './payout.js';
import { createRunner } from './runner.js';
import { pack, unpack } from './share.js';
import { createSubnet } from './subnet.js';
import { count, percent } from '../engine/report.js';
import { SIGNALS } from '../rule/signals.js';

const EXAMPLES = {
  inference: { label: 'Inference', about: 'Miners answer requests. Being right counts 70%, being fast 30%.' },
  data: { label: 'Data', about: 'Miners collect rows of data. The more good rows, the more pay.' },
  competition: { label: 'Competition', about: 'Miners compete on accuracy. The three best share everything.' },
};
const OWN = 'own';
const IDS = Object.keys(ATTACK_TEXT);

const at = (id) => document.getElementById(id);
const start = (text) => text[0].toUpperCase() + text.slice(1);
const plural = (value, noun) => `${count(value)} ${noun}${value === 1 ? '' : 's'}`;

const state = {
  tab: 'inference', source: '', own: '', signals: {}, entry: null, world: {}, chain: {}, off: new Set(), attack: null, loaded: null,
  rule: null, findings: new Map(), verdict: null, cases: [], problem: null, busy: true, fix: null, after: false, progress: null,
};
const sources = {};

const editor = createEditor({ onInput: (source) => { state.own = source; change({ tab: OWN, source }, 350); } });
const payout = createPayout({
  onSelect: (attack) => { state.attack = attack; render(); },
  onToggle: (id) => {
    const off = new Set(state.off);
    if (off.has(id)) off.delete(id);
    else if (off.size < IDS.length - 1) off.add(id);
    change({ off, attack: off.has(state.attack) ? null : state.attack });
  },
  onWorld: (name, value) => change({ world: { ...state.world, [name]: value } }, 60),
});
const subnet = createSubnet({
  onScene: (loaded, scene) => change({ loaded, world: { ...state.world, ...scene.world }, chain: scene.chain, attack: 'ring' }),
  onChain: (settings) => change({ chain: { ...state.chain, ...settings } }),
  onClear: () => {
    const { stake, ringStake, ...world } = state.world;
    change({ loaded: null, world, chain: {} });
  },
});

const { run, cancel } = createRunner(({ job, kind, body }) => {
  if (kind === 'rule') state.rule = body;
  if (kind === 'finding') state.findings.set(body.attack, body);
  if (kind === 'verdict') Object.assign(state, body, { busy: false });
  if (kind === 'progress') state.progress = body;
  if (kind === 'fix') { Object.assign(state, { fix: body, after: true, progress: null }); }
  if (kind === 'report') save(body);
  if (kind === 'error' || kind === 'slow' || kind === 'crash') fail(job, kind, body);
  if (kind === 'idle') state.busy = false;
  render();
});

function fail(job, kind, body) {
  state.progress = null;
  state.busy = false;
  if (job !== 'inspect') { state.notice = kind === 'slow' ? 'The search took too long, so we stopped it. Try with fewer attacks on.' : body?.message ?? 'Something went wrong on our side.'; return; }
  state.problem = {
    slow: { message: 'It takes longer than 25 seconds to run. Try a shorter version of the function.' },
    crash: { message: 'Something went wrong on our side. The code itself may be fine.' },
  }[kind] ?? body;
}

let timer = null;
function change(next, delay = 0) {
  Object.assign(state, next, { fix: null, after: false, progress: null, notice: null, busy: true });
  cancel();
  clearTimeout(timer);
  timer = setTimeout(inspect, delay);
  render();
}

function inspect() {
  Object.assign(state, { rule: null, problem: null, verdict: null });
  if (!state.source.trim()) { Object.assign(state, { busy: false, findings: new Map(), cases: [] }); render(); return; }
  run('inspect', { source: state.source, signals: state.signals, entry: state.entry, world: state.world, chain: state.chain, attacks: IDS.filter((id) => !state.off.has(id)) });
}

function open(tab) {
  const source = tab === OWN ? state.own : sources[tab];
  change({ tab, source, signals: {}, entry: null, attack: null });
  editor.edit(source);
  if (tab === OWN) editor.field.focus();
}

function save({ format, text }) {
  const url = URL.createObjectURL(new Blob([text], { type: format === 'json' ? 'application/json' : 'text/markdown' }));
  h('a', { href: url, download: `break-my-subnet.${format}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function copy(button, text) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Copy it from the address bar';
  }
  setTimeout(() => { button.textContent = label; }, 1800);
}

const shared = () => ({
  source: state.source, signals: state.signals, entry: state.entry, world: state.world, chain: state.chain, off: [...state.off], attack: state.attack, netuid: state.loaded?.netuid ?? null,
});

const shown = () => (state.after && state.fix ? { findings: new Map(state.fix.findings.map((item) => [item.attack, item])), verdict: state.fix.verdict, cases: state.fix.cases } : state);

function selectedFrom({ findings }) {
  if (state.attack && !state.off.has(state.attack)) return state.attack;
  const worst = [...state.findings.values()].sort((a, b) => b.leaks - a.leaks || b.ratio - a.ratio)[0];
  return worst?.attack ?? findings.keys().next().value ?? 'fake';
}

function drawTabs() {
  document.querySelectorAll('[data-tab]').forEach((tab) => tab.setAttribute('aria-pressed', String(tab.dataset.tab === state.tab)));
  at('about').textContent = EXAMPLES[state.tab]?.about ?? 'Paste the function that turns what validators measure into scores. NumPy and PyTorch both work.';
  at('versions').hidden = !state.fix || state.fix.patches.length === 0;
  document.querySelectorAll('[data-version]').forEach((version) => version.setAttribute('aria-pressed', String((version.dataset.version === 'after') === state.after)));
}

function drawCode(selected, view) {
  if (state.after) editor.compare(state.fix.diff);
  const finding = view.findings.get(selected);
  const marked = finding?.leaks && finding.shares.length > 0;
  at('takes').textContent = !finding ? '' : marked ? ATTACK_TEXT[selected].takes : finding.leaks ? 'Not a leak in the code' : 'Nothing leaks here';
  at('takes').title = marked ? 'The cheaters’ share after each line. The return line shows what they are paid.' : '';
  editor.measure(finding?.leaks ? finding.shares : []);
  if (state.problem?.line) editor.point({ line: state.problem.line, kind: 'is-warn', text: 'stops here' });
  else editor.point(finding?.line ? { line: finding.line, text: finding.short, kind: 'is-leak' } : {});
}

function drawInputs() {
  const { rule } = state;
  const box = at('inputs');
  const added = state.after ? state.fix.inputs.filter(({ name }) => !rule.inputs.some((input) => input.name === name)) : [];
  box.hidden = !rule || (state.after && added.length === 0);
  at('inputs-list').hidden = state.after;
  fill(at('inputs-new'), added.map(({ name, signal }) => h('li', {}, h('code', {}, name), h('span', {}, h('strong', {}, 'New, the validator has to measure it'), h('small', {}, SIGNALS[signal].meaning)))));
  if (box.hidden || state.after) return;
  const key = JSON.stringify([rule, state.signals]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  fill(at('inputs-list'),
    rule.inputs.map(({ name, signal, optional }) => {
      const missing = !signal && !optional;
      return h('label', { class: `input${missing ? ' is-missing' : ''}` }, h('code', {}, name),
        h('select', { onchange: ({ target }) => change({ signals: { ...state.signals, [name]: target.value } }) },
          signal ? null : h('option', { value: '', selected: true, disabled: true }, optional ? 'Keeps its default' : 'Choose what it measures'),
          Object.entries(SIGNALS).map(([id, { label }]) => h('option', { value: id, selected: id === signal }, label))),
        h('small', {}, signal ? SIGNALS[signal].meaning : ''));
    }),
    rule.functions.length > 1 ? h('label', { class: 'input' }, h('code', {}, 'function'),
      h('select', { onchange: ({ target }) => change({ entry: target.value, signals: {} }) }, rule.functions.map((name) => h('option', { value: name, selected: name === rule.name }, name))),
      h('small', {}, 'The one to test')) : null);
}

const missingInputs = () => state.rule?.inputs.filter(({ signal, optional }) => !signal && !optional) ?? [];

function drawVerdict(view) {
  const box = at('verdict');
  const missing = missingInputs();
  const { verdict } = view;
  let tone = 'is-idle';
  let title = 'Trying to cheat it';
  let text = 'We run the code against every cheat we know and keep the one that pays best.';
  if (!state.source.trim()) [title, text] = ['Waiting for your code', 'Paste a scoring function on the left. It stays in this page.'];
  else if (state.problem) [tone, title, text] = ['is-warn', 'We can’t run this code yet', `${state.problem.line ? `Line ${state.problem.line}. ` : ''}${state.problem.message}`];
  else if (missing.length) [tone, title, text] = ['is-warn', `What does ${missing[0].name} measure?`, 'We couldn’t tell from its name. Choose it below the code and the test starts.'];
  else if (verdict) [tone, title, text] = [verdict.ok ? 'is-hold' : 'is-leak', verdict.title, verdict.text];
  box.className = `verdict ${tone}${state.busy && !state.after ? ' is-busy' : ''}`;
  fill(at('verdict-title'), tone === 'is-idle' ? null : icon(tone.slice(3)), title);
  at('verdict-text').textContent = text;

  const quality = at('verdict-quality');
  const { fix } = state;
  quality.hidden = !(state.after && fix);
  if (state.after && fix) {
    const moved = `moves ${percent(fix.harm)} of the honest miners’ pay`;
    quality.textContent = !fix.patches.some(({ on }) => on) ? 'Every change is switched off.'
      : !fix.worlds ? `This version ${moved}.`
        : verdict.ok ? `The fix ${moved}, and holds in ${fix.holds} of ${fix.worlds} subnets it was not tuned on.`
          : `The fix ${moved}. What it closes stays closed in ${fix.holds} of ${fix.worlds} subnets it was not tuned on.`;
  }
  document.querySelectorAll('[data-report]').forEach((button) => { button.disabled = !verdict; });
  const action = at('fix');
  const nothing = fix && fix.patches.length === 0;
  action.hidden = state.after || Boolean(state.progress) || !verdict || verdict.ok || Boolean(nothing);
  at('use').hidden = !state.after || !fix.patches.some(({ on }) => on);
  at('progress').hidden = !state.progress;
  if (state.progress) {
    const { stage, tested, done, total } = state.progress;
    vary(at('progress'), { done: stage === 'verify' ? 0.6 + (0.4 * done) / total : Math.min(0.58, 0.1 + tested / 1200) });
    at('progress-text').textContent = stage === 'verify' ? `Testing the fix on other subnets, ${done} of ${total}` : `Testing changes${tested > 1 ? `, ${tested} cheats tried` : ''}`;
  }
  at('notice').textContent = nothing ? 'We found no change that closes this.' : state.notice ?? '';
}

function drawCases({ cases }) {
  fill(at('cases-list'), cases.map(({ title, status, line, message }) => h('li', { class: `case is-${status}` },
    icon({ pass: 'hold', warn: 'warn', fail: 'leak' }[status]),
    h('span', {}, h('strong', {}, title), status === 'pass' ? null : h('small', {}, `${line ? `Line ${line}. ` : ''}${message}`)))));
  at('cases').hidden = cases.length === 0;
}

function drawChanges() {
  const { fix } = state;
  const box = at('changes');
  box.hidden = !(state.after && fix?.patches.length);
  if (box.hidden) return;
  const code = fix.patches.filter(({ commands }) => !commands).length;
  const settings = fix.patches.length - code;
  at('changes-title').textContent = `${start([code ? `${plural(code, 'change')} to the code` : '', settings ? `${count(settings)} to the subnet’s settings` : ''].filter(Boolean).join(' and '))}`;
  at('changes-hint').textContent = `Found after trying ${fix.tested.toLocaleString('en-US')} cheats. Switch one off to see what it holds back.`;
  const ids = fix.patches.map(({ id }) => id).join();
  const list = at('changes-list');
  if (list.dataset.ids !== ids) {
    list.dataset.ids = ids;
    fill(list, fix.patches.map(({ id, title, note }) => h('li', {}, h('label', { class: 'change' },
      h('input', { type: 'checkbox', 'data-id': id, onchange: () => run('choose', { ids: [...list.querySelectorAll('input:checked')].map((input) => input.dataset.id) }) }),
      h('span', {}, title, note ? h('small', {}, note) : null)))));
  }
  list.querySelectorAll('input').forEach((input) => { input.checked = fix.patches.find(({ id }) => id === input.dataset.id).on; });
  const commands = fix.patches.filter(({ on }) => on).flatMap((patch) => patch.commands ?? []);
  at('commands').hidden = commands.length === 0;
  at('commands-text').textContent = commands.map((command) => command.replace('--netuid N', `--netuid ${state.loaded?.netuid ?? 'N'}`)).join('\n');
}

function render() {
  const missing = missingInputs();
  const view = state.problem || missing.length || !state.source.trim() ? { findings: new Map(), verdict: null, cases: [] } : shown();
  const selected = selectedFrom(view);
  drawTabs();
  drawCode(selected, view);
  drawInputs();
  drawVerdict(view);
  payout.update({ findings: view.findings, before: state.after ? state.findings : null, off: state.off, selected, world: state.world });
  subnet.update({ world: state.world, chain: state.after && state.fix ? state.fix.chain : state.chain, ring: state.off.has('ring') ? null : state.findings.get('ring')?.validators, loaded: state.loaded });
  drawCases(view);
  drawChanges();
}

function tips() {
  const tip = h('div', { class: 'tip', role: 'tooltip', hidden: true });
  document.body.append(tip);
  document.addEventListener('pointermove', ({ target, clientX, clientY, pointerType }) => {
    const owner = pointerType === 'touch' ? null : target.closest?.('[data-tip]');
    tip.hidden = !owner;
    if (!owner) return;
    tip.textContent = owner.dataset.tip;
    const { width } = tip.getBoundingClientRect();
    vary(tip, { x: `${Math.min(window.innerWidth - width - 8, Math.max(8, clientX - width / 2))}px`, y: `${clientY - 38}px` });
  });
}

async function boot() {
  at('editor').append(editor.node);
  at('payout').append(payout.node);
  at('subnet').append(subnet.node);
  document.querySelectorAll('[data-tab]').forEach((tab) => tab.addEventListener('click', () => open(tab.dataset.tab)));
  document.querySelectorAll('[data-version]').forEach((version) => version.addEventListener('click', () => {
    state.after = version.dataset.version === 'after';
    if (!state.after) editor.edit(state.source);
    render();
  }));
  at('fix').addEventListener('click', () => { state.progress = { stage: 'search', tested: 0 }; state.notice = null; run('fix'); render(); });
  at('use').addEventListener('click', () => {
    const { source, chain } = state.fix;
    state.own = source;
    change({ tab: OWN, source, chain });
    editor.edit(source);
  });
  at('commands-copy').addEventListener('click', ({ currentTarget }) => copy(currentTarget, at('commands-text').textContent));
  at('link').addEventListener('click', async ({ currentTarget }) => {
    history.replaceState(null, '', `#r=${await pack(shared())}`);
    copy(currentTarget, window.location.href);
  });
  document.querySelectorAll('[data-report]').forEach((button) => button.addEventListener('click', () => { run('report', { format: button.dataset.report, netuid: state.loaded?.netuid }); button.closest('details').open = false; }));
  tips();

  await Promise.all(Object.keys(EXAMPLES).map(async (name) => { sources[name] = (await (await fetch(`examples/${name}.py`)).text()).trimEnd(); }));
  window.addEventListener('hashchange', restore);
  if (!await restore()) open('inference');
}

async function restore() {
  const saved = window.location.hash.startsWith('#r=') ? await unpack(window.location.hash.slice(3)) : null;
  if (!saved) return false;
  const tab = Object.keys(sources).find((name) => sources[name] === saved.source) ?? OWN;
  const { netuid, off, ...rest } = saved;
  if (tab === OWN) state.own = saved.source;
  change({ ...rest, tab, off: new Set(off.filter((id) => IDS.includes(id)).slice(0, IDS.length - 1)), loaded: netuid ? { netuid, stake: saved.world.stake ?? [], shared: true } : null });
  editor.edit(saved.source);
  return true;
}

boot();
