// Claude Code in print mode. Not --bare: that mode ignores OAuth/keychain logins
// (Pro/Max subscriptions). Hooks are disabled with --settings instead, and the child
// also gets HORUS_ACTIVE=1, so the reviewer never reviews itself;
// plan mode + read-only tools keep it from editing, --json-schema enforces the contract.
import { execAdapter, parseJsonLoose } from './common.mjs';
import { schemaText } from '../core/prompt.mjs';

export const name = 'claude';
export const defaultBin = 'claude';
export const supportsResume = true;

export function buildInvocation({ prompt, model, resumeId }) {
  const args = [
    '-p',
    '--settings',
    '{"disableAllHooks":true}',
    '--output-format',
    'json',
    '--permission-mode',
    'plan',
    '--allowedTools',
    'Read,Grep,Glob',
    '--json-schema',
    JSON.stringify(JSON.parse(schemaText())),
  ];
  if (model) args.push('--model', model);
  if (resumeId) args.push('--resume', resumeId);
  return { args, input: prompt };
}

export function parse(stdout) {
  const obj = parseJsonLoose(stdout);
  if (obj && typeof obj === 'object') {
    const structured = obj.structured_output && typeof obj.structured_output === 'object' ? obj.structured_output : null;
    return {
      rawText: typeof obj.result === 'string' ? obj.result : String(stdout || '').trim(),
      json: structured,
      conversationId: String(obj.session_id || ''),
    };
  }
  return { rawText: String(stdout || '').trim(), json: null, conversationId: '' };
}

export async function review(opts) {
  const { args, input } = buildInvocation(opts);
  return execAdapter({ name, defaultBin, binPath: opts.binPath, args, input, cwd: opts.cwd, timeoutSec: opts.timeoutSec, parse });
}
