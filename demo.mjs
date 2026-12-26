// SPDX-License-Identifier: Apache-2.0
import { decisions, json } from './src/data.mjs';

const rows = decisions();
const selected = process.argv[2];
if (!selected) {
  console.log('Case'.padEnd(14), 'SKU'.padEnd(5), 'Decision'.padEnd(16), 'Rule');
  for (const {id, target, action, rule} of rows) {
    console.log(id.padEnd(14), target.padEnd(5), action.padEnd(16), 'rules/' + rule + '.md');
  }
} else if (rows.some(row => row.id === selected)) {
  const row = rows.find(item => item.id === selected);
  const proof = json('proof/checks.json')[row.rule];
  console.log(row.title + ' / SKU ' + row.target + ' / ' + row.action);
  console.log(row.note);
  console.log('Checks', row.trace.join(' > '));
  console.log('Recorded rule lookup', proof.verify.receiptId, 'in proof/receipts/' + row.rule + '.json');
} else {
  console.error('Unknown case. Run node demo.mjs for the list.');
  process.exitCode = 1;
}
