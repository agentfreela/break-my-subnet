import { main } from '../src/cli.js';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
const each = (name, flag) => input(name).split(/\s+/).filter(Boolean).flatMap((value) => [`--${flag}`, value]);

main(['check', input('file'), '--github', '--fix', ...each('function', 'entry'), ...each('signals', 'signal'), ...each('assumptions', 'set'), ...each('attacks', 'attack'), ...each('subnet', 'subnet')]);
