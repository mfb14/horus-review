#!/usr/bin/env node
// Stop hook: when the host agent finishes a turn that changed code in an opted-in
// project, ask the reviewer. CHANGES_REQUESTED -> {"decision":"block"} so the agent
// fixes the findings (at most maxRounds). Every failure fails open.
import { readStdinJson } from './read-stdin.mjs';
import { isDisabledByEnv } from '../core/paths.mjs';
import { loadConfig, maxRoundsOf } from '../core/config.mjs';
import { findEnabledProjectRoot, projectKey } from '../core/project.mjs';
import { collectTracked } from '../core/collect.mjs';
import { loadState, updateState, clearTrackedEdits } from '../core/store.mjs';
import { runReview } from '../core/review.mjs';
import { detectHost } from '../hosts/index.mjs';

const CACHE_FRESH_MS = 30 * 60 * 1000;

function block(reason) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }) + '\n');
}

async function main() {
  if (isDisabledByEnv()) return;
  const input = await readStdinJson(1000);
  if (!input) return;
  const cwd = input.cwd || process.cwd();
  const cfg = loadConfig(cwd);
  if (!cfg.enabled) return;
  const root = findEnabledProjectRoot(cwd, cfg);
  if (!root) return;

  const host = detectHost(input);
  const sessionId = input.session_id || '';
  const changes = collectTracked(root, cfg, { sessionId });
  if (!changes.hasChanges) return; // Q&A / read-only turn: zero cost

  const maxRounds = maxRoundsOf(cfg);
  const key = projectKey(changes.baseDir);
  const prev = loadState()[key] || {};
  const sameSession = Boolean(sessionId) && prev.sessionId === sessionId;
  const rounds = sameSession ? prev.rounds || 0 : 0;
  const stopHookActive = Boolean(input.stop_hook_active);

  // Same code as the last review: reuse its verdict instead of paying again.
  if (prev.lastReviewedHash === changes.hash && Date.now() - (prev.reviewedAt || 0) < CACHE_FRESH_MS) {
    if (prev.lastVerdict !== 'CHANGES_REQUESTED' || stopHookActive || rounds > maxRounds || rounds === 0) {
      clearTrackedEdits(root, { keep: changes.omittedPaths, sessionId });
      return;
    }
    block(host.formatBlock(prev.lastReport || '', rounds, maxRounds, cfg.language));
    return;
  }

  // Without a session id rounds cannot be counted: never block a turn that is already a continuation.
  if (!sessionId && stopHookActive) {
    clearTrackedEdits(root, { keep: changes.omittedPaths, sessionId });
    return;
  }

  if (rounds > maxRounds) {
    updateState((s) => ({ ...s, [key]: { ...prev, rounds: 0 } }));
    clearTrackedEdits(root, { keep: changes.omittedPaths, sessionId });
    return;
  }

  const res = await runReview(cwd, { sessionId, intent: host.readIntent(input, cfg), force: true });
  if (res.status !== 'REVIEWED') return; // SKIP / ERROR (runReview already warned)

  if (res.verdict === 'CHANGES_REQUESTED' && !res.unresolvedFinal) {
    block(host.formatBlock(res.report, res.rounds, maxRounds, cfg.language));
    return;
  }
  if (res.unresolvedFinal) {
    process.stderr.write(`horus-review: findings still open after ${res.rounds} round(s); saved to the log${res.engram?.saved ? ' and Engram' : ''}\n`);
  }
  clearTrackedEdits(root, { keep: changes.omittedPaths, sessionId });
}

main()
  .catch((err) => process.stderr.write(`horus-review: stop hook failed: ${err?.message || err}\n`))
  .finally(() => process.exit(0));
