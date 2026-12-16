import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpHome } from '../testkit/tmp.mjs';
import { ENGRAM_WHY, engramInstallPlan, isConnectedToClaude } from '../src/install/engram-setup.mjs';

let t;
beforeEach(() => {
  t = makeTmpHome();
});
afterEach(() => t.cleanup());

test('ENGRAM_WHY (tr) carries the explanation from the design', () => {
  for (const s of ['kalıcı bir proje hafızasıdır', 'Bağlam', 'Takip', '~/.engram', 'Engram olmadan da denetim çalışır']) {
    assert.ok(ENGRAM_WHY.tr.includes(s), `missing: ${s}`);
  }
  for (const s of ['persistent project memory', 'Context', 'Follow-up', '~/.engram']) {
    assert.ok(ENGRAM_WHY.en.includes(s), `missing: ${s}`);
  }
});

test('install plan uses go install when go is available, otherwise a releases link', () => {
  const withGo = engramInstallPlan({ hasGo: true });
  assert.deepEqual(withGo.command, ['go', 'install', 'github.com/Gentleman-Programming/engram/v3/cmd/engram@latest']);
  const noGo = engramInstallPlan({ hasGo: false });
  assert.equal(noGo.command, null);
  assert.match(noGo.url, /github\.com\/Gentleman-Programming\/engram\/releases/);
});

test('isConnectedToClaude detects the engram plugin or MCP server', () => {
  const settings = path.join(t.claudeDir, 'settings.json');
  assert.equal(isConnectedToClaude(), false);
  fs.writeFileSync(settings, JSON.stringify({ enabledPlugins: { 'engram@engram': true } }));
  assert.equal(isConnectedToClaude(), true);
  fs.writeFileSync(settings, JSON.stringify({}));
  fs.writeFileSync(path.join(t.root, '.claude.json'), JSON.stringify({ mcpServers: { engram: { command: 'engram' } } }));
  assert.equal(isConnectedToClaude(), true);
});
