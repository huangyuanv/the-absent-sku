// SPDX-License-Identifier: Apache-2.0
import { join } from 'node:path';
import { root } from './src/data.mjs';
import { sandbox } from './src/knolo.mjs';
import { verifySaved, summary } from './src/proof.mjs';

try {
  summary(await verifySaved(sandbox(), join(root, 'proof')));
  console.log('Rejected all 72 wrong rule and receipt pairings.');
} catch (error) {
  console.error('Saved evidence check failed.', error.code || error.name);
  process.exitCode = 1;
}
