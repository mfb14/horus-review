import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { loadConfig, saveConfig } from '../src/core/config.mjs';
import { PATHS } from '../src/core/paths.mjs';
import { loadRules, RULES_TEMPLATE, PROJECT_RULES_FILE } from '../src/core/rules.mjs';
import { buildPrompt } from '../src/core/prompt.mjs';

const BIN = fileURLToPath(new URL('../bin/horus-review.mjs', import.meta.url));
let t;
let root;
beforeEach(() => {
  t = makeTmpHome();
  root = makeTmpDir('horus-proj-');
});
afterEach(() => t.cleanup());

function cli(args, cwd = root) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...t.env }, timeout: 30_000 });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('no rule files means no extra rules', () => {
  assert.deepEqual(loadRules(root, loadConfig(root)), []);
});

test('user and project rules are both loaded, user first', () => {
  fs.writeFileSync(PATHS.rules(), '# Mine\n- Never log personal data.\n');
  fs.writeFileSync(path.join(root, PROJECT_RULES_FILE), '- SQL must use parameters.\n');
  const rules = loadRules(root, loadConfig(root));
  assert.deepEqual(rules.map((r) => r.scope), ['user', 'project']);
  assert.match(rules[0].text, /Never log personal data/);
  assert.match(rules[1].text, /SQL must use parameters/);
});

test('a rules file that only has the template comments counts as empty', () => {
  fs.writeFileSync(PATHS.rules(), RULES_TEMPLATE);
  assert.deepEqual(loadRules(root, loadConfig(root)), []);
});

test('html comments are stripped and very large files are clipped', () => {
  fs.writeFileSync(PATHS.rules(), '<!-- note to self -->\n- Real rule\n' + 'x'.repeat(30_000));
  const [r] = loadRules(root, loadConfig(root));
  assert.doesNotMatch(r.text, /note to self/);
  assert.ok(r.text.length < 21_000);
  assert.match(r.text, /truncated/);
});

test('the prompt keeps the default instructions and appends the rules after them', () => {
  const p = buildPrompt({
    changes: { text: 'DIFF_MARKER_123' },
    language: 'en',
    extraRules: [{ scope: 'project', path: '/p/.horus-review.rules.md', text: '- SQL must use parameters.' }],
  });
  const iDefault = p.indexOf('independent, strict, read-only code reviewer');
  const iRules = p.indexOf('--- ADDITIONAL REVIEW RULES (project) ---');
  assert.ok(iDefault >= 0 && iRules > iDefault);
  assert.ok(p.indexOf('SQL must use parameters') > iRules);
  assert.ok(p.indexOf('DIFF_MARKER_123') > iRules);
});

test('rules init creates the personal rules file once', () => {
  const r = cli(['rules', 'init']);
  assert.equal(r.code, 0);
  assert.equal(fs.readFileSync(PATHS.rules(), 'utf8'), RULES_TEMPLATE);
  fs.writeFileSync(PATHS.rules(), '- mine');
  assert.equal(cli(['rules', 'init']).code, 0);
  assert.equal(fs.readFileSync(PATHS.rules(), 'utf8'), '- mine', 'an existing file is never overwritten');
});

test('rules init --project creates the project rules file in the current project', () => {
  assert.equal(cli(['rules', 'init', '--project']).code, 0);
  assert.ok(fs.existsSync(path.join(root, PROJECT_RULES_FILE)));
});

test('rules init --full exports the default instructions and sets promptFile', () => {
  assert.equal(cli(['rules', 'init', '--full']).code, 0);
  const full = path.join(t.home, 'reviewer.md');
  assert.match(fs.readFileSync(full, 'utf8'), /independent, strict, read-only code reviewer/);
  assert.equal(JSON.parse(fs.readFileSync(PATHS.config(), 'utf8')).promptFile, full);
});

test('rules show prints the effective instructions and the active rule files', () => {
  fs.writeFileSync(path.join(root, PROJECT_RULES_FILE), '- SQL must use parameters.\n');
  const r = cli(['rules', 'show']);
  assert.equal(r.code, 0);
  assert.match(r.out, /built-in/);
  assert.match(r.out, /independent, strict, read-only code reviewer/);
  assert.match(r.out, /SQL must use parameters/);
  assert.ok(r.out.includes(PROJECT_RULES_FILE));
});

test('rules show reports a custom promptFile', () => {
  const f = path.join(t.home, 'mine.md');
  fs.writeFileSync(f, 'ONLY MY RULES');
  const cfg = loadConfig();
  cfg.promptFile = f;
  saveConfig(cfg);
  const r = cli(['rules', 'show']);
  assert.match(r.out, /ONLY MY RULES/);
  assert.ok(r.out.includes(f));
});
