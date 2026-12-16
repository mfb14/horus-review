import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEYS = ['HORUS_HOME', 'HORUS_CLAUDE_DIR', 'HORUS_CODEX_DIR', 'HORUS_BACKEND', 'HORUS_MODEL', 'HORUS_ACTIVE', 'HORUS_DISABLE'];

export function makeTmpDir(prefix = 'horus-') {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

export function makeTmpHome() {
  const root = makeTmpDir('horus-home-');
  const home = path.join(root, 'horus');
  const claudeDir = path.join(root, 'claude');
  const codexDir = path.join(root, 'codex');
  for (const d of [home, claudeDir, codexDir]) fs.mkdirSync(d, { recursive: true });
  const saved = {};
  for (const k of KEYS) saved[k] = process.env[k];
  for (const k of KEYS) delete process.env[k];
  process.env.HORUS_HOME = home;
  process.env.HORUS_CLAUDE_DIR = claudeDir;
  process.env.HORUS_CODEX_DIR = codexDir;
  return {
    root,
    home,
    claudeDir,
    codexDir,
    env: { HORUS_HOME: home, HORUS_CLAUDE_DIR: claudeDir, HORUS_CODEX_DIR: codexDir },
    cleanup() {
      for (const k of KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        // ignore
      }
    },
  };
}
