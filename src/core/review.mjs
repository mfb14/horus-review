// The review engine: collect changes -> build the prompt -> ask the selected
// reviewer -> parse the verdict -> rounds, state, log, Engram.
import { loadConfig, effectiveBinPath, maxRoundsOf } from './config.mjs';
import { isDisabledByEnv } from './paths.mjs';
import { findEnabledProjectRoot, canonicalPath, projectKey } from './project.mjs';
import { collectTracked, collectGit } from './collect.mjs';
import { loadState, updateState, clearTrackedEdits } from './store.mjs';
import { buildPrompt } from './prompt.mjs';
import { loadRules } from './rules.mjs';
import { parseReviewOutput, formatReport } from './verdict.mjs';
import { readEngramContext, getEngramDbMtime, saveUnresolved } from './engram.mjs';
import { appendReviewLog } from './log.mjs';
import { getAdapter } from '../adapters/index.mjs';

function warn(msg) {
  process.stderr.write(`horus-review: ${msg}\n`);
}

function reusableSession(prev, cfg, backend, adapter) {
  if (!adapter.supportsResume || !cfg.reviewer.sessionReuse?.enabled) return '';
  const s = prev?.reviewerSession;
  if (!s?.conversationId || s.backend !== backend) return '';
  const maxTurns = Math.max(1, Number(cfg.reviewer.sessionReuse.maxTurns) || 10);
  const ttlMs = Math.max(5, Number(cfg.reviewer.sessionReuse.ttlMinutes) || 240) * 60_000;
  if ((s.turns || 0) >= maxTurns) return '';
  if (!s.updatedAt || Date.now() - s.updatedAt > ttlMs) return '';
  return String(s.conversationId);
}

/**
 * @param {string} cwd
 * @param {{ sessionId?, intent?, mode?: 'tracked'|'git', files?, base?, freshSession?, allowUnlisted?, force?, backendOverride?, modelOverride? }} opts
 */
export async function runReview(cwd, opts = {}) {
  if (isDisabledByEnv()) return { status: 'SKIP', reason: 'disabled by HORUS_ACTIVE/HORUS_DISABLE' };
  const cfg = loadConfig(cwd);
  if (!cfg.enabled) return { status: 'SKIP', reason: 'horus-review is disabled in config.json' };

  const enabledRoot = findEnabledProjectRoot(cwd, cfg);
  if (!enabledRoot && !opts.allowUnlisted) {
    return { status: 'SKIP', reason: 'project is not enabled (run `horus-review on` in the project folder)' };
  }
  const projectRoot = enabledRoot || canonicalPath(cwd);
  const changes =
    opts.mode === 'git'
      ? collectGit(projectRoot, cfg, { base: opts.base || 'HEAD' })
      : collectTracked(projectRoot, cfg, { sessionId: opts.sessionId || '', files: opts.files || [] });
  if (!changes.hasChanges) {
    return { status: 'SKIP', reason: changes.reason === 'not-a-git-repo' ? 'not a git repository' : 'no code changes to review', files: [] };
  }

  const backend = opts.backendOverride || cfg.reviewer.backend;
  const model = opts.modelOverride || cfg.reviewer.model || '';
  let adapter;
  try {
    adapter = getAdapter(backend);
  } catch (err) {
    warn(err.message);
    return { status: 'ERROR', error: err.message, files: changes.files, hash: changes.hash, backend, model };
  }

  const key = projectKey(changes.baseDir);
  const prev = loadState()[key] || {};
  if (!opts.force && prev.lastReviewedHash === changes.hash && prev.lastVerdict) {
    return {
      status: 'CACHED',
      verdict: prev.lastVerdict,
      report: prev.lastReport || '',
      files: changes.files,
      hash: changes.hash,
      rounds: prev.rounds || 0,
      backend,
      model,
    };
  }

  const intent = opts.intent || { userPrompt: '', assistantSummary: '' };
  let resumeId = opts.freshSession ? '' : reusableSession(prev, cfg, backend, adapter);

  // Engram: full context on a fresh session; on a resumed one only if the DB changed.
  let engramContext = '';
  let engramHash = prev.reviewerSession?.engramHash || '';
  let engramMtime = prev.reviewerSession?.engramMtime || 0;
  const loadEngram = () => {
    const ctx = readEngramContext(changes.baseDir, cfg);
    engramMtime = ctx.mtime;
    return ctx;
  };
  if (cfg.engram?.enabled && cfg.engram?.readContext) {
    if (!resumeId) {
      const ctx = loadEngram();
      engramContext = ctx.text;
      engramHash = ctx.hash;
    } else if (getEngramDbMtime() > engramMtime) {
      const ctx = loadEngram();
      if (ctx.text && ctx.hash !== engramHash) {
        engramContext = ctx.text;
        engramHash = ctx.hash;
      }
    }
  }

  const extraRules = loadRules(changes.baseDir, cfg);
  const ask = (rid, engram) =>
    adapter.review({
      prompt: buildPrompt({ changes, intent, engramContext: engram, language: cfg.language, followUp: Boolean(rid), promptFile: cfg.promptFile, extraRules }),
      cwd: changes.baseDir,
      model,
      effort: cfg.reviewer.effort,
      timeoutSec: cfg.reviewer.timeoutSec,
      resumeId: rid,
      binPath: effectiveBinPath(cfg, backend),
      commandCfg: cfg.reviewer.command,
    });

  let res = await ask(resumeId, engramContext);
  // Retry fresh only when resuming failed fast; a timeout retried would outlive the hook timeout.
  if (!res.ok && resumeId && !res.timedOut) {
    resumeId = '';
    if (!engramContext && cfg.engram?.enabled && cfg.engram?.readContext) {
      const ctx = loadEngram();
      engramContext = ctx.text;
      engramHash = ctx.hash;
    }
    res = await ask('', engramContext);
  }
  const resumed = Boolean(resumeId);
  const manual = Boolean(opts.manual);
  const sessionId = opts.sessionId || prev.sessionId || '';
  const sameSession = Boolean(sessionId) && prev.sessionId === sessionId;

  if (!res.ok) {
    warn(`reviewer failed: ${res.error}`);
    const logPath = appendReviewLog({ cfg, baseDir: changes.baseDir, files: changes.files, verdict: 'ERROR', report: res.rawText || '', round: (prev.rounds || 0) + 1, backend, model, intent, error: res.error });
    return { status: 'ERROR', error: res.error, files: changes.files, hash: changes.hash, backend, model, logPath };
  }

  const parsed = parseReviewOutput(res.rawText, res.json, cfg.blockOn);
  const verdict = parsed.verdict;
  const maxRounds = maxRoundsOf(cfg);
  const prevRounds = sameSession ? prev.rounds || 0 : 0;
  const round = verdict === 'CHANGES_REQUESTED' ? prevRounds + 1 : prevRounds;
  const isUnresolvedFinal = verdict === 'CHANGES_REQUESTED' && round > maxRounds;
  const report = verdict === 'UNKNOWN' ? `VERDICT: UNKNOWN\n\n${parsed.summary}` : formatReport(parsed);

  const writeMode = cfg.engram?.writeMode || 'unresolved-only';
  const shouldWrite = writeMode === 'always' || (writeMode === 'unresolved-only' && isUnresolvedFinal);
  const engramRes = shouldWrite
    ? saveUnresolved({ cfg, baseDir: changes.baseDir, files: changes.files, report, rounds: round, hash: changes.hash })
    : { saved: false };

  const logPath = appendReviewLog({
    cfg,
    baseDir: changes.baseDir,
    files: changes.files,
    verdict,
    report,
    round: Math.max(round, 1),
    backend,
    model,
    parsed: parsed.parsed,
    resumed,
    conversationId: res.conversationId,
    intent,
    engramRead: Boolean(engramContext),
    engramSaved: Boolean(engramRes.saved),
  });
  if (verdict === 'UNKNOWN') warn(`reviewer output could not be parsed (see ${logPath || 'the log'})`);

  const convId = res.conversationId || resumeId || '';
  const reviewerSession =
    adapter.supportsResume && convId
      ? { backend, conversationId: convId, turns: (resumed ? prev.reviewerSession?.turns || 0 : 0) + 1, updatedAt: Date.now(), engramMtime, engramHash }
      : prev.reviewerSession?.backend === backend
        ? prev.reviewerSession
        : null;

  // Manual runs (CLI run, subagent) never touch the Stop hook's rounds, session or tracked edits.
  if (!manual) updateState((s) => {
    s[key] = {
      lastReviewedHash: changes.hash,
      lastVerdict: verdict,
      lastReport: report.slice(0, 8000),
      reviewedAt: Date.now(),
      sessionId,
      rounds: verdict === 'CHANGES_REQUESTED' && !isUnresolvedFinal ? round : 0,
      engramSaved: Boolean(engramRes.saved),
      backend,
      reviewerSession,
    };
    return s;
  });
  if (verdict === 'APPROVE' && !manual) clearTrackedEdits(changes.baseDir, { keep: changes.omittedPaths, sessionId: opts.sessionId || '' });

  return {
    status: 'REVIEWED',
    verdict,
    summary: parsed.summary,
    findings: parsed.findings,
    report,
    files: changes.files,
    hash: changes.hash,
    rounds: round,
    unresolvedFinal: isUnresolvedFinal,
    backend,
    model,
    resumed,
    logPath,
    engram: { read: Boolean(engramContext), saved: Boolean(engramRes.saved) },
  };
}
