// `horus-review test`: proves the selected reviewer is installed, answers in the
// contract format, catches an obvious bug, approves correct code and stays read-only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getAdapter } from './adapters/index.mjs';
import { resolveBin, runCli } from './core/proc.mjs';
import { collectTracked } from './core/collect.mjs';
import { buildPrompt } from './core/prompt.mjs';
import { loadRules } from './core/rules.mjs';
import { parseReviewOutput } from './core/verdict.mjs';
import { effectiveBinPath } from './core/config.mjs';

const FIXTURES = fileURLToPath(new URL('../fixtures/selftest/', import.meta.url));

function hashDir(dir) {
  const h = crypto.createHash('sha256');
  for (const f of fs.readdirSync(dir).sort()) h.update(f).update(fs.readFileSync(path.join(dir, f)));
  return h.digest('hex');
}

function hintFor(backend, error) {
  if (/not found/i.test(error)) return `install ${backend} or set reviewer.binPath in your config`;
  if (/login|auth|unauthori|credential|sign in/i.test(error)) return `run "${backend} login" and try again`;
  if (/timeout/i.test(error)) return 'the reviewer timed out; raise reviewer.timeoutSec or pick a faster model';
  return error;
}

export async function runSelfTest({ backend, model, cfg, out = process.stdout }) {
  const be = backend || cfg.reviewer.backend;
  const mdl = model || cfg.reviewer.model || '';
  const sameAsConfig = be === cfg.reviewer.backend;
  const binPath = sameAsConfig ? effectiveBinPath(cfg, be) : '';
  const steps = [];
  const print = (s) => out.write(s + '\n');
  const record = (name, ok, ms, detail) => {
    steps.push({ name, ok, ms, detail });
    print(`${ok ? '✓' : '✗'} ${name}${detail ? ` (${detail}` : ' ('}${detail ? ', ' : ''}${ms} ms)`);
  };

  print(`horus-review test — reviewer: ${be}${mdl ? ` / ${mdl}` : ''}`);
  let adapter;
  try {
    adapter = getAdapter(be);
  } catch (err) {
    record('access', false, 0, err.message);
    return { ok: false, steps };
  }

  // 1. access
  let t0 = Date.now();
  const bin = be === 'command' ? resolveBin(cfg.reviewer.command?.template?.[0] || '', '') : resolveBin(adapter.defaultBin, binPath);
  if (!bin) {
    record('access', false, Date.now() - t0, hintFor(be, 'not found'));
    return { ok: false, steps };
  }
  const v = be === 'command' ? { stdout: '', code: 0 } : runCli({ bin, args: ['--version'], timeoutMs: 15_000 });
  const version = (v.stdout || '').trim().split(/\r?\n/)[0] || 'version unknown';
  record('access', true, Date.now() - t0, `${be} ${version}`);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'horus-review-selftest-'));
  const hashes = {};
  const runSample = async (sample) => {
    const dir = path.join(work, sample);
    fs.cpSync(path.join(FIXTURES, sample), dir, { recursive: true });
    hashes[sample] = hashDir(dir);
    const changes = collectTracked(dir, cfg, { files: fs.readdirSync(dir) });
    const res = await adapter.review({
      prompt: buildPrompt({
        changes,
        language: cfg.language,
        promptFile: cfg.promptFile,
        extraRules: loadRules(process.cwd(), cfg),
        intent: { userPrompt: 'Add small helper functions to calc.js.' },
      }),
      cwd: dir,
      model: mdl,
      effort: cfg.reviewer.effort,
      timeoutSec: cfg.reviewer.timeoutSec,
      resumeId: '',
      binPath,
      commandCfg: cfg.reviewer.command,
    });
    return { dir, res, parsed: res.ok ? parseReviewOutput(res.rawText, res.json, cfg.blockOn) : null };
  };

  try {
    // 2. buggy sample must be rejected with a blocking finding
    t0 = Date.now();
    const b = await runSample('buggy');
    if (!b.res.ok) {
      record('buggy', false, Date.now() - t0, hintFor(be, b.res.error));
      return { ok: false, steps };
    }
    const blocking = b.parsed.findings.filter((f) => cfg.blockOn.includes(f.severity)).length;
    const bOk = b.parsed.verdict === 'CHANGES_REQUESTED' && (blocking > 0 || b.parsed.parsed === 'text');
    record(
      'buggy',
      bOk,
      Date.now() - t0,
      b.parsed.verdict === 'UNKNOWN'
        ? 'reviewer did not return JSON; try another model'
        : `${b.parsed.verdict}, ${b.parsed.findings.length} finding(s)${bOk ? '' : ' — expected CHANGES_REQUESTED'}`
    );

    // 3. clean sample must be approved
    t0 = Date.now();
    const c = await runSample('clean');
    const cOk = c.res.ok && c.parsed.verdict === 'APPROVE';
    record('clean', cOk, Date.now() - t0, c.res.ok ? `${c.parsed.verdict}${cOk ? '' : ' — expected APPROVE'}` : hintFor(be, c.res.error));

    // 4. nothing was modified
    const changed = ['buggy', 'clean'].filter((s) => hashDir(path.join(work, s)) !== hashes[s]);
    record('read-only', changed.length === 0, 0, changed.length ? `reviewer modified files in: ${changed.join(', ')}` : 'no files changed');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  const ok = steps.every((s) => s.ok);
  print(ok ? `OK — ${be} is ready to review.` : 'FAILED — see the ✗ lines above.');
  return { ok, steps };
}
