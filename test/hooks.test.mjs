import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { loadConfig, saveConfig } from '../src/core/config.mjs';
import { loadTrackedEntry } from '../src/core/store.mjs';
import { PATHS } from '../src/core/paths.mjs';

const FAKE = fileURLToPath(new URL('../testkit/fake-cli.mjs', import.meta.url));
const TRACK = fileURLToPath(new URL('../src/hooks/track-edit.mjs', import.meta.url));
const STOP = fileURLToPath(new URL('../src/hooks/stop.mjs', import.meta.url));
let t;
let root;

function run(script, input, extraEnv = {}) {
  const r = spawnSync(process.execPath, [script], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, ...t.env, ...extraEnv },
    timeout: 60_000,
  });
  return { code: r.status, stdout: r.stdout.trim(), stderr: r.stderr };
}

function reviewerReturns(structured) {
  const f = path.join(t.root, `o-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify({ result: '', session_id: 's', structured_output: structured }));
  return { FAKE_MODE: `json:${f}` };
}
const CR = { verdict: 'CHANGES_REQUESTED', summary: 'bad', findings: [{ severity: 'critical', file: 'a.js', line: 1, issue: 'boom', fix: 'guard' }] };
const OK = { verdict: 'APPROVE', summary: 'ok', findings: [] };

function editPayload(name = 'a.js') {
  const f = path.join(root, name);
  fs.writeFileSync(f, 'code');
  return { session_id: 's1', cwd: root, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: f, content: 'code' } };
}
const stopPayload = () => ({ session_id: 's1', cwd: root, hook_event_name: 'Stop', transcript_path: '', stop_hook_active: false });

function enable(binPath = FAKE) {
  const cfg = loadConfig();
  cfg.enabledProjects = [root];
  cfg.reviewer.backend = 'claude';
  cfg.reviewer.binPath = binPath;
  cfg.engram.enabled = false;
  saveConfig(cfg);
}

beforeEach(() => {
  t = makeTmpHome();
  root = makeTmpDir('horus-proj-');
});
afterEach(() => t.cleanup());

test('not enabled: no output, exit 0, no edits file', () => {
  const r = run(TRACK, editPayload());
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  assert.ok(!fs.existsSync(PATHS.edits()));
  assert.equal(run(STOP, stopPayload()).stdout, '');
});

test('PostToolUse records the edit', () => {
  enable();
  assert.equal(run(TRACK, editPayload()).code, 0);
  assert.equal(loadTrackedEntry(root, 's1').items.length, 1);
});

test('Stop with CHANGES_REQUESTED blocks with a horus-review: reason', () => {
  enable();
  run(TRACK, editPayload());
  const r = run(STOP, stopPayload(), reviewerReturns(CR));
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /^horus-review:/);
  assert.match(out.reason, /boom/);
});

test('Stop with APPROVE prints nothing and clears edits', () => {
  enable();
  run(TRACK, editPayload());
  const r = run(STOP, stopPayload(), reviewerReturns(OK));
  assert.equal(r.stdout, '');
  assert.equal(loadTrackedEntry(root, 's1'), null);
});

test('Stop without edits never calls the reviewer', () => {
  enable();
  const argvOut = path.join(t.root, 'argv.json');
  const r = run(STOP, stopPayload(), { FAKE_ARGV_OUT: argvOut });
  assert.equal(r.stdout, '');
  assert.ok(!fs.existsSync(argvOut));
});

test('missing reviewer CLI fails open with a warning', () => {
  enable(path.join(t.root, 'missing.exe'));
  run(TRACK, editPayload());
  const r = run(STOP, stopPayload());
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /horus-review:/);
});

test('HORUS_ACTIVE=1 makes both hooks no-ops', () => {
  enable();
  run(TRACK, editPayload(), { HORUS_ACTIVE: '1' });
  assert.ok(!fs.existsSync(PATHS.edits()));
});

function editTo(content) {
  const f = path.join(root, 'a.js');
  fs.writeFileSync(f, content);
  run(TRACK, { ...editPayload(), tool_input: { file_path: f, content } });
  fs.writeFileSync(f, content);
}

test('maxRounds 2 means two fix rounds: blocks twice, the third CHANGES_REQUESTED stops blocking', () => {
  enable();
  const env = reviewerReturns(CR);
  editTo('v1');
  assert.equal(JSON.parse(run(STOP, stopPayload(), env).stdout).decision, 'block');
  editTo('v2');
  assert.equal(JSON.parse(run(STOP, { ...stopPayload(), stop_hook_active: true }, env).stdout).decision, 'block');
  editTo('v3');
  const r = run(STOP, { ...stopPayload(), stop_hook_active: true }, env);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /still open after 3 round/);
});

test('maxRounds 0 never blocks (log only)', () => {
  enable();
  const cfg = loadConfig();
  cfg.maxRounds = 0;
  saveConfig(cfg);
  editTo('v1');
  assert.equal(run(STOP, stopPayload(), reviewerReturns(CR)).stdout, '');
});

test('without a session id and with stop_hook_active the hook does not block again', () => {
  enable();
  const f = path.join(root, 'a.js');
  fs.writeFileSync(f, 'x');
  run(TRACK, { ...editPayload(), session_id: '' });
  const r = run(STOP, { ...stopPayload(), session_id: '', stop_hook_active: true }, reviewerReturns(CR));
  assert.equal(r.stdout, '');
});

test('invalid stdin is ignored', () => {
  enable();
  const r = spawnSync(process.execPath, [STOP], { input: 'not json', encoding: 'utf8', env: { ...process.env, ...t.env } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '');
});

test('Codex apply_patch PostToolUse + Stop goes through the same pipeline', () => {
  enable();
  fs.writeFileSync(path.join(root, 'p.js'), 'patched');
  const post = { session_id: 's1', cwd: root, hook_event_name: 'PostToolUse', turn_id: 't1', model: 'gpt', tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: p.js\n@@\n-a\n+patched\n*** End Patch' } };
  run(TRACK, post);
  assert.equal(loadTrackedEntry(root, 's1').items.length, 1);
  const r = run(STOP, { session_id: 's1', cwd: root, hook_event_name: 'Stop', turn_id: 't1', model: 'gpt', stop_hook_active: false, transcript_path: null }, reviewerReturns(CR));
  assert.equal(JSON.parse(r.stdout).decision, 'block');
});
