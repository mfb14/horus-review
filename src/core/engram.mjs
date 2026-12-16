// Engram (persistent memory) integration: read project context, write unresolved findings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runCli, resolveBin } from './proc.mjs';
import { projectSlug } from './project.mjs';

function engramBin(cfg) {
  return resolveBin('engram', cfg.engram?.binPath || '');
}

export function engramStatus(cfg) {
  const bin = engramBin(cfg);
  if (!bin) return { installed: false, bin: null, version: '' };
  const r = runCli({ bin, args: ['version'], timeoutMs: 5000 });
  const m = `${r.stdout}\n${r.stderr}`.match(/engram\s+v?(\d+\.\d+\.\d+)/i);
  return { installed: r.code === 0 || Boolean(m), bin, version: m ? m[1] : '' };
}

export function getEngramDbMtime() {
  const dataDir = process.env.ENGRAM_DATA_DIR || path.join(os.homedir(), '.engram');
  let max = 0;
  for (const name of ['engram.db', 'engram.db-wal', 'engram.db-shm']) {
    try {
      max = Math.max(max, fs.statSync(path.join(dataDir, name)).mtimeMs || 0);
    } catch {
      // missing file
    }
  }
  return max;
}

export function readEngramContext(baseDir, cfg) {
  const mtime = getEngramDbMtime();
  if (!cfg.engram?.enabled || !cfg.engram?.readContext) return { text: '', hash: '', mtime };
  const bin = engramBin(cfg);
  if (!bin) return { text: '', hash: '', mtime };
  const run = (args) => {
    const r = runCli({ bin, args, cwd: baseDir, timeoutMs: 5000 });
    return r.code === 0 ? r.stdout.trim() : '';
  };
  let raw = run(['context']);
  if (!raw) raw = run(['context', '--project', path.basename(baseDir) || 'workspace']);
  if (!raw || /no previous sessions|no observations|no memory/i.test(raw)) return { text: '', hash: '', mtime };
  const max = Number(cfg.engram.maxContextBytes) || 3000;
  const text = raw.length > max ? raw.slice(0, max).trimEnd() + '\n...[engram context truncated]' : raw;
  return { text, hash: crypto.createHash('sha256').update(text).digest('hex').slice(0, 12), mtime };
}

export function saveUnresolved({ cfg, baseDir, files = [], report = '', rounds = 1, hash = '' }) {
  if (!cfg.engram?.enabled) return { saved: false, error: 'disabled' };
  const bin = engramBin(cfg);
  if (!bin) return { saved: false, error: 'engram not found' };
  const projectName = path.basename(baseDir) || 'workspace';
  const fileSummary = files.slice(0, 3).join(', ') + (files.length > 3 ? ` +${files.length - 3}` : '');
  const title = `horus-review unresolved findings: ${fileSummary || projectName}`;
  const date = new Date().toISOString().slice(0, 10);
  const topic = `review/${projectSlug(baseDir)}/${date}-${String(hash).slice(0, 6)}`;
  const content = [
    `**What**: Critical review findings still open after ${rounds} round(s) (horus-review)`,
    `**Where**: ${files.join(', ')} (${baseDir})`,
    `**Hash**: ${hash}`,
    '',
    '**Findings**:',
    String(report).slice(0, 3500),
  ].join('\n');
  const args = ['save', title, content, '--type', cfg.engram.type || 'review', '--project', projectName, '--scope', cfg.engram.scope || 'project', '--topic', topic];
  const r = runCli({ bin, args, cwd: baseDir, timeoutMs: 8000 });
  return r.code === 0 ? { saved: true, topic } : { saved: false, error: r.error || r.stderr.trim() || `exit ${r.code}` };
}
