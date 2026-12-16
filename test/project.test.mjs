import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpDir } from '../testkit/tmp.mjs';
import { projectSlug, canonicalPath, normalizePath, findEnabledProjectRoot } from '../src/core/project.mjs';

test('projectSlug differs for same basename in different dirs', () => {
  assert.notEqual(projectSlug('/a/myapp'), projectSlug('/b/myapp'));
  assert.match(projectSlug('/a/myapp'), /^myapp-[0-9a-f]{8}$/);
});

test('canonicalPath uses forward slashes without trailing slash', () => {
  const p = canonicalPath(path.join(process.cwd(), 'x') + path.sep);
  assert.ok(!p.includes('\\'));
  assert.ok(!p.endsWith('/'));
});

test('normalizePath lowercases on win32 and darwin, keeps case on linux', () => {
  const p = normalizePath('/Some/Path');
  if (process.platform === 'win32' || process.platform === 'darwin') assert.equal(p, p.toLowerCase());
  else assert.ok(p.includes('Some'));
});

test('findEnabledProjectRoot picks the longest enabledProjects match', () => {
  const root = makeTmpDir('horus-proj-');
  const inner = path.join(root, 'a', 'b');
  fs.mkdirSync(inner, { recursive: true });
  const cfg = { enabled: true, mode: 'opt-in', enabledProjects: [root, path.join(root, 'a')] };
  assert.equal(normalizePath(findEnabledProjectRoot(inner, cfg)), normalizePath(path.join(root, 'a')));
});

test('findEnabledProjectRoot finds .horus-review marker', () => {
  const root = makeTmpDir('horus-proj-');
  const inner = path.join(root, 'src');
  fs.mkdirSync(inner);
  fs.writeFileSync(path.join(root, '.horus-review'), '');
  const cfg = { enabled: true, mode: 'opt-in', enabledProjects: [] };
  assert.equal(normalizePath(findEnabledProjectRoot(inner, cfg)), normalizePath(root));
});

test('findEnabledProjectRoot returns null when not enabled', () => {
  const root = makeTmpDir('horus-proj-');
  assert.equal(findEnabledProjectRoot(root, { enabled: true, mode: 'opt-in', enabledProjects: [] }), null);
  assert.equal(findEnabledProjectRoot(root, { enabled: false, mode: 'all', enabledProjects: [] }), null);
});

test('mode all returns cwd', () => {
  const root = makeTmpDir('horus-proj-');
  assert.equal(normalizePath(findEnabledProjectRoot(root, { enabled: true, mode: 'all' })), normalizePath(root));
});

test('normalizePath lowercases on macOS too (APFS is case-insensitive by default)', () => {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  try {
    const p = normalizePath('/Users/Me/Project');
    assert.equal(p, p.toLowerCase());
  } finally {
    Object.defineProperty(process, 'platform', desc);
  }
});
