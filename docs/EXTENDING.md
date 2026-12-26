# Building on it

## An attack of your own

An attack of miners is a file that exports `minerAttack({...})`. [smaller-model.js](../examples/attacks/smaller-model.js) is a complete one.

| Field | What it says |
| --- | --- |
| `id`, `label` | A short name and the one people read |
| `honest` | The plans that count as honest work, used for the comparison |
| `strategies(world)` | The plans to try. The best one is reported |
| `cheats(world, plan)` | The accounts of the cheaters in that plan |
| `effort(world, plan)` | `machines` they own and `useful` work they do, which gives the cost |

An account can set `skill` (share of checks it passes), `latency` in seconds, `capacity` in items per round, `effort` from 0 to 1, `padding`, `joined`, `copies`, and `group` when several accounts send the same answer. What you leave out comes from an average miner.

```sh
node bin/break-my-subnet.js check reward.py --attack my-attack.js --fix
```

An attack that is not about miners can be any object with `id`, `label`, `honest`, `strategies(world)` and `play(rule, world, plan, chain, onRound)`. The ring and the weight copier in [attacks.js](../src/engine/attacks.js) are written that way.

## The report as JSON

`check --json` and the Report button give the same object. `schema` changes when a field changes meaning.

| Field | Content |
| --- | --- |
| `verdict` | `ok`, `leaks`, `line`, `title` and `text`, the sentence at the top of the page |
| `attacks[]` | For each one `leaks`, `ratio`, `line`, `message`, the `strategy` that paid best, its `share` of the miner pay, the `work` it did and the `emission` by group |
| `edgeCases[]` | `status` is `pass`, `warn` or `fail`, with `line` and `message` |
| `fix` | `code`, `changes[]` with their `commands`, the ratio of each attack `after`, `payMoved`, and in how many `unseen` subnets it holds |
| `settings`, `assumptions` | What the run used, enough to repeat it |

## As a library

The engine has no dependency on the page and runs in Node, Bun, Deno and the browser.

```js
import { readFileSync } from 'node:fs';
import { findFix, inspect } from './src/engine/index.js';

const found = inspect(readFileSync('examples/data.py', 'utf8'));
console.log(found.verdict.text);

const { rule, solved } = findFix({ rule: found.rule, world: found.world, chain: found.chain, results: found.findings });
console.log(solved, rule.source);
```

`inspect` takes `signals`, `entry`, `world`, `chain` and `attacks` as options. `src/chain` reads a live subnet with `readSubnet(createClient(), 64)`, and `sceneFrom` turns it into the `world` and `chain` that `inspect` expects.

## Links

**Copy link** puts the whole state after `#r=` as compressed JSON, with the code, the assumptions, the settings and the attacks that are on. A subnet's documentation can link straight to its own rule under test. The page checks every field and drops what is out of range.

## Your own copy

The page is static. Copy `index.html`, `assets`, `src`, `examples` and `data` to any host. `node scripts/snapshot.js` refreshes the list of live subnets, which the page uses when no public node answers.
