// `horus-review install`: pick the reviewer, set up Engram (with consent), register
// hooks in every coding agent found, optionally run the self-test.
import { fileURLToPath } from 'node:url';
import { loadConfig, updateUserConfig } from '../core/config.mjs';
import { PATHS } from '../core/paths.mjs';
import { resolveBin } from '../core/proc.mjs';
import { engramStatus } from '../core/engram.mjs';
import { BUILTIN_BACKENDS } from '../adapters/index.mjs';
import { HOSTS } from '../hosts/index.mjs';
import * as claude from '../hosts/claude.mjs';
import { createAsker } from './prompt-io.mjs';
import { isHudActive, setHudMark, HUD_MARK } from './hud.mjs';
import { ENGRAM_WHY, engramInstallPlan, runEngramInstall, isConnectedToClaude, connectToClaude } from './engram-setup.mjs';

export const PKG_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BACKEND_ORDER = ['agy', 'codex', 'claude'];

const T = {
  tr: {
    title: 'horus-review kurulumu',
    node: (v) => `Node ${v}`,
    found: (l) => `Bulunan denetçi CLI'ları: ${l || 'yok'}`,
    noneFound: 'Hiçbir denetçi CLI bulunamadı (agy, codex, claude). Birini kurun veya config.json içinde "command" backend tanımlayın.',
    pickBackend: 'Denetimi hangi ajan yapsın?',
    model: 'Model (boş = CLI varsayılanı):',
    notFoundWarn: (b) => `Uyarı: "${b}" PATH'te bulunamadı; reviewer.binPath ile yolunu verebilirsiniz.`,
    engramOk: (v) => `Engram kurulu (${v || 'sürüm bilinmiyor'}).`,
    engramMissing: 'Engram kurulu değil.',
    engramAsk: "Engram'ı şimdi kurayım mı?",
    engramRun: (d) => `Çalıştırılacak: ${d}`,
    engramManual: (d) => `Otomatik kurulum yolu yok: ${d}`,
    engramFailed: (e) => `Engram kurulamadı: ${e}. Engram kapalı devam ediliyor.`,
    engramOff: "Engram kapalı. İstediğinizde kurup config.json'da engram.enabled=true yapabilirsiniz; `horus-review doctor` hatırlatır.",
    engramConnect: "Engram Claude Code'a bağlı değil. Bağlayayım mı? (engram setup claude-code)",
    hostsFound: (l) => `Kodlama ajanları: ${l || 'yok'}`,
    hostAsk: (h) => `${h} için hook'lar kurulsun mu?`,
    hooksDone: (h, a, b) => `${h}: ${a.length ? a.join(', ') + ' eklendi' : 'zaten kurulu'}${b ? ` (yedek: ${b})` : ''}`,
    agentAsk: 'Elle denetim için Claude Code alt ajanı (horus-review) eklensin mi?',
    hudAsk: (m) => `claude-hud bulundu. Durum satırında Horus'un Gözü görünsün mü? (${m})`,
    hudTaken: "claude-hud'da kendi özel satırınız var; dokunulmadı.",
    testAsk: 'Denetçiyi şimdi sınayayım mı? (gerçek model çağrısı yapar, küçük bir maliyeti var)',
    done: (c) => `Kurulum tamam. Ayarlar: ${c}\nBir projede açmak için proje klasöründe: horus-review on`,
    experimental: ' (deneysel)',
  },
  en: {
    title: 'horus-review setup',
    node: (v) => `Node ${v}`,
    found: (l) => `Reviewer CLIs found: ${l || 'none'}`,
    noneFound: 'No reviewer CLI found (agy, codex, claude). Install one or define a "command" backend in config.json.',
    pickBackend: 'Which agent should do the reviews?',
    model: 'Model (empty = the CLI default):',
    notFoundWarn: (b) => `Warning: "${b}" is not on PATH; you can set its path with reviewer.binPath.`,
    engramOk: (v) => `Engram is installed (${v || 'version unknown'}).`,
    engramMissing: 'Engram is not installed.',
    engramAsk: 'Install Engram now?',
    engramRun: (d) => `Will run: ${d}`,
    engramManual: (d) => `No automatic install method: ${d}`,
    engramFailed: (e) => `Engram install failed: ${e}. Continuing with Engram off.`,
    engramOff: 'Engram is off. Install it any time and set engram.enabled=true in config.json; `horus-review doctor` will remind you.',
    engramConnect: 'Engram is not connected to Claude Code. Connect it? (engram setup claude-code)',
    hostsFound: (l) => `Coding agents: ${l || 'none'}`,
    hostAsk: (h) => `Install hooks for ${h}?`,
    hooksDone: (h, a, b) => `${h}: ${a.length ? a.join(', ') + ' added' : 'already installed'}${b ? ` (backup: ${b})` : ''}`,
    agentAsk: 'Add the Claude Code subagent (horus-review) for on-demand reviews?',
    hudAsk: (m) => `claude-hud found. Show the Eye of Horus in the status line? (${m})`,
    hudTaken: 'claude-hud already has your own custom line; left untouched.',
    testAsk: 'Test the reviewer now? (makes a real model call, small cost)',
    done: (c) => `Setup complete. Config: ${c}\nTo enable a project, run inside its folder: horus-review on`,
    experimental: ' (experimental)',
  },
};

export async function runInstall({ yes = false, backend, model, language, asker, out = process.stdout } = {}) {
  const cfg = loadConfig();
  if (language === 'tr' || language === 'en') cfg.language = language;
  const t = T[cfg.language] || T.en;
  const ask = asker || createAsker({ yes, output: out });
  const say = (s) => out.write(s + '\n');
  const summary = { backend: '', model: '', hosts: [], engram: { installed: false, connected: false }, config: PATHS.config() };

  try {
    say(`\n${t.title}\n${'─'.repeat(t.title.length)}`);
    say(t.node(process.versions.node));

    // 1-2. reviewer
    const found = BACKEND_ORDER.filter((b) => resolveBin(b, ''));
    say(t.found(found.join(', ')));
    let chosen = backend;
    if (!chosen) {
      if (!found.length) {
        say(t.noneFound);
        chosen = cfg.reviewer.backend;
      } else {
        const options = [...found, ...BUILTIN_BACKENDS.filter((b) => !found.includes(b))];
        chosen = await ask.choose(t.pickBackend, options, 0);
      }
    }
    if (!found.includes(chosen)) say(t.notFoundWarn(chosen));
    if (chosen !== cfg.reviewer.backend) cfg.reviewer.binPath = '';
    cfg.reviewer.backend = chosen;
    cfg.reviewer.model = model !== undefined ? model : await ask.text(t.model, cfg.reviewer.model || '');
    summary.backend = cfg.reviewer.backend;
    summary.model = cfg.reviewer.model;

    // 3. Engram
    let st = engramStatus(cfg);
    if (st.installed) {
      say(t.engramOk(st.version));
      cfg.engram.enabled = true;
    } else {
      say(t.engramMissing);
      say('\n' + ENGRAM_WHY[cfg.language === 'tr' ? 'tr' : 'en'] + '\n');
      const plan = engramInstallPlan();
      if (!plan.command) {
        say(t.engramManual(plan.description));
        cfg.engram.enabled = false;
      } else {
        say(t.engramRun(plan.description));
        if (await ask.confirm(t.engramAsk, true, { autoYes: false })) {
          const r = runEngramInstall(plan);
          st = engramStatus(cfg);
          if (!r.ok || !st.installed) say(t.engramFailed(r.error || 'engram not found after install'));
        }
        cfg.engram.enabled = st.installed;
      }
      if (!cfg.engram.enabled) say(t.engramOff);
    }
    summary.engram.installed = st.installed;
    if (st.installed && claude.isInstalled()) {
      if (isConnectedToClaude()) summary.engram.connected = true;
      else if (await ask.confirm(t.engramConnect, true, { autoYes: false })) {
        summary.engram.connected = connectToClaude(st.bin).ok;
      }
    }
    // Write only what the installer decided; leave everything else in the user's file alone.
    updateUserConfig((raw) => ({
      ...raw,
      language: cfg.language,
      reviewer: { ...(raw.reviewer || {}), backend: cfg.reviewer.backend, model: cfg.reviewer.model, ...(cfg.reviewer.binPath ? {} : { binPath: '' }) },
      engram: { ...(raw.engram || {}), enabled: cfg.engram.enabled },
    }));

    // 4. hooks in every coding agent found
    const hosts = HOSTS.filter((h) => h.isInstalled && h.isInstalled());
    say(t.hostsFound(hosts.map((h) => h.label + (h.experimental ? t.experimental : '')).join(', ')));
    for (const h of hosts) {
      if (!(await ask.confirm(t.hostAsk(h.label + (h.experimental ? t.experimental : '')), true))) continue;
      const r = h.installHooks({ pkgRoot: PKG_ROOT, timeoutSec: cfg.reviewer.timeoutSec });
      say(t.hooksDone(h.label, r.added, r.backup));
      if (h.postInstallNote) say(h.postInstallNote[cfg.language] || h.postInstallNote.en);
      summary.hosts.push(h.name);
    }

    // 5. optional subagent
    if (summary.hosts.includes('claude') && (await ask.confirm(t.agentAsk, true))) claude.installAgent(PKG_ROOT);

    // 5a. Eye of Horus in claude-hud (cosmetic; never replaces the user's own custom line)
    if (isHudActive() && (await ask.confirm(t.hudAsk(HUD_MARK), true))) {
      const r = setHudMark();
      if (r.status === 'taken') say(t.hudTaken);
      summary.hud = r.status;
    }

    // 5b. self-test (never automatic: it costs a model call)
    if (await ask.confirm(t.testAsk, true, { autoYes: false })) {
      const { runSelfTest } = await import('../selftest.mjs');
      await runSelfTest({ cfg: loadConfig(), out });
    }

    say('\n' + t.done(PATHS.config()));
    return summary;
  } finally {
    if (!asker) ask.close();
  }
}
