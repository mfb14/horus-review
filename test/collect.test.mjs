import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { loadConfig } from '../src/core/config.mjs';
import { recordEdits } from '../src/core/store.mjs';
import { collectTracked, collectGit } from '../src/core/collect.mjs';

let t;
let root;
let cfg;
beforeEach(() => {
  t = makeTmpHome();
  root = makeTmpDir('horus-proj-');
  cfg = loadConfig();
});
afterEach(() => t.cleanup());

function write(name, content) {
  const p = path.join(root, name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('tracked patches produce a LOCAL EDITS section', () => {
  const f = write('a.js', 'const b = 2;\n');
  recordEdits(root, 's', [{ path: f, action: 'edit', patches: [{ old_string: 'const a = 1;', new_string: 'const b = 2;' }] }]);
  const cs = collectTracked(root, cfg, { sessionId: 's' });
  assert.equal(cs.hasChanges, true);
  assert.deepEqual(cs.files, ['a.js']);
  assert.match(cs.text, /=== LOCAL EDITS: a\.js \(1 change\(s\)\) ===/);
  assert.match(cs.text, /--- Patch #1 \(BEFORE\) ---/);
  assert.match(cs.hash, /^[0-9a-f]{16}$/);
});

test('tracked write reads the file with line numbers', () => {
  const f = write('w.js', 'one\ntwo\n');
  recordEdits(root, 's', [{ path: f, action: 'write', patches: [] }]);
  const cs = collectTracked(root, cfg, { sessionId: 's' });
  assert.match(cs.text, /=== LOCAL WRITTEN FILE: w\.js ===/);
  assert.match(cs.text, /1: one\n2: two/);
});

test('explicit files are included', () => {
  write('b.js', 'hello');
  const cs = collectTracked(root, cfg, { files: ['b.js'] });
  assert.deepEqual(cs.files, ['b.js']);
  assert.match(cs.text, /1: hello/);
});

test('nothing tracked means no changes', () => {
  assert.equal(collectTracked(root, cfg, { sessionId: 's' }).hasChanges, false);
});

test('git mode collects modified, new and not ignored files', () => {
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  write('.gitignore', 'secret.txt\n');
  write('m.js', Array.from({ length: 50 }, (_, i) => `line${i}`).join('\n') + '\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  write('m.js', Array.from({ length: 50 }, (_, i) => (i === 25 ? 'CHANGED' : `line${i}`)).join('\n') + '\n');
  write('new.js', 'brand new\n');
  write('secret.txt', 'nope');
  const cs = collectGit(root, cfg, {});
  assert.equal(cs.hasChanges, true);
  assert.deepEqual([...cs.files].sort(), ['m.js', 'new.js']);
  assert.match(cs.text, /@@/);
  assert.match(cs.text, /\+CHANGED/);
  assert.match(cs.text, /1: brand new/);
  assert.doesNotMatch(cs.text, /nope/);
});

test('git mode before the first commit treats files as new', () => {
  git('init', '-q');
  write('x.js', 'first\n');
  const cs = collectGit(root, cfg, {});
  assert.deepEqual(cs.files, ['x.js']);
  assert.match(cs.text, /1: first/);
});

test('git mode outside a repo reports not-a-git-repo', () => {
  write('x.js', 'a');
  const cs = collectGit(root, cfg, {});
  assert.equal(cs.hasChanges, false);
  assert.equal(cs.reason, 'not-a-git-repo');
});

test('truncation keeps the hash of the full text', () => {
  const small = { ...cfg, maxDiffBytes: 100 };
  const a = write('a.js', 'x'.repeat(500) + 'A');
  recordEdits(root, 's', [{ path: a, action: 'write', patches: [] }]);
  const cs1 = collectTracked(root, small, { sessionId: 's' });
  assert.match(cs1.text, /\.\.\.\[content truncated for review length\]\.\.\.$/);
  fs.writeFileSync(a, 'x'.repeat(500) + 'B');
  const cs2 = collectTracked(root, small, { sessionId: 's' });
  assert.notEqual(cs1.hash, cs2.hash);
});

test('binary files and ignored extensions are skipped', () => {
  write('bin.dat', 'ab\0cd');
  write('img.png', 'png');
  write('ok.js', 'ok');
  const cs = collectTracked(root, cfg, { files: ['bin.dat', 'img.png', 'ok.js'] });
  assert.deepEqual(cs.files, ['ok.js']);
});

test('files beyond the 15-file limit are listed as not shown, not silently dropped', () => {
  for (let i = 0; i < 17; i++) {
    const f = write(`f${String(i).padStart(2, '0')}.js`, `v${i}`);
    recordEdits(root, 's', [{ path: f, action: 'write', patches: [] }]);
  }
  const cs = collectTracked(root, cfg, { sessionId: 's' });
  assert.equal(cs.files.length, 15);
  assert.equal(cs.omitted.length, 2);
  assert.equal(cs.omittedPaths.length, 2);
  assert.match(cs.text, /\.\.\. 2 more changed file\(s\) not shown: /);
});
