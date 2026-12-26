// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { review } from './check.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const bytes = file => readFileSync(join(root, file));
export const json = file => JSON.parse(bytes(file));
export const prior = bytes('data/prior.csv');
export const incoming = bytes('data/incoming.csv');
export const shared = json('data/export.json');
export const examples = json('data/cases.json');

export function inputFor(item) {
  // Overrides replace whole fields. A removed page cannot leak in from defaults.
  return structuredClone({
    target: item.target ?? shared.target,
    prior: shared.prior,
    incoming: {...shared.incoming, ...item.set}
  });
}

export function decisions() {
  return examples.map(item => {
    const input = inputFor(item);
    return {id: item.id, title: item.title, target: input.target, ...review(prior, incoming, input)};
  });
}
