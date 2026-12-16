// Builds the prompt that defines the reviewer's job (the contract).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_INSTRUCTIONS } from './reviewer-instructions.mjs';

export const SCHEMA_PATH = fileURLToPath(new URL('../../schemas/review.schema.json', import.meta.url));

const LANGUAGE_LINE = {
  tr: 'Write "summary", "issue" and "fix" in Turkish. Keep field names, the verdict value, code and identifiers in English.',
  en: 'Write "summary", "issue" and "fix" in English.',
};

export function schemaText() {
  return fs.readFileSync(SCHEMA_PATH, 'utf8').trim();
}

/** The base instructions: the user's promptFile if readable, otherwise the built-in ones. */
export function currentInstructions(promptFile, { warn = true } = {}) {
  if (promptFile) {
    try {
      return { source: promptFile, text: fs.readFileSync(promptFile, 'utf8').trim() };
    } catch {
      if (warn) process.stderr.write(`horus-review: promptFile ${promptFile} could not be read, using the default instructions\n`);
    }
  }
  return { source: 'built-in', text: DEFAULT_INSTRUCTIONS };
}

export function buildPrompt({ changes, intent, engramContext = '', language = 'tr', followUp = false, promptFile = '', extraRules = [] }) {
  const blocks = [];
  if (followUp) {
    blocks.push(
      'This is a follow-up in the same review session: new changes were made in the same project. Verify whether earlier findings were fixed, and review the new changes with the same rules.',
      ''
    );
  }
  blocks.push(currentInstructions(promptFile).text, '');
  for (const r of extraRules) {
    blocks.push(`--- ADDITIONAL REVIEW RULES (${r.scope}) ---`, r.text, '');
  }
  blocks.push(
    'Respond ONLY with a single JSON object matching this JSON Schema. No prose before or after it:',
    schemaText(),
    '',
    LANGUAGE_LINE[language] || LANGUAGE_LINE.en
  );
  if (engramContext) {
    blocks.push('', '--- PROJECT MEMORY (Engram, read-only context) ---', engramContext);
  }
  if (intent?.userPrompt || intent?.assistantSummary) {
    blocks.push('', '--- USER INTENT & CONTEXT ---');
    if (intent.userPrompt) blocks.push(`User request: ${intent.userPrompt}`);
    if (intent.assistantSummary) blocks.push(`Coding agent summary: ${intent.assistantSummary}`);
  }
  blocks.push('', '--- CODE CHANGES TO REVIEW ---', changes?.text || '');
  return blocks.join('\n');
}
