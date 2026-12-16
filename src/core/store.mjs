// Small JSON store with a lock file and atomic writes. Hooks run as separate
// processes, sometimes in parallel, so every read-modify-write goes through updateJson.
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from './paths.mjs';
import { projectKey, normalizePath } from './project.mjs';

const LOCK_WAIT_MS = 5000;
const LOCK_RETRY_MS = 20;
const LOCK_STALE_MS = 10_000;
const EDITS_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PATCH_CHARS = 8000;
const MAX_PATCHES_PER_FILE = 20;

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return fallback;
  }
}

function acquireLock(lock) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (true) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx'));
      return true;
    } catch (err) {
      if (err.code !== 'EEXIST' && err.code !== 'EPERM') throw err;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) {
          // Only one process can rename the stale lock away; the others retry.
          const moved = `${lock}.stale-${process.pid}-${Date.now()}`;
          fs.renameSync(lock, moved);
          fs.rmSync(moved, { force: true });
          continue;
        }
      } catch {
        continue; // lock vanished or someone else broke it first
      }
      if (Date.now() > deadline) return false;
      sleepSync(LOCK_RETRY_MS);
    }
  }
}

export function writeAtomic(file, data) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n';
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, 'utf8');
  for (let i = 0; i < 10; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      if (i === 9 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(LOCK_RETRY_MS);
    }
  }
}

/** Read-modify-write under a lock. Returns the new data, or null when the lock could not be taken (nothing written). */
export function updateJson(file, fn) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = file + '.lock';
  if (!acquireLock(lock)) {
    process.stderr.write(`horus-review: could not lock ${file}, skipped this update\n`);
    return null;
  }
  try {
    const next = fn(readJson(file, {}));
    writeAtomic(file, next);
    return next;
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

export function loadState() {
  return readJson(PATHS.state(), {});
}

export function updateState(fn) {
  return updateJson(PATHS.state(), fn);
}

function clip(str) {
  if (typeof str !== 'string') return '';
  return str.length > MAX_PATCH_CHARS ? str.slice(0, MAX_PATCH_CHARS) + '\n...[truncated]' : str;
}

// edited-files.json: { [projectKey]: { sessions: { [sessionId|"_"]: { items: {[normPath]: item}, updatedAt } }, updatedAt } }
const sid = (s) => s || '_';

/** Older single-session entries ({sessionId, items}) are read as one session. */
function sessionsOf(entry) {
  if (!entry || typeof entry !== 'object') return {};
  if (entry.sessions && typeof entry.sessions === 'object') return entry.sessions;
  if (entry.items && typeof entry.items === 'object') return { [sid(entry.sessionId)]: { items: entry.items, updatedAt: entry.updatedAt || 0 } };
  return {};
}

/**
 * items: [{ path, action: 'write'|'edit', patches: [{old_string,new_string}] }]
 */
export function recordEdits(projectRoot, sessionId, items) {
  const key = projectKey(projectRoot);
  const now = Date.now();
  updateJson(PATHS.edits(), (db) => {
    for (const k of Object.keys(db)) {
      const sessions = sessionsOf(db[k]);
      for (const s of Object.keys(sessions)) if ((sessions[s].updatedAt || 0) < now - EDITS_TTL_MS) delete sessions[s];
      if (!Object.keys(sessions).length) delete db[k];
      else db[k] = { sessions, updatedAt: Math.max(...Object.values(sessions).map((x) => x.updatedAt || 0)) };
    }
    const sessions = sessionsOf(db[key]);
    const entry = sessions[sid(sessionId)] || { items: {}, updatedAt: now };

    for (const it of items) {
      const k = normalizePath(it.path);
      const prevItem = entry.items[k];
      const patches = (it.patches || []).map((p) => ({ old_string: clip(p.old_string), new_string: clip(p.new_string) }));
      if (it.action === 'write') {
        entry.items[k] = { path: it.path, action: 'write', patches: [], updatedAt: now };
      } else if (patches.length > 0) {
        entry.items[k] = {
          path: it.path,
          action: prevItem?.action === 'write' ? 'write' : 'edit',
          patches: [...(prevItem?.patches || []), ...patches].slice(-MAX_PATCHES_PER_FILE),
          updatedAt: now,
        };
      } else {
        entry.items[k] = { path: it.path, action: prevItem?.action || 'write', patches: prevItem?.patches || [], updatedAt: now };
      }
    }
    entry.updatedAt = now;
    sessions[sid(sessionId)] = entry;
    db[key] = { sessions, updatedAt: now };
    return db;
  });
}

/** Tracked edits of one session; with an empty sessionId, of all sessions of the project. */
export function loadTrackedEntry(projectRoot, sessionId = '') {
  const sessions = sessionsOf(readJson(PATHS.edits(), {})[projectKey(projectRoot)]);
  const now = Date.now();
  const picked = sessionId ? [sessions[sid(sessionId)]] : Object.values(sessions);
  const byPath = new Map();
  for (const s of picked) {
    if (!s || now - (s.updatedAt || 0) > EDITS_TTL_MS) continue;
    for (const [k, it] of Object.entries(s.items || {})) {
      if (it && typeof it.path === 'string' && fs.existsSync(it.path) && !byPath.has(k)) byPath.set(k, it);
    }
  }
  return byPath.size ? { sessionId, items: [...byPath.values()] } : null;
}

/**
 * Clears tracked edits of one session (or all sessions when sessionId is empty);
 * paths in `keep` (files not yet shown to the reviewer) stay tracked.
 */
export function clearTrackedEdits(projectRoot, { keep = [], sessionId = '' } = {}) {
  const key = projectKey(projectRoot);
  if (!fs.existsSync(PATHS.edits())) return;
  const keepSet = new Set(keep.map(normalizePath));
  updateJson(PATHS.edits(), (db) => {
    const sessions = sessionsOf(db[key]);
    for (const s of sessionId ? [sid(sessionId)] : Object.keys(sessions)) {
      const entry = sessions[s];
      if (!entry) continue;
      for (const k of Object.keys(entry.items || {})) if (!keepSet.has(k)) delete entry.items[k];
      if (!Object.keys(entry.items || {}).length) delete sessions[s];
    }
    if (Object.keys(sessions).length) db[key] = { sessions, updatedAt: db[key]?.updatedAt || Date.now() };
    else delete db[key];
    return db;
  });
}
