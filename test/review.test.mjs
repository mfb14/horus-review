import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { loadConfig, saveConfig } from '../src/core/config.mjs';
import { recordEdits, loadTrackedEntry, loadState } from '../src/core/store.mjs';
import { projectKey } from '../src/core/project.mjs';
import { runReview } from '../src/core/review.mjs';

const FAKE = fileURLToPath(new URL('../testkit/fake-cli.mjs', import.meta.url));
const FAKE_ENGRAM = fileURLToPath(new URL('../testkit/fake-engram.mjs', import.meta.url));
let t;
let root;
let engramLog;

function claudeOut(structured, result = '') {
  const f = path.join(t.root, `out-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify({ result, session_id: 'sess-x', ...(structured ? { structured_output: structured } : {}) }));
  process.env.FAKE_MODE = `json:${f}`;
}
const CR = { verdict: 'CHANGES_REQUESTED', summary: 'bad', findings: [{ severity: 'critical', file: 'a.js', line: 1, issue: 'boom', fix: 'guard' }] };
const OK = { verdict: 'APPROVE', summary: 'good', findings: [] };

function edit(name = 'a.js', content = 'x') {
  const f = path.join(root, name);
  fs.writeFileSync(f, content);
  recordEdits(root, 's1', [{ path: f, action: 'write', patches: [] }]);
}

function captureStderr() {
  const orig = process.stderr.write.bind(process.stderr);
  let buf = '';
  process.stderr.write = (chunk, ...rest) => {
    buf += chunk;
    return true;
  };
  return { text: () => buf, restore: () => (process.stderr.write = orig) };
}

beforeEach(() => {
  t = makeTmpHome();
  root = makeTmpDir('horus-proj-');
  engramLog = path.join(t.root, 'engram.log');
  process.env.FAKE_ENGRAM_LOG = engramLog;
  const cfg = loadConfig();
  cfg.enabledProjects = [root];
  cfg.reviewer.backend = 'claude';
  cfg.reviewer.binPath = FAKE;
  cfg.engram.binPath = FAKE_ENGRAM;
  saveConfig(cfg);
});
afterEach(() => {
  delete process.env.FAKE_MODE;
  delete process.env.FAKE_ENGRAM_LOG;
  t.cleanup();
});

test('APPROVE clears tracked edits and records state', async () => {
  edit();
  claudeOut(OK);
  const r = await runReview(root, { sessionId: 's1' });
  assert.equal(r.status, 'REVIEWED');
  assert.equal(r.verdict, 'APPROVE');
  assert.equal(r.backend, 'claude');
  assert.equal(loadTrackedEntry(root, 's1'), null);
  const st = loadState()[projectKey(root)];
  assert.equal(st.lastVerdict, 'APPROVE');
  assert.equal(st.rounds, 0);
  assert.ok(fs.existsSync(r.logPath));
});

test('CHANGES_REQUESTED increments rounds, keeps edits, builds a report', async () => {
  edit();
  claudeOut(CR);
  const r = await runReview(root, { sessionId: 's1' });
  assert.equal(r.verdict, 'CHANGES_REQUESTED');
  assert.equal(r.rounds, 1);
  assert.match(r.report, /^VERDICT: CHANGES_REQUESTED/);
  assert.match(r.report, /\[critical\] a\.js:1 — boom → guard/);
  assert.ok(loadTrackedEntry(root, 's1'));
  assert.equal(loadState()[projectKey(root)].rounds, 1);
});

test('same hash without force is CACHED', async () => {
  edit();
  claudeOut(CR);
  await runReview(root, { sessionId: 's1' });
  const r = await runReview(root, { sessionId: 's1' });
  assert.equal(r.status, 'CACHED');
  assert.equal(r.verdict, 'CHANGES_REQUESTED');
});

test('unparseable output is UNKNOWN with a stderr warning and no round', async () => {
  edit();
  claudeOut(null, 'I refuse to answer in JSON');
  const cap = captureStderr();
  let r;
  try {
    r = await runReview(root, { sessionId: 's1' });
  } finally {
    cap.restore();
  }
  assert.equal(r.status, 'REVIEWED');
  assert.equal(r.verdict, 'UNKNOWN');
  assert.match(cap.text(), /horus-review: reviewer output could not be parsed/);
  assert.equal(loadState()[projectKey(root)].rounds, 0);
});

test('missing reviewer CLI is ERROR, logged, no throw', async () => {
  edit();
  const cfg = loadConfig();
  cfg.reviewer.binPath = path.join(t.root, 'missing.exe');
  saveConfig(cfg);
  const cap = captureStderr();
  let r;
  try {
    r = await runReview(root, { sessionId: 's1' });
  } finally {
    cap.restore();
  }
  assert.equal(r.status, 'ERROR');
  assert.match(r.error, /not found/);
  assert.match(cap.text(), /horus-review: reviewer failed/);
});

test('unresolved after maxRounds fix rounds writes to engram; never mode does not', async () => {
  edit('a.js', '1');
  claudeOut(CR);
  await runReview(root, { sessionId: 's1' });
  edit('a.js', '2');
  const r2 = await runReview(root, { sessionId: 's1' });
  assert.equal(r2.rounds, 2);
  assert.equal(r2.unresolvedFinal, false);
  edit('a.js', '2b');
  const r = await runReview(root, { sessionId: 's1' });
  assert.equal(r.rounds, 3);
  assert.equal(r.unresolvedFinal, true);
  assert.equal(r.engram.saved, true);
  assert.ok(fs.readFileSync(engramLog, 'utf8').includes('"save"'));
  assert.equal(loadState()[projectKey(root)].rounds, 0);

  fs.rmSync(engramLog, { force: true });
  const cfg = loadConfig();
  cfg.engram.writeMode = 'never';
  saveConfig(cfg);
  edit('a.js', '3');
  await runReview(root, { sessionId: 's1' });
  edit('a.js', '4');
  await runReview(root, { sessionId: 's1' });
  edit('a.js', '5');
  await runReview(root, { sessionId: 's1' });
  const saves = fs.existsSync(engramLog) ? fs.readFileSync(engramLog, 'utf8').split('\n').filter((l) => l.includes('"save"')) : [];
  assert.equal(saves.length, 0);
});

test('session id from claude is stored for resume, and reused next turn', async () => {
  edit('a.js', '1');
  claudeOut(CR);
  await runReview(root, { sessionId: 's1' });
  assert.equal(loadState()[projectKey(root)].reviewerSession.conversationId, 'sess-x');
  const argvOut = path.join(t.root, 'argv.json');
  process.env.FAKE_ARGV_OUT = argvOut;
  edit('a.js', '2');
  const r = await runReview(root, { sessionId: 's1' });
  delete process.env.FAKE_ARGV_OUT;
  assert.equal(r.resumed, true);
  const a = JSON.parse(fs.readFileSync(argvOut, 'utf8'));
  assert.equal(a[a.indexOf('--resume') + 1], 'sess-x');
});

test('HORUS_ACTIVE=1 skips', async () => {
  edit();
  process.env.HORUS_ACTIVE = '1';
  const r = await runReview(root, { sessionId: 's1' });
  assert.equal(r.status, 'SKIP');
});

test('project not enabled skips unless allowUnlisted', async () => {
  const other = makeTmpDir('horus-other-');
  fs.writeFileSync(path.join(other, 'b.js'), 'b');
  const r = await runReview(other, { files: ['b.js'] });
  assert.equal(r.status, 'SKIP');
  claudeOut(OK);
  const r2 = await runReview(other, { files: ['b.js'], allowUnlisted: true });
  assert.equal(r2.status, 'REVIEWED');
});

test('no changes skips', async () => {
  const r = await runReview(root, { sessionId: 's1' });
  assert.equal(r.status, 'SKIP');
});

test('backendOverride ignores the configured binPath and finds the override CLI on PATH', async () => {
  fs.writeFileSync(path.join(root, 'c.js'), 'c');
  const f = path.join(t.root, 'codex.json');
  fs.writeFileSync(f, JSON.stringify(OK));
  process.env.FAKE_MODE = `json:${f}`;
  const binDir = path.join(t.root, 'bin');
  fs.mkdirSync(binDir);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(binDir, 'codex.cmd'), `@"${process.execPath}" "${FAKE}" %*\r\n`);
  } else {
    fs.writeFileSync(path.join(binDir, 'codex'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  }
  const savedPath = process.env.PATH;
  process.env.PATH = binDir + path.delimiter + savedPath;
  try {
    const r = await runReview(root, { files: ['c.js'], backendOverride: 'codex', modelOverride: 'gpt-x', force: true });
    assert.equal(r.backend, 'codex');
    assert.equal(r.model, 'gpt-x');
    assert.equal(r.verdict, 'APPROVE');
  } finally {
    process.env.PATH = savedPath;
  }
});

test('a timed-out resumed call is not retried (stays inside the hook timeout)', async () => {
  edit('a.js', '1');
  claudeOut(CR);
  await runReview(root, { sessionId: 's1' }); // stores a reviewer session
  const cfg = loadConfig();
  cfg.reviewer.timeoutSec = 1;
  saveConfig(cfg);
  process.env.FAKE_MODE = 'sleep';
  const calls = path.join(t.root, 'calls.txt');
  process.env.FAKE_CALLS_OUT = calls;
  edit('a.js', '2');
  const cap = captureStderr();
  let r;
  try {
    r = await runReview(root, { sessionId: 's1' });
  } finally {
    cap.restore();
    delete process.env.FAKE_CALLS_OUT;
  }
  assert.equal(r.status, 'ERROR');
  assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 1, 'reviewer was called again after a timeout');
});

test('a manual run does not touch the Stop hook state or tracked edits', async () => {
  edit('b.js', 'tracked');
  claudeOut(CR);
  await runReview(root, { sessionId: 's1' });
  const before = loadState()[projectKey(root)];
  fs.writeFileSync(path.join(root, 'm.js'), 'manual');
  claudeOut(OK);
  const r = await runReview(root, { files: ['m.js'], manual: true, force: true });
  assert.equal(r.verdict, 'APPROVE');
  assert.ok(loadTrackedEntry(root, 's1'), 'tracked edits were cleared by a manual run');
  assert.deepEqual(loadState()[projectKey(root)], before);
});

test('a project backend override does not reuse the user binPath of another backend', async () => {
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ reviewer: { backend: 'codex' } }));
  fs.writeFileSync(path.join(root, 'c.js'), 'c');
  const savedPath = process.env.PATH;
  process.env.PATH = '';
  const cap = captureStderr();
  let r;
  try {
    r = await runReview(root, { files: ['c.js'], force: true });
  } finally {
    cap.restore();
    process.env.PATH = savedPath;
  }
  assert.equal(r.backend, 'codex');
  assert.equal(r.status, 'ERROR');
  assert.match(r.error, /codex.*not found/);
});

test('APPROVE keeps tracking files that were not shown to the reviewer', async () => {
  for (let i = 0; i < 17; i++) {
    const f = path.join(root, `f${String(i).padStart(2, '0')}.js`);
    fs.writeFileSync(f, `v${i}`);
    recordEdits(root, 's1', [{ path: f, action: 'write', patches: [] }]);
  }
  claudeOut(OK);
  const r = await runReview(root, { sessionId: 's1' });
  assert.equal(r.verdict, 'APPROVE');
  assert.equal(loadTrackedEntry(root, 's1').items.length, 2);
});
