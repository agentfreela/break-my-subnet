import { writeFileSync } from 'node:fs';
import { createClient } from '../src/chain/rpc.js';
import { DEFAULT_CHAIN } from '../src/engine/simulate.js';
import { DEFAULT_PARAMS } from '../src/engine/yuma.js';
import { reader } from '../src/chain/scale.js';
import { decode, keyOf, queryKeys, readFlags, readNetuids } from '../src/chain/storage.js';
import { SUBNET_ITEMS, describeSubnet } from '../src/chain/subnet.js';

const usual = { ...DEFAULT_PARAMS, ...DEFAULT_CHAIN };
const special = (chain) => Object.fromEntries(Object.entries(chain).filter(([name, value]) => (typeof value === 'number' ? Math.abs(value - usual[name]) > 1e-4 : value !== usual[name])));
const client = createClient({ timeout: 40000 });
const head = await client.call('chain_getFinalizedHead');
const block = parseInt((await client.call('chain_getHeader', [head])).number, 16);
const cost = reader(await client.call('state_call', ['SubnetRegistrationRuntimeApi_get_network_registration_cost', '0x', head])).u64() / 1e9;
const flags = await readFlags(client, head);
const netuids = (await readNetuids(client, head)).filter((netuid) => netuid > 0);
const raw = await queryKeys(client, netuids.flatMap((netuid) => SUBNET_ITEMS.map((item) => keyOf(item, netuid))), head);
const subnets = netuids.map((netuid) => {
  const values = Object.fromEntries(SUBNET_ITEMS.map((item) => [item, decode(item, raw.get(keyOf(item, netuid)))]));
  const { block: ignored, ...subnet } = describeSubnet(netuid, block, { ...values, Yuma3On: flags.Yuma3On.has(netuid), LiquidAlphaOn: flags.LiquidAlphaOn.has(netuid) });
  return { ...subnet, chain: special(subnet.chain) };
});
const snapshot = { block, date: new Date().toISOString().slice(0, 10), registrationCost: Number(cost.toFixed(2)), subnets };
writeFileSync(new URL('../data/subnets.json', import.meta.url), `${JSON.stringify(snapshot)}\n`);
const alone = subnets.filter(({ stake }) => stake[0] > 0.5).length;
const voting = subnets.filter(({ stake }) => stake.length > 0).length;
console.log(`Block ${block}: ${subnets.length} subnets, a new one costs ${snapshot.registrationCost} TAO. In ${alone} of ${voting} one validator has more than half of the votes.`);
