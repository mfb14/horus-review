import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { loadConfig, saveConfig } from '../src/core/config.mjs';
import { normalizePath } from '../src/core/project.mjs';

const BIN = fileURLToPath(new URL('../bin/horus-review.mjs', import.meta.url));
const FAKE = fileURLToPath(new URL('../testkit/fake-cli.mjs', import.meta.url));
let t;
let root;

function cli(args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...t.env, ...extraEnv }, timeout: 60_000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function useFake(structured, raw) {
  const cfg = loadConfig();
  cfg.reviewer.backend = 'claude';
  cfg.reviewer.binPath = FAKE;
  cfg.engram.enabled = false;
  saveConfig(cfg);
  const f = path.join(t.root, `o-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify({ result: raw || '', session_id: 's', ...(structured ? { structured_output: structured } : {}) }));
  return { FAKE_MODE: `json:${f}` };
}

function gitRepoWithChange() {
  const g = (...a) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
  g('init', '-q');
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  fs.writeFileSync(path.join(root, 'a.js'), 'one\n');
  g('add', '.');
  g('commit', '-qm', 'i');
  fs.writeFileSync(path.join(root, 'a.js'), 'two\n');
}

beforeEach(() => {
  t = makeTmpHome();
  root = makeTmpDir('horus-proj-');
});
afterEach(() => t.cleanup());

test('on adds the project without creating files in it; off removes it', () => {
  assert.equal(cli(['on']).code, 0);
  assert.deepEqual(loadConfig().enabledProjects.map(normalizePath), [normalizePath(root)]);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(cli(['on']).code, 0);
  assert.equal(loadConfig().enabledProjects.length, 1);
  assert.equal(cli(['off']).code, 0);
  assert.deepEqual(loadConfig().enabledProjects, []);
});

test('status and list mention the project', () => {
  cli(['on']);
  assert.match(cli(['status']).stdout, /AÇIK|ENABLED/);
  assert.ok(cli(['list']).stdout.toLowerCase().includes(path.basename(root).toLowerCase()));
});

test('run --git --json with CHANGES_REQUESTED exits 1 with valid JSON', () => {
  gitRepoWithChange();
  const env = useFake({ verdict: 'CHANGES_REQUESTED', summary: 's', findings: [{ severity: 'important', file: 'a.js', line: 1, issue: 'i', fix: 'f' }] });
  const r = cli(['run', '--git', '--json'], env);
  assert.equal(r.code, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.verdict, 'CHANGES_REQUESTED');
  assert.equal(out.backend, 'claude');
  assert.deepEqual(out.files, ['a.js']);
  assert.equal(out.findings.length, 1);
});

test('run with APPROVE exits 0 and prints the report', () => {
  fs.writeFileSync(path.join(root, 'b.js'), 'b');
  const r = cli(['run', '--files', 'b.js'], useFake({ verdict: 'APPROVE', summary: 'fine', findings: [] }));
  assert.equal(r.code, 0);
  assert.match(r.stdout, /VERDICT: APPROVE/);
});

test('run with unparseable output exits 2', () => {
  fs.writeFileSync(path.join(root, 'b.js'), 'b');
  assert.equal(cli(['run', '--files', 'b.js'], useFake(null, 'no json here')).code, 2);
});

test('run with a missing CLI exits 3', () => {
  fs.writeFileSync(path.join(root, 'b.js'), 'b');
  const cfg = loadConfig();
  cfg.reviewer.binPath = path.join(t.root, 'missing.exe');
  saveConfig(cfg);
  assert.equal(cli(['run', '--files', 'b.js']).code, 3);
});

test('run with no changes exits 0 with a message', () => {
  const r = cli(['run', '--files', 'nope.js']);
  assert.equal(r.code, 0);
  assert.match(r.stdout + r.stderr, /no code changes|değişiklik/i);
});

test('unknown command exits 1 and shows help', () => {
  const r = cli(['frobnicate']);
  assert.equal(r.code, 1);
  assert.match(r.stdout + r.stderr, /horus-review on/);
});

test('on with a corrupt config fails and leaves the file untouched', () => {
  fs.writeFileSync(path.join(t.home, 'config.json'), '{ "enabledProjects": [ broken');
  const r = cli(['on']);
  assert.notEqual(r.code, 0);
  assert.equal(fs.readFileSync(path.join(t.home, 'config.json'), 'utf8'), '{ "enabledProjects": [ broken');
});

test('on never persists environment overrides', () => {
  cli(['on'], { HORUS_BACKEND: 'claude', HORUS_MODEL: 'x' });
  const raw = JSON.parse(fs.readFileSync(path.join(t.home, 'config.json'), 'utf8'));
  assert.equal(raw.reviewer, undefined);
  assert.equal(raw.enabledProjects.length, 1);
});
