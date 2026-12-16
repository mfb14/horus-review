// Path normalisation and opt-in project root detection.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const MARKER_FILE = '.horus-review';
export const PROJECT_CONFIG_FILE = '.horus-review.json';

export function canonicalPath(p) {
  return path.resolve(p || process.cwd()).replace(/\\/g, '/').replace(/\/+$/, '') || '/';
}

export function normalizePath(p) {
  const c = canonicalPath(p);
  // Windows and macOS (APFS default) file systems are case-insensitive.
  return process.platform === 'win32' || process.platform === 'darwin' ? c.toLowerCase() : c;
}

export function projectKey(root) {
  return normalizePath(root);
}

export function projectSlug(root) {
  const base = path.basename(canonicalPath(root)) || 'workspace';
  const slug = base.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace';
  const hash = crypto.createHash('sha256').update(normalizePath(root)).digest('hex').slice(0, 8);
  return `${slug}-${hash}`;
}

function isInside(child, parent) {
  return child === parent || child.startsWith(parent.endsWith('/') ? parent : parent + '/');
}

export function findEnabledProjectRoot(cwd, cfg) {
  if (!cfg || !cfg.enabled) return null;
  const resolved = canonicalPath(cwd);
  const norm = normalizePath(cwd);
  if (cfg.mode === 'all') return resolved;

  let best = null;
  let bestLen = -1;
  for (const proj of cfg.enabledProjects || []) {
    if (typeof proj !== 'string' || !proj.trim()) continue;
    const pNorm = normalizePath(proj);
    if (isInside(norm, pNorm) && pNorm.length > bestLen) {
      best = canonicalPath(proj);
      bestLen = pNorm.length;
    }
  }
  if (best) return best;

  const homeNorm = normalizePath(os.homedir());
  let cur = path.resolve(cwd || process.cwd());
  while (true) {
    if (normalizePath(cur) === homeNorm) break;
    if (fs.existsSync(path.join(cur, MARKER_FILE))) return canonicalPath(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}
