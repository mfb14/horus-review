// Per-project markdown log of every review, kept outside Engram.
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from './paths.mjs';
import { projectSlug } from './project.mjs';

export function projectLogPath(baseDir) {
  return path.join(PATHS.logsDir(), `${projectSlug(baseDir)}.md`);
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function appendReviewLog({
  cfg,
  baseDir,
  files = [],
  verdict,
  report = '',
  round = 1,
  backend = '',
  model = '',
  parsed = '',
  resumed = false,
  conversationId = '',
  intent,
  engramRead = false,
  engramSaved = false,
  error = '',
}) {
  if (!cfg.localLog?.enabled) return null;
  try {
    fs.mkdirSync(PATHS.logsDir(), { recursive: true });
    const logPath = projectLogPath(baseDir);
    const session = resumed ? 'resumed' : conversationId ? `new (${conversationId.slice(0, 8)})` : 'fresh';
    const lines = [
      `## ${timestamp()} — ${verdict} (round ${round} | ${backend}${model ? `/${model}` : ''} | session: ${session}${parsed ? ` | parsed: ${parsed}` : ''})`,
      `- **Project:** \`${baseDir}\``,
      `- **Files:** ${files.map((f) => `\`${f}\``).join(', ')}`,
    ];
    if (intent?.userPrompt) lines.push(`- **User intent:** ${intent.userPrompt.replace(/\s+/g, ' ')}`);
    lines.push(`- **Engram:** read=${engramRead ? 'yes' : 'no'} | saved=${engramSaved ? 'yes' : 'no'}`);
    if (error) lines.push(`- **Error:** ${error}`);
    lines.push('', report || `VERDICT: ${verdict}`, '', '---', '');
    fs.appendFileSync(logPath, lines.join('\n'), 'utf8');
    return logPath;
  } catch {
    return null;
  }
}
