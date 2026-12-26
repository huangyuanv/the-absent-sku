// SPDX-License-Identifier: Apache-2.0
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { bytes, root } from './data.mjs';
import { sha256 } from './check.mjs';

export const rules = ['binding','scope','time','pages','conflict','retained','explicit','delta','snapshot'];
export const read = file => JSON.parse(readFileSync(file));
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});
export const body = key => bytes('rules/' + key + '.md').toString('utf8').trim();
export const question = key => body(key).split('\n')[0].slice(2).toLowerCase();

const modules = resolve(process.env.ABSENT_MODULES || join(root, 'node_modules'));
const bins = {box: 'knolo-box.mjs', cli: 'knolo.mjs', mcp: 'knolo-mcp.mjs'};
const entry = name => join(modules, '@knolo', name, 'bin', bins[name]);

export async function openImage(image, pin) {
  const file = join(modules, '@knolo', 'core', 'dist', 'index.js');
  const core = await import(pathToFileURL(file).href);
  const raw = readFileSync(image);
  assert.equal(sha256(raw), pin.sha256);
  const reader = core.openKnowledgeImageV5(raw);
  assert.equal(reader.stateRoot, pin.stateRoot);
  return reader;
}

// Child tools receive an isolated home, fresh audit directory, explicit roots
// and no inherited application credentials, profiles or shell startup files.
export function sandbox() {
  const base = resolve(process.env.ABSENT_WORK || join(root, '.replay'));
  mkdirSync(base, {recursive: true});
  const dir = mkdtempSync(join(base, 'run-'));
  const env = {HOME: dir, USERPROFILE: dir, GROK_HOME: join(dir, 'empty'),
    TMPDIR: dir, TEMP: dir, TMP: dir, PATH: dirname(process.execPath)};
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const options = {cwd: dir, env, windowsHide: true};
  function run(name, ...args) {
    const child = spawnSync(process.execPath, [entry(name), ...args], {
      ...options, encoding:'utf8', timeout: 45000, maxBuffer: 4_000_000
    });
    if (child.status !== 0) {
      const msg = (child.stderr || child.stdout || 'Check npm ci and the local files.')
        .replaceAll(dir, '<scratch>').replaceAll(modules, '<dependencies>').replaceAll(root, '<project>');
      throw new Error(name + ' ' + args[0] + ' failed. ' + msg.trim().slice(0,500));
    }
    return child.stdout;
  }
  return {dir, run, options};
}

export function build(work) {
  const {dir, run} = work;
  const skills = join(dir, 'skills');
  const output = join(dir, 'built');
  const config = join(dir, 'box.json');
  const dest = join(dir, 'copy');
  for (const key of rules) {
    const folder = join(skills, key);
    mkdirSync(folder, {recursive:true});
    writeFileSync(join(folder, 'SKILL.md'), body(key) + '\n');
  }
  write(config, {output, grokHome: join(dir,'empty'), agentId: 'box', agents: ['box'],
    autoRebuild:false, scopes:{
      skills:{roots:[skills]}, files:{roots:[]}, memory:{roots:[]}, transcripts:{roots:[]}
    }});
  run('box', 'build', '--config', config);
  run('box', 'export', '--config', config, '--out', dest, '--license', 'Apache-2.0');
  const scopes = read(join(output, 'pins.json')).scopes;
  assert.deepEqual(Object.keys(scopes), ['skills']);
  const {sha256: digest, stateRoot} = scopes.skills;
  const pin = {sha256:digest, stateRoot};
  const image = join(dest, 'skills.v5');
  const policy = join(dest, 'policy.json');
  assert.equal(sha256(readFileSync(image)), digest);
  copyFileSync(join(output,'policy.json'), policy);
  write(join(dest,'pin.json'), pin);
  run('cli', 'verify', image);
  return {image, policy, pin};
}

export function mount({dir, run}, {image, policy, pin}) {
  const config = join(dir, 'reader.json');
  const auditDir = join(dir, 'audit');
  mkdirSync(auditDir);
  run('cli', 'mount', 'add', 'sha256:' + pin.sha256, '--path', image, '--policy', policy,
    '--config', config, '--id', 'rules', '--agent', 'reviewer', '--audit-dir', auditDir);
  const mounts = read(config).mounts;
  assert.equal(mounts.length, 1);
  assert.equal(mounts[0].sha256, pin.sha256);
  assert.equal(mounts[0].stateRoot, pin.stateRoot);
  return config;
}

// One request at a time on the official MCP server's standard streams.
export async function withServer(work, config, use) {
  const proc = spawn(process.execPath, [entry('mcp'), '--config', config], {
    ...work.options, stdio: ['pipe','pipe','pipe']
  });
  const exited = once(proc, 'exit');
  proc.stderr.resume();
  const rl = createInterface({input:proc.stdout, crlfDelay:Infinity});
  const lines = rl[Symbol.asyncIterator]();
  let seq = 0;
  const send = payload => proc.stdin.write(JSON.stringify({jsonrpc:'2.0', ...payload}) + '\n');
  async function rpc(method, params) {
    const id = ++seq;
    const timer = setTimeout(() => proc.kill(), 30000);
    try {
      send({id, method, params});
      for (;;) {
        const {done, value} = await lines.next();
        if (done) throw new Error('MCP stopped during ' + method);
        const response = JSON.parse(value);
        if (response.id === undefined) continue;
        assert.equal(response.id, id);
        assert.ok(!response.error && !response.result?.isError, 'MCP failed on ' + (params.name || method));
        return response.result;
      }
    } finally { clearTimeout(timer); }
  }
  try {
    const hello = await rpc('initialize', {
      protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: {name: 'absent-sku', version:'1.0.0'}
    });
    assert.equal(hello.serverInfo.name, 'knolo');
    assert.equal(hello.protocolVersion, '2025-11-25');
    send({method:'notifications/initialized'});
    const tools = (await rpc('tools/list', {})).tools.map(t => t.name);
    for (const t of ['knolo_search','knolo_get','knolo_status','knolo_verify']) assert.ok(tools.includes(t));
    return await use(async (name, args) => (await rpc('tools/call', {name, arguments:args})).structuredContent);
  } finally {
    proc.stdin.end();
    const timer = setTimeout(() => proc.kill(), 3000);
    try { await exited; } finally { clearTimeout(timer); rl.close(); }
  }
}
