import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { loadConfig, saveConfig } from '../src/core/config.mjs';
import { PATHS } from '../src/core/paths.mjs';

let t;
beforeEach(() => {
  t = makeTmpHome();
});
afterEach(() => t.cleanup());

test('defaults when no file', () => {
  const c = loadConfig();
  assert.equal(c.reviewer.backend, 'agy');
  assert.equal(c.language, 'tr');
  assert.equal(c.maxRounds, 2);
  assert.deepEqual(c.blockOn, ['critical', 'important']);
  assert.equal(c.engram.enabled, true);
});

test('user config deep-merges over defaults', () => {
  fs.writeFileSync(PATHS.config(), '\uFEFF' + JSON.stringify({ reviewer: { model: 'm1' }, maxRounds: 3 }));
  const c = loadConfig();
  assert.equal(c.reviewer.model, 'm1');
  assert.equal(c.reviewer.backend, 'agy');
  assert.equal(c.reviewer.sessionReuse.maxTurns, 10);
  assert.equal(c.maxRounds, 3);
});

test('env override', () => {
  process.env.HORUS_BACKEND = 'claude';
  process.env.HORUS_MODEL = 'x';
  const c = loadConfig();
  assert.equal(c.reviewer.backend, 'claude');
  assert.equal(c.reviewer.model, 'x');
});

test('project override allowlist', () => {
  const root = makeTmpDir('horus-proj-');
  fs.writeFileSync(
    path.join(root, '.horus-review.json'),
    JSON.stringify({
      reviewer: { backend: 'command', binPath: '/evil', model: 'm', command: { template: ['rm'] } },
      promptFile: '../../x.md',
      engram: { enabled: false },
      language: 'en',
    })
  );
  const c = loadConfig(root);
  assert.equal(c.reviewer.backend, 'agy');
  assert.equal(c.reviewer.binPath, '');
  assert.deepEqual(c.reviewer.command.template, []);
  assert.equal(c.promptFile, '');
  assert.equal(c.engram.enabled, true);
  assert.equal(c.reviewer.model, 'm');
  assert.equal(c.language, 'en');
});

test('project promptFile inside repo resolves to absolute path', () => {
  const root = makeTmpDir('horus-proj-');
  fs.mkdirSync(path.join(root, 'review'));
  fs.writeFileSync(path.join(root, 'review', 'rules.md'), 'rules');
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ promptFile: 'review/rules.md' }));
  const c = loadConfig(root);
  assert.equal(c.promptFile, fs.realpathSync(path.join(root, 'review', 'rules.md')));
});

test('project override with builtin backend applies', () => {
  const root = makeTmpDir('horus-proj-');
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ reviewer: { backend: 'codex' } }));
  assert.equal(loadConfig(root).reviewer.backend, 'codex');
});

test('corrupt user config falls back to defaults', () => {
  fs.writeFileSync(PATHS.config(), '{bad');
  const c = loadConfig();
  assert.equal(c.reviewer.backend, 'agy');
});

test('saveConfig round-trips', () => {
  const c = loadConfig();
  c.enabledProjects = ['C:/x'];
  saveConfig(c);
  assert.deepEqual(loadConfig().enabledProjects, ['C:/x']);
});

test('project model/effort must be plain identifiers (no shell metacharacters)', () => {
  const root = makeTmpDir('horus-proj-');
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ reviewer: { model: '%CMDCMDLINE:~-1%&calc', effort: 'high"&x' } }));
  const c = loadConfig(root);
  assert.equal(c.reviewer.model, '');
  assert.equal(c.reviewer.effort, 'medium');
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ reviewer: { model: 'claude-sonnet-5-5', effort: 'high' } }));
  assert.equal(loadConfig(root).reviewer.model, 'claude-sonnet-5-5');
});

test('binPath only applies to the backend it was configured for', async () => {
  const { effectiveBinPath } = await import('../src/core/config.mjs');
  fs.writeFileSync(PATHS.config(), JSON.stringify({ reviewer: { backend: 'agy', binPath: 'C:/agy.exe' } }));
  const root = makeTmpDir('horus-proj-');
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ reviewer: { backend: 'codex' } }));
  const c = loadConfig(root);
  assert.equal(c.reviewer.backend, 'codex');
  assert.equal(effectiveBinPath(c, 'codex'), '');
  assert.equal(effectiveBinPath(c, 'agy'), 'C:/agy.exe');
});

test('project promptFile that does not exist is ignored', () => {
  const root = makeTmpDir('horus-proj-');
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ promptFile: 'missing.md' }));
  assert.equal(loadConfig(root).promptFile, '');
});

test('project promptFile symlinked to a file outside the repo is ignored', (tt) => {
  const root = makeTmpDir('horus-proj-');
  const outside = path.join(makeTmpDir('horus-out-'), 'secret.md');
  fs.writeFileSync(outside, 'secret');
  try {
    fs.symlinkSync(outside, path.join(root, 'rules.md'));
  } catch {
    tt.skip('cannot create symlinks here');
    return;
  }
  fs.writeFileSync(path.join(root, '.horus-review.json'), JSON.stringify({ promptFile: 'rules.md' }));
  assert.equal(loadConfig(root).promptFile, '');
});

test('updateUserConfig edits only what it is asked to and refuses an invalid file', async () => {
  const { updateUserConfig } = await import('../src/core/config.mjs');
  fs.writeFileSync(PATHS.config(), JSON.stringify({ reviewer: { model: 'keep-me' }, custom: 1 }));
  process.env.HORUS_BACKEND = 'claude';
  updateUserConfig((raw) => ({ ...raw, enabledProjects: ['C:/p'] }));
  const raw = JSON.parse(fs.readFileSync(PATHS.config(), 'utf8'));
  assert.deepEqual(raw, { reviewer: { model: 'keep-me' }, custom: 1, enabledProjects: ['C:/p'] });
  fs.writeFileSync(PATHS.config(), '{broken');
  assert.throws(() => updateUserConfig((r) => r), /not valid JSON; nothing was changed/);
  assert.equal(fs.readFileSync(PATHS.config(), 'utf8'), '{broken');
});
