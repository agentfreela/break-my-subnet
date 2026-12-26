# How the numbers were checked

## Against the live network

`src/chain/replay.js` reads the state of a subnet one block before its last epoch, runs that epoch through the same consensus the page uses and compares four results with what the chain wrote one block later. They are the incentive of every miner, the dividends of every validator, the consensus and the trust of the validators.

On 26 December 2026 we did it for all 144 subnets, between blocks 9802529 and 9805650. That is 35,612 accounts.

| Consensus | Subnets | Median of the largest difference | Largest difference |
| --- | --- | --- | --- |
| Yuma | 84 | 0.0015% | 0.012% |
| Yuma3, with and without liquid alpha | 49 | 0.0019% | 0.021% |
| Null consensus | 11 | 0.055% | 0.35% |

Ten of those subnets pay by two mechanisms, and both were replayed. The chain rounds these results to 1 part in 65,535, which is 0.0015%, so most subnets match to the last digit. The larger gaps in the null consensus come from tiny stakes that the network drops and the replay keeps.

Every row is in [data/replay.json](../data/replay.json). To repeat it on the epoch that ran last:

```sh
node bin/break-my-subnet.js verify 64
node bin/break-my-subnet.js verify --all     # about 15 minutes, because it is gentle with the public node
```

Five recorded epochs, one of each kind, run with the tests and need no network.

## Against the published guarantees

The [consensus documentation](https://www.bittensor.com/docs/internals/consensus) says how much of its weight an honest majority must put on honest miners to keep 60% of the stake. We built the same experiment from its description, with 512 accounts and 64 validators, and measured it.

| Setting | Documentation | Ours |
| --- | --- | --- |
| Weight deviation of 0 / 0.2 / 0.4 | 60 / 67 / 73% | 60 / 67 / 74% |
| Bonds penalty of 0 / 0.5 / 1 | 78 / 76 / 73% | 80 / 78 / 74% |
| Validator share of 0 / 0.25 / 0.5 | 82 / 78 / 73% | 83 / 79 / 74% |
| Kappa of 0.6 with 55% honest stake | no protection | no protection |

## Against the tests of the chain

The weighted median table, `test_bonds`, `test_active_stake` and the Yuma3 scenarios of the public subtensor repository give the same values here.

## Against Python

45 scoring functions, with loops, masks, sorting, moving averages, dictionaries and errors, were run in Python 3.15 with NumPy 2.5 on three sets of measurements. Our reader has to give the same scores, to nine decimal places, or fail where Python fails. The same goes for 49 rules after a fix was written into them. The scripts that produce the reference are in `scripts/reference`.

## The attacks

Each attack has tests for the case where it must pay and the case where it must not. Paying every account in full has to give one machine 16 shares, splitting by identical answers has to take them back, a flat rule has to hold a ring of 40% and give in at half, and so on. The emission of every simulation has to add up to the whole.

## Run it

```sh
npm test
```

172 tests, about 40 seconds, no network. They pass on Node 22, 24 and 26 and on Bun 1.3, where a busy machine needs `bun test --timeout 60000`.
