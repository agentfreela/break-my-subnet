import { writeFileSync } from 'node:fs';
import { patchCases } from './patch-cases.js';

writeFileSync(new URL('../../test/fixtures/patched-results.json', import.meta.url), JSON.stringify({ cases: patchCases() }));
