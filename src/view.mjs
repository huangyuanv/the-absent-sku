// SPDX-License-Identifier: Apache-2.0
import { parseCatalog } from './check.mjs';
import { bytes, decisions, examples, incoming, json, prior, shared } from './data.mjs';

export function model() {
  const a = parseCatalog(prior), b = parseCatalog(incoming);
  const checks = json('proof/checks.json');
  const rules = Object.fromEntries(Object.entries(checks).map(([key, evidence]) => {
    const card = bytes('rules/' + key + '.md').toString('utf8').trim();
    return [key, {text:card.split('\n\n').slice(1).join('\n\n'),
      query:evidence.query, receipt:evidence.verify.receiptId}];
  }));
  return {
    exports:shared, rules,
    rows:[...new Set([...a.keys(), ...b.keys()])].map(sku => ({
      sku, title:(a.get(sku) ?? b.get(sku)).title,
      before:a.get(sku)?.price ?? null, after:b.get(sku)?.price ?? null
    })),
    cases:decisions().map((row,i) => ({...row, set:examples[i].set}))
  };
}

export const embedded = () => JSON.stringify(model()).replaceAll('<','\\u003c');
