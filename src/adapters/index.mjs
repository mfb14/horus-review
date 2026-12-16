import * as agy from './agy.mjs';
import * as claude from './claude.mjs';
import * as codex from './codex.mjs';
import * as command from './command.mjs';

const REGISTRY = { agy, claude, codex, command };

export const BUILTIN_BACKENDS = ['agy', 'claude', 'codex'];
export const ALL_BACKENDS = [...BUILTIN_BACKENDS, 'command'];

export function getAdapter(name) {
  const a = REGISTRY[name];
  if (!a) throw new Error(`Unknown reviewer backend: ${name}`);
  return a;
}
