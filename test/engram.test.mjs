import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { loadConfig } from '../src/core/config.mjs';
import { engramStatus, readEngramContext, saveUnresolved } from '../src/core/engram.mjs';

const FAKE = fileURLToPath(new URL('../testkit/fake-engram.mjs', import.meta.url));
let t;
let log;
let cfg;
beforeEach(() => {
  t = makeTmpHome();
  log = path.join(t.root, 'engram.log');
  process.env.FAKE_ENGRAM_LOG = log;
  cfg = loadConfig();
  cfg.engram.binPath = FAKE;
});
afterEach(() => {
  delete process.env.FAKE_ENGRAM_LOG;
  delete process.env.FAKE_ENGRAM_CONTEXT;
  t.cleanup();
});
const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('engramStatus reads the version', () => {
  const s = engramStatus(cfg);
  assert.equal(s.installed, true);
  assert.equal(s.version, '9.9.9');
});

test('engramStatus without engram does not throw', () => {
  cfg.engram.binPath = path.join(t.root, 'missing.exe');
  assert.equal(engramStatus(cfg).installed, false);
});

test('no previous sessions gives empty context', () => {
  const ctx = readEngramContext(makeTmpDir(), cfg);
  assert.equal(ctx.text, '');
});

test('context is clipped to maxContextBytes', () => {
  process.env.FAKE_ENGRAM_CONTEXT = 'decision '.repeat(1000);
  cfg.engram.maxContextBytes = 100;
  const ctx = readEngramContext(makeTmpDir(), cfg);
  assert.ok(ctx.text.length < 200);
  assert.match(ctx.text, /truncated/);
  assert.match(ctx.hash, /^[0-9a-f]{12}$/);
});

test('saveUnresolved calls engram save with type, project, scope and topic', () => {
  const dir = path.join(makeTmpDir(), 'myproj');
  fs.mkdirSync(dir);
  const r = saveUnresolved({ cfg, baseDir: dir, files: ['a.js'], report: 'VERDICT: CHANGES_REQUESTED\n- bug', rounds: 2, hash: 'abcdef123456' });
  assert.equal(r.saved, true);
  const save = calls().find((c) => c[0] === 'save');
  assert.match(save[1], /a\.js/);
  assert.match(save[2], /- bug/);
  for (const [flag, val] of [['--type', 'review'], ['--project', 'myproj'], ['--scope', 'project']]) {
    assert.equal(save[save.indexOf(flag) + 1], val);
  }
  assert.match(save[save.indexOf('--topic') + 1], /^review\/myproj-[0-9a-f]{8}\/\d{4}-\d{2}-\d{2}-abcdef$/);
});

test('saveUnresolved with engram disabled does nothing', () => {
  cfg.engram.enabled = false;
  assert.equal(saveUnresolved({ cfg, baseDir: makeTmpDir(), files: [], report: '', rounds: 2, hash: 'x' }).saved, false);
  assert.ok(!fs.existsSync(log));
});
