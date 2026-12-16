// Any CLI, described by reviewer.command in the user's own config (never a project file).
// template: ["mycli", "--model", "{model}", ...]; placeholders: {model} {schema} {cwd} {promptFile}
// promptVia: "stdin" (default) | "file" ({promptFile}) | "arg" (prompt appended as the last argument).
import { execAdapter, writeTempPrompt } from './common.mjs';
import { resolveBin } from '../core/proc.mjs';
import { SCHEMA_PATH } from '../core/prompt.mjs';

export const name = 'command';
export const defaultBin = '';
export const supportsResume = false;

export function buildInvocation({ prompt, model, cwd, commandCfg, promptFile }) {
  const template = Array.isArray(commandCfg?.template) ? commandCfg.template : [];
  const via = commandCfg?.promptVia || 'stdin';
  const fill = (s) =>
    String(s)
      .replaceAll('{model}', model || '')
      .replaceAll('{schema}', SCHEMA_PATH)
      .replaceAll('{cwd}', cwd || '')
      .replaceAll('{promptFile}', promptFile || '');
  const [bin, ...rest] = template.map(fill);
  const args = [...rest];
  if (via === 'arg') args.push(prompt);
  return { bin, args, input: via === 'stdin' ? prompt : '' };
}

export function parse(stdout) {
  return { rawText: String(stdout || '').trim(), json: null, conversationId: '' };
}

export async function review(opts) {
  const template = opts.commandCfg?.template;
  if (!Array.isArray(template) || template.length === 0) {
    return { ok: false, error: 'command backend needs reviewer.command.template in your config', rawText: '', json: null, conversationId: '' };
  }
  const resolved = resolveBin(String(template[0]), '');
  if (opts.commandCfg?.promptVia === 'arg' && process.platform === 'win32' && resolved && /\.(cmd|bat)$/i.test(resolved)) {
    // cmd.exe cuts an argument at the first newline and limits the line to 8191 characters.
    return { ok: false, error: 'promptVia "arg" is not supported with .cmd/.bat on Windows; use "stdin" or "file"', rawText: '', json: null, conversationId: '' };
  }
  const tmp = opts.commandCfg?.promptVia === 'file' ? writeTempPrompt(opts.prompt) : null;
  try {
    const { bin, args, input } = buildInvocation({ ...opts, promptFile: tmp?.file });
    return await execAdapter({ name, defaultBin: bin, binPath: '', args, input, cwd: opts.cwd, timeoutSec: opts.timeoutSec, parse });
  } finally {
    tmp?.cleanup();
  }
}
