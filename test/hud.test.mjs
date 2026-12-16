import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpHome } from '../testkit/tmp.mjs';
import { HUD_MARK, isHudActive, hudMarkStatus, setHudMark, removeHudMark } from '../src/install/hud.mjs';

let t;
let hudDir;
let hudCfg;
beforeEach(() => {
  t = makeTmpHome();
  hudDir = path.join(t.claudeDir, 'plugins', 'claude-hud');
  hudCfg = path.join(hudDir, 'config.json');
});
afterEach(() => t.cleanup());

function activateHud(config = { display: { showUsage: true } }) {
  fs.mkdirSync(hudDir, { recursive: true });
  fs.writeFileSync(hudCfg, JSON.stringify(config, null, 2));
  fs.writeFileSync(
    path.join(t.claudeDir, 'settings.json'),
    JSON.stringify({ statusLine: { type: 'command', command: `node "${hudDir.replace(/\\/g, '/')}/statusline.mjs"` } })
  );
}

test('the mark is the Eye of Horus', () => {
  assert.ok(HUD_MARK.startsWith('𓂀'));
});

test('claude-hud is active only when installed and used as the status line', () => {
  assert.equal(isHudActive(), false);
  fs.mkdirSync(hudDir, { recursive: true });
  fs.writeFileSync(hudCfg, '{}');
  assert.equal(isHudActive(), false); // installed but another status line is used
  activateHud();
  assert.equal(isHudActive(), true);
});

test('setHudMark sets customLine and keeps every other setting', () => {
  activateHud({ display: { showUsage: true, showTools: false }, colors: { custom: 208 } });
  const r = setHudMark();
  assert.equal(r.status, 'set');
  const c = JSON.parse(fs.readFileSync(hudCfg, 'utf8'));
  assert.equal(c.display.customLine, HUD_MARK);
  assert.equal(c.display.showTools, false);
  assert.deepEqual(c.colors, { custom: 208 });
  assert.equal(hudMarkStatus(), 'ours');
  assert.equal(setHudMark().status, 'already');
});

test("setHudMark never overwrites the user's own custom line", () => {
  activateHud({ display: { customLine: 'Work Team' } });
  assert.equal(setHudMark().status, 'taken');
  assert.equal(JSON.parse(fs.readFileSync(hudCfg, 'utf8')).display.customLine, 'Work Team');
});

test('an invalid claude-hud config is left untouched', () => {
  activateHud();
  fs.writeFileSync(hudCfg, '{oops');
  assert.equal(setHudMark().status, 'invalid');
  assert.equal(fs.readFileSync(hudCfg, 'utf8'), '{oops');
});

test('removeHudMark removes only our mark', () => {
  activateHud();
  setHudMark();
  assert.equal(removeHudMark(), true);
  assert.equal(JSON.parse(fs.readFileSync(hudCfg, 'utf8')).display.customLine, undefined);
  activateHud({ display: { customLine: 'Work Team' } });
  assert.equal(removeHudMark(), false);
  assert.equal(JSON.parse(fs.readFileSync(hudCfg, 'utf8')).display.customLine, 'Work Team');
});
