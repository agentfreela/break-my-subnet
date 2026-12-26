# Break My Subnet

**Paste a Bittensor subnet's scoring code and we try to cheat it.** You see which cheat pays, which line pays for it, and a change that stops it, before anyone spends TAO.

**[Open the tool](https://break-my-subnet.wyyagency.workers.dev)**, with nothing to install.

![The page with the inference example open. Line 8 is marked in red because it pays every account in full.](docs/screenshot.png)

Every subnet pays its miners by a few lines of Python. When cheating pays better than working, miners cheat, and the owner usually finds out on mainnet. This tool looks for the cheat first. It runs in the browser, with nothing to install and no account.

## Try it

There is no build step and no dependency. Any static server will do.

```sh
npm start            # python3 -m http.server 8080
```

Open http://localhost:8080 and then

1. pick one of the three example subnets, or paste your own function (NumPy and PyTorch both work)
2. read the sentence at the top, which names the line that leaks
3. switch each attack on and off to see who gets every 100 tokens the subnet pays
4. press **Find a fix**, which searches for changes, tests them and writes the code. Untick a change to see what it was holding back
5. type the number of a live subnet to use the validators and the settings it has right now

## What it found in the examples

| Example | How it pays | Cheats that pay | After the fix |
| --- | --- | --- | --- |
| Inference | 70% for being right, 30% for being fast | One machine with 16 accounts takes 61% of the miner pay for 8% of the work (line 8). Miners who send junk at once take 22% for none of it (line 5). | Closed. Holds in 8 of 8 subnets it was not tuned on and moves 7% of the honest pay. |
| Data | More good rows, more pay | One machine with 16 accounts takes 64% for 8% of the work (line 7). Miners who pad their answers five times over take 39% for 14% (line 6). | Closed. Holds in 7 of 8 and moves 7%. |
| Competition | The three best share everything | One machine with four accounts takes 77% for 8% of the work (line 8). | Closed. Holds in 8 of 8 and moves nothing. |

In all three, a validator that copies weights earns more than one that checks the answers. A ring of validators with 40% of the votes gets nowhere, because Yuma holds until half. On the live network that half is closer than it sounds. On 26 December 2026, one validator alone had more than half of the active votes in 107 of the 143 subnets where validators vote. No scoring rule fixes that, and the tool says so instead of inventing a patch.

It also runs the code through edge cases. In the inference example, one response time logged as 0 turns a score into infinity and spoils every weight.

## In a terminal

Node 22 or newer, nothing to install.

```sh
node bin/break-my-subnet.js check examples/inference.py --fix     # attack the rule, then look for a fix
node bin/break-my-subnet.js check reward.py --subnet 64           # with the validators and settings of a live subnet
node bin/break-my-subnet.js check reward.py --write fixed.py      # save the fixed code
node bin/break-my-subnet.js subnet 64                             # who holds the votes
node bin/break-my-subnet.js verify 64                             # replay its last epoch and compare every number
```

The first command starts like this.

```
✗ Three ways to cheat this rule
  Line 8 pays every account in full and never looks for identical answers, so
  one machine with 16 accounts takes 61% of the miner pay for 8% of the work.

  Lazy miners            2.3×  leaks  line 5
  Fake accounts           13×  leaks  line 8
  Validators in a ring  1.01×  holds
  Weight copying        1.19×  leaks

    5      speed = 1 / latency         pays for speed, right or wrong
    8      return total / total.sum()  pays every account in full
```

It ends with 0 when the rule holds, 1 when it leaks, 2 when the code or the command is wrong and 3 when the network does not answer. `--json` and `--markdown` print the whole report, and `--help` lists the rest.

## On every pull request

The repository is a GitHub Action too. It marks the line that leaks in the diff, writes the report with the suggested fix in the job summary and fails the check.

```yaml
steps:
  - uses: actions/checkout@v7
  - uses: agentfreela/break-my-subnet@main
    with:
      file: validator/reward.py
```

`function`, `signals`, `assumptions`, `attacks` and `subnet` are optional and described in [action.yml](action.yml).

## Add your own attack

An attack is one file. [examples/attacks/smaller-model.js](examples/attacks/smaller-model.js) has miners who promise a large model and serve a smaller one, in 16 lines. It runs next to the built-in ones, gets its line marked and takes part in the search for a fix.

```sh
node bin/break-my-subnet.js check examples/inference.py --attack examples/attacks/smaller-model.js --fix
```

[docs/EXTENDING.md](docs/EXTENDING.md) covers attacks, the JSON report, the shared links and using the engine as a library.

## Why trust the numbers

* The consensus is our own implementation, written from the public documentation. It replayed the latest epoch of all 144 live subnets, 35,612 accounts, and no result was off by more than 0.35%.
* It reproduces the guarantees the documentation publishes, within two points.
* Our Python reader gives the same scores as Python 3.15 and NumPy 2.5 in 45 scoring functions and 49 patched ones.
* 172 tests cover the emission, each attack, the reader, the search for fixes, the network client, the command line and the shared links.

How each check works and how to repeat it is in [docs/VERIFICATION.md](docs/VERIFICATION.md).

## What it does not do

It finds cheats that pay in a simulated subnet, with assumptions you can read and change. Passing is not proof that a rule is safe. It does not see your validator's network code, off-chain deals or attacks nobody has described yet. [docs/MODEL.md](docs/MODEL.md) lists every assumption and its limits.

## Security

* Pasted code is never handed to Python or JavaScript. A small interpreter of our own reads it, with no access to files, the network or the page, and stops loops, recursion and huge arrays.
* The code stays in the browser. The page can only reach its own files and three public Bittensor nodes, and a content security policy enforces it.
* A shared link carries the code after the `#`, which browsers do not send to the server. Everything that comes from a link is checked and clamped.
* No dependencies, no cookies, no analytics.

## Folders

| | |
| --- | --- |
| `src/rule` | Reads and runs the scoring code |
| `src/engine` | Consensus, simulated subnet, attacks, search for the line and for the fix, reports |
| `src/chain` | Reads live subnets and replays their epochs |
| `src/app` | The page |
| `bin`, `src/cli.js`, `action.yml` | Terminal and GitHub Action |
| `scripts` | Refresh the snapshot of the subnets and the reference results from Python |
| `test` | `npm test` |

Everything here was written from scratch during the 2026 Bittensor Global Hackathon.

## License

[MIT](LICENSE). The fonts have their own license in [assets/fonts/OFL.txt](assets/fonts/OFL.txt).
