// Builds the "change set" the reviewer sees: either the edits a host recorded
// in this turn (plus explicit --files), or the working-tree changes from git.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { canonicalPath, normalizePath } from './project.mjs';
import { loadTrackedEntry } from './store.mjs';

const MAX_FILES = 15;
const MAX_FILE_BYTES = 25_000;

export function isIgnoredFile(filePath, ignoreExtensions = []) {
  const lower = String(filePath || '').toLowerCase();
  return ignoreExtensions.some((ext) => lower.endsWith(ext));
}

function numbered(text) {
  return text
    .split(/\r?\n/)
    .map((line, i) => `${i + 1}: ${line}`)
    .join('\n');
}

/** Returns the file with line numbers, or null for binary / unreadable files. */
export function readFileWithLines(absPath, maxBytes = MAX_FILE_BYTES) {
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) return null;
    const fd = fs.openSync(absPath, 'r');
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    fs.closeSync(fd);
    if (buf.includes(0)) return null;
    const text = numbered(buf.toString('utf8'));
    return stat.size > maxBytes ? `${text}\n... [file truncated at ${maxBytes} bytes of ${stat.size}] ...` : text;
  } catch {
    return null;
  }
}

function emptySet(baseDir, reason) {
  return { baseDir, hasChanges: false, files: [], text: '', hash: '', omitted: [], omittedPaths: [], ...(reason ? { reason } : {}) };
}

function finish(baseDir, cfg, files, sections, omitted = [], omittedPaths = []) {
  if (sections.length === 0) return emptySet(baseDir);
  const header = [`Local changes (${files.length} file(s)):`, ...files.map((f) => `- ${f}`)];
  if (omitted.length) header.push(`... ${omitted.length} more changed file(s) not shown: ${omitted.join(', ')}`);
  const full = [...header, '', ...sections].join('\n');
  const hash = crypto.createHash('sha256').update(full).digest('hex').slice(0, 16);
  const max = Number(cfg.maxDiffBytes) || 45000;
  const text = full.length > max ? full.slice(0, max) + '\n\n...[content truncated for review length]...' : full;
  return { baseDir, hasChanges: true, files, text, hash, omitted, omittedPaths };
}

function relTo(baseDir, p) {
  return path.relative(baseDir, p).replace(/\\/g, '/') || path.basename(p);
}

export function collectTracked(projectRoot, cfg, { sessionId = '', files = [] } = {}) {
  const baseDir = canonicalPath(projectRoot);
  const byNorm = new Map();
  const tracked = loadTrackedEntry(baseDir, sessionId);
  for (const item of tracked?.items || []) {
    if (isIgnoredFile(item.path, cfg.ignoreExtensions)) continue;
    byNorm.set(normalizePath(item.path), {
      path: item.path,
      action: item.action || 'edit',
      patches: Array.isArray(item.patches) ? item.patches : [],
    });
  }
  for (const f of files || []) {
    const abs = path.isAbsolute(f) ? f : path.resolve(baseDir, f);
    if (!fs.existsSync(abs) || isIgnoredFile(abs, cfg.ignoreExtensions)) continue;
    const k = normalizePath(abs);
    if (!byNorm.has(k)) byNorm.set(k, { path: abs, action: 'explicit', patches: [] });
  }

  const shown = [];
  const sections = [];
  const all = [...byNorm.values()];
  const rest = all.slice(MAX_FILES);
  for (const item of all.slice(0, MAX_FILES)) {
    const rel = relTo(baseDir, item.path);
    if (item.patches.length > 0 && item.action !== 'write') {
      const blocks = item.patches.map((p, i) =>
        [`--- Patch #${i + 1} (BEFORE) ---`, p.old_string ?? '', `+++ Patch #${i + 1} (AFTER) +++`, p.new_string ?? ''].join('\n')
      );
      sections.push(`\n=== LOCAL EDITS: ${rel} (${item.patches.length} change(s)) ===\n${blocks.join('\n\n')}\n`);
      shown.push(rel);
    } else {
      const txt = readFileWithLines(item.path);
      if (txt === null) continue;
      const label = item.action === 'write' ? 'LOCAL WRITTEN FILE' : 'LOCAL FILE';
      sections.push(`\n=== ${label}: ${rel} ===\n${txt}\n`);
      shown.push(rel);
    }
  }
  return finish(baseDir, cfg, shown, sections, rest.map((it) => relTo(baseDir, it.path)), rest.map((it) => it.path));
}

function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
}

function lines(out) {
  return String(out || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function collectGit(projectRoot, cfg, { base = 'HEAD' } = {}) {
  const baseDir = canonicalPath(projectRoot);
  try {
    if (git(baseDir, ['rev-parse', '--is-inside-work-tree']).trim() !== 'true') return emptySet(baseDir, 'not-a-git-repo');
  } catch {
    return emptySet(baseDir, 'not-a-git-repo');
  }

  let hasBase = true;
  try {
    git(baseDir, ['rev-parse', '--verify', '-q', `${base}^{commit}`]);
  } catch {
    hasBase = false;
  }

  const keep = (rel) => !isIgnoredFile(rel, cfg.ignoreExtensions);
  const untracked = lines(git(baseDir, ['ls-files', '--others', '--exclude-standard'])).filter(keep);
  let changed = [];
  let newFiles = [...untracked];
  if (hasBase) {
    changed = lines(git(baseDir, ['diff', base, '--relative', '--name-only', '--diff-filter=d'])).filter(keep);
  } else {
    newFiles = [...new Set([...lines(git(baseDir, ['ls-files'])), ...untracked])].filter(keep);
  }

  const shown = [];
  const sections = [];
  const omitted = [];
  for (const rel of changed) {
    if (shown.length >= MAX_FILES) {
      omitted.push(rel);
      continue;
    }
    const diff = git(baseDir, ['diff', base, '--relative', '--unified=20', '--no-color', '--', rel]);
    if (!diff.trim() || /^Binary files /m.test(diff)) continue;
    sections.push(`\n=== GIT DIFF: ${rel} ===\n${diff.trimEnd()}\n`);
    shown.push(rel);
  }
  for (const rel of newFiles) {
    if (shown.length >= MAX_FILES) {
      omitted.push(rel);
      continue;
    }
    const txt = readFileWithLines(path.join(baseDir, rel));
    if (txt === null) continue;
    sections.push(`\n=== NEW FILE: ${rel} ===\n${txt}\n`);
    shown.push(rel);
  }
  return finish(baseDir, cfg, shown, sections, omitted, omitted.map((rel) => path.join(baseDir, rel)));
}
