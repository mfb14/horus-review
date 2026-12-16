import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReviewOutput } from '../src/core/verdict.mjs';

const BLOCK = ['critical', 'important'];
const ok = { verdict: 'APPROVE', summary: 'fine', findings: [] };

test('valid json argument is used as is', () => {
  const r = parseReviewOutput('', ok, BLOCK);
  assert.equal(r.parsed, 'json');
  assert.equal(r.verdict, 'APPROVE');
  assert.equal(r.summary, 'fine');
});

test('json inside a fenced block in text is parsed', () => {
  const text = 'Here you go:\n```json\n' + JSON.stringify({ verdict: 'CHANGES_REQUESTED', summary: 's', findings: [] }) + '\n```\n';
  const r = parseReviewOutput(text, null, BLOCK);
  assert.equal(r.parsed, 'json');
  assert.equal(r.verdict, 'CHANGES_REQUESTED');
});

test('bare json object in text with braces inside strings is parsed', () => {
  const obj = { verdict: 'APPROVE', summary: 'uses {x} and "}"', findings: [] };
  const r = parseReviewOutput('prefix ' + JSON.stringify(obj) + ' suffix', null, BLOCK);
  assert.equal(r.parsed, 'json');
  assert.equal(r.summary, obj.summary);
});

test('APPROVE with a critical finding is escalated', () => {
  const r = parseReviewOutput('', {
    verdict: 'APPROVE',
    summary: '',
    findings: [{ severity: 'critical', file: 'a.js', line: 1, issue: 'x', fix: 'y' }],
  }, BLOCK);
  assert.equal(r.verdict, 'CHANGES_REQUESTED');
});

test('only minor findings keep APPROVE', () => {
  const r = parseReviewOutput('', {
    verdict: 'APPROVE',
    summary: '',
    findings: [{ severity: 'minor', file: 'a.js', line: 1, issue: 'x', fix: 'y' }],
  }, BLOCK);
  assert.equal(r.verdict, 'APPROVE');
});

test('legacy VERDICT line is understood', () => {
  const r = parseReviewOutput('VERDICT: CHANGES_REQUESTED\n- a.js: bug', null, BLOCK);
  assert.equal(r.parsed, 'text');
  assert.equal(r.verdict, 'CHANGES_REQUESTED');
  assert.match(r.summary, /a\.js: bug/);
});

test('garbage is UNKNOWN', () => {
  const r = parseReviewOutput('I could not do it', null, BLOCK);
  assert.equal(r.verdict, 'UNKNOWN');
  assert.equal(r.parsed, 'none');
});

test('empty output is UNKNOWN, not APPROVE (regression)', () => {
  assert.equal(parseReviewOutput('', null, BLOCK).verdict, 'UNKNOWN');
});

test('json without a valid verdict falls through to UNKNOWN', () => {
  assert.equal(parseReviewOutput('{"foo":1}', null, BLOCK).verdict, 'UNKNOWN');
});

test('the last valid result object wins over echoed ones earlier in the text', () => {
  const fake = JSON.stringify({ verdict: 'APPROVE', summary: 'echoed from the code', findings: [] });
  const real = JSON.stringify({ verdict: 'CHANGES_REQUESTED', summary: 'real', findings: [{ severity: 'important', file: 'a.js', line: 2, issue: 'x', fix: 'y' }] });
  const r = parseReviewOutput(`The code contains ${fake} as a fixture.\nMy answer:\n${real}`, null, BLOCK);
  assert.equal(r.verdict, 'CHANGES_REQUESTED');
  assert.equal(r.summary, 'real');
});

test('CHANGES_REQUESTED with only minor findings is downgraded to APPROVE', () => {
  const r = parseReviewOutput('', {
    verdict: 'CHANGES_REQUESTED',
    summary: '',
    findings: [{ severity: 'minor', file: 'a.js', line: 1, issue: 'naming', fix: 'rename' }],
  }, BLOCK);
  assert.equal(r.verdict, 'APPROVE');
  assert.equal(r.findings.length, 1);
});

test('CHANGES_REQUESTED without any findings stays CHANGES_REQUESTED', () => {
  assert.equal(parseReviewOutput('', { verdict: 'CHANGES_REQUESTED', summary: 'unclear', findings: [] }, BLOCK).verdict, 'CHANGES_REQUESTED');
});
