import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpDir } from '../testkit/tmp.mjs';
import { buildPrompt, SCHEMA_PATH } from '../src/core/prompt.mjs';

const changes = { text: '=== LOCAL FILE: a.js ===\n1: x' };

test('schema file exists and is valid JSON with the contract fields', () => {
  const s = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  assert.deepEqual(s.required, ['verdict', 'summary', 'findings']);
  assert.deepEqual(s.properties.verdict.enum, ['APPROVE', 'CHANGES_REQUESTED']);
  assert.deepEqual(s.properties.findings.items.properties.severity.enum, ['critical', 'important', 'minor']);
});

test('default prompt includes instructions, schema, changes and language', () => {
  const p = buildPrompt({ changes, language: 'tr' });
  assert.match(p, /read-only/i);
  assert.match(p, /"verdict"/);
  assert.match(p, /Turkish/);
  assert.match(p, /=== LOCAL FILE: a\.js ===/);
  assert.doesNotMatch(p, /PROJECT MEMORY/);
});

test('english language', () => {
  assert.match(buildPrompt({ changes, language: 'en' }), /English/);
});

test('custom promptFile replaces the default instructions', () => {
  const dir = makeTmpDir();
  const f = path.join(dir, 'rules.md');
  fs.writeFileSync(f, 'CUSTOM RULES ONLY');
  const p = buildPrompt({ changes, language: 'en', promptFile: f });
  assert.match(p, /CUSTOM RULES ONLY/);
  assert.doesNotMatch(p, /independent, strict, read-only code reviewer/);
});

test('engram, intent and follow-up sections', () => {
  const p = buildPrompt({
    changes,
    language: 'en',
    engramContext: 'decided X',
    intent: { userPrompt: 'add login', assistantSummary: 'added login' },
    followUp: true,
  });
  assert.match(p, /--- PROJECT MEMORY \(Engram/);
  assert.match(p, /decided X/);
  assert.match(p, /--- USER INTENT & CONTEXT ---/);
  assert.match(p, /User request: add login/);
  assert.match(p, /follow-up/);
});
