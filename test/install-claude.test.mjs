import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import { makeTmpHome } from '../testkit/tmp.mjs';
import * as claude from '../src/hosts/claude.mjs';
import { runInstall } from '../src/install/install.mjs';
import { runUninstall } from '../src/install/uninstall.mjs';
import { createAsker } from '../src/install/prompt-io.mjs';
import { loadConfig } from '../src/core/config.mjs';

let t;
let settings;
const PKG = '/opt/horus-review';
const sink = () => new Writable({ write: (_c, _e, cb) => cb() });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

beforeEach(() => {
  t = makeTmpHome();
  settings = path.join(t.claudeDir, 'settings.json');
});
afterEach(() => t.cleanup());

test('invalid settings.json: throws and leaves the file untouched, no backup', () => {
  fs.writeFileSync(settings, '{ "hooks": ');
  const before = sha(settings);
  assert.throws(() => claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 }), /settings\.json is not valid JSON; nothing was changed/);
  assert.equal(sha(settings), before);
  assert.equal(fs.readdirSync(t.claudeDir).filter((f) => f.includes('.bak-')).length, 0);
});

test('foreign hooks and settings are preserved; second install adds nothing', () => {
  const original = {
    statusLine: { type: 'command', command: 'my-status' },
    hooks: {
      PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'other-post' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'other-stop', timeout: 7 }] }],
      SessionStart: [{ hooks: [{ type: 'command', command: 'engram-start' }] }],
    },
  };
  fs.writeFileSync(settings, JSON.stringify(original, null, 2));
  const r = claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  assert.ok(fs.existsSync(r.backup));
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(s.statusLine, original.statusLine);
  assert.deepEqual(s.hooks.SessionStart, original.hooks.SessionStart);
  assert.deepEqual(s.hooks.PostToolUse[0], original.hooks.PostToolUse[0]);
  assert.deepEqual(s.hooks.Stop[0], original.hooks.Stop[0]);
  const ours = s.hooks.PostToolUse.find((g) => g.matcher === 'Write|Edit|MultiEdit|NotebookEdit');
  assert.equal(ours.hooks[0].command, `"${process.execPath.replace(/\\/g, '/')}" "${PKG}/src/hooks/track-edit.mjs" --horus-review`);
  assert.equal(ours.hooks[0].timeout, 5);
  const stop = s.hooks.Stop.find((g) => g.hooks[0].command.includes('stop.mjs'));
  assert.equal(stop.hooks[0].timeout, 210);

  const again = claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  assert.deepEqual(again.added, []);
  const s2 = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.equal(s2.hooks.PostToolUse.length, 2);
  assert.equal(s2.hooks.Stop.length, 2);
});

test('missing settings.json is created', () => {
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 60 });
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.equal(s.hooks.Stop.length, 1);
});

test('uninstall removes only our hooks', () => {
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'other-stop' }] }] } }));
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  const r = claude.uninstallHooks();
  assert.equal(r.removed, 2);
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(s.hooks.Stop, [{ hooks: [{ type: 'command', command: 'other-stop' }] }]);
  assert.equal(s.hooks.PostToolUse, undefined);
});

test('hooksStatus reports registered hooks and whether files exist', () => {
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  const st = claude.hooksStatus();
  assert.equal(st.postToolUse, true);
  assert.equal(st.stop, true);
  assert.equal(st.filesExist, false);
});

test('installAgent writes the agent file pointing at the CLI', () => {
  const f = claude.installAgent(PKG);
  const text = fs.readFileSync(f, 'utf8');
  assert.match(text, /^---\nname: horus-review\n/);
  assert.ok(text.includes(`node "${PKG}/bin/horus-review.mjs" run`));
});

test('CLAUDE.md is never touched by install', async () => {
  const md = path.join(t.claudeDir, 'CLAUDE.md');
  fs.writeFileSync(md, '# my rules\n');
  const before = sha(md);
  const savedPath = process.env.PATH;
  process.env.PATH = '';
  try {
    await runInstall({ yes: true, backend: 'claude', out: sink() });
  } finally {
    process.env.PATH = savedPath;
  }
  assert.equal(sha(md), before);
});

test('runInstall --yes: writes config, registers hooks, never installs Engram by itself', async () => {
  const savedPath = process.env.PATH;
  process.env.PATH = ''; // no engram, no CLIs on PATH
  let summary;
  try {
    summary = await runInstall({ yes: true, backend: 'claude', model: 'claude-sonnet-5-5', language: 'en', out: sink() });
  } finally {
    process.env.PATH = savedPath;
  }
  const cfg = loadConfig();
  assert.equal(cfg.reviewer.backend, 'claude');
  assert.equal(cfg.reviewer.model, 'claude-sonnet-5-5');
  assert.equal(cfg.language, 'en');
  assert.equal(cfg.engram.enabled, false);
  assert.equal(summary.engram.installed, false);
  assert.ok(summary.hosts.includes('claude'));
  assert.equal(claude.hooksStatus().stop, true);
});

test('runUninstall --yes removes hooks and agent', async () => {
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  const agent = claude.installAgent(PKG);
  await runUninstall({ yes: true, out: sink() });
  assert.equal(claude.hooksStatus().stop, false);
  assert.ok(!fs.existsSync(agent));
});

test('asker in yes mode returns defaults and never auto-confirms risky questions', async () => {
  const a = createAsker({ yes: true, output: sink() });
  assert.equal(await a.confirm('q', true), true);
  assert.equal(await a.confirm('q', false), false);
  assert.equal(await a.confirm('install?', true, { autoYes: false }), false);
  assert.equal(await a.choose('pick', ['a', 'b'], 1), 'b');
});

test('reinstall from a new path replaces our hooks instead of adding a second pair', () => {
  claude.installHooks({ pkgRoot: '/old/place', timeoutSec: 180 });
  const r = claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  assert.deepEqual(r.added, ['PostToolUse', 'Stop']);
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  const cmds = [...s.hooks.PostToolUse, ...s.hooks.Stop].flatMap((g) => g.hooks.map((h) => h.command));
  assert.equal(cmds.length, 2);
  assert.ok(cmds.every((c) => c.includes(PKG) && c.endsWith('--horus-review')));
});

test('a foreign tool with src/hooks/stop.mjs is never treated as ours', () => {
  const foreign = { type: 'command', command: 'node "/other/tool/src/hooks/stop.mjs"' };
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [foreign] }] } }));
  assert.equal(claude.hooksStatus().stop, false);
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  claude.uninstallHooks();
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(s.hooks.Stop, [{ hooks: [foreign] }]);
});

test('hook commands use the absolute Node path and the file is written atomically', () => {
  claude.installHooks({ pkgRoot: PKG, timeoutSec: 180 });
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  const cmd = s.hooks.Stop[0].hooks[0].command;
  assert.ok(cmd.startsWith(`"${process.execPath.replace(/\\/g, '/')}" `), cmd);
  assert.deepEqual(fs.readdirSync(t.claudeDir).filter((f) => f.includes('.tmp-')), []);
});

test('hooksStatus reports a missing Node path', () => {
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: '"/no/such/node" "/x/src/hooks/stop.mjs" --horus-review' }] }], PostToolUse: [{ hooks: [{ type: 'command', command: '"/no/such/node" "/x/src/hooks/track-edit.mjs" --horus-review' }] }] } }));
  const st = claude.hooksStatus();
  assert.equal(st.stop, true);
  assert.equal(st.nodeExists, false);
});

test('install puts the Eye of Horus in an active claude-hud; uninstall takes it out', async () => {
  const hudDir = path.join(t.claudeDir, 'plugins', 'claude-hud');
  fs.mkdirSync(hudDir, { recursive: true });
  fs.writeFileSync(path.join(hudDir, 'config.json'), JSON.stringify({ display: { showUsage: true } }));
  fs.writeFileSync(settings, JSON.stringify({ statusLine: { type: 'command', command: 'node "/x/claude-hud/statusline.mjs"' } }));
  const savedPath = process.env.PATH;
  process.env.PATH = '';
  try {
    await runInstall({ yes: true, backend: 'claude', model: '', out: sink() });
  } finally {
    process.env.PATH = savedPath;
  }
  const read = () => JSON.parse(fs.readFileSync(path.join(hudDir, 'config.json'), 'utf8'));
  assert.equal(read().display.customLine, '𓂀 horus');
  assert.equal(read().display.showUsage, true);
  assert.equal(JSON.parse(fs.readFileSync(settings, 'utf8')).statusLine.command, 'node "/x/claude-hud/statusline.mjs"');
  await runUninstall({ yes: true, out: sink() });
  assert.equal(read().display.customLine, undefined);
});
