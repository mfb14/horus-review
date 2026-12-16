// Claude Code as the host (the agent that writes code): hook payload parsing,
// user intent from the transcript, the Stop "block" message. Install pieces live
// further down (added in the install task).
import fs from 'node:fs';
import path from 'node:path';
import { isIgnoredFile } from '../core/collect.mjs';

export const name = 'claude';
export const label = 'Claude Code';
export const experimental = false;

const EDIT_TOOLS = ['write', 'edit', 'multiedit', 'notebookedit'];
const OUR_PREFIXES = ['horus-review:', 'Antigravity (agy)'];

export function detectPayload(input) {
  if (!input || typeof input !== 'object') return false;
  if (typeof input.transcript_path === 'string' && input.transcript_path) return true;
  return EDIT_TOOLS.includes(String(input.tool_name || '').toLowerCase());
}

export function parseEditPayload(input, cwd, ignoreExtensions = []) {
  const toolName = String(input.tool_name || '').toLowerCase();
  const ti = input.tool_input || {};
  const paths = [];
  for (const cand of [ti.file_path, ti.filePath, ti.notebook_path, ti.path]) {
    if (typeof cand === 'string' && cand.trim()) {
      const abs = path.isAbsolute(cand) ? cand : path.resolve(cwd, cand);
      if (!isIgnoredFile(abs, ignoreExtensions) && !paths.includes(abs)) paths.push(abs);
    }
  }
  const patches = [];
  if (toolName === 'edit' && (typeof ti.old_string === 'string' || typeof ti.new_string === 'string')) {
    patches.push({ old_string: ti.old_string || '', new_string: ti.new_string || '' });
  } else if (toolName === 'multiedit' && Array.isArray(ti.edits)) {
    for (const ed of ti.edits.slice(0, 20)) {
      if (ed && (typeof ed.old_string === 'string' || typeof ed.new_string === 'string')) {
        patches.push({ old_string: ed.old_string || '', new_string: ed.new_string || '' });
      }
    }
  }
  const action = toolName === 'write' || toolName === 'notebookedit' ? 'write' : patches.length ? 'edit' : 'write';
  return { paths, patches, action };
}

function readTail(file, maxBytes = 96 * 1024) {
  const size = fs.statSync(file).size;
  if (size <= maxBytes) return fs.readFileSync(file, 'utf8');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const n = fs.readSync(fd, buf, 0, maxBytes, size - maxBytes);
    const raw = buf.subarray(0, n).toString('utf8');
    const nl = raw.indexOf('\n');
    return nl >= 0 ? raw.slice(nl + 1) : raw;
  } finally {
    fs.closeSync(fd);
  }
}

export function cleanText(text) {
  return String(text || '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

export function clipText(s, max) {
  const t = String(s || '').trim();
  return !t || !max || t.length <= max ? t : t.slice(0, max).trimEnd() + '...';
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n');
  }
  return '';
}

export function readIntent(input, cfg) {
  const maxPrompt = Number(cfg.intent?.maxPromptChars) || 600;
  const maxAssist = Number(cfg.intent?.maxAssistantChars) || 350;
  const result = { userPrompt: '', assistantSummary: clipText(cleanText(input?.last_assistant_message), maxAssist) };
  if (!cfg.intent?.enabled) return result;
  const file = input?.transcript_path;
  if (!file || !fs.existsSync(file)) return result;
  try {
    const lines = readTail(file).split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      let obj;
      try {
        obj = JSON.parse(lines[i]);
      } catch {
        continue;
      }
      if (!obj || obj.isMeta || obj.isSidechain) continue;
      const role = obj.message?.role || obj.type;
      const content = obj.message?.content;
      if (!result.assistantSummary && role === 'assistant') {
        const t = cleanText(textOf(content));
        if (t) result.assistantSummary = clipText(t, maxAssist);
      }
      if (role === 'user') {
        if (Array.isArray(content) && !content.some((b) => b && b.type === 'text')) continue; // tool_result
        const t = cleanText(textOf(content));
        if (!t || t.startsWith('<command-name>') || t.startsWith('<local-command-')) continue;
        if (OUR_PREFIXES.some((p) => t.startsWith(p))) continue;
        result.userPrompt = clipText(t, maxPrompt);
        break;
      }
    }
  } catch {
    // intent is best-effort
  }
  return result;
}

const BLOCK_TEXT = {
  tr: (r, m) =>
    `horus-review: bağımsız kod denetimi kritik bulgular tespit etti (Tur ${r}/${m}, yerel loga kaydedildi). Lütfen aşağıdaki bulguları düzelt; düzeltme sonrası otomatik tekrar denetlenecek:\n\n`,
  en: (r, m) =>
    `horus-review: the independent code review found critical issues (round ${r}/${m}, saved to the local log). Please fix the findings below; the fix will be reviewed again automatically:\n\n`,
};

export function formatBlock(report, round, maxRounds, language = 'tr') {
  return (BLOCK_TEXT[language] || BLOCK_TEXT.en)(round, maxRounds) + String(report || '');
}

// ---------------------------------------------------------------------------
// Installation into Claude Code (~/.claude/settings.json and ~/.claude/agents).
// ---------------------------------------------------------------------------
import { claudeDir } from '../core/paths.mjs';
import { resolveBin } from '../core/proc.mjs';
import { installHooksIn, uninstallHooksIn, hooksStatusIn, posix } from './hooks-file.mjs';
import { CLAUDE_AGENT_TEMPLATE } from './claude-agent-template.mjs';

export { hookCommands } from './hooks-file.mjs';

const POST_MATCHER = 'Write|Edit|MultiEdit|NotebookEdit';

function settingsPath() {
  return path.join(claudeDir(), 'settings.json');
}

export function isInstalled() {
  return fs.existsSync(claudeDir()) || Boolean(resolveBin('claude', ''));
}

export function installHooks({ pkgRoot, timeoutSec = 180 }) {
  return installHooksIn(settingsPath(), { pkgRoot, timeoutSec, postMatcher: POST_MATCHER, label: 'settings.json' });
}

export function uninstallHooks() {
  return uninstallHooksIn(settingsPath(), 'settings.json');
}

export function hooksStatus() {
  return hooksStatusIn(settingsPath(), 'settings.json');
}

function agentPath() {
  return path.join(claudeDir(), 'agents', 'horus-review.md');
}

export function installAgent(pkgRoot) {
  const tpl = CLAUDE_AGENT_TEMPLATE;
  const file = agentPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tpl.replaceAll('{{CLI}}', `node "${posix(pkgRoot)}/bin/horus-review.mjs"`), 'utf8');
  return file;
}

export function uninstallAgent() {
  const file = agentPath();
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file);
  return true;
}
