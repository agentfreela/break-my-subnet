import { diffLines, nextStep, percent, times } from './engine/index.js';

const CODES = { bold: 1, dim: 2, red: 31, green: 32 };
const INDENT = '  ';
const paints = (color) => Object.fromEntries(Object.entries(CODES).map(([name, code]) => [name, (text) => (color ? `\u001b[${code}m${text}\u001b[0m` : text)]));
const printable = (text) => text.replace(/\t/g, '    ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
const pays = (ratio) => (ratio === 0 ? '0' : times(ratio));

function wrap(text, width, indent = INDENT) {
  const lines = [''];
  for (const word of text.split(' ')) {
    if (lines.at(-1) && lines.at(-1).length + word.length + 1 > width - indent.length) lines.push('');
    lines[lines.length - 1] += `${lines.at(-1) ? ' ' : ''}${word}`;
  }
  return lines.map((line) => indent + line);
}

function attackRows(findings, paint, before = null) {
  const wide = Math.max(...findings.map(({ label }) => label.length));
  return findings.map(({ attack, label, ratio, leaks, line }) => {
    const old = before ? `${pays(before.get(attack)).padStart(5)} to ` : '';
    return `${INDENT}${label.padEnd(wide)}  ${old}${paint.bold(pays(ratio).padStart(5))}  ${leaks ? paint.red('leaks') : paint.green('holds')}${line ? paint.dim(`  line ${line}`) : ''}`;
  });
}

function leakingLines({ rule, findings }, paint) {
  const code = rule.source.split('\n');
  const notes = new Map();
  for (const { explained: { line, short } } of findings) if (line && short) notes.set(line, [...(notes.get(line) ?? []), short]);
  const marked = [...notes].sort(([a], [b]) => a - b).map(([line, texts]) => ({ line, text: printable(code[line - 1]).trimEnd(), note: [...new Set(texts)].join(', ') }));
  const wide = Math.max(0, ...marked.map(({ text }) => text.length));
  return marked.map(({ line, text, note }) => `${INDENT}${paint.dim(String(line).padStart(3))}  ${text.padEnd(wide)}  ${paint.red(note)}`);
}

function fixText({ rule, findings }, fix, { paint, width, netuid }) {
  if (fix.patches.length === 0) return [[paint.bold(fix.solved ? 'Nothing to fix' : 'We found no change worth making')]];
  const holds = fix.checks.filter((check) => check.holds).length;
  const before = new Map(findings.map(({ attack, ratio }) => [attack, ratio]));
  const marks = { same: (text) => paint.dim(`  ${text}`), in: (text) => paint.green(`+ ${text}`), out: (text) => paint.red(`- ${text}`) };
  const commands = fix.patches.flatMap((patch) => patch.commands ?? []).map((command) => INDENT + command.replace('--netuid N', `--netuid ${netuid}`));
  const open = fix.results.filter(({ leaks }) => leaks);
  return [
    [fix.solved ? `${paint.green('✓')} ${paint.bold('This closes it')}` : `${paint.red('✗')} ${paint.bold('This closes part of it')}`,
      ...fix.patches.flatMap(({ title, note }) => wrap(`${title}${note ? `. ${note}` : ''}`, width))],
    diffLines(rule.source, fix.rule.source).map(({ kind, text }) => INDENT + marks[kind](printable(text))),
    commands.length ? [`${INDENT}To change the settings, the owner runs`, ...commands] : [],
    attackRows(fix.results.map(({ attack, plan, ratio, leaks }) => ({ attack, label: plan.label, ratio, leaks })), paint, before),
    open.flatMap((result) => wrap(`${result.plan.label}: ${nextStep(result)}`, width)),
    wrap(`${fix.tested} cheats tried while searching. It ${fix.checks.length ? `holds in ${holds} of ${fix.checks.length} simulated subnets it was not tuned on and ` : ''}moves ${percent(fix.harm)} of the honest miners' pay.`, width),
  ];
}

export function toTerminal(inspection, fix = null, { netuid = 'N', color = false, columns = 80 } = {}) {
  const width = Math.min(columns || 80, 100);
  const { findings, cases, verdict } = inspection;
  const paint = paints(color);
  const trouble = cases.filter(({ status }) => status !== 'pass');
  const parts = [
    [`${verdict.ok ? paint.green('✓') : paint.red('✗')} ${paint.bold(verdict.title)}`, ...wrap(verdict.text, width)],
    attackRows(findings.map(({ explained, ...finding }) => ({ ...finding, line: explained.line })), paint),
    leakingLines(inspection, paint),
    trouble.length ? [`${INDENT}${paint.bold('Edge cases')}`, ...trouble.flatMap(({ title, line, message }) => wrap(`${title}. ${line ? `Line ${line}. ` : ''}${message}`, width))] : [],
    ...(fix ? fixText(inspection, fix, { paint, width, netuid }) : verdict.ok ? [] : [[paint.dim(`${INDENT}Add --fix to look for a change that closes it.`)]]),
  ];
  return parts.filter((part) => part.length).map((part) => part.join('\n')).join('\n\n');
}
