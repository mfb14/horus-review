// Optional: show the Eye of Horus in claude-hud's status line (display.customLine).
// Only when claude-hud is installed AND is the active status line; never overwrites a
// custom line the user set; an invalid claude-hud config is never touched.
import fs from 'node:fs';
import path from 'node:path';
import { claudeDir } from '../core/paths.mjs';
import { writeAtomic } from '../core/store.mjs';
import { backupFile } from '../hosts/hooks-file.mjs';

export const HUD_MARK = '𓂀 horus';

function hudConfigPath() {
  return path.join(claudeDir(), 'plugins', 'claude-hud', 'config.json');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return undefined;
  }
}

export function isHudActive() {
  if (!fs.existsSync(path.dirname(hudConfigPath()))) return false;
  const cmd = readJson(path.join(claudeDir(), 'settings.json'))?.statusLine?.command;
  return typeof cmd === 'string' && /claude-hud/i.test(cmd);
}

/** 'ours' | 'taken' (user's own line) | 'free' | 'invalid' | 'absent' */
export function hudMarkStatus() {
  const file = hudConfigPath();
  if (!fs.existsSync(file)) return isHudActive() ? 'free' : 'absent';
  const cfg = readJson(file);
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return 'invalid';
  const line = cfg.display?.customLine;
  if (line === HUD_MARK) return 'ours';
  return line ? 'taken' : 'free';
}

export function setHudMark() {
  const status = hudMarkStatus();
  if (status === 'ours') return { status: 'already' };
  if (status !== 'free') return { status };
  const file = hudConfigPath();
  const cfg = fs.existsSync(file) ? readJson(file) : {};
  const backup = fs.existsSync(file) ? backupFile(file) : null;
  cfg.display = { ...(cfg.display || {}), customLine: HUD_MARK };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, cfg);
  return { status: 'set', backup };
}

export function removeHudMark() {
  if (hudMarkStatus() !== 'ours') return false;
  const file = hudConfigPath();
  const cfg = readJson(file);
  delete cfg.display.customLine;
  writeAtomic(file, cfg);
  return true;
}
