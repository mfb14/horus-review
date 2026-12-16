import * as claude from './claude.mjs';
import * as codex from './codex.mjs';

// Order matters: Codex payloads are recognised by apply_patch / turn_id; anything else is Claude.
export const HOSTS = [claude, codex];

export function detectHost(input) {
  if (codex.detectPayload(input)) return codex;
  return claude;
}
