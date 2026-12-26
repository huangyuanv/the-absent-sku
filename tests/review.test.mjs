// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCatalog, review, sha256 } from '../src/check.mjs';
import { bytes, decisions, examples, incoming, inputFor, json, prior, shared } from '../src/data.mjs';
import { embedded } from '../src/view.mjs';

const make = () => structuredClone(shared);
const inspect = manifest => review(prior, incoming, manifest);
function vary(fn) {
  const m = make();
  fn(m.incoming, m);
  return inspect(m);
}
const marker = {sku:'007', batch:'catalog-42'};

test('the offline walkthrough matches the CSVs, manifest, outcomes and real receipt IDs', () => {
  const html = bytes('index.html').toString('utf8');
  const included = html.match(/<script id="fixture" type="application\/json">(.*?)<\/script>/s);
  assert.equal(included?.[1], embedded());
});

test('the two exports balance even though one SKU vanished', () => {
  for (const table of [prior, incoming]) {
    const rows = [...parseCatalog(table).values()];
    assert.equal(rows.length, 4);
    assert.ok(rows.every(row => row.currency === 'USD'));
    assert.equal(rows.reduce((n, r) => n + Number(r.price), 0), 3290);
  }
  const a = parseCatalog(prior), b = parseCatalog(incoming);
  assert.deepEqual([...a.keys()].filter(sku => !b.has(sku)), ['007']);
  assert.deepEqual([...b.keys()].filter(sku => !a.has(sku)), ['R32']);
  assert.ok(b.has('7'));
  assert.equal(a.get('007').title, 'Ink, indigo');
});

test('all 16 fixtures have an independently stated result and a saved rule lookup', () => {
  const expected = {
    full: 'REVIEW_ABSENCE snapshot', patch: 'CARRY_FORWARD delta', removed:'REVIEW_MARKER explicit',
    channel:'HOLD scope', filtered:'HOLD scope', older:'HOLD time', gap:'HOLD time',
    unfinished:'HOLD pages', repeat:'HOLD pages', mixed:'HOLD pages', overlap:'HOLD pages',
    truncated:'HOLD pages', 'stale-note':'HOLD conflict', clash:'HOLD conflict',
    swapped:'HOLD binding', sibling:'PRESENT retained'
  };
  const checks = json('proof/checks.json');
  const evidence = json('proof/decisions.json');
  const rows = decisions();
  assert.deepEqual(rows.map(row => row.id), Object.keys(expected));
  for (const [i, item] of rows.entries()) {
    const {id, action, target, rule, trace} = item;
    assert.equal(action + ' ' + rule, expected[id]);
    assert.equal(target, id === 'sibling' ? '7' : '007');
    assert.deepEqual(evidence[i], {id, action, target, rule, trace, receipt:checks[rule].verify.receiptId});
  }
});

test('one field changes the conclusion without changing either CSV', () => {
  const [full, patch, removed] = examples.slice(0,3).map(inputFor);
  assert.deepEqual({...full.incoming, mode:'delta'}, patch.incoming);
  assert.deepEqual({...patch.incoming, tombstones:[marker]}, removed.incoming);
  assert.deepEqual([full,patch,removed].map(m => inspect(m).action),
    ['REVIEW_ABSENCE','CARRY_FORWARD','REVIEW_MARKER']);
});

test('128 manifest combinations check gate order and halt before weaker evidence', () => {
  for (let mask = 0; mask < 128; mask++) {
    const r = vary(b => {
      if (mask & 1) b.mode = 'delta';
      if (mask & 2) b.tombstones = [marker];
      if (mask & 4) b.tombstones = null;
      if (mask & 8) b.complete = false;
      if (mask & 16) b.revision = 40;
      if (mask & 32) b.scope.store = 'other';
      if (mask & 64) b.sha256 = '';
    });
    const expected = mask & 64 ? 'binding' : mask & 32 ? 'scope' : mask & 16 ? 'time' :
      mask & 8 ? 'pages' : mask & 4 ? 'conflict' : mask & 2 ? 'explicit' :
      mask & 1 ? 'delta' : 'snapshot';
    assert.equal(r.rule, expected, 'mask ' + mask);
    assert.equal(r.action === 'HOLD', mask >= 4);
    assert.equal(r.trace.at(-1), expected);
  }
});

test('declared scope cannot shrink, drift to another store or gain a hidden filter', () => {
  for (const scope of [null, {}, {...shared.incoming.scope, store:'other'},
    {...shared.incoming.scope, selection:'all '}, {...shared.incoming.scope, excluded:'007'}]) {
    assert.equal(vary(b => { b.scope = scope; }).rule, 'scope');
  }
});

test('a newer wall clock cannot rescue the wrong lineage or a missing patch', () => {
  for (const edit of [{id:'catalog-41'}, {base:'other'}, {revision:41}, {revision:'42'},
    {asOf:shared.prior.asOf}, {asOf:'2026-10-31T25:00:00Z'}, {asOf:'2027-02-29T00:00:00Z'},
    {asOf:'2026-10-07T09:00:00'}, {revision:43,mode:'delta'}]) {
    assert.equal(vary(b => Object.assign(b,edit)).rule, 'time');
  }
  assert.equal(vary(b => { b.revision = 43; }).rule, 'snapshot');
});

test('page order is irrelevant. Missing, repeated, mixed or overlapping spans block review', () => {
  assert.equal(vary(b => b.pages.reverse()).rule, 'snapshot');
  for (const change of [b => { b.pages[1].start = 3; }, b => { b.pages[1].page = 1; },
    b => { b.pages[1].batch = 'other'; }, b => { b.pages[1].start = 1; },
    b => { b.pages[1].count = -1; }, b => { b.pages[1] = null; },
    b => { b.pages.pop(); }, b => { b.mode = 'unknown'; }, b => { b.complete = 'true'; },
    b => { b.rows = 5; }, b => { delete b.pageCount; }, b => { b.pages = []; }]) {
    assert.equal(vary(change).rule, 'pages');
  }
});

test('one contradictory or ambiguous tombstone stops the batch', () => {
  for (const tombstones of [undefined, [null], [marker,marker], [{...marker,batch:'catalog-40'}],
    [{...marker,sku:'7'}], [{...marker,sku:'absent'}], [{...marker,revoked:true}], [{sku:'007'}]]) {
    assert.equal(vary(b => { b.tombstones = tombstones; }).rule, 'conflict');
  }
  assert.equal(vary(b => { b.tombstones = [marker]; }).rule, 'explicit');
});

test('exact SKU strings and file pins matter. Even a well-formed changed file must be declared', () => {
  for (const bad of [7, ' 007', '0007', 'unknown', '']) {
    assert.equal(vary((_,m) => { m.target = bad; }).rule, 'binding');
  }
  const edit = Buffer.from(incoming.toString().replace('Rose', 'Red'));
  assert.equal(review(prior, edit, make()).rule, 'binding');
  const double = Buffer.from(incoming.toString().replace('R32,','7,'));
  const m = make();
  m.incoming.sha256 = sha256(double);
  assert.equal(review(prior, double, m).rule, 'binding');
});

test('CSV parser handles quoted commas, escaped quotes, newlines, CRLF and a UTF-8 BOM', () => {
  const header = 'sku,title,price_minor,currency\r\n';
  const valid = Buffer.from('\uFEFF' + header + '07,"Oak ""A""\nsmall",120,USD\r\n7,Twine,85,USD');
  const t = parseCatalog(valid);
  assert.equal(t.get('07').title, 'Oak "A"\nsmall');
  assert.equal(t.get('7').price, '85');
  for (const str of ['007,"open,10,USD', '007,Ti"tle,10,USD', '007,"A"x,10,USD', '0,a,0,usd',
    ' 007,Blue,15,USD', '001,A,15.0,USD', '001,A,15,USD,extra', '001,B', '7,A,1,USD\n7,B,2,USD']) {
    assert.throws(() => parseCatalog(Buffer.from(header + str)));
  }
  assert.throws(() => parseCatalog(Buffer.from([0xff, 0xfe])));
  assert.throws(() => parseCatalog(Buffer.from('sku,name,amount,currency\n')));
});

test('an empty complete export is different from an empty partial export', () => {
  const empty = Buffer.from('sku,title,price_minor,currency\n');
  const m = make();
  Object.assign(m.incoming, {rows:0,pageCount:1,sha256:sha256(empty),
    pages:[{batch:m.incoming.id, page:1, start:0, count:0}]});
  assert.equal(review(prior, empty, m).action, 'REVIEW_ABSENCE');
  m.incoming.mode = 'delta';
  assert.equal(review(prior, empty, m).action, 'CARRY_FORWARD');
  m.incoming.complete = false;
  assert.equal(review(prior, empty, m).action, 'HOLD');
});

function permutations(values) {
  if (values.length === 0) return [[]];
  return values.flatMap((x,i) => permutations(values.filter((_,j) => i !== j)).map(rest => [x,...rest]));
}
function shuffles(bytes) {
  const [header,...rows] = bytes.toString().trimEnd().split('\n');
  return permutations(rows).map(part => Buffer.from([header,...part,''].join('\n')));
}

test('576 independently re-pinned pairs keep row-order invariance', () => {
  const before = shuffles(prior), after = shuffles(incoming);
  assert.equal(before.length * after.length, 576);
  for (const a of before) for (const b of after) {
    const m = make();
    m.prior.sha256 = sha256(a);
    m.incoming.sha256 = sha256(b);
    const original = JSON.stringify(m);
    assert.equal(review(a, b, m).action, 'REVIEW_ABSENCE');
    assert.equal(JSON.stringify(m), original);
  }
});
