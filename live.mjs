// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { json } from './src/data.mjs';
import { rules, sandbox } from './src/knolo.mjs';
import { collect, summary } from './src/proof.mjs';

try {
  const result = await collect(sandbox());
  assert.deepEqual(result.pin, json('proof/pin.json'));
  const original = json('proof/checks.json');
  for (const key of rules) assert.equal(result.checks[key].objectId, original[key].objectId);
  summary(result);
  console.log('Fresh stdio run matches the included image and all nine source objects.');
} catch (error) {
  console.error('Fresh evidence check failed.', error.code || error.name);
  process.exitCode = 1;
}
