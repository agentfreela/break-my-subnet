import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compareEpoch, paramsFrom, readEpoch } from './chain/replay.js';
import { ARCHIVE, ChainError, createClient } from './chain/rpc.js';
import { readFlags, readNetuids } from './chain/storage.js';
import { readSubnet, sceneFrom } from './chain/subnet.js';
import { ATTACKS, DEFAULT_WORLD, RuleError, SIGNALS, count, findFix, inspect, settingsText, toAnnotations, toJson, toMarkdown } from './engine/index.js';
import { toTerminal } from './terminal.js';

const HELP = `Break My Subnet: try to cheat a scoring rule before real miners do.

  check <file.py>      attack the rule and say which line leaks
  subnet <number>      show who holds the votes of a live subnet, and its settings
  verify <number...>   replay the last real epoch of a live subnet and compare every number

Options for check
  --fix                search for a fix, test it and show the change
  --write <file>       save the fixed code (implies --fix)
  --subnet <number>    use the validators and settings of a live subnet
  --attacks <list>     ${Object.keys(ATTACKS).join(',')}
  --attack <file.js>   add an attack of your own
  --entry <name>       the function to test, when the file has several
  --signal <a=b>       what a parameter means: ${Object.keys(SIGNALS).join(', ')}
  --set <name=value>   change an assumption, such as ringStake=0.3 or accounts=32
  --json, --markdown   print the whole report, for a script or to keep
  --github             print annotations for GitHub Actions, and the report as the summary of the job

Options for verify
  --all                every live subnet, slowly
  --json               print the numbers

Exit codes: 0 the rule holds, 1 it leaks, 2 the rule or the command is wrong, 3 the network did not answer.
`;

class UsageError extends Error {}

const OPTIONS = {
  fix: { type: 'boolean' }, write: { type: 'string' }, subnet: { type: 'string' }, attacks: { type: 'string' }, attack: { type: 'string', multiple: true },
  entry: { type: 'string' }, signal: { type: 'string', multiple: true }, set: { type: 'string', multiple: true }, json: { type: 'boolean' },
  markdown: { type: 'boolean' }, github: { type: 'boolean' }, all: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
};

const out = (text) => process.stdout.write(`${text}\n`);
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

function pairs(list, flag) {
  return (list ?? []).map((item) => {
    const at = item.indexOf('=');
    if (at < 1) throw new UsageError(`--${flag} takes name=value, not "${item}".`);
    return [item.slice(0, at), item.slice(at + 1)];
  });
}

function assumptions(list) {
  return Object.fromEntries(pairs(list, 'set').map(([name, value]) => {
    if (typeof DEFAULT_WORLD[name] !== 'number') throw new UsageError(`There is no assumption called ${name}. Use ${Object.keys(DEFAULT_WORLD).filter((key) => typeof DEFAULT_WORLD[key] === 'number').join(', ')}.`);
    if (value.trim() === '' || !Number.isFinite(Number(value))) throw new UsageError(`${name} takes a number, not "${value}".`);
    return [name, Number(value)];
  }));
}

function signalsFrom(list) {
  return Object.fromEntries(pairs(list, 'signal').map(([name, signal]) => {
    if (!SIGNALS[signal]) throw new UsageError(`There is no measurement called ${signal}. Use ${Object.keys(SIGNALS).join(', ')}.`);
    return [name, signal];
  }));
}

function netuidFrom(text) {
  const netuid = Number(text);
  if (!Number.isInteger(netuid) || netuid < 1) throw new UsageError(`"${text}" is not a subnet number.`);
  return netuid;
}

function read(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    throw new UsageError(`Can't read ${file}.`);
  }
}

async function check(file, options) {
  if (!file) throw new UsageError('Say which file to check, for example: break-my-subnet check examples/inference.py');
  const own = await Promise.all((options.attack ?? []).map(async (path) => (await import(pathToFileURL(resolve(path)))).default));
  const attacks = [...(options.attacks?.split(',') ?? Object.keys(ATTACKS)), ...own];
  const wrong = attacks.find((attack) => typeof attack === 'string' && !ATTACKS[attack]);
  if (wrong) throw new UsageError(`There is no attack called ${wrong}. Use ${Object.keys(ATTACKS).join(', ')}.`);
  const scene = options.subnet ? sceneFrom(await readSubnet(createClient(), netuidFrom(options.subnet))) : { world: {}, chain: {} };
  const inspection = inspect(read(file), {
    entry: options.entry ?? null, signals: signalsFrom(options.signal), attacks, chain: scene.chain, world: { ...scene.world, ...assumptions(options.set) },
  });
  const fix = options.fix || options.write
    ? findFix({ rule: inspection.rule, world: inspection.world, chain: inspection.chain, attacks, results: inspection.findings }) : null;
  if (options.write) writeFileSync(options.write, `${fix.rule.source.trimEnd()}\n`);
  if (options.json) out(JSON.stringify(toJson(inspection, fix, options.subnet), null, 2));
  else if (options.github) {
    toAnnotations(inspection, file).forEach(out);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, toMarkdown(inspection, fix, options.subnet));
  } else if (options.markdown) out(toMarkdown(inspection, fix, options.subnet));
  else {
    const { isTTY, columns } = process.stdout;
    out(toTerminal(inspection, fix, { netuid: options.subnet, color: Boolean(isTTY) && !process.env.NO_COLOR, columns }));
  }
  return inspection.verdict.ok ? 0 : 1;
}

async function subnet(number, options) {
  const found = await readSubnet(createClient(), netuidFrom(number));
  if (options.json) { out(JSON.stringify(found, null, 2)); return 0; }
  let held = 0;
  const majority = found.stake.findIndex((share) => { held += share; return held > 0.5; }) + 1;
  out(`Subnet ${found.netuid} at block ${found.block}`);
  out(`${found.miners} registered, ${found.stake.length} validators voting. ${majority === 1 ? 'One validator has' : `Together, ${count(majority)} validators have`} more than half of the votes.`);
  out(`Votes: ${found.stake.slice(0, 12).map((share) => `${(100 * share).toFixed(1)}%`).join(', ')}`);
  out(settingsText(found.chain));
  return 0;
}

async function verify(numbers, options) {
  const client = createClient({ endpoints: [ARCHIVE], timeout: 40000, retries: 3 });
  const head = await client.call('chain_getFinalizedHead');
  const netuids = options.all ? (await readNetuids(client, head)).filter((netuid) => netuid > 0) : numbers.map(netuidFrom);
  if (netuids.length === 0) throw new UsageError('Say which subnet to replay, for example: break-my-subnet verify 64');
  const flags = await readFlags(client, head);
  const rows = [];
  for (const netuid of netuids) {
    if (rows.length) await wait(2500);
    try {
      const epoch = await readEpoch(client, netuid, { flags });
      const gaps = compareEpoch(epoch);
      const largest = Math.max(...Object.values(gaps));
      rows.push({ netuid, block: epoch.block, accounts: epoch.settings.SubnetworkN, consensus: paramsFrom(epoch.settings).consensus, liquidAlpha: epoch.settings.LiquidAlphaOn, mechanisms: epoch.mechanisms.length, largest, gaps });
      if (!options.json) out(`Subnet ${netuid}, block ${epoch.block}: the largest difference is ${(100 * largest).toFixed(4)}% across ${epoch.settings.SubnetworkN} accounts`);
    } catch (error) {
      if (!(error instanceof ChainError)) throw error;
      rows.push({ netuid, error: error.message });
      if (!options.json) out(`Subnet ${netuid}: ${error.message}`);
    }
  }
  if (options.json) out(JSON.stringify(rows, null, 1));
  return rows.every(({ error }) => !error) ? 0 : 3;
}

async function command(args) {
  let parsed;
  try {
    parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values, positionals: [name, ...rest] } = parsed;
  if (values.help || !name) { out(HELP); return name || values.help ? 0 : 2; }
  if (name === 'check') return check(rest[0], values);
  if (name === 'subnet') return subnet(rest[0], values);
  if (name === 'verify') return verify(rest, values);
  throw new UsageError(`There is no command called ${name}. Try --help.`);
}

export async function main(args) {
  try {
    process.exitCode = await command(args);
  } catch (error) {
    const known = error instanceof UsageError || error instanceof RuleError || error instanceof ChainError || error instanceof RangeError;
    process.stderr.write(`${known ? (error instanceof RuleError && error.line ? `Line ${error.line}: ` : '') + error.message : error.stack}\n`);
    process.exitCode = error instanceof ChainError ? 3 : 2;
  }
}
