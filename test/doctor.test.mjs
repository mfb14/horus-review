import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTmpHome } from '../testkit/tmp.mjs';
import { loadConfig, saveConfig } from '../src/core/config.mjs';
import * as claude from '../src/hosts/claude.mjs';
import { runDoctor } from '../src/install/doctor.mjs';

const FAKE = fileURLToPath(new URL('../testkit/fake-cli.mjs', import.meta.url));
const PKG = fileURLToPath(new URL('../', import.meta.url));
let t;
beforeEach(() => {
  t = makeTmpHome();
  const cfg = loadConfig();
  cfg.reviewer.backend = 'claude';
  cfg.reviewer.binPath = FAKE;
  cfg.engram.enabled = false;
  saveConfig(cfg);
});
afterEach(() => t.cleanup());

test('doctor fails while Claude hooks are missing and passes once installed', () => {
  const before = runDoctor();
  assert.equal(before.ok, false);
  assert.match(before.checks.find((c) => c.name.startsWith('hooks: Claude')).detail, /not installed/);
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  const after = runDoctor();
  assert.equal(after.ok, true, JSON.stringify(after.checks));
  assert.equal(after.checks.find((c) => c.name === 'engram').level, 'warn');
});

test('doctor reports a missing reviewer CLI', () => {
  const cfg = loadConfig();
  cfg.reviewer.binPath = path.join(t.root, 'missing.exe');
  saveConfig(cfg);
  const r = runDoctor();
  assert.equal(r.checks.find((c) => c.name === 'reviewer').ok, false);
});
