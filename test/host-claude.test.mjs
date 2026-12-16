import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpDir } from '../testkit/tmp.mjs';
import { DEFAULT_CONFIG } from '../src/core/config.mjs';
import * as claude from '../src/hosts/claude.mjs';

const cfg = structuredClone(DEFAULT_CONFIG);

function transcript(lines) {
  const dir = makeTmpDir();
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return f;
}

test('detectPayload recognises Claude hook input', () => {
  assert.equal(claude.detectPayload({ transcript_path: 'x', hook_event_name: 'Stop' }), true);
  assert.equal(claude.detectPayload({ hook_event_name: 'PostToolUse', tool_name: 'Edit' }), true);
  assert.equal(claude.detectPayload({ hook_event_name: 'PostToolUse', tool_name: 'apply_patch' }), false);
});

test('readIntent returns the latest real user prompt, skipping noise', () => {
  const f = transcript([
    { type: 'user', message: { role: 'user', content: 'old request' } },
    { type: 'user', message: { role: 'user', content: 'add a login page <system-reminder>secret</system-reminder>' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Added the login page.' }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'user', message: { role: 'user', content: 'horus-review: findings, please fix' } },
    { type: 'user', isMeta: true, message: { role: 'user', content: 'meta' } },
  ]);
  const i = claude.readIntent({ transcript_path: f }, cfg);
  assert.equal(i.userPrompt, 'add a login page');
  assert.equal(i.assistantSummary, 'Added the login page.');
});

test('readIntent prefers last_assistant_message and tolerates a missing transcript', () => {
  const i = claude.readIntent({ transcript_path: '/nope.jsonl', last_assistant_message: 'done' }, cfg);
  assert.equal(i.userPrompt, '');
  assert.equal(i.assistantSummary, 'done');
});

test('parseEditPayload handles Edit, MultiEdit, Write and NotebookEdit', () => {
  const cwd = makeTmpDir();
  const e = claude.parseEditPayload({ tool_name: 'Edit', tool_input: { file_path: 'a.js', old_string: 'a', new_string: 'b' } }, cwd);
  assert.equal(e.action, 'edit');
  assert.deepEqual(e.paths, [path.resolve(cwd, 'a.js')]);
  assert.deepEqual(e.patches, [{ old_string: 'a', new_string: 'b' }]);

  const m = claude.parseEditPayload({ tool_name: 'MultiEdit', tool_input: { file_path: 'b.js', edits: [{ old_string: '1', new_string: '2' }, { old_string: '3', new_string: '4' }] } }, cwd);
  assert.equal(m.patches.length, 2);

  const w = claude.parseEditPayload({ tool_name: 'Write', tool_input: { file_path: path.join(cwd, 'c.js'), content: 'x' } }, cwd);
  assert.equal(w.action, 'write');
  assert.equal(w.patches.length, 0);

  const n = claude.parseEditPayload({ tool_name: 'NotebookEdit', tool_input: { notebook_path: 'n.ipynb' } }, cwd);
  assert.equal(n.action, 'write');
  assert.equal(n.paths.length, 1);
});

test('parseEditPayload drops ignored extensions', () => {
  const r = claude.parseEditPayload({ tool_name: 'Write', tool_input: { file_path: 'x.png' } }, makeTmpDir(), cfg.ignoreExtensions);
  assert.deepEqual(r.paths, []);
});

test('formatBlock starts with horus-review: and carries the report', () => {
  const tr = claude.formatBlock('VERDICT: CHANGES_REQUESTED\n- bug', 1, 2, 'tr');
  assert.match(tr, /^horus-review:/);
  assert.match(tr, /1\/2/);
  assert.match(tr, /- bug/);
  assert.match(claude.formatBlock('r', 1, 2, 'en'), /fix/i);
});
