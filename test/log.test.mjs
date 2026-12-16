import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeTmpHome } from '../testkit/tmp.mjs';
import { loadConfig } from '../src/core/config.mjs';
import { appendReviewLog, projectLogPath } from '../src/core/log.mjs';

let t;
beforeEach(() => {
  t = makeTmpHome();
});
afterEach(() => t.cleanup());

test('log path uses slug plus hash and lives under the logs dir', () => {
  const a = projectLogPath('/x/myapp');
  const b = projectLogPath('/y/myapp');
  assert.notEqual(a, b);
  assert.match(a, /logs[\\/]myapp-[0-9a-f]{8}\.md$/);
});

test('two entries append to the same file with backend, model and verdict', () => {
  const cfg = loadConfig();
  const entry = {
    cfg,
    baseDir: '/x/proj',
    files: ['a.js'],
    verdict: 'UNKNOWN',
    report: 'garbage',
    round: 1,
    backend: 'agy',
    model: 'm1',
    parsed: 'none',
    intent: { userPrompt: 'do it' },
    engramRead: false,
    engramSaved: false,
  };
  appendReviewLog(entry);
  const p = appendReviewLog({ ...entry, verdict: 'APPROVE' });
  const text = fs.readFileSync(p, 'utf8');
  assert.equal((text.match(/^## /gm) || []).length, 2);
  assert.match(text, /UNKNOWN/);
  assert.match(text, /agy/);
  assert.match(text, /m1/);
  assert.match(text, /do it/);
});

test('disabled local log writes nothing', () => {
  const cfg = loadConfig();
  cfg.localLog.enabled = false;
  assert.equal(appendReviewLog({ cfg, baseDir: '/x', files: [], verdict: 'APPROVE', report: '', round: 1 }), null);
});
