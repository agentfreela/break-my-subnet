import { LEAK } from './attacks.js';
import { diffLines } from './diff.js';
import { nextStep, pays, percent, settingsText, times } from './report.js';

const round = (value) => (Number.isFinite(value) ? Number(value.toFixed(4)) : null);
const SETTINGS = ['consensus', 'liquidAlpha', 'commitReveal', 'revealPeriod', 'bondsPenalty', 'bondsMovingAverage'];
const ASSUMPTIONS = ['miners', 'lazyMiners', 'padding', 'accounts', 'ringStake', 'copierStake', 'junkPasses', 'disguiseCaught', 'checks', 'drift', 'rounds',
  'workCost', 'checkCost', 'accountCost', 'seed'];
const commandsOf = ({ commands = [] }, netuid) => commands.map((command) => command.replace('--netuid N', `--netuid ${netuid}`));
const pick = (source, names) => Object.fromEntries(names.map((name) => [name, source[name]]));

export function fixToJson(fix, netuid = 'N') {
  return {
    solved: fix.solved, tested: fix.tested, payMoved: round(fix.harm), code: fix.rule.source,
    changes: fix.patches.map((patch) => ({ title: patch.title, ...(patch.note ? { note: patch.note } : {}), ...(patch.commands ? { commands: commandsOf(patch, netuid) } : {}) })),
    after: Object.fromEntries(fix.results.map(({ attack, ratio, leaks }) => [attack, { ratio: round(ratio), leaks }])),
    unseen: fix.checks.length ? { worlds: fix.checks.length, holds: fix.checks.filter(({ holds }) => holds).length } : null,
  };
}

export function toJson({ rule, world, chain, findings, cases, verdict }, fix = null, netuid = 'N') {
  return {
    tool: 'break-my-subnet', schema: 1, rule: rule.name, leakAbove: LEAK, verdict,
    attacks: findings.map(({ attack, label, leaks, ratio, best, tried, blamed, explained, emission }) => ({
      id: attack, label, leaks, ratio: round(ratio), line: explained.line, signal: blamed.signal, message: explained.text, tried,
      strategy: best.strategy, share: round(best.share), work: round(best.work),
      emission: Object.fromEntries(Object.entries(emission).map(([who, value]) => [who, round(value)])),
    })),
    edgeCases: cases.map(({ id, title, status, line, message }) => ({ id, title, status, line, message })),
    fix: fix ? fixToJson(fix, netuid) : null,
    settings: pick(chain, SETTINGS), assumptions: { ...pick(world, ASSUMPTIONS), stake: world.stake.map(round) },
  };
}

const MARK = { pass: 'ok', warn: 'check', fail: 'breaks' };
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

export function toMarkdown(inspection, fix = null, netuid = 'N') {
  const { rule, world, chain, findings, cases, verdict } = inspection;
  const parts = [
    `# ${verdict.title}`, verdict.text,
    '## Attacks', table(['Attack', 'Cheating pays', 'Result', 'What happens'], findings.map(({ label, ratio, leaks, explained }) =>
      [label, pays(ratio), leaks ? '**leaks**' : 'holds', explained.text])),
    '## Edge cases', table(['Case', 'Result', 'Line', 'What happens'], cases.map(({ title, status, line, message }) => [title, MARK[status], line ?? '', message])),
  ];
  if (fix) {
    parts.push('## Fix');
    if (fix.patches.length === 0) parts.push(fix.solved ? 'Nothing to fix.' : 'We found no change worth making.');
    else {
      const holds = fix.checks.filter((check) => check.holds).length;
      parts.push(fix.patches.map(({ title, note }) => `- ${title}${note ? `. ${note}` : ''}`).join('\n'),
        `\`\`\`diff\n${diffLines(rule.source, fix.rule.source).map(({ kind, text }) => `${{ same: ' ', in: '+', out: '-' }[kind]} ${text}`).join('\n')}\n\`\`\``);
      const commands = fix.patches.flatMap((patch) => commandsOf(patch, netuid));
      if (commands.length) parts.push(`\`\`\`sh\n${commands.join('\n')}\n\`\`\``);
      parts.push(table(['Attack', 'Before', 'After'], fix.results.map(({ attack, plan, ratio }) =>
        [plan.label, pays(findings.find((item) => item.attack === attack)?.ratio ?? 0), pays(ratio)])),
      `${fix.solved ? 'Every attack is closed.' : 'Not everything is closed.'} ${fix.tested} cheats tried while searching. ${fix.checks.length ? `The fix holds in ${holds} of ${fix.checks.length} worlds it was not tuned on, and moves` : 'It moves'} ${percent(fix.harm)} of the honest miners' pay.`);
    }
    const open = fix.results.filter(({ leaks }) => leaks).map((result) => `- ${result.plan.label}: ${nextStep(result, fix.closable?.includes(result.attack))}`);
    if (open.length) parts.push(open.join('\n'));
  }
  parts.push('## Assumptions', [
    `- ${world.miners} honest miners and ${world.stake.length} validators, ${world.checks} answers checked per miner and round`,
    `- ${percent(world.junkPasses)} of junk answers pass a check, ${percent(world.disguiseCaught)} of disguised copies are recognised`,
    `- Doing the work costs ${percent(world.workCost)} of what an honest miner is paid and an account ${percent(world.accountCost)}. Checking costs ${percent(world.checkCost)} of what a validator is paid`,
    `- ${settingsText(chain)}`,
    `- A leak is a cheat that earns more than ${times(LEAK)} the profit of honest work`,
  ].join('\n'));
  return `${parts.join('\n\n')}\n`;
}

const escaped = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const property = (text) => escaped(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function toAnnotations({ findings, cases }, file, offset = 0) {
  const at = (line) => `file=${property(file)},line=${(line ?? 1) + offset}`;
  return [
    ...findings.filter(({ leaks }) => leaks).map(({ label, explained }) => `::error ${at(explained.line)},title=${property(label)}::${escaped(explained.text)}`),
    ...cases.filter(({ status }) => status !== 'pass').map(({ status, line, title, message }) => `::${status === 'fail' ? 'error' : 'warning'} ${at(line)},title=${property(title)}::${escaped(message)}`),
  ];
}
