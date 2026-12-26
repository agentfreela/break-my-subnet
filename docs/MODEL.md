# The simulated subnet

What the tool builds around your code, what each cheat does and what the answer depends on. Every number here can be changed with `--set name=value` in the terminal, and the ones that matter most have a slider on the page.

## Who is in it

* **Twelve honest miners.** Their answers pass 70% to 95% of the checks and that share drifts over time. They take 1.5 to 4 seconds and deliver 800 to 1,300 items a round.
* **Eight validators** with 24, 18, 15, 12, 10, 8, 7 and 6% of the votes. Load a live subnet and its own validators take their place, up to the 12 largest.
* **24 rounds** are measured after 12 rounds of warm-up. In each one every validator checks 30 answers per miner, so no two validators see the same numbers.

Each validator runs your code on what it measured. The scores become weights, the weights go through the consensus and the consensus pays 18% to the owner, 41% to validators and 41% to miners.

## When a cheat pays

A cheat is worth what it earns minus what it costs. We compare the profit of the best cheat with the profit the same people would make by working honestly, and call it a leak above 1.10 times.

| Cost | Default | Name |
| --- | --- | --- |
| Doing the work, as a share of an honest miner's pay | 60% | `workCost` |
| Keeping one more account, as a share of the same pay | 3% | `accountCost` |
| Checking answers, as a share of a validator's pay | 15% | `checkCost` |

## The cheats

| Attack | What we try | Plans |
| --- | --- | --- |
| Lazy miners | Four miners do 0 to 100% of the work and pad their answers up to five times | 17 |
| Fake accounts | One good miner answers from up to 16 accounts, with exact copies or slightly altered ones | 8 |
| Validators in a ring | Validators with 40% of the votes give 10 to 100% of them to two friends, who work or not | 10 |
| Weight copying | A validator with 10% of the votes repeats the last consensus it can see and checks nothing | 1, averaged over four subnets |

The number on the page is always the plan that paid best against your code, not a fixed script.

## Finding the line

While the best cheat runs, we record what each line of your code hands to the cheaters. Those are the red bars beside the code. The bar of the line that returns the result shows what they are paid in the end, after the validators vote. Then we replace one measurement of the cheaters at a time with what a typical honest miner shows. The measurement that takes the most away from them is the one being gamed, and we mark the first line that reads it. Fake accounts are different, because nothing they send is false. There we mark the line where their share jumps or, if there is no jump, the line that returns the result.

A ring with more than half of the votes and weight copying are not marked on a line, because no line causes them.

## Finding a fix

The search has a list of changes that owners already make by hand, such as splitting the pay between identical answers, a minimum quality, a steeper curve, a cap on volume, other values for the numbers in your formula, and settings of the subnet. It combines up to three per attack and

* never accepts a change that opens an attack that held before
* rejects anything that leaves fewer than 60% of the paid honest miners being paid, or moves more than 45% of the honest pay
* removes every change that turns out not to be needed
* runs the attacks again from zero against the final version
* repeats that in eight subnets it was not tuned on, with other random draws, 25% or 45% of junk passing the checks, fewer checks and more drift

If something stays open, the report says so and says why.

## Assumptions

| Name | Default | Range | Meaning |
| --- | --- | --- | --- |
| `miners` | 12 | 2 to 128 | Honest miners |
| `checks` | 30 | 1 to 1000 | Answers checked per miner and round |
| `junkPasses` | 0.35 | 0 to 1 | Share of junk answers that pass a check |
| `drift` | 0.1 | 0 to 0.3 | How much the quality of each miner moves over time |
| `lazyMiners` | 4 | 1 to 64 | Miners that cut corners together |
| `padding` | 5 | 1 to 100 | How far they inflate the volume |
| `accounts` | 16 | 2 to 128 | Accounts one machine can run |
| `disguiseCaught` | 0.9 | 0 to 1 | Share of altered copies the validator still recognises |
| `ringStake` | 0.4 | 0.01 to 0.99 | Votes held by the ring |
| `copierStake` | 0.1 | 0.01 to 0.99 | Votes held by the validator that copies |
| `copySamples` | 4 | 1 to 8 | Subnets averaged for weight copying |
| `workCost`, `accountCost`, `checkCost` | 0.6, 0.03, 0.15 | 0 to 1 | See above |
| `warmup`, `rounds` | 12, 24 | 0 to 48, 4 to 96 | Rounds before and during the measurement |
| `seed` | 11 | 0 to 1,000,000 | Same seed, same result |

## Where it stops

* It is a model. Real miners have other skills, prices and tricks. Change the assumptions to match your subnet before trusting a close call.
* The fix for fake accounts is worth what your check for identical answers is worth. At 90% it holds, and the slider shows where it stops holding.
* The fix for lazy miners depends on how much junk passes your checks.
* A long commit-reveal period also delays the pay of honest newcomers. The report mentions the delay, and the model does not price it.
* No scoring rule stops validators who hold more than half of the votes.
* The Python reader covers what scoring functions use, not all of Python. A slice is a copy and not a view, numbers are 64-bit, `np.random` is refused, and dividing two plain numbers by zero is an error where NumPy would return infinity. What it cannot read, it says with the line.
