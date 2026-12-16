// OpenAI Codex CLI (`codex exec`). Read-only sandbox; the final message is
// written to a temp file with -o and shaped by --output-schema. No session reuse.
import path from 'node:path';
import fs from 'node:fs';
import { execAdapter, makeTempDir, parseJsonLoose } from './common.mjs';
import { SCHEMA_PATH } from '../core/prompt.mjs';

export const name = 'codex';
export const defaultBin = 'codex';
export const supportsResume = false;

export function buildInvocation({ prompt, model, outFile }) {
  const args = ['exec', '-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '--output-schema', SCHEMA_PATH, '-o', outFile];
  if (model) args.push('-m', model);
  args.push('-');
  return { args, input: prompt };
}

export function parse(stdout, outContent) {
  const text = String(outContent || '').trim() || String(stdout || '').trim();
  const obj = parseJsonLoose(text);
  return { rawText: text, json: obj && typeof obj === 'object' && obj.verdict ? obj : null, conversationId: '' };
}

export async function review(opts) {
  const dir = makeTempDir();
  const outFile = path.join(dir, 'last-message.json');
  try {
    const { args, input } = buildInvocation({ ...opts, outFile });
    return await execAdapter({ name, defaultBin, binPath: opts.binPath, args, input, cwd: opts.cwd, timeoutSec: opts.timeoutSec, outFile, parse });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
