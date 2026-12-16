// Shared helpers for reviewer adapters.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCliAsync, resolveBin } from '../core/proc.mjs';

export function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'horus-review-prompt-'));
}

export function writeTempPrompt(prompt) {
  const dir = makeTempDir();
  const file = path.join(dir, 'review-task.md');
  fs.writeFileSync(file, prompt, 'utf8');
  return { dir, file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

export function tailText(s, n = 500) {
  const t = String(s || '').trim();
  return t.length > n ? '…' + t.slice(-n) : t;
}

/** Tries JSON.parse on the whole string, then on the last line that starts with "{". */
export function parseJsonLoose(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        // try the previous one
      }
    }
  }
  return null;
}

/**
 * Resolves the binary, runs it and maps failures to { ok:false, error }.
 * `parse(stdout, outFileContent)` returns { rawText, json, conversationId }.
 */
export async function execAdapter({ name, defaultBin, binPath, args, input, cwd, timeoutSec, outFile, parse }) {
  const bin = resolveBin(defaultBin, binPath);
  if (!bin) {
    return {
      ok: false,
      error: `${name}: reviewer CLI "${binPath || defaultBin}" not found (install it or set reviewer.binPath)`,
      rawText: '',
      json: null,
      conversationId: '',
    };
  }
  const t = (Number(timeoutSec) || 180) * 1000;
  const r = await runCliAsync({ bin, args, input, cwd, timeoutMs: t + Math.min(15_000, t) });
  if (r.timedOut || r.error || r.code !== 0) {
    return {
      ok: false,
      error: `${name}: ${r.error || `exit ${r.code}`}${r.stderr ? ` — ${tailText(r.stderr)}` : ''}`,
      rawText: r.stdout,
      json: null,
      conversationId: '',
      timedOut: r.timedOut,
    };
  }
  let outContent = '';
  if (outFile) {
    try {
      outContent = fs.readFileSync(outFile, 'utf8');
    } catch {
      outContent = '';
    }
  }
  return { ok: true, ...parse(r.stdout, outContent) };
}
