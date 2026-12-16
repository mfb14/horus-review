// `horus-review uninstall [--purge]`
import fs from 'node:fs';
import { horusHome } from '../core/paths.mjs';
import { HOSTS } from '../hosts/index.mjs';
import * as claude from '../hosts/claude.mjs';
import { createAsker } from './prompt-io.mjs';
import { removeHudMark } from './hud.mjs';

export async function runUninstall({ yes = false, purge = false, asker, out = process.stdout } = {}) {
  const ask = asker || createAsker({ yes, output: out });
  const say = (s) => out.write(s + '\n');
  try {
    for (const h of HOSTS) {
      try {
        const r = h.uninstallHooks();
        say(`${h.label}: ${r.removed} hook(s) removed${r.backup ? ` (backup: ${r.backup})` : ''}`);
      } catch (err) {
        say(`${h.label}: ${err.message}`);
      }
    }
    if (claude.uninstallAgent()) say('Claude Code subagent removed.');
    if (removeHudMark()) say('Eye of Horus removed from claude-hud.');
    if (purge && (await ask.confirm(`Delete ${horusHome()} (config, state, logs)?`, false, { autoYes: true }))) {
      fs.rmSync(horusHome(), { recursive: true, force: true });
      say(`Deleted ${horusHome()}`);
    }
    say('horus-review hooks are removed. Run `npm uninstall -g horus-review` to remove the package.');
  } finally {
    if (!asker) ask.close();
  }
}
