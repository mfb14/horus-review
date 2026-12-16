// Where horus-review keeps its data. Every function reads the environment on each
// call so tests (and users) can redirect directories with HORUS_* variables.
import os from 'node:os';
import path from 'node:path';

export const TOOL_NAME = 'horus-review';

export function horusHome() {
  return process.env.HORUS_HOME || path.join(os.homedir(), '.horus-review');
}

export function claudeDir() {
  return process.env.HORUS_CLAUDE_DIR || path.join(os.homedir(), '.claude');
}

export function codexDir() {
  return process.env.HORUS_CODEX_DIR || path.join(os.homedir(), '.codex');
}

export const PATHS = {
  config: () => path.join(horusHome(), 'config.json'),
  state: () => path.join(horusHome(), 'state.json'),
  edits: () => path.join(horusHome(), 'edited-files.json'),
  logsDir: () => path.join(horusHome(), 'logs'),
  rules: () => path.join(horusHome(), 'rules.md'),
  fullPrompt: () => path.join(horusHome(), 'reviewer.md'),
};

export function isTruthyFlag(value) {
  const v = String(value || '').trim().toLowerCase();
  return Boolean(v) && !['0', 'false', 'off', 'no'].includes(v);
}

export function isDisabledByEnv() {
  return isTruthyFlag(process.env.HORUS_DISABLE) || process.env.HORUS_ACTIVE === '1';
}
