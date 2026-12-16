import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeTmpHome } from '../testkit/tmp.mjs';

test('makeTmpHome sets and restores env', () => {
  const before = process.env.HORUS_HOME;
  const t = makeTmpHome();
  assert.equal(process.env.HORUS_HOME, t.home);
  assert.ok(fs.existsSync(t.home));
  assert.ok(fs.existsSync(t.claudeDir));
  t.cleanup();
  assert.equal(process.env.HORUS_HOME, before);
});

import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('the only markdown file in the package is README.md (instructions and templates are embedded)', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      if (['node_modules', '.git', '.superpowers', 'docs'].includes(e.name)) return [];
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });
  const md = walk(root)
    .filter((p) => p.endsWith('.md'))
    .map((p) => path.relative(root, p).replace(/\\/g, '/'));
  assert.deepEqual(md, ['README.md']);
});
