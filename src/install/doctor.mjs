// `horus-review doctor`: read-only health checks.
import { loadConfig, effectiveBinPath } from '../core/config.mjs';
import { resolveBin } from '../core/proc.mjs';
import { engramStatus } from '../core/engram.mjs';
import { getAdapter } from '../adapters/index.mjs';
import { HOSTS } from '../hosts/index.mjs';
import * as claude from '../hosts/claude.mjs';
import { isConnectedToClaude } from './engram-setup.mjs';
import { isHudActive, hudMarkStatus } from './hud.mjs';

export function runDoctor() {
  const cfg = loadConfig();
  const checks = [];
  const add = (name, ok, detail, level = ok ? 'ok' : 'fail') => checks.push({ name, ok, detail, level });

  const major = Number(process.versions.node.split('.')[0]);
  add('node', major >= 20, `Node ${process.versions.node}${major >= 20 ? '' : ' (need >= 20)'}`);

  const be = cfg.reviewer.backend;
  let bin = null;
  try {
    const a = getAdapter(be);
    bin = be === 'command' ? resolveBin(cfg.reviewer.command?.template?.[0] || '', '') : resolveBin(a.defaultBin, effectiveBinPath(cfg, be));
    add('reviewer', Boolean(bin), bin ? `${be} → ${bin}${cfg.reviewer.model ? ` (model ${cfg.reviewer.model})` : ''}` : `${be} not found (install it or set reviewer.binPath)`);
  } catch (err) {
    add('reviewer', false, err.message);
  }

  if (cfg.engram.enabled) {
    const st = engramStatus(cfg);
    add('engram', st.installed, st.installed ? `engram ${st.version}` : 'enabled in config but not found (install it or set engram.enabled=false)');
    if (st.installed && claude.isInstalled()) {
      const c = isConnectedToClaude();
      add('engram ↔ Claude Code', c, c ? 'connected' : 'not connected (run: engram setup claude-code)', c ? 'ok' : 'warn');
    }
  } else {
    add('engram', true, 'off (recommended: install Engram for project memory; see horus-review install)', 'warn');
  }

  for (const h of HOSTS) {
    if (!h.isInstalled || !h.isInstalled()) continue;
    const s = h.hooksStatus();
    const ok = s.postToolUse && s.stop && s.filesExist;
    const detail = s.invalid
      ? 'settings file is not valid JSON'
      : !s.postToolUse || !s.stop
        ? 'hooks not installed (run: horus-review install)'
        : !s.filesExist
          ? 'hooks point to missing files (run: horus-review install again)'
          : s.nodeExists === false
            ? 'the Node path in the hooks no longer exists (Node was moved or upgraded; run: horus-review install again)'
            : 'hooks installed';
    const allOk = ok && s.nodeExists !== false;
    add(`hooks: ${h.label}${h.experimental ? ' (experimental)' : ''}`, allOk, detail, allOk ? 'ok' : h.experimental ? 'warn' : 'fail');
  }
  if (isHudActive()) {
    const s = hudMarkStatus();
    add('claude-hud', true, s === 'ours' ? 'Eye of Horus shown in the status line' : s === 'taken' ? 'your own custom line is kept' : 'Eye of Horus not shown (run horus-review install to add it)', s === 'invalid' ? 'warn' : 'ok');
  }
  add('projects', true, `${(cfg.enabledProjects || []).length} enabled${cfg.mode === 'all' ? ' (mode: all)' : ''}`, 'ok');

  return { ok: checks.every((c) => c.level !== 'fail'), checks };
}

export function printDoctor(result, _language, out = process.stdout) {
  const icon = { ok: '✓', warn: '!', fail: '✗' };
  for (const c of result.checks) out.write(`${icon[c.level]} ${c.name}: ${c.detail}\n`);
  out.write(result.ok ? 'All required checks passed.\n' : 'Some checks failed (✗).\n');
}
