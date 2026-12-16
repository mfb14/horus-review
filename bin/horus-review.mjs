#!/usr/bin/env node
// horus-review CLI.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, updateUserConfig } from '../src/core/config.mjs';
import { PATHS } from '../src/core/paths.mjs';
import { canonicalPath, normalizePath, findEnabledProjectRoot, projectKey } from '../src/core/project.mjs';
import { loadState, updateState, clearTrackedEdits } from '../src/core/store.mjs';
import { projectLogPath } from '../src/core/log.mjs';
import { runReview } from '../src/core/review.mjs';
import { loadRules, RULES_TEMPLATE, PROJECT_RULES_FILE, projectRulesRoot } from '../src/core/rules.mjs';
import { currentInstructions } from '../src/core/prompt.mjs';
import { DEFAULT_INSTRUCTIONS } from '../src/core/reviewer-instructions.mjs';

const EXIT = { APPROVE: 0, CHANGES_REQUESTED: 1, UNKNOWN: 2, ERROR: 3 };

const MSG = {
  tr: {
    help: `horus-review — bağımsız ikinci göz: kodlama ajanının değişikliklerini seçtiğin denetçiye inceletir

Kullanım:
  horus-review install                 Kurulum sihirbazı (hook'lar, denetçi, Engram)
  horus-review uninstall [--purge]     Hook'ları kaldır (--purge: ~/.horus-review de silinir)
  horus-review on [klasör]             Bu projede otomatik denetimi aç
  horus-review off [klasör]            Bu projede otomatik denetimi kapat
  horus-review status [klasör]         Durumu göster
  horus-review list                    Açık projeleri listele
  horus-review logs [klasör]           Projenin denetim logunun son kayıtları
  horus-review reset [klasör]          Denetçi oturumunu ve tur sayacını sıfırla
  horus-review run [--files a,b] [--git] [--base REF] [--fresh] [--json] [--backend X] [--model M]
                                       Şimdi elle denetle (çıkış: 0 onay, 1 değişiklik istendi, 2 okunamadı, 3 hata)
  horus-review test [--backend X] [--model M]   Denetçinin çalıştığını sına (gerçek model çağrısı)
  horus-review doctor                  Kurulumu kontrol et
  horus-review rules [show]            Denetçiye giden talimatı ve devredeki kural dosyalarını göster
  horus-review rules init [--project | --full]
                                       Kendi kural dosyanı oluştur (kişisel / proje / tüm talimat)`,
    enabled: (p) => `[OK] horus-review açıldı: ${p}\n     Projeye dosya eklenmedi. Yalnızca ajan kod değiştirdiğinde devreye girer.`,
    already: (p) => `[OK] Zaten açık: ${p}`,
    disabled: (p) => `[OK] horus-review kapatıldı: ${p}`,
    notListed: (p) => `[BİLGİ] Bu klasör listede değildi: ${p}`,
    none: 'Açık proje yok. Açmak için proje klasöründe `horus-review on` yaz.',
    active: (n) => `Açık projeler (${n}):`,
    noLog: (p) => `[BİLGİ] Henüz denetim logu yok: ${p}`,
    reset: (p) => `[OK] Denetçi oturumu sıfırlandı: ${p}`,
    skipped: (r) => `[ATLANDI] ${r}`,
    error: (e) => `[HATA] ${e}`,
    unknown: (c) => `Bilinmeyen komut: ${c}`,
    status: (folder, state, cfg) =>
      `Klasör  : ${folder}\nDurum   : ${state}\nDenetçi : ${cfg.reviewer.backend}${cfg.reviewer.model ? ` (${cfg.reviewer.model})` : ''} | effort: ${cfg.reviewer.effort}\nEngram  : ${cfg.engram.enabled ? `açık (yazma: ${cfg.engram.writeMode})` : 'kapalı'}\nAyarlar : ${PATHS.config()}`,
    on: (r) => `AÇIK (kök: ${r})`,
    off: 'KAPALI (açmak için: horus-review on)',
  },
  en: {
    help: `horus-review — an independent second eye: has the reviewer of your choice check your coding agent's changes

Usage:
  horus-review install                 Setup wizard (hooks, reviewer, Engram)
  horus-review uninstall [--purge]     Remove hooks (--purge also deletes ~/.horus-review)
  horus-review on [folder]             Enable automatic review for this project
  horus-review off [folder]            Disable it
  horus-review status [folder]         Show status
  horus-review list                    List enabled projects
  horus-review logs [folder]           Show the latest review log entries
  horus-review reset [folder]          Reset the reviewer session and round counter
  horus-review run [--files a,b] [--git] [--base REF] [--fresh] [--json] [--backend X] [--model M]
                                       Review now (exit: 0 approve, 1 changes requested, 2 unparseable, 3 error)
  horus-review test [--backend X] [--model M]   Check the reviewer works (real model call)
  horus-review doctor                  Check the installation
  horus-review rules [show]            Show the instructions the reviewer gets and the active rule files
  horus-review rules init [--project | --full]
                                       Create your own rules file (personal / project / full instructions)`,
    enabled: (p) => `[OK] horus-review enabled: ${p}\n     No files were added to the project. It only runs when the agent changes code.`,
    already: (p) => `[OK] Already enabled: ${p}`,
    disabled: (p) => `[OK] horus-review disabled: ${p}`,
    notListed: (p) => `[INFO] This folder was not enabled: ${p}`,
    none: 'No projects enabled. Run `horus-review on` inside a project folder.',
    active: (n) => `Enabled projects (${n}):`,
    noLog: (p) => `[INFO] No review log yet: ${p}`,
    reset: (p) => `[OK] Reviewer session reset: ${p}`,
    skipped: (r) => `[SKIPPED] ${r}`,
    error: (e) => `[ERROR] ${e}`,
    unknown: (c) => `Unknown command: ${c}`,
    status: (folder, state, cfg) =>
      `Folder  : ${folder}\nStatus  : ${state}\nReviewer: ${cfg.reviewer.backend}${cfg.reviewer.model ? ` (${cfg.reviewer.model})` : ''} | effort: ${cfg.reviewer.effort}\nEngram  : ${cfg.engram.enabled ? `on (write: ${cfg.engram.writeMode})` : 'off'}\nConfig  : ${PATHS.config()}`,
    on: (r) => `ENABLED (root: ${r})`,
    off: 'DISABLED (enable with: horus-review on)',
  },
};

function parseFlags(args) {
  const flags = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const name = a.slice(2);
      const next = args[i + 1];
      if (['files', 'base', 'backend', 'model', 'language'].includes(name) && next !== undefined) {
        flags[name] = next;
        i++;
      } else flags[name] = true;
    } else flags._.push(a);
  }
  return flags;
}

async function main(argv) {
  const cmd = (argv[0] || 'help').toLowerCase();
  const flags = parseFlags(argv.slice(1));
  const cfg = loadConfig();
  const m = MSG[cfg.language] || MSG.en;
  const target = () => canonicalPath(flags._[0] ? path.resolve(process.cwd(), flags._[0]) : process.cwd());

  switch (cmd) {
    case 'help':
    case '--help':
    case '-h':
      console.log(m.help);
      return 0;

    case 'on':
    case 'enable': {
      const dir = target();
      const list = (cfg.enabledProjects || []).map(canonicalPath);
      if (list.some((p) => normalizePath(p) === normalizePath(dir))) {
        console.log(m.already(dir));
        return 0;
      }
      updateUserConfig((raw) => ({ ...raw, enabledProjects: [...(Array.isArray(raw.enabledProjects) ? raw.enabledProjects : []), dir] }));
      console.log(m.enabled(dir));
      return 0;
    }

    case 'off':
    case 'disable': {
      const dir = target();
      const before = (cfg.enabledProjects || []).map(canonicalPath);
      const after = before.filter((p) => normalizePath(p) !== normalizePath(dir));
      if (after.length === before.length) {
        console.log(m.notListed(dir));
        return 0;
      }
      updateUserConfig((raw) => ({
        ...raw,
        enabledProjects: (Array.isArray(raw.enabledProjects) ? raw.enabledProjects : []).filter((p) => normalizePath(p) !== normalizePath(dir)),
      }));
      clearTrackedEdits(dir);
      console.log(m.disabled(dir));
      return 0;
    }

    case 'list':
    case 'ls': {
      const list = cfg.enabledProjects || [];
      if (!list.length) console.log(m.none);
      else console.log([m.active(list.length), ...list.map((p) => `  - ${p}`)].join('\n'));
      return 0;
    }

    case 'status': {
      const dir = target();
      const root = findEnabledProjectRoot(dir, cfg);
      console.log(m.status(dir, root ? m.on(root) : m.off, loadConfig(dir)));
      const list = cfg.enabledProjects || [];
      if (list.length) console.log([m.active(list.length), ...list.map((p) => `  - ${p}`)].join('\n'));
      return 0;
    }

    case 'logs':
    case 'log': {
      const dir = target();
      const p = projectLogPath(findEnabledProjectRoot(dir, cfg) || dir);
      if (!fs.existsSync(p)) {
        console.log(m.noLog(p));
        return 0;
      }
      console.log(`=== ${p} ===\n` + fs.readFileSync(p, 'utf8').split(/\r?\n/).slice(-60).join('\n'));
      return 0;
    }

    case 'reset': {
      const dir = target();
      const root = findEnabledProjectRoot(dir, cfg) || dir;
      const key = projectKey(root);
      if (loadState()[key]) {
        updateState((s) => {
          delete s[key].reviewerSession;
          s[key].rounds = 0;
          return s;
        });
      }
      clearTrackedEdits(root);
      console.log(m.reset(root));
      return 0;
    }

    case 'run': {
      const res = await runReview(process.cwd(), {
        mode: flags.git ? 'git' : 'tracked',
        files: typeof flags.files === 'string' ? flags.files.split(',').map((s) => s.trim()).filter(Boolean) : [],
        base: typeof flags.base === 'string' ? flags.base : 'HEAD',
        freshSession: Boolean(flags.fresh),
        allowUnlisted: true,
        force: true,
        manual: true,
        backendOverride: typeof flags.backend === 'string' ? flags.backend : '',
        modelOverride: typeof flags.model === 'string' ? flags.model : '',
      });
      if (flags.json) {
        console.log(
          JSON.stringify(
            {
              status: res.status,
              verdict: res.verdict || null,
              summary: res.summary || res.reason || res.error || '',
              findings: res.findings || [],
              files: res.files || [],
              backend: res.backend || null,
              model: res.model || null,
            },
            null,
            2
          )
        );
      } else if (res.status === 'SKIP') console.log(m.skipped(res.reason));
      else if (res.status === 'ERROR') console.error(m.error(res.error));
      else console.log(res.report);
      if (res.status === 'SKIP') return 0;
      if (res.status === 'ERROR') return EXIT.ERROR;
      return EXIT[res.verdict] ?? EXIT.UNKNOWN;
    }

    case 'test': {
      const { runSelfTest } = await import('../src/selftest.mjs');
      const r = await runSelfTest({ backend: flags.backend, model: flags.model, cfg: loadConfig(process.cwd()) });
      return r.ok ? 0 : 1;
    }

    case 'doctor': {
      const { runDoctor, printDoctor } = await import('../src/install/doctor.mjs');
      const r = runDoctor();
      printDoctor(r, cfg.language);
      return r.ok ? 0 : 1;
    }

    case 'install': {
      const { runInstall } = await import('../src/install/install.mjs');
      await runInstall({ yes: Boolean(flags.yes), backend: flags.backend, model: flags.model, language: flags.language });
      return 0;
    }

    case 'uninstall': {
      const { runUninstall } = await import('../src/install/uninstall.mjs');
      await runUninstall({ yes: Boolean(flags.yes), purge: Boolean(flags.purge) });
      return 0;
    }

    case 'rules': {
      const sub = (flags._[0] || 'show').toLowerCase();
      if (sub === 'init') {
        const writeOnce = (file, text) => {
          if (fs.existsSync(file)) {
            console.log(`[OK] already exists, left as is: ${file}`);
            return false;
          }
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, text, 'utf8');
          console.log(`[OK] created: ${file}`);
          return true;
        };
        if (flags.full) {
          const file = PATHS.fullPrompt();
          writeOnce(file, DEFAULT_INSTRUCTIONS + '\n');
          updateUserConfig((raw) => ({ ...raw, promptFile: file }));
          console.log('     This file now REPLACES the built-in instructions (config: promptFile). Edit it freely.');
          console.log('     The JSON answer format, language, user intent and the changes are still added automatically.');
          return 0;
        }
        if (flags.project) {
          const root = projectRulesRoot(process.cwd(), cfg) || canonicalPath(process.cwd());
          writeOnce(path.join(root, PROJECT_RULES_FILE), RULES_TEMPLATE);
          console.log('     These rules are added for this project only; commit the file to share them with your team.');
          return 0;
        }
        writeOnce(PATHS.rules(), RULES_TEMPLATE);
        console.log('     These rules are added to every review, on top of the built-in instructions.');
        return 0;
      }
      if (sub !== 'show') {
        console.error(m.unknown(`rules ${sub}`));
        return 1;
      }
      const effective = loadConfig(process.cwd());
      const base = currentInstructions(effective.promptFile, { warn: false });
      console.log(`=== Instructions (${base.source === 'built-in' ? 'built-in' : base.source}) ===\n${base.text}\n`);
      const extra = loadRules(process.cwd(), effective);
      if (!extra.length) {
        console.log(`=== Additional rules: none ===\nAdd yours with: horus-review rules init   (or --project for ${PROJECT_RULES_FILE})`);
      }
      for (const r of extra) console.log(`=== Additional rules (${r.scope}): ${r.path} ===\n${r.text}\n`);
      return 0;
    }

    default:
      console.error(m.unknown(cmd));
      console.error(m.help);
      return 1;
  }
}

main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`horus-review: ${err?.message || err}`);
    process.exit(3);
  });
