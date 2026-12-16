// Engram: why we recommend it, how to install it, and connecting it to Claude Code.
import fs from 'node:fs';
import path from 'node:path';
import { claudeDir } from '../core/paths.mjs';
import { runCli, resolveBin } from '../core/proc.mjs';

export const ENGRAM_WHY = {
  tr: `Engram, yapay zekâ ajanları için kalıcı bir proje hafızasıdır. Denetçi onu iki iş için kullanır:
  1. Bağlam: projede daha önce alınan kararları (mimari, kurallar, bilinen tuzaklar) okur. Böylece
     "bu projede X kararı alınmıştı, bu değişiklik onu bozuyor" diyebilir. Engram olmadan denetçi
     yalnızca o anki değişikliği görür.
  2. Takip: iki turda çözülemeyen kritik bulguları kaydeder. Sonraki oturumlar, Claude da denetçi de,
     bu açık sorunu hatırlar; bulgu oturum kapanınca kaybolmaz.
Veriler yalnızca bu makinede kalır (~/.engram). Engram olmadan da denetim çalışır, ama bu iki özellik kapalı olur.`,
  en: `Engram is a persistent project memory for AI agents. The reviewer uses it for two things:
  1. Context: it reads decisions made earlier in the project (architecture, rules, known pitfalls), so it
     can say "this project decided X, and this change breaks it". Without Engram the reviewer only sees
     the current change.
  2. Follow-up: it records critical findings still open after two rounds. Later sessions, of both Claude
     and the reviewer, remember the open issue instead of losing it when the session ends.
The data stays on this machine (~/.engram). Reviews work without Engram, but these two features are off.`,
};

export const ENGRAM_RELEASES_URL = 'https://github.com/Gentleman-Programming/engram/releases/latest';
const GO_MODULE = 'github.com/Gentleman-Programming/engram/v3/cmd/engram@latest';

/** Install methods are the ones Engram itself prints in its update notice. */
export function engramInstallPlan({ hasGo = Boolean(resolveBin('go', '')) } = {}) {
  if (hasGo) return { description: `go install ${GO_MODULE}`, command: ['go', 'install', GO_MODULE], url: ENGRAM_RELEASES_URL };
  return { description: `download the binary for your OS from ${ENGRAM_RELEASES_URL} and put it on your PATH`, command: null, url: ENGRAM_RELEASES_URL };
}

export function runEngramInstall(plan) {
  if (!plan.command) return { ok: false, error: 'no automatic install method' };
  const [bin, ...args] = plan.command;
  const resolved = resolveBin(bin, '');
  if (!resolved) return { ok: false, error: `${bin} not found` };
  const r = runCli({ bin: resolved, args, timeoutMs: 10 * 60_000 });
  return r.code === 0 ? { ok: true } : { ok: false, error: r.error || r.stderr.trim() || `exit ${r.code}` };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

function mentionsEngram(obj) {
  return Boolean(obj) && Object.keys(obj).some((k) => /engram/i.test(k));
}

export function isConnectedToClaude() {
  const settings = readJson(path.join(claudeDir(), 'settings.json'));
  const userCfg = readJson(path.join(path.dirname(claudeDir()), '.claude.json'));
  return (
    mentionsEngram(settings?.enabledPlugins) ||
    mentionsEngram(settings?.mcpServers) ||
    mentionsEngram(userCfg?.mcpServers) ||
    Object.values(userCfg?.projects || {}).some((p) => mentionsEngram(p?.mcpServers))
  );
}

export function connectToClaude(engramBin) {
  const r = runCli({ bin: engramBin, args: ['setup', 'claude-code'], timeoutMs: 120_000 });
  return r.code === 0 ? { ok: true } : { ok: false, error: r.error || r.stderr.trim() || `exit ${r.code}` };
}
