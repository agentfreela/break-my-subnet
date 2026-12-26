import { LEAK, ringLimit } from './attacks.js';
import { DEFAULT_SPLIT } from './yuma.js';

const sum = (row) => row.reduce((total, value) => total + value, 0);
const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export const percent = (share) => (share > 0 && share < 0.01 ? 'under 1%' : `${Math.round(100 * share)}%`);
export const pays = (ratio) => (ratio === 0 ? 'nothing' : `${times(ratio)} honest work`);
export const times = (value) => `${value >= 10 ? Math.round(value) : value.toFixed(value < 2 ? 2 : 1)}×`;
export const count = (value) => words[value] ?? String(value);
const start = (text) => text[0].toUpperCase() + text.slice(1);
const plural = (value, noun) => `${count(value)} ${noun}${value === 1 ? '' : 's'}`;

const forWork = (work) => (work === 0 ? 'for none of the work' : `for ${percent(work)} of the work`);

const CAUSE = {
  latency: 'pays for speed before anyone checks the answer',
  volume: 'pays for volume, which is free to inflate',
  quality: 'pays a guess almost as well as a good answer',
  uptime: 'pays for just being online',
  age: 'pays for being registered longer',
  previous: 'keeps paying for old scores',
};

const SHORT = {
  latency: 'pays for speed, right or wrong',
  volume: 'pays for volume, real or padded',
  quality: 'pays guesses too',
  uptime: 'pays for being online',
  age: 'pays for being old',
  previous: 'still pays old scores',
};

const describeLazy = ({ strategy: { effort, padding }, share, work }, { signal, line }, world) => {
  const how = padding > 1 ? `who pad their answers ${count(padding)} times over`
    : effort === 0 ? (signal === 'latency' ? 'who send junk at once' : 'who send junk') : `who do ${percent(effort)} of the job`;
  return {
    cause: `Line ${line} ${CAUSE[signal] ?? 'pays the same whatever the work'}`,
    effect: `${plural(world.lazyMiners, 'miner')} ${how} take ${percent(share)} of the miner pay ${forWork(work)}`,
    short: SHORT[signal] ?? 'pays the same for less',
  };
};

const describeFake = ({ strategy: { accounts }, share, work }, { signal, line }, rule) => ({
  cause: signal === 'places' ? `Line ${line} pays the top places and never asks who fills them`
    : rule.signals.includes('copies') ? `Line ${line} still pays answers changed just enough to look different`
      : `Line ${line} pays every account in full and never looks for identical answers`,
  effect: `one machine with ${count(accounts)} accounts takes ${percent(share)} of the miner pay ${forWork(work)}`,
  short: signal === 'places' ? 'pays places, not people' : rule.signals.includes('copies') ? 'pays lightly changed copies' : 'pays every account in full',
});

const describeRing = ({ validators, stake, share }, ratio, { signal, line }) => {
  const alone = validators.length === 1;
  if (stake > 0.5) {
    return {
      cause: `${alone ? 'One validator holds' : `${start(plural(validators.length, 'validator'))} hold`} ${percent(stake)} of the votes, and past half Yuma follows whatever they say`,
      effect: `${alone ? 'it' : 'they'} can hand ${percent(share)} of the miner pay to two friends`,
    };
  }
  return {
    cause: signal === 'quality' && line ? `Line ${line} turns small differences into big ones` : 'Honest validators disagree enough to hide a push',
    effect: `a ring with ${percent(stake)} of the votes earns ${times(ratio)} what honest voting pays`,
    short: line ? 'turns small gaps into big ones' : null,
  };
};

const describeOther = ({ share, work }, { signal, line }, label) => ({
  cause: `Line ${line} ${CAUSE[signal] ?? 'pays the same whatever the work'}`,
  effect: `the attack "${label}" takes ${percent(share)} of the miner pay ${forWork(work)}`,
  short: SHORT[signal] ?? 'pays the same for less',
});

const describeCopy = (ratio, chain) => ({
  cause: chain.commitReveal ? 'Scores hardly change while the weights are hidden' : 'Weights are public at once',
  effect: `a validator that copies them and checks nothing earns ${times(ratio)} what an honest one keeps`,
});

const HOLDS = {
  lazy: ({ ratio }) => (ratio === 0 ? 'Every shortcut we tried loses money' : `The best shortcut earns ${times(ratio)} what honest work does`),
  fake: ({ ratio, best }) => (ratio === 0 ? 'Extra accounts lose money' : `${start(count(best.strategy.accounts))} accounts earn ${times(ratio)} what one does`),
  ring: ({ ratio, best }, limit) => `${start(plural(best.validators.length, 'validator'))} with ${percent(best.stake)} of the votes gain${best.validators.length === 1 ? 's' : ''} ${ratio <= 1.005 ? 'nothing' : 'almost nothing'}${limit ? `. It takes ${percent(limit)}` : ''}`,
  copy: ({ ratio }) => `Copying earns ${times(ratio)} what checking the work does`,
};

export function explain({ rule, world, chain, result, blamed }) {
  const { attack, plan, best, ratio, leaks } = result;
  if (!leaks) return { line: null, cause: null, effect: null, short: null, text: `${(HOLDS[attack] ?? HOLDS.lazy)(result, attack === 'ring' ? ringLimit(rule, world, chain) : null)}.` };
  const { cause, effect, short = null } = ({
    lazy: () => describeLazy(best, blamed, world),
    fake: () => describeFake(best, blamed, rule),
    ring: () => describeRing(best, ratio, blamed),
    copy: () => describeCopy(ratio, chain),
  }[attack] ?? (() => describeOther(best, blamed, plan.label)))();
  const line = attack === 'copy' || (attack === 'ring' && best.stake > 0.5) ? null : blamed.line;
  return { line, cause, effect, short, text: `${cause}, so ${effect}.` };
}

export function whoGets({ attack, best }, split = DEFAULT_SPLIT) {
  const miners = sum(best.minerPay);
  const cheats = attack === 'copy' ? 0 : sum(best.minerPay.filter((_, i) => best.roster[i].team === 'cheat'));
  const mates = new Set(attack === 'ring' || attack === 'copy' ? best.validators : []);
  const bought = sum(best.validatorPay.filter((_, v) => mates.has(v)));
  return {
    owner: split.owner,
    validators: split.validator * (sum(best.validatorPay) - bought),
    miners: split.miner * (miners - cheats),
    cheats: split.miner * cheats + split.validator * bought,
  };
}

const NEXT = {
  lazy: 'No change we know closes this. The answers need a check that junk rarely passes.',
  fake: 'No change we know closes this. The rule needs a better way to spot the same answer twice.',
  ring: 'A change to the rule can only make this ring weaker, not close it.',
  copy: 'No setting we know closes this. The work itself has to change faster than the weights do.',
};

export function nextStep({ attack, leaks, best }, switchedOff = false) {
  if (!leaks) return null;
  if (switchedOff) return 'A change you switched off holds this back.';
  if (attack === 'ring' && best.stake > 0.5) return 'No rule and no setting closes this. It takes more stake with validators that act on their own.';
  return NEXT[attack] ?? 'No change we know closes this.';
}

const CONSENSUS = { yuma2: 'Yuma', yuma3: 'Yuma3', null: 'Null consensus' };

export function settingsText({ consensus, liquidAlpha, commitReveal, revealPeriod }) {
  return `${CONSENSUS[consensus]}, liquid alpha ${liquidAlpha ? 'on' : 'off'}, commit-reveal ${commitReveal ? `on for ${revealPeriod} epoch${revealPeriod === 1 ? '' : 's'}` : 'off'}`;
}

const BEATS = { lazy: 'Lazy miners beat this rule', fake: 'Fake accounts beat this rule', ring: 'A ring beats this rule', copy: 'Weight copying beats this rule' };

export function verdictOf(findings) {
  const tried = sum(findings.map(({ tried: runs }) => runs));
  const open = findings.filter(({ leaks }) => leaks).sort((a, b) => b.ratio - a.ratio);
  if (open.length === 0) {
    return { ok: true, leaks: 0, tried, line: null, title: 'Nothing we tried beats honest work', text: `We tried ${tried} cheats, and none pays more than ${times(LEAK)} what honest work does.` };
  }
  const [{ attack, explained }] = open;
  return { ok: false, leaks: open.length, tried, line: explained.line, title: open.length === 1 ? BEATS[attack] ?? 'One way to cheat this rule' : `${start(count(open.length))} ways to cheat this rule`, text: explained.text };
}
