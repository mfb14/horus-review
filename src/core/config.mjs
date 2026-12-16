// Configuration: defaults <- ~/.horus-review/config.json <- env <- project .horus-review.json (allowlisted).
import fs from 'node:fs';
import path from 'node:path';
import { PATHS, horusHome } from './paths.mjs';
import { writeAtomic } from './store.mjs';
import { PROJECT_CONFIG_FILE, findEnabledProjectRoot, canonicalPath } from './project.mjs';

export const BUILTIN_BACKENDS = ['agy', 'claude', 'codex'];

export const PROJECT_OVERRIDE_ALLOW = [
  'reviewer.backend',
  'reviewer.model',
  'reviewer.effort',
  'language',
  'blockOn',
  'promptFile',
];

// Project files are untrusted: model/effort must be plain identifiers (no shell metacharacters).
const SAFE_IDENT = /^[A-Za-z0-9._:\/-]{1,100}$/;

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  mode: 'opt-in',
  enabledProjects: [],
  language: 'tr',
  reviewer: {
    backend: 'agy',
    model: '',
    effort: 'medium',
    timeoutSec: 180,
    binPath: '',
    sessionReuse: { enabled: true, maxTurns: 10, ttlMinutes: 240 },
    command: { template: [], promptVia: 'stdin' },
  },
  promptFile: '',
  maxRounds: 2,
  maxDiffBytes: 45000,
  blockOn: ['critical', 'important'],
  engram: { enabled: true, readContext: true, writeMode: 'unresolved-only', binPath: '', maxContextBytes: 3000 },
  intent: { enabled: true, maxPromptChars: 600, maxAssistantChars: 350 },
  localLog: { enabled: true },
  ignoreExtensions: [
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar', '.gz', '.lock', '.map',
    '.min.js', '.min.css', '.woff', '.woff2', '.exe', '.dll', '.jar', '.war', '.stackdump',
  ],
});

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, over) {
  if (!isPlainObject(over)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    if (isPlainObject(v) && isPlainObject(out[k])) out[k] = deepMerge(out[k], v);
    else if (v !== undefined) out[k] = structuredClone(v);
  }
  return out;
}

function readJsonFile(file) {
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  return JSON.parse(raw);
}

function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function setPath(obj, dotted, value) {
  const keys = dotted.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (!isPlainObject(o[k])) o[k] = {};
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
}

function applyProjectOverrides(cfg, projectRoot, projectCfg) {
  const out = structuredClone(cfg);
  for (const key of PROJECT_OVERRIDE_ALLOW) {
    const v = getPath(projectCfg, key);
    if (v === undefined) continue;
    if (key === 'reviewer.backend' && !BUILTIN_BACKENDS.includes(v)) continue;
    if (key === 'promptFile') {
      if (typeof v !== 'string' || !v) continue;
      // Compare real paths so a symlink inside the repo cannot point outside it.
      let root;
      let abs;
      try {
        root = fs.realpathSync(projectRoot);
        abs = fs.realpathSync(path.resolve(projectRoot, v));
      } catch {
        continue; // missing file
      }
      if (!abs.startsWith(root + path.sep)) continue;
      setPath(out, key, abs);
      continue;
    }
    if ((key === 'reviewer.model' || key === 'reviewer.effort') && !SAFE_IDENT.test(String(v))) continue;
    if (key === 'blockOn' && !Array.isArray(v)) continue;
    if (key !== 'blockOn' && typeof v !== 'string') continue;
    setPath(out, key, v);
  }
  return out;
}

function findProjectConfigRoot(cwd, cfg) {
  const enabled = findEnabledProjectRoot(cwd, cfg);
  const start = enabled || canonicalPath(cwd);
  let cur = path.resolve(start);
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(cur, PROJECT_CONFIG_FILE))) return cur;
    if (enabled) break; // only look at the enabled root itself
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export function loadConfig(cwd) {
  let cfg = structuredClone(DEFAULT_CONFIG);
  try {
    const user = readJsonFile(PATHS.config());
    if (user) cfg = deepMerge(cfg, user);
  } catch (err) {
    process.stderr.write(`horus-review: ${PATHS.config()} is not valid JSON, using defaults (${err.message})\n`);
  }
  if (!Array.isArray(cfg.enabledProjects)) cfg.enabledProjects = [];
  const fileBackend = cfg.reviewer.backend; // binPath in the user file belongs to this backend

  if (process.env.HORUS_BACKEND) cfg.reviewer.backend = process.env.HORUS_BACKEND;
  if (process.env.HORUS_MODEL) cfg.reviewer.model = process.env.HORUS_MODEL;

  if (cwd) {
    const root = findProjectConfigRoot(cwd, cfg);
    if (root) {
      try {
        const projectCfg = readJsonFile(path.join(root, PROJECT_CONFIG_FILE));
        if (isPlainObject(projectCfg)) cfg = applyProjectOverrides(cfg, root, projectCfg);
      } catch (err) {
        process.stderr.write(`horus-review: ignoring invalid ${PROJECT_CONFIG_FILE} in ${root} (${err.message})\n`);
      }
    }
  }
  // Only when env or a project file switched the backend does binPath stop applying.
  if (cfg.reviewer.backend !== fileBackend) {
    Object.defineProperty(cfg.reviewer, 'binPathFor', { value: fileBackend, enumerable: false, writable: true });
  }
  return cfg;
}

/** maxRounds = how many times the coding agent may be asked to fix findings (0 = never block). */
export function maxRoundsOf(cfg) {
  const n = Number(cfg.maxRounds);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 2;
}

/** reviewer.binPath only applies to the backend it was configured for. */
export function effectiveBinPath(cfg, backend) {
  const owner = cfg.reviewer.binPathFor ?? cfg.reviewer.backend;
  return backend === owner ? cfg.reviewer.binPath || '' : '';
}

/**
 * Edits the user's config file itself (not the merged config): env overrides and defaults
 * are never persisted, and an invalid file is refused instead of being replaced.
 */
export function updateUserConfig(fn) {
  const file = PATHS.config();
  let raw = {};
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    try {
      raw = text.trim() ? JSON.parse(text) : {};
      if (!isPlainObject(raw)) throw new Error('not an object');
    } catch {
      throw new Error(`${file} is not valid JSON; nothing was changed. Fix or delete it and try again.`);
    }
  }
  const next = fn(structuredClone(raw)) || raw;
  fs.mkdirSync(horusHome(), { recursive: true });
  writeAtomic(file, next);
  return next;
}

export function saveConfig(cfg) {
  fs.mkdirSync(horusHome(), { recursive: true });
  fs.writeFileSync(PATHS.config(), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}
