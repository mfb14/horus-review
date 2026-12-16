// OpenAI Codex as the host (EXPERIMENTAL — written from the Codex hooks docs, not
// yet tested end to end). What the docs say (learn.chatgpt.com/docs/hooks, 2026-12):
//  - user hooks live in $CODEX_HOME/hooks.json (default ~/.codex/hooks.json), same
//    {"hooks": {"PostToolUse": [{matcher, hooks:[{type,command,timeout}]}]}} shape as Claude;
//  - PostToolUse for file edits reports tool_name "apply_patch", tool_input.command = patch text;
//  - every payload has session_id, transcript_path, cwd, hook_event_name, model; tool and
//    Stop events also carry turn_id; Stop has stop_hook_active and last_assistant_message;
//  - Stop may print {"decision":"block","reason":...}: Codex continues with reason as the prompt;
//  - new or changed hooks only run after the user trusts them with /hooks in Codex.
import fs from 'node:fs';
import path from 'node:path';
import { codexDir } from '../core/paths.mjs';
import { resolveBin } from '../core/proc.mjs';
import { isIgnoredFile } from '../core/collect.mjs';
import { installHooksIn, uninstallHooksIn, hooksStatusIn } from './hooks-file.mjs';
import { cleanText, clipText, formatBlock as claudeFormatBlock } from './claude.mjs';

export const name = 'codex';
export const label = 'Codex';
export const experimental = true;
export const postInstallNote = {
  tr: "Codex yeni hook'ları ancak onay verince çalıştırır: Codex'i açıp /hooks ekranından horus-review hook'larına güven verin.",
  en: 'Codex only runs new hooks after you trust them: open Codex and trust the horus-review hooks in /hooks.',
};

const PATCH_FILE_RE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/;
const POST_MATCHER = 'apply_patch|Edit|Write';

export function detectPayload(input) {
  if (!input || typeof input !== 'object') return false;
  if (String(input.tool_name || '') === 'apply_patch') return true;
  return typeof input.turn_id === 'string' && Boolean(input.turn_id);
}

function patchText(ti) {
  if (typeof ti === 'string') return ti;
  if (!ti || typeof ti !== 'object') return '';
  return [ti.command, ti.input, ti.patch].find((v) => typeof v === 'string') || '';
}

export function parseEditPayload(input, cwd, ignoreExtensions = []) {
  const paths = [];
  const text = patchText(input.tool_input);
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(PATCH_FILE_RE);
    if (!m) continue;
    const p = m[1].trim();
    const abs = path.isAbsolute(p) ? p : path.resolve(cwd, p);
    if (isIgnoredFile(abs, ignoreExtensions) || paths.includes(abs)) continue;
    paths.push(abs);
  }
  // For "Move to" the old name follows "Update File"; it no longer exists after the
  // patch and is filtered out later by the collector (missing files are skipped).
  for (const ti of [input.tool_input?.file_path, input.tool_input?.path]) {
    if (typeof ti === 'string' && ti) {
      const abs = path.isAbsolute(ti) ? ti : path.resolve(cwd, ti);
      if (!paths.includes(abs) && !isIgnoredFile(abs, ignoreExtensions)) paths.push(abs);
    }
  }
  return { paths, patches: [], action: 'write' };
}

function messageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && typeof b.text === 'string' && ['input_text', 'output_text', 'text'].includes(b.type))
    .map((b) => b.text)
    .join('\n');
}

export function readIntent(input, cfg) {
  const maxPrompt = Number(cfg.intent?.maxPromptChars) || 600;
  const maxAssist = Number(cfg.intent?.maxAssistantChars) || 350;
  const result = { userPrompt: '', assistantSummary: clipText(cleanText(input?.last_assistant_message), maxAssist) };
  if (!cfg.intent?.enabled) return result;
  const file = input?.transcript_path;
  if (!file || !fs.existsSync(file)) return result;
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-2000);
    for (let i = lines.length - 1; i >= 0; i--) {
      let obj;
      try {
        obj = JSON.parse(lines[i]);
      } catch {
        continue;
      }
      const msg = obj?.payload?.type === 'message' ? obj.payload : obj?.message || obj;
      const role = msg?.role;
      const text = cleanText(messageText(msg?.content));
      if (!text) continue;
      if (!result.assistantSummary && role === 'assistant') result.assistantSummary = clipText(text, maxAssist);
      if (role === 'user') {
        if (text.startsWith('<') || text.startsWith('horus-review:')) continue; // environment / our own block message
        result.userPrompt = clipText(text, maxPrompt);
        break;
      }
    }
  } catch {
    // best-effort
  }
  return result;
}

export function formatBlock(report, round, maxRounds, language) {
  return claudeFormatBlock(report, round, maxRounds, language);
}

function hooksPath() {
  return path.join(codexDir(), 'hooks.json');
}

export function isInstalled() {
  return fs.existsSync(codexDir()) || Boolean(resolveBin('codex', ''));
}

export function installHooks({ pkgRoot, timeoutSec = 180 }) {
  return installHooksIn(hooksPath(), { pkgRoot, timeoutSec, postMatcher: POST_MATCHER, label: 'hooks.json' });
}

export function uninstallHooks() {
  return uninstallHooksIn(hooksPath(), 'hooks.json');
}

export function hooksStatus() {
  return hooksStatusIn(hooksPath(), 'hooks.json');
}
