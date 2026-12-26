import { ATTACKS, DEFAULT_CHAIN, RuleError, applyPatches, attackRule, compileRule, createWorld, diffLines, examine, findFix, harm, honestPay, nextStep, stressTest, toJson, toMarkdown, verdictOf, whoGets } from '../engine/index.js';

let inspection = null;
let fix = null;

const plain = (finding, switchedOff = false) => {
  const { attack, ratio, leaks, tried, best, honest, blamed, explained, emission } = finding;
  return {
    attack, ratio, leaks, tried, emission, line: explained.line, short: explained.short, text: explained.text, shares: [...blamed.shares],
    fair: whoGets({ attack, best: honest }).cheats, validators: attack === 'ring' || attack === 'copy' ? best.validators : [], next: nextStep(finding, switchedOff),
  };
};

const describeRule = (rule) => ({
  name: rule.name, functions: rule.functions,
  inputs: [...rule.params.map(({ name, signal, optional }) => ({ name, signal, optional })),
    ...rule.attributes.map(({ name, signal }) => ({ name: `self.${name}`, signal, optional: true }))],
});

const describeFix = ({ rule, chain, patches, results, tested, harm: moved, checks, closable = [] }) => {
  const findings = results.map((result) => examine({ rule, world: inspection.world, chain, result }));
  return {
    ...describeRule(rule), source: rule.source, chain, tested, harm: moved, worlds: checks.length, holds: checks.filter((check) => check.holds).length,
    patches: fix.all.map(({ id, title, note, commands }) => ({ id, title, note, commands, on: patches.some((patch) => patch.id === id) })),
    findings: findings.map((finding) => plain(finding, closable.includes(finding.attack))), verdict: verdictOf(findings), cases: stressTest(rule), diff: diffLines(inspection.rule.source, rule.source),
  };
};

const JOBS = {
  inspect({ source, signals, entry, world, chain, attacks }, send) {
    fix = null;
    inspection = null;
    const rule = compileRule(source, { signals, entry });
    send('rule', describeRule(rule));
    if (rule.unknown.length) return;
    const scene = createWorld(world);
    const settings = { ...DEFAULT_CHAIN, ...chain };
    const findings = attacks.map((attack) => {
      const finding = examine({ rule, world: scene, chain: settings, result: attackRule(rule, scene, attack, settings) });
      send('finding', plain(finding));
      return finding;
    });
    inspection = { rule, world: scene, chain: settings, findings, cases: stressTest(rule), verdict: verdictOf(findings) };
    send('verdict', { verdict: inspection.verdict, cases: inspection.cases });
  },
  fix(_, send) {
    const { rule, world, chain, findings } = inspection;
    const found = findFix({ rule, world, chain, attacks: findings.map(({ attack }) => attack), results: findings, onProgress: (step) => send('progress', step) });
    fix = { all: found.patches, found, current: found };
    send('fix', describeFix(found));
  },
  choose({ ids }, send) {
    const { rule, world, chain, findings } = inspection;
    const patches = fix.all.filter(({ id }) => ids.includes(id));
    if (patches.length === fix.all.length) fix.current = fix.found;
    else {
      const patched = applyPatches(rule, chain, patches);
      const results = findings.map(({ attack }) => attackRule(patched.rule, world, attack, patched.chain));
      const moved = harm(honestPay(rule, world, chain).pay, honestPay(patched.rule, world, patched.chain).pay);
      fix.current = {
        ...fix.found, ...patched, patches, results, harm: moved, checks: [], solved: results.every(({ leaks }) => !leaks),
        closable: fix.found.results.filter(({ leaks }) => !leaks).map(({ attack }) => attack),
      };
    }
    send('fix', describeFix(fix.current));
  },
  report({ format, netuid }, send) {
    const found = fix?.current ?? null;
    send('report', { format, text: format === 'json' ? `${JSON.stringify(toJson(inspection, found, netuid), null, 2)}\n` : toMarkdown(inspection, found, netuid) });
  },
};

self.onmessage = ({ data: { id, job, ...details } }) => {
  const send = (kind, body) => self.postMessage({ id, job, kind, body });
  try {
    JOBS[job](details, send);
  } catch (error) {
    if (!(error instanceof RuleError || error instanceof RangeError)) throw error;
    send('error', { message: error.message, line: error instanceof RuleError ? error.line : null });
  }
  send('done', null);
};
