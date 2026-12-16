// Your own review rules, added on top of the built-in instructions:
//   ~/.horus-review/rules.md          -> every project
//   <project>/.horus-review.rules.md  -> one project (can be committed for the team)
// (To replace the built-in instructions entirely, use "promptFile" — see `horus-review rules init --full`.)
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from './paths.mjs';
import { findEnabledProjectRoot } from './project.mjs';

export const PROJECT_RULES_FILE = '.horus-review.rules.md';
const MAX_RULES_CHARS = 20_000;

export const RULES_TEMPLATE = `# Review rules

<!--
Everything you write here (outside these comments) is added to the reviewer's
instructions, on top of the built-in ones. Write plain rules, one per line, e.g.:

- Database queries must always use parameters, never string concatenation.
- Never log personal data (phone numbers, national IDs, e-mail addresses).
- Every public function needs input validation.
- Treat a missing test for new behaviour as "important".
- Ignore files under generated/.

Severity words the reviewer understands: critical, important, minor.
-->
`;

function clean(text) {
  const t = String(text || '')
    .replace(/^﻿/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .trim();
  const meaningful = t.split('\n').some((l) => l.trim() && !/^#{1,6}\s/.test(l.trim()));
  if (!meaningful) return '';
  return t.length > MAX_RULES_CHARS ? t.slice(0, MAX_RULES_CHARS).trimEnd() + '\n...[rules truncated]' : t;
}

function readRules(file) {
  try {
    return clean(fs.readFileSync(file, 'utf8'));
  } catch {
    return '';
  }
}

export function projectRulesRoot(cwd, cfg) {
  const enabled = findEnabledProjectRoot(cwd, cfg);
  if (enabled) return enabled;
  let cur = path.resolve(cwd || process.cwd());
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(cur, PROJECT_RULES_FILE))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/** @returns {{ scope: 'user'|'project', path: string, text: string }[]} */
export function loadRules(cwd, cfg) {
  const out = [];
  const userText = readRules(PATHS.rules());
  if (userText) out.push({ scope: 'user', path: PATHS.rules(), text: userText });
  const root = projectRulesRoot(cwd, cfg);
  if (root) {
    const file = path.join(root, PROJECT_RULES_FILE);
    const text = readRules(file);
    if (text) out.push({ scope: 'project', path: file, text });
  }
  return out;
}
