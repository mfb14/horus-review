import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { recordEdits, loadTrackedEntry, clearTrackedEdits, updateJson, readJson, updateState, loadState } from '../src/core/store.mjs';
import { PATHS } from '../src/core/paths.mjs';

const WRITER = fileURLToPath(new URL('../testkit/parallel-writer.mjs', import.meta.url));
let t;
let root;
beforeEach(() => {
  t = makeTmpHome();
  root = makeTmpDir('horus-proj-');
});
afterEach(() => t.cleanup());

function touch(name) {
  const p = path.join(root, name);
  fs.writeFileSync(p, 'x');
  return p;
}

test('10 parallel recordEdits keep every entry', async () => {
  const files = Array.from({ length: 10 }, (_, i) => touch(`f${i}.js`));
  await Promise.all(
    files.map(
      (f) =>
        new Promise((resolve, reject) => {
          const cp = spawn(process.execPath, [WRITER, t.home, root, f], { stdio: 'inherit' });
          cp.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('exit ' + code))));
        })
    )
  );
  assert.equal(loadTrackedEntry(root, 'sess-1').items.length, 10);
});

test('recordEdits merges patches, then write resets them', () => {
  const f = touch('a.js');
  recordEdits(root, 's', [{ path: f, action: 'edit', patches: [{ old_string: 'a', new_string: 'b' }] }]);
  recordEdits(root, 's', [{ path: f, action: 'edit', patches: [{ old_string: 'b', new_string: 'c' }] }]);
  let item = loadTrackedEntry(root, 's').items[0];
  assert.equal(item.action, 'edit');
  assert.equal(item.patches.length, 2);
  recordEdits(root, 's', [{ path: f, action: 'write', patches: [] }]);
  item = loadTrackedEntry(root, 's').items[0];
  assert.equal(item.action, 'write');
  assert.equal(item.patches.length, 0);
});

test('long patches are clipped to 8000 chars and at most 20 kept', () => {
  const f = touch('a.js');
  const patches = Array.from({ length: 25 }, () => ({ old_string: 'o'.repeat(9000), new_string: 'n' }));
  recordEdits(root, 's', [{ path: f, action: 'edit', patches }]);
  const item = loadTrackedEntry(root, 's').items[0];
  assert.equal(item.patches.length, 20);
  assert.ok(item.patches[0].old_string.length < 8100);
  assert.ok(item.patches[0].old_string.endsWith('[truncated]'));
});

test('two sessions in one project keep separate tracked edits', () => {
  const a = touch('a.js');
  const b = touch('b.js');
  recordEdits(root, 's1', [{ path: a, action: 'write', patches: [] }]);
  recordEdits(root, 's2', [{ path: b, action: 'write', patches: [] }]);
  assert.deepEqual(loadTrackedEntry(root, 's1').items.map((i) => path.basename(i.path)), ['a.js']);
  assert.deepEqual(loadTrackedEntry(root, 's2').items.map((i) => path.basename(i.path)), ['b.js']);
  assert.equal(loadTrackedEntry(root, '').items.length, 2);
  clearTrackedEdits(root, { sessionId: 's1' });
  assert.equal(loadTrackedEntry(root, 's1'), null);
  assert.equal(loadTrackedEntry(root, 's2').items.length, 1);
});

test('when the lock cannot be taken nothing is written and a warning is printed', () => {
  const file = PATHS.state();
  fs.writeFileSync(file, JSON.stringify({ keep: 1 }));
  fs.writeFileSync(file + '.lock', ''); // fresh lock held by "someone else"
  const orig = process.stderr.write.bind(process.stderr);
  let err = '';
  process.stderr.write = (c) => ((err += c), true);
  let res;
  try {
    res = updateJson(file, (d) => ({ ...d, changed: true }));
  } finally {
    process.stderr.write = orig;
    fs.rmSync(file + '.lock', { force: true });
  }
  assert.equal(res, null);
  assert.deepEqual(readJson(file, {}), { keep: 1 });
  assert.match(err, /horus-review: could not lock/);
});

test('clearTrackedEdits removes the project entry', () => {
  recordEdits(root, 's', [{ path: touch('a.js'), action: 'write', patches: [] }]);
  clearTrackedEdits(root);
  assert.equal(loadTrackedEntry(root, 's'), null);
});

test('stale lock older than 10s is broken', () => {
  const file = PATHS.state();
  fs.writeFileSync(file + '.lock', '');
  const old = new Date(Date.now() - 11_000);
  fs.utimesSync(file + '.lock', old, old);
  updateJson(file, (d) => ({ ...d, ok: true }));
  assert.equal(readJson(file, {}).ok, true);
  assert.ok(!fs.existsSync(file + '.lock'));
});

test('readJson tolerates BOM and corrupt files', () => {
  const file = path.join(t.home, 'x.json');
  fs.writeFileSync(file, '﻿{"a":1}');
  assert.equal(readJson(file, {}).a, 1);
  fs.writeFileSync(file, '{bad');
  assert.deepEqual(readJson(file, { d: 1 }), { d: 1 });
});

test('updateState persists', () => {
  updateState((s) => ({ ...s, k: { v: 1 } }));
  assert.equal(loadState().k.v, 1);
});
