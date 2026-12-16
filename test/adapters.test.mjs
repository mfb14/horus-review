import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTmpDir } from '../testkit/tmp.mjs';
import { getAdapter, BUILTIN_BACKENDS, ALL_BACKENDS } from '../src/adapters/index.mjs';

const FAKE = fileURLToPath(new URL('../testkit/fake-cli.mjs', import.meta.url));
let dir;
let argvOut;
const savedEnv = {};
function setEnv(k, v) {
  if (!(k in savedEnv)) savedEnv[k] = process.env[k];
  process.env[k] = v;
}
beforeEach(() => {
  dir = makeTmpDir('horus-ad-');
  argvOut = path.join(dir, 'argv.json');
  setEnv('FAKE_ARGV_OUT', argvOut);
});
afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const base = (extra = {}) => ({ prompt: 'P', cwd: dir, model: 'm1', effort: 'high', timeoutSec: 30, resumeId: '', binPath: FAKE, ...extra });
const argv = () => JSON.parse(fs.readFileSync(argvOut, 'utf8'));
const RESULT = { verdict: 'CHANGES_REQUESTED', summary: 's', findings: [] };

test('backend lists', () => {
  assert.deepEqual(BUILTIN_BACKENDS, ['agy', 'claude', 'codex']);
  assert.deepEqual(ALL_BACKENDS, ['agy', 'claude', 'codex', 'command']);
  assert.throws(() => getAdapter('nope'), /Unknown reviewer backend: nope/);
});

test('agy passes the prompt through a file and uses plan mode', async () => {
  setEnv('FAKE_MODE', 'echo-stdin');
  const r = await getAdapter('agy').review(base({ resumeId: 'conv1' }));
  assert.equal(r.ok, true);
  const a = argv();
  assert.equal(a[0], '-p');
  assert.match(a[1], /Read the file .*horus-review-prompt.* and follow/);
  for (const flag of ['--mode', 'plan', '--output-format', 'json', '--disable-slash-commands', '--add-dir', '--resume', 'conv1', '--model', 'm1', '--effort', 'high']) {
    assert.ok(a.includes(flag), `missing ${flag}`);
  }
  const promptFile = a[1].match(/Read the file (.+?) and follow/)[1];
  assert.ok(!fs.existsSync(promptFile), 'prompt file is cleaned up');
});

test('agy parse reads response and conversation_id', () => {
  const out = JSON.stringify({ conversation_id: 'c9', status: 'SUCCESS', response: JSON.stringify(RESULT) });
  const p = getAdapter('agy').parse(out);
  assert.equal(p.conversationId, 'c9');
  assert.equal(JSON.parse(p.rawText).verdict, 'CHANGES_REQUESTED');
});

test('claude flags are read-only and structured', async () => {
  setEnv('FAKE_MODE', 'echo-stdin');
  await getAdapter('claude').review(base({ resumeId: 's1' }));
  const a = argv();
  assert.equal(a[0], '-p');
  for (const flag of ['--settings', '--output-format', 'json', '--permission-mode', 'plan', '--allowedTools', 'Read,Grep,Glob', '--json-schema', '--model', 'm1', '--resume', 's1']) {
    assert.ok(a.includes(flag), `missing ${flag}`);
  }
});

test('codex flags use read-only sandbox and output schema', async () => {
  setEnv('FAKE_MODE', 'echo-stdin');
  await getAdapter('codex').review(base({ resumeId: 'ignored' }));
  const a = argv();
  assert.equal(a[0], 'exec');
  for (const flag of ['-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '--output-schema', '-o', '-m', 'm1']) {
    assert.ok(a.includes(flag), `missing ${flag}`);
  }
  assert.equal(a[a.length - 1], '-');
  assert.ok(!a.includes('ignored'));
});

test('100KB prompt reaches claude and codex intact via stdin', async () => {
  setEnv('FAKE_MODE', 'echo-stdin');
  const prompt = 'y'.repeat(100_000);
  const c = await getAdapter('claude').review(base({ prompt }));
  assert.match(c.rawText, /100000/);
  const x = await getAdapter('codex').review(base({ prompt }));
  assert.match(x.rawText, /100000/);
});

test('claude parse uses structured_output and session_id', () => {
  const out = JSON.stringify({ result: 'hi', session_id: 's1', structured_output: { verdict: 'APPROVE', summary: '', findings: [] } });
  const p = getAdapter('claude').parse(out);
  assert.equal(p.json.verdict, 'APPROVE');
  assert.equal(p.conversationId, 's1');
  assert.equal(p.rawText, 'hi');
});

test('codex reads the -o file', async () => {
  const f = path.join(dir, 'r.json');
  fs.writeFileSync(f, JSON.stringify(RESULT));
  setEnv('FAKE_MODE', `json:${f}`);
  const r = await getAdapter('codex').review(base());
  assert.equal(r.ok, true);
  assert.equal(r.json.verdict, 'CHANGES_REQUESTED');
});

test('command template placeholders and promptVia', async () => {
  setEnv('FAKE_MODE', 'echo-stdin');
  const r = await getAdapter('command').review(
    base({ commandCfg: { template: [FAKE, '--m', '{model}', '--s', '{schema}', '--c', '{cwd}'], promptVia: 'stdin' }, prompt: 'abc' })
  );
  assert.equal(r.ok, true);
  const a = argv();
  assert.deepEqual(a.slice(0, 2), ['--m', 'm1']);
  assert.match(a[3], /review\.schema\.json$/);
  assert.equal(a[5], dir);
  assert.match(r.rawText, /"result":"3"/);
});

test('command promptVia file passes {promptFile}', async () => {
  setEnv('FAKE_MODE', 'echo-stdin');
  await getAdapter('command').review(base({ commandCfg: { template: [FAKE, '{promptFile}'], promptVia: 'file' } }));
  assert.match(argv()[0], /horus-review-prompt/);
});

test('command without template fails cleanly', async () => {
  const r = await getAdapter('command').review(base({ commandCfg: { template: [] } }));
  assert.equal(r.ok, false);
  assert.match(r.error, /reviewer\.command\.template/);
});

test('timeout and non-zero exit give ok:false', async () => {
  setEnv('FAKE_MODE', 'sleep');
  const t = await getAdapter('claude').review(base({ timeoutSec: 1 }));
  assert.equal(t.ok, false);
  assert.match(t.error, /timeout/);
  setEnv('FAKE_MODE', 'exit:2');
  const e = await getAdapter('codex').review(base());
  assert.equal(e.ok, false);
  assert.match(e.error, /boom/);
});

test('missing binary gives ok:false with a hint', async () => {
  const r = await getAdapter('agy').review(base({ binPath: path.join(dir, 'nope.exe') }));
  assert.equal(r.ok, false);
  assert.match(r.error, /not found/);
});

test('claude backend does not use --bare (it would ignore OAuth logins) and disables hooks', async () => {
  setEnv('FAKE_MODE', 'echo-stdin');
  await getAdapter('claude').review(base());
  const a = argv();
  assert.ok(!a.includes('--bare'));
  assert.equal(a[a.indexOf('--settings') + 1], '{"disableAllHooks":true}');
});

test('adapter failures report timedOut', async () => {
  setEnv('FAKE_MODE', 'sleep');
  const r = await getAdapter('codex').review(base({ timeoutSec: 1 }));
  assert.equal(r.ok, false);
  assert.equal(r.timedOut, true);
});

test('command backend refuses promptVia arg with a .cmd binary on Windows', { skip: process.platform !== 'win32' }, async () => {
  const shim = path.join(dir, 'rev.cmd');
  fs.writeFileSync(shim, `@"${process.execPath}" "${FAKE}" %*\r\n`);
  const r = await getAdapter('command').review(base({ commandCfg: { template: [shim], promptVia: 'arg' } }));
  assert.equal(r.ok, false);
  assert.match(r.error, /promptVia "arg" is not supported with \.cmd/);
});
