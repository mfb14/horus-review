// Shared editing of Claude-style hook files ({"hooks": {"PostToolUse": [...], "Stop": [...]}}).
// Used for ~/.claude/settings.json and ~/.codex/hooks.json. Never rewrites a file it cannot parse,
// keeps every foreign entry, backs up before writing.
import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from '../core/store.mjs';

// Our commands end with this marker so they are never confused with another tool's hooks.
export const HOOK_MARKER = '--horus-review';
const isOurs = (h) => Boolean(h) && String(h.command || '').trimEnd().endsWith(HOOK_MARKER);

export function posix(p) {
  return String(p).replace(/\\/g, '/').replace(/\/+$/, '');
}

/** Absolute Node path: GUI-launched agents (nvm, Volta) often have no `node` on PATH. */
export function hookCommands(pkgRoot, nodePath = process.execPath) {
  const root = posix(pkgRoot);
  const node = `"${posix(nodePath)}"`;
  return {
    postToolUse: `${node} "${root}/src/hooks/track-edit.mjs" ${HOOK_MARKER}`,
    stop: `${node} "${root}/src/hooks/stop.mjs" ${HOOK_MARKER}`,
  };
}

function readHooksFile(file, label) {
  if (!fs.existsSync(file)) return { data: {}, existed: false };
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  try {
    const data = raw.trim() ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
    return { data, existed: true };
  } catch {
    throw new Error(`${file}: ${label} is not valid JSON; nothing was changed`);
  }
}

export function backupFile(file) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const backup = `${file}.bak-${stamp}`;
  fs.copyFileSync(file, backup);
  return backup;
}

function writeHooksFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, data);
}

function hasCommand(groups, command) {
  return (groups || []).some((g) => (g.hooks || []).some((h) => h && h.command === command));
}

/** Removes our entries (any install path) from one event; returns how many were removed. */
function stripOurs(data, event) {
  const groups = data.hooks?.[event];
  if (!Array.isArray(groups)) return 0;
  let removed = 0;
  const kept = [];
  for (const g of groups) {
    const hooks = (g.hooks || []).filter((h) => !isOurs(h));
    removed += (g.hooks || []).length - hooks.length;
    if (hooks.length) kept.push({ ...g, hooks });
  }
  if (kept.length) data.hooks[event] = kept;
  else delete data.hooks[event];
  return removed;
}

export function installHooksIn(file, { pkgRoot, timeoutSec = 180, postMatcher, label }) {
  const { data, existed } = readHooksFile(file, label);
  const cmds = hookCommands(pkgRoot);
  const added = [];
  if (data.hooks !== undefined && (typeof data.hooks !== 'object' || Array.isArray(data.hooks))) {
    throw new Error(`${file}: "hooks" has an unexpected shape; nothing was changed`);
  }
  data.hooks = data.hooks || {};
  for (const ev of ['PostToolUse', 'Stop']) {
    if (data.hooks[ev] !== undefined && !Array.isArray(data.hooks[ev])) throw new Error(`${file}: hooks.${ev} is not a list; nothing was changed`);
  }
  // Replace our entries from an older install path instead of adding a second pair.
  if (!hasCommand(data.hooks.PostToolUse, cmds.postToolUse)) stripOurs(data, 'PostToolUse');
  if (!hasCommand(data.hooks.Stop, cmds.stop)) stripOurs(data, 'Stop');
  data.hooks.PostToolUse = data.hooks.PostToolUse || [];
  data.hooks.Stop = data.hooks.Stop || [];
  if (!hasCommand(data.hooks.PostToolUse, cmds.postToolUse)) {
    data.hooks.PostToolUse.push({ matcher: postMatcher, hooks: [{ type: 'command', command: cmds.postToolUse, timeout: 5 }] });
    added.push('PostToolUse');
  }
  if (!hasCommand(data.hooks.Stop, cmds.stop)) {
    data.hooks.Stop.push({ hooks: [{ type: 'command', command: cmds.stop, timeout: (Number(timeoutSec) || 180) + 30 }] });
    added.push('Stop');
  }
  if (!added.length) return { backup: null, added };
  const backup = existed ? backupFile(file) : null;
  writeHooksFile(file, data);
  return { backup, added };
}

export function uninstallHooksIn(file, label) {
  if (!fs.existsSync(file)) return { removed: 0, backup: null };
  const { data } = readHooksFile(file, label);
  let removed = 0;
  for (const event of ['PostToolUse', 'Stop']) removed += stripOurs(data, event);
  if (!removed) return { removed, backup: null };
  const backup = backupFile(file);
  writeHooksFile(file, data);
  return { removed, backup };
}

export function hooksStatusIn(file, label) {
  let data = {};
  try {
    data = readHooksFile(file, label).data;
  } catch {
    return { postToolUse: false, stop: false, filesExist: false, invalid: true };
  }
  const find = (event) =>
    (data.hooks?.[event] || []).flatMap((g) => g.hooks || []).find(isOurs);
  const post = find('PostToolUse');
  const stop = find('Stop');
  const quoted = (h) => (h ? [...String(h.command).matchAll(/"([^"]+)"/g)].map((m) => m[1]) : []);
  const scriptOf = (h) => quoted(h).find((q) => q.endsWith('.mjs')) || null;
  const nodeOf = (h) => quoted(h).find((q) => !q.endsWith('.mjs')) || null; // null = bare `node` (older installs)
  const files = [scriptOf(post), scriptOf(stop)].filter(Boolean);
  const nodes = [nodeOf(post), nodeOf(stop)].filter(Boolean);
  return {
    postToolUse: Boolean(post),
    stop: Boolean(stop),
    filesExist: files.length === 2 && files.every((f) => fs.existsSync(f)),
    nodeExists: nodes.every((n) => fs.existsSync(n)),
  };
}
