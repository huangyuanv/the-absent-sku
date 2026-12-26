// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { rules, body, question, openImage, build, mount, withServer, read } from './knolo.mjs';
import { decisions } from './data.mjs';
import { sha256 } from './check.mjs';

const save = (file, obj) => writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', {flag:'wx'});

// A valid receipt for the wrong rule still verifies. Require the returned bytes
// to be the exact Markdown for the rule the catalog comparison selected.
export function bindRule(rule, envelope, reader) {
  const r = envelope.receipt;
  assert.equal(envelope.redacted?.caller, true);
  assert.equal(r.imageId, 'rules');
  assert.equal(r.stateRoot, reader.stateRoot);
  assert.equal(r.query, question(rule));
  assert.equal(r.match, 'all');
  assert.equal(r.authorization.decision, 'allow');
  assert.equal(r.hitCount, 1);
  assert.equal(r.queryResult.hits.length, 1);
  assert.equal(r.returned.length, 1);
  const {objectId, start, end} = r.returned[0];
  assert.equal(objectId, r.queryResult.hits[0].objectId);
  assert.deepEqual(r.authorization.allowedHits, [{objectId,kind:'chunk'}]);
  const object = reader.getObject(objectId);
  assert.equal(object?.kind, 'chunk');
  assert.equal(start, 0);
  assert.equal(end, object.bytes.length);
  const chunk = Buffer.from(object.bytes).toString('utf8');
  assert.ok(chunk.startsWith('source: skills/' + rule + '/SKILL.md\n'));
  assert.equal(chunk.slice(chunk.indexOf('\n\n') + 2), body(rule));
  return objectId;
}

function verifyOne(work, image, reader, dir, key) {
  const file = join(dir, 'receipts', key + '.json');
  const invoke = verb => JSON.parse(work.run('cli', 'receipt', verb, file, '--pack', image));
  const verify = invoke('verify');
  const cite = invoke('cite');
  const bundle = read(file);
  const objectId = bindRule(key, bundle, reader);
  assert.equal(verify.ok, true);
  assert.equal(verify.redactedCaller, true);
  assert.equal(verify.receiptId, bundle.receipt.receiptId);
  assert.equal(verify.stateRoot, reader.stateRoot);
  assert.equal(cite.version, 'knolo-verified-answer-v1');
  assert.equal(cite.bundleSha256, 'sha256-' + sha256(readFileSync(file)));
  assert.equal(cite.pack.byteSha256, verify.byteSha256);
  assert.equal(cite.pack.stateRoot, reader.stateRoot);
  return {query:question(key), objectId, verify, cite};
}

function linkCases(checks) {
  const results = decisions();
  assert.deepEqual(new Set(results.map(r => r.rule)), new Set(rules));
  return results.map(({id, target, action, rule, trace}) => ({
    id, target, action, rule, trace, receipt:checks[rule].verify.receiptId
  }));
}

export async function verifySaved(work, dir) {
  const image = join(dir, 'skills.v5');
  const pin = read(join(dir, 'pin.json'));
  const reader = await openImage(image, pin);
  const expected = read(join(dir, 'checks.json'));
  for (const key of rules) {
    assert.deepEqual(verifyOne(work, image, reader, dir, key), expected[key]);
    const verified = read(join(dir, 'receipts', key + '.json'));
    assert.deepEqual(verified.policy, read(join(dir, 'policy.json')));
    // Keep every real receipt intact. Pair it with each other decision to
    // check that a valid citation cannot stand in for an unrelated judgment.
    for (const other of rules) if (other !== key) {
      assert.throws(() => bindRule(other, verified, reader), assert.AssertionError);
    }
  }
  assert.equal(new Set(Object.values(expected).map(info => info.objectId)).size, rules.length);
  assert.deepEqual(linkCases(expected), read(join(dir, 'decisions.json')));
  return {pin, checks:expected};
}

export async function collect(work) {
  const pack = build(work);
  const reader = await openImage(pack.image, pack.pin);
  const config = mount(work, pack);
  const dir = join(work.dir, 'proof');
  mkdirSync(join(dir, 'receipts'), {recursive:true});
  copyFileSync(pack.image, join(dir,'skills.v5'));
  copyFileSync(pack.policy, join(dir,'policy.json'));
  save(join(dir,'pin.json'), pack.pin);

  const fetched = await withServer(work, config, async call => {
    const status = await call('knolo_status', {});
    assert.equal(status.mounts.length, 1);
    assert.equal(status.mounts[0].stateRoot, pack.pin.stateRoot);
    const verified = await call('knolo_verify', {imageId:'rules'});
    assert.equal(verified.results[0].byteSha256, pack.pin.sha256);
    assert.equal(verified.results[0].stateRoot, pack.pin.stateRoot);
    const found = {};
    for (const key of rules) {
      const query = question(key);
      const result = await call('knolo_search', {query, imageIds:['rules'], limit:1});
      assert.equal(result.hits.length, 1);
      assert.equal(result.receipts.length, 1);
      const {imageId, objectId, stateRoot, receiptId, match} = result.hits[0];
      assert.equal(stateRoot, pack.pin.stateRoot);
      assert.equal(imageId, 'rules');
      assert.equal(match, 'all');
      assert.match(receiptId, /^qr_[a-f0-9]+$/);
      assert.equal(receiptId, result.receipts[0].receiptId);
      const answer = await call('knolo_get', {imageId,objectId,stateRoot});
      assert.equal(answer.objectId, objectId);
      assert.equal(answer.content, Buffer.from(reader.getObject(objectId).bytes).toString('utf8'));
      found[key] = {objectId, receiptId};
    }
    return found;
  });

  const checks = {};
  for (const key of rules) {
    const path = join(dir, 'receipts', key + '.json');
    work.run('cli', 'receipt', 'export', fetched[key].receiptId, '--config', config, '--out', path, '--redact');
    const proof = verifyOne(work, pack.image, reader, dir, key);
    assert.equal(proof.objectId, fetched[key].objectId);
    assert.equal(proof.verify.receiptId, fetched[key].receiptId);
    checks[key] = proof;
  }
  save(join(dir, 'checks.json'), checks);
  save(join(dir, 'decisions.json'), linkCases(checks));
  return {pin:pack.pin, checks, dir};
}

export function summary({pin, checks}) {
  console.log('Image SHA-256', pin.sha256);
  console.log('State root', pin.stateRoot);
  for (const key of rules) console.log(key.padEnd(10), checks[key].verify.receiptId, 'verify + cite OK');
  console.log(linkCases(checks).length, 'cases linked to', rules.length, 'rules.');
}
