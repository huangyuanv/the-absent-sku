// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Delimited UTF-8, not a spreadsheet. Keep the bytes for the manifest check and
// compare SKU strings as written. Whitespace fixes and number coercion lose data.
export function parseCatalog(bytes) {
  const input = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  const lines = [];
  let row = [], cell = '', state = 'empty';
  const endCell = () => { row.push(cell); cell = ''; state = 'empty'; };
  const endRow = () => { endCell(); lines.push(row); row = []; };
  for (let i = 0; i < input.length; ++i) {
    const c = input[i];
    if (state === 'quoted') {
      if (c !== '"') cell += c;
      else if (input[i + 1] === '"') { cell += '"'; ++i; }
      else state = 'closed';
    } else if (c === ',') endCell();
    else if (c === '\n') endRow();
    else if (c === '\r' && input[i + 1] === '\n') { endRow(); ++i; }
    else if (c === '"' && state === 'empty') state = 'quoted';
    else if (c === '"' || c === '\r' || state === 'closed') {
      throw new Error('Bad CSV quoting or row ending');
    } else {
      cell += c;
      state = 'plain';
    }
  }
  if (state === 'quoted') throw new Error('Unclosed CSV field');
  if (row.length || state !== 'empty') endRow();
  const header = lines.shift();
  const columns = ['sku','title','price_minor','currency'];
  if (header?.length !== columns.length || columns.some((name, i) => header[i] !== name)) {
    throw new Error('Unexpected CSV header');
  }
  const items = new Map();
  for (const cells of lines) {
    const [sku, title, price, currency] = cells;
    if (cells.length !== 4 || !validKey(sku) || !title.trim() ||
        !/^(?:0|[1-9]\d*)$/.test(price) || !/^[A-Z]{3}$/.test(currency)) {
      throw new Error('Invalid catalog row');
    }
    if (items.has(sku)) throw new Error('Duplicate SKU');
    items.set(sku, {sku, title, price, currency});
  }
  return items;
}

function validKey(value) {
  return typeof value === 'string' && value !== '' && value.trim() === value &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function sameScope(a, b) {
  const dimensions = ['store', 'channel', 'selection'];
  return [a, b].every(s => s && Object.keys(s).length === dimensions.length &&
    dimensions.every(k => validKey(s[k]) && s[k] === a[k]));
}

function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return NaN;
  const ms = Date.parse(value);
  if (Number.isFinite(ms) && new Date(ms).toISOString() === value.replace('Z', '.000Z')) return ms;
  return NaN;
}

function follows(a, b) {
  return validKey(a.id) && validKey(b.id) && a.id !== b.id && b.base === a.id &&
    Number.isSafeInteger(a.revision) && a.revision >= 0 && Number.isSafeInteger(b.revision) &&
    b.revision > a.revision && (b.mode !== 'delta' || b.revision === a.revision + 1) &&
    instant(b.asOf) > instant(a.asOf);
}

function coverageGap(feed, rowCount) {
  if (!['snapshot', 'delta'].includes(feed.mode)) return 'The export does not say which records it includes.';
  if (feed.complete !== true) return 'The exporter did not mark this delivery complete. Wait for a final batch.';
  if (!Array.isArray(feed.pages) || !feed.pageCount || feed.pageCount !== feed.pages.length) {
    return 'The page list is incomplete. The missing SKU could be on a page that never arrived.';
  }
  if (feed.rows !== rowCount) return 'The row count disagrees with the CSV.';
  // Sorting a copy allows manifests to list pages in any order.
  const pages = [...feed.pages].sort((x, y) => x?.page - y?.page);
  let cursor = 0;
  for (const [index, page] of pages.entries()) {
    if (page?.batch !== feed.id) return 'The pages cross batch boundaries. Request a single consistent export.';
    if (page.page !== index + 1) return 'A page number is repeated or skipped, even though the row count matches.';
    if (page.start !== cursor) return 'Page ranges overlap or leave a gap. Check the first row of each page.';
    if (!Number.isSafeInteger(page.count) || page.count < 0 ||
        (page.count === 0 && (rowCount !== 0 || pages.length !== 1))) return 'A page has an invalid row count.';
    cursor += page.count;
    if (cursor > rowCount) return 'The page ranges extend beyond the last row.';
  }
  return cursor === rowCount ? null : 'The page ranges leave rows unaccounted for.';
}

function removalSet(feed, baseline, current) {
  if (!Array.isArray(feed.tombstones)) return null;
  const seen = new Set();
  for (const marker of feed.tombstones) {
    if (marker?.batch !== feed.id || Object.keys(marker).length !== 2 ||
        !validKey(marker.sku) || !baseline.has(marker.sku) ||
        current.has(marker.sku) || seen.has(marker.sku)) return null;
    seen.add(marker.sku);
  }
  return seen;
}

// No connectors or writes. The only outcomes are instructions for a reviewer.
export function review(priorBytes, incomingBytes, manifest) {
  const {prior, incoming, target} = manifest ?? {};
  const trace = [];
  const decide = (rule, action, note) => ({rule, action, note, trace: [...trace, rule]});
  const hold = (rule, note) => decide(rule, 'HOLD', note);
  if (prior?.sha256 !== sha256(priorBytes) || incoming?.sha256 !== sha256(incomingBytes)) {
    return hold('binding', 'The recorded digests do not match the two files.');
  }
  let oldRows, newRows;
  try {
    oldRows = parseCatalog(priorBytes);
    newRows = parseCatalog(incomingBytes);
  } catch {
    return hold('binding', 'The CSV records are malformed or the keys are ambiguous.');
  }
  if (oldRows.size !== prior.rows || !oldRows.has(target)) {
    return hold('binding', 'The baseline must have a confirmed row count and contain this exact SKU.');
  }
  trace.push('binding');
  if (!sameScope(prior.scope, incoming.scope)) {
    return hold('scope', 'The store, channel or product selection differs from the baseline.');
  }
  trace.push('scope');
  if (!follows(prior, incoming)) {
    return hold('time', 'The delivery must follow the named baseline in both time and revision.');
  }
  trace.push('time');
  const gap = coverageGap(incoming, newRows.size);
  if (gap) return hold('pages', gap);
  trace.push('pages');
  const removed = removalSet(incoming, oldRows, newRows);
  if (removed === null) {
    return hold('conflict', 'Removal markers are missing, stale, repeated or inconsistent with the rows.');
  }
  trace.push('conflict');
  if (newRows.has(target)) return decide('retained', 'PRESENT', 'An exact match survives in the incoming CSV.');
  if (removed.has(target)) return decide('explicit', 'REVIEW_MARKER', 'This delivery explicitly names the SKU for removal.');
  if (incoming.mode === 'delta') return decide('delta', 'CARRY_FORWARD', 'The patch has no update for this SKU. Preserve its last state.');
  return decide('snapshot', 'REVIEW_ABSENCE', 'The later full listing omits this SKU. Ask whether it was retired.');
}
