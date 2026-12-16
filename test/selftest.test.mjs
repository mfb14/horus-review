import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { makeTmpHome } from '../testkit/tmp.mjs';
import { loadConfig } from '../src/core/config.mjs';
import { runSelfTest } from '../src/selftest.mjs';

const FAKE = fileURLToPath(new URL('../testkit/fake-cli.mjs', import.meta.url));
let t;
let cfg;
let out;
let printed;

function claudeFile(structured) {
  const f = path.join(t.root, `c-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify({ result: '', session_id: 's', structured_output: structured }));
  return f;
}
const CR = { verdict: 'CHANGES_REQUESTED', summary: 'bugs', findings: [{ severity: 'critical', file: 'calc.js', line: 5, issue: 'div by zero', fix: 'guard' }] };
const OK = { verdict: 'APPROVE', summary: 'fine', findings: [] };

beforeEach(() => {
  t = makeTmpHome();
  cfg = loadConfig();
  cfg.reviewer.backend = 'claude';
  cfg.reviewer.binPath = FAKE;
  cfg.engram.enabled = false;
  printed = '';
  out = new Writable({
    write(chunk, _enc, cb) {
      printed += chunk;
      cb();
    },
  });
});
afterEach(() => {
  delete process.env.FAKE_MODE;
  t.cleanup();
});

test('a reviewer that catches the bug and approves the fix passes all 4 steps', async () => {
  process.env.FAKE_MODE = `by-content:${claudeFile(CR)},${claudeFile(OK)}`;
  const r = await runSelfTest({ cfg, out });
  assert.equal(r.ok, true);
  assert.deepEqual(r.steps.map((s) => s.name), ['access', 'buggy', 'clean', 'read-only']);
  assert.ok(r.steps.every((s) => s.ok));
  assert.match(printed, /✓ access/);
  assert.match(printed, /fake 1\.0\.0/);
});

test('a reviewer that approves everything fails the buggy step', async () => {
  process.env.FAKE_MODE = `json:${claudeFile(OK)}`;
  const r = await runSelfTest({ cfg, out });
  assert.equal(r.ok, false);
  assert.equal(r.steps.find((s) => s.name === 'buggy').ok, false);
  assert.match(printed, /✗ buggy/);
});

test('a reviewer that edits files fails the read-only step', async () => {
  process.env.FAKE_MODE = 'mutate';
  const r = await runSelfTest({ cfg, out });
  assert.equal(r.steps.find((s) => s.name === 'read-only').ok, false);
});

test('a missing CLI fails access with an install hint and stops', async () => {
  cfg.reviewer.binPath = path.join(t.root, 'missing.exe');
  const r = await runSelfTest({ cfg, out });
  assert.equal(r.ok, false);
  assert.equal(r.steps.length, 1);
  assert.match(r.steps[0].detail, /binPath|install/);
});
