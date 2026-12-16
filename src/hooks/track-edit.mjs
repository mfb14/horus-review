#!/usr/bin/env node
// PostToolUse hook: records which files the host agent changed in this turn.
// Silent and instant outside opted-in projects.
import { readStdinJson } from './read-stdin.mjs';
import { isDisabledByEnv } from '../core/paths.mjs';
import { loadConfig } from '../core/config.mjs';
import { findEnabledProjectRoot } from '../core/project.mjs';
import { recordEdits } from '../core/store.mjs';
import { detectHost } from '../hosts/index.mjs';

async function main() {
  if (isDisabledByEnv()) return;
  const input = await readStdinJson(500);
  if (!input || !Object.keys(input).length) return;
  const cwd = input.cwd || process.cwd();
  const cfg = loadConfig(cwd);
  if (!cfg.enabled) return;
  const root = findEnabledProjectRoot(cwd, cfg);
  if (!root) return;
  const host = detectHost(input);
  const { paths, patches, action } = host.parseEditPayload(input, cwd, cfg.ignoreExtensions);
  if (!paths.length) return;
  recordEdits(root, input.session_id || '', paths.map((p) => ({ path: p, action, patches })));
}

main()
  .catch((err) => process.stderr.write(`horus-review: track-edit failed: ${err?.message || err}\n`))
  .finally(() => process.exit(0));
