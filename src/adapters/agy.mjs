// Google Antigravity CLI.
// Verified against agy (2026-12): `agy -p` does NOT read the prompt from stdin, and a
// long prompt as an argument hits the Windows command-line limit. So the prompt is
// written to a temp file, the folder is added with --add-dir, and -p carries a short
// instruction to read it. Plan mode keeps agy read-only.
import { execAdapter, writeTempPrompt, parseJsonLoose } from './common.mjs';

export const name = 'agy';
export const defaultBin = 'agy';
export const supportsResume = true;

export function buildInvocation({ promptFile, promptDir, model, effort, timeoutSec, resumeId }) {
  const args = [
    '-p',
    `Read the file ${promptFile} and follow the review instructions in it exactly. Output only the JSON object it asks for.`,
    '--mode',
    'plan',
    '--output-format',
    'json',
    '--disable-slash-commands',
    '--print-timeout',
    `${Number(timeoutSec) || 180}s`,
    '--add-dir',
    promptDir,
  ];
  if (resumeId) args.push('--resume', resumeId);
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  return { args, input: '' };
}

export function parse(stdout) {
  const obj = parseJsonLoose(stdout);
  if (obj && typeof obj === 'object') {
    const text = [obj.response, obj.result, obj.text, obj.output].find((v) => typeof v === 'string') || '';
    return {
      rawText: text.trim() || String(stdout || '').trim(),
      json: null,
      conversationId: String(obj.conversation_id || obj.conversationId || obj.session_id || ''),
    };
  }
  return { rawText: String(stdout || '').trim(), json: null, conversationId: '' };
}

export async function review(opts) {
  const tmp = writeTempPrompt(opts.prompt);
  try {
    const { args, input } = buildInvocation({ ...opts, promptFile: tmp.file, promptDir: tmp.dir });
    return await execAdapter({ name, defaultBin, binPath: opts.binPath, args, input, cwd: opts.cwd, timeoutSec: opts.timeoutSec, parse });
  } finally {
    tmp.cleanup();
  }
}
