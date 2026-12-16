import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runCli, resolveBin } from '../src/core/proc.mjs';

const FAKE = fileURLToPath(new URL('../testkit/fake-cli.mjs', import.meta.url));

test('100k chars of stdin reach the child intact', () => {
  const r = runCli({ bin: FAKE, args: [], input: 'x'.repeat(100_000), env: { FAKE_MODE: 'echo-stdin' } });
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).result, '100000');
});

test('timeout is reported without throwing', () => {
  const r = runCli({ bin: FAKE, args: [], input: '', timeoutMs: 500, env: { FAKE_MODE: 'sleep' } });
  assert.equal(r.timedOut, true);
});

test('child always sees HORUS_ACTIVE=1', () => {
  const r = runCli({ bin: FAKE, args: [], input: '', env: { FAKE_MODE: 'env' } });
  assert.equal(r.stdout, '1');
});

test('non-zero exit returns code and stderr', () => {
  const r = runCli({ bin: FAKE, args: [], input: '', env: { FAKE_MODE: 'exit:3' } });
  assert.equal(r.code, 3);
  assert.match(r.stderr, /boom/);
});

test('missing binary returns an error, no throw', () => {
  const r = runCli({ bin: 'definitely-not-a-real-binary-xyz', args: [], input: '' });
  assert.ok(r.error);
  assert.notEqual(r.code, 0);
});

test('resolveBin finds node on PATH and honours binPath', () => {
  assert.ok(resolveBin('node', ''));
  assert.equal(resolveBin('whatever', FAKE), FAKE);
  assert.equal(resolveBin('definitely-not-a-real-binary-xyz', ''), null);
});

import fs from 'node:fs';
import path from 'node:path';
import { makeTmpDir } from '../testkit/tmp.mjs';
import { runCliAsync } from '../src/core/proc.mjs';

function cmdShim(dir) {
  const shim = path.join(dir, 'rev.cmd');
  fs.writeFileSync(shim, `@"${process.execPath}" "${FAKE}" %*\r\n`);
  return shim;
}

test('cmd.exe metacharacters in args are refused, nothing is executed (security)', { skip: process.platform !== 'win32' }, () => {
  const dir = makeTmpDir();
  const marker = path.join(dir, 'marker.txt');
  const payload = `%CMDCMDLINE:~-1%&echo PWNED>"${marker}"&rem `;
  const r = runCli({ bin: cmdShim(dir), args: ['--model', payload], input: '', cwd: dir, env: { FAKE_MODE: 'echo-stdin' } });
  assert.notEqual(r.code, 0);
  assert.match(r.error, /unsafe character/);
  assert.ok(!fs.existsSync(marker));
});

test('runCliAsync passes stdin and returns output', async () => {
  const r = await runCliAsync({ bin: FAKE, args: [], input: 'z'.repeat(70_000), env: { FAKE_MODE: 'echo-stdin' } });
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).result, '70000');
});

test('runCliAsync timeout kills the whole process tree (no orphan keeps working)', async () => {
  const dir = makeTmpDir();
  const marker = path.join(dir, 'grandchild-done.txt');
  const r = await runCliAsync({ bin: FAKE, args: [], input: '', timeoutMs: 1000, env: { FAKE_MODE: `spawn-sleep:${marker}` } });
  assert.equal(r.timedOut, true);
  await new Promise((res) => setTimeout(res, 4000));
  assert.ok(!fs.existsSync(marker), 'grandchild survived the timeout');
});
