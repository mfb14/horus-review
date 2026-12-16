import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpHome, makeTmpDir } from '../testkit/tmp.mjs';
import { DEFAULT_CONFIG } from '../src/core/config.mjs';
import * as codex from '../src/hosts/codex.mjs';
import * as claude from '../src/hosts/claude.mjs';
import { detectHost } from '../src/hosts/index.mjs';

let t;
const PKG = '/opt/horus-review';
const cfg = structuredClone(DEFAULT_CONFIG);
beforeEach(() => {
  t = makeTmpHome();
});
afterEach(() => t.cleanup());

const PATCH = [
  '*** Begin Patch',
  '*** Update File: src/app.js',
  '@@',
  '-old',
  '+new',
  '*** Add File: src/new.js',
  '+hello',
  '*** Delete File: src/gone.js',
  '*** Update File: src/old-name.js',
  '*** Move to: src/new-name.js',
  '*** Add File: logo.png',
  '*** End Patch',
].join('\n');

test('codex is experimental and labelled', () => {
  assert.equal(codex.name, 'codex');
  assert.equal(codex.experimental, true);
});

test('parseEditPayload reads file paths from apply_patch', () => {
  const cwd = makeTmpDir();
  const r = codex.parseEditPayload({ tool_name: 'apply_patch', tool_input: { command: PATCH } }, cwd, cfg.ignoreExtensions);
  assert.deepEqual(
    r.paths.map((p) => path.relative(cwd, p).replace(/\\/g, '/')),
    ['src/app.js', 'src/new.js', 'src/gone.js', 'src/old-name.js', 'src/new-name.js']
  );
  assert.equal(r.action, 'write');
});

test('parseEditPayload accepts tool_input as a raw string too', () => {
  const r = codex.parseEditPayload({ tool_name: 'apply_patch', tool_input: PATCH }, makeTmpDir(), []);
  assert.equal(r.paths.length, 6);
});

test('detectHost routes Codex and Claude payloads', () => {
  assert.equal(detectHost({ hook_event_name: 'PostToolUse', tool_name: 'apply_patch', turn_id: 't1' }).name, 'codex');
  assert.equal(detectHost({ hook_event_name: 'Stop', turn_id: 't1', model: 'gpt', stop_hook_active: false }).name, 'codex');
  assert.equal(detectHost({ hook_event_name: 'Stop', transcript_path: '/x.jsonl', stop_hook_active: false }).name, 'claude');
  assert.equal(detectHost({ hook_event_name: 'PostToolUse', tool_name: 'Edit' }).name, 'claude');
});

test('installHooks writes ~/.codex/hooks.json, keeps existing hooks, no duplicates', () => {
  const file = path.join(t.codexDir, 'hooks.json');
  const existing = { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'engram start' }] }] } };
  fs.writeFileSync(file, JSON.stringify(existing));
  const r = codex.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  assert.deepEqual(r.added, ['PostToolUse', 'Stop']);
  assert.ok(fs.existsSync(r.backup));
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(s.hooks.SessionStart, existing.hooks.SessionStart);
  assert.equal(s.hooks.PostToolUse[0].matcher, 'apply_patch|Edit|Write');
  assert.equal(s.hooks.Stop[0].hooks[0].command, `"${process.execPath.replace(/\\/g, '/')}" "${PKG}/src/hooks/stop.mjs" --horus-review`);
  assert.deepEqual(codex.installHooks({ pkgRoot: PKG, timeoutSec: 180 }).added, []);
  assert.equal(codex.uninstallHooks().removed, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.SessionStart, existing.hooks.SessionStart);
});

test('invalid hooks.json is left untouched', () => {
  const file = path.join(t.codexDir, 'hooks.json');
  fs.writeFileSync(file, '{oops');
  assert.throws(() => codex.installHooks({ pkgRoot: PKG }), /not valid JSON; nothing was changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{oops');
});

test('readIntent reads the last user message from a Codex rollout transcript', () => {
  const f = path.join(makeTmpDir(), 'rollout.jsonl');
  const lines = [
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>cwd</environment_context>' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fix the parser' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] } },
  ];
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n'));
  const i = codex.readIntent({ transcript_path: f, last_assistant_message: 'Fixed it.' }, cfg);
  assert.equal(i.userPrompt, 'fix the parser');
  assert.equal(i.assistantSummary, 'Fixed it.');
});

test('claude install still works through the shared hooks-file code', () => {
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  assert.equal(claude.hooksStatus().stop, true);
});
