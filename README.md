<div align="center">

<img src="assets/horus-eye.svg" alt="Eye of Horus" width="220">

# horus-review

### 𓂀 A second pair of eyes for your AI coding agent.

When your agent finishes a turn, a **different** AI — the one *you* choose — reviews what it just wrote.<br>
Critical findings go straight back to the agent to fix. Clean code passes in silence.

[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![Reviewers](https://img.shields.io/badge/reviewers-agy%20%7C%20claude%20%7C%20codex%20%7C%20any%20CLI-8A2BE2)](#-pick-your-reviewer)
[![Hosts](https://img.shields.io/badge/hosts-Claude%20Code%20%7C%20Codex%20(exp.)-orange)](#-supported-coding-agents)

</div>

---

> In Egyptian myth the **Eye of Horus** 𓂀 sees everything and protects. horus-review gives your coding agent that eye: an independent reviewer that never wrote the code it is judging.

## ✨ Why

- **Same model, same blind spots.** An agent rarely catches its own mistakes. A different model, with a fresh context, does.
- **Zero effort.** Turn it on once per project. Reviews happen automatically at the end of every turn that changed code — and cost **nothing** on turns that didn't.
- **Your reviewer, your call.** Google Antigravity (`agy`), another Claude model, OpenAI Codex, or any CLI you can script.
- **It remembers.** With [Engram](https://github.com/Gentleman-Programming/engram), the reviewer knows the decisions your project already made and flags changes that break them.

## 🔍 How it works

```mermaid
sequenceDiagram
    autonumber
    participant You
    participant Agent as Coding agent<br/>(Claude Code / Codex)
    participant Horus as 𓂀 horus-review
    participant Reviewer as Reviewer<br/>(agy / claude / codex / CLI)

    You->>Agent: "add a login page"
    Agent->>Agent: edits files
    Note over Horus: PostToolUse hook<br/>records changed files
    Agent->>Horus: turn ends (Stop hook)
    alt nothing changed
        Horus-->>Agent: silent, zero tokens
    else code changed
        Horus->>Reviewer: rules + JSON schema + your request<br/>+ project memory + the changes
        Reviewer-->>Horus: { verdict, summary, findings }
        alt APPROVE
            Horus-->>Agent: done ✓
        else CHANGES_REQUESTED
            Horus-->>Agent: "fix these findings" (up to maxRounds times)
            Agent->>Agent: fixes → reviewed again
        end
    end
```

Every reviewer gets the same contract and must answer with one JSON object:

```json
{
  "verdict": "CHANGES_REQUESTED",
  "summary": "SQL injection in readUser and a division by zero in pct.",
  "findings": [
    { "severity": "critical", "file": "util.js", "line": 10,
      "issue": "id is concatenated into the SQL string", "fix": "use a parameterized query" }
  ]
}
```

Only `critical` and `important` findings send the agent back (configurable with `blockOn`). `minor` ones are logged as notes.

## 🚀 Installation

### Requirements

- **Node.js 20+**
- **At least one reviewer CLI**, installed and logged in:

  | Reviewer | Install | Log in |
  |---|---|---|
  | Google Antigravity | `agy` CLI | `agy login` |
  | Claude Code | `npm i -g @anthropic-ai/claude-code` | `claude`, then `/login` |
  | OpenAI Codex | `npm i -g @openai/codex` | `codex login` |

- **Optional but recommended:** [Engram](https://github.com/Gentleman-Programming/engram) — the installer offers to set it up for you.

### 1. Install the package

```bash
npm install -g github:mfb14/horus-review
```

### 2. Run the setup wizard

```bash
horus-review install
```

The wizard walks you through everything and **asks before every change**:

1. finds the reviewer CLIs on your machine and lets you pick one and a model;
2. checks for Engram — explains why it helps and offers to install it (saying no is fine);
3. offers to connect Engram to Claude Code;
4. registers the hooks in every coding agent it finds (Claude Code, Codex) — your existing hooks are kept and the file is backed up first;
5. optionally adds a `horus-review` subagent to Claude Code for on-demand reviews;
6. if [claude-hud](https://github.com/jarrodwatts/claude-hud) is your status line, offers to show the **𓂀 Eye of Horus** in it (your own custom line is never replaced);
7. optionally runs a live test of your reviewer.

> Prefer no questions? `horus-review install --yes --backend agy` accepts the defaults — but it still never installs software or makes a paid model call on its own.

### 3. Turn it on in a project

```bash
cd my-project
horus-review on
```

Nothing is written into your project. Run `horus-review off` to stop.

### 4. Prove your reviewer works

```bash
horus-review test
```

```text
horus-review test — reviewer: agy
✓ access (agy 1.5.32, 529 ms)
✓ buggy (CHANGES_REQUESTED, 2 finding(s), 26912 ms)
✓ clean (APPROVE, 22794 ms)
✓ read-only (no files changed, 0 ms)
OK — agy is ready to review.
```

It sends a sample with planted bugs (must be rejected), a clean sample (must be approved), and checks the reviewer did not touch a single file. That's it — go code. 🎉

Want the reviewer to follow your team's rules? See [Shape the reviewer](#shape-the-reviewer).

## 🧠 Pick your reviewer

Edit `~/.horus-review/config.json`:

```jsonc
{
  "language": "en",                     // "en" or "tr" — language of the review text
  "reviewer": {
    "backend": "agy",                   // agy | claude | codex | command
    "model": "",                        // empty = the CLI's default
    "effort": "medium",
    "timeoutSec": 180
  },
  "maxRounds": 2,                       // how many times the agent may be asked to fix (0 = never block, log only)
  "blockOn": ["critical", "important"], // severities that send the agent back
  "engram": { "enabled": true, "writeMode": "unresolved-only" }
}
```

| Backend | Runs as | Kept read-only by |
|---|---|---|
| `agy` | `agy -p … --mode plan --output-format json` | plan mode |
| `claude` | `claude -p --permission-mode plan --allowedTools Read,Grep,Glob --json-schema …` | plan mode + read-only tools |
| `codex` | `codex exec -s read-only --output-schema … -` | read-only sandbox |
| `command` | anything you describe (below) | **your responsibility** |

<details>
<summary><b>Bring your own CLI (<code>command</code> backend)</b></summary>

```jsonc
"reviewer": {
  "backend": "command",
  "model": "my-model",
  "command": {
    "template": ["my-reviewer", "--model", "{model}", "--schema", "{schema}"],
    "promptVia": "stdin"   // "stdin" | "file" (use {promptFile}) | "arg"
  }
}
```

Placeholders: `{model}`, `{schema}`, `{cwd}`, `{promptFile}`. The CLI must print the JSON result. On Windows, `"arg"` is refused for `.cmd`/`.bat` launchers (cmd.exe truncates long or multi-line arguments).
</details>

<details>
<summary><b>Team settings per repository (<code>.horus-review.json</code>)</b></summary>

Commit a `.horus-review.json` so everyone uses the same reviewer:

```json
{ "reviewer": { "backend": "claude", "model": "claude-sonnet-5-5" }, "language": "en" }
```

For safety it can only set `reviewer.backend` (built-in backends), `reviewer.model`, `reviewer.effort`, `language`, `blockOn` and `promptFile` (a file inside the repo). Commands, binary paths and Engram settings come **only** from your own config — a cloned repository can never run commands on your machine.
</details>

One-off switch without editing anything: `HORUS_BACKEND=claude HORUS_MODEL=claude-sonnet-5-5`. Kill switch: `HORUS_DISABLE=1`.

<a id="shape-the-reviewer"></a>

## 🎛️ Shape the reviewer

Out of the box the reviewer hunts for bugs, intent mismatches, security holes and broken project decisions — and ignores style. Teach it **your** rules in plain language.

```
  built-in instructions          what to look for, severities, read-only
+ ~/.horus-review/rules.md       your rules, for every project
+ <project>/.horus-review.rules.md   this project's rules (commit it for the team)
+ JSON contract · language · your request · Engram memory · the changes
```

**1. Add your own rules** — kept on top of the built-in instructions:

```bash
horus-review rules init              # ~/.horus-review/rules.md  → all your projects
horus-review rules init --project    # ./.horus-review.rules.md  → this project only
```

Then write rules, one per line:

```markdown
# Review rules
- Database queries must always use parameters, never string concatenation.
- Never log personal data (phone numbers, national IDs, e-mail addresses).
- Treat a missing test for new behaviour as "important".
- Ignore files under generated/.
```

Comments (`<!-- … -->`) are ignored, so the template's examples cost nothing until you uncomment them.

**2. Or take full control** — replace the built-in instructions entirely:

```bash
horus-review rules init --full       # exports them to ~/.horus-review/reviewer.md and sets "promptFile"
```

Edit that file however you like. The JSON answer format, the language, your request and the changes are still added automatically, so every reviewer keeps speaking the same contract.

**3. See exactly what the reviewer gets:**

```bash
horus-review rules show              # effective instructions + every active rules file
horus-review test                    # check the reviewer still rejects bugs and approves clean code
```

**4. Tune how strict it is:**

| Setting | Effect |
|---|---|
| `blockOn` | which severities send the agent back — e.g. `["critical"]` for a gentle reviewer |
| `maxRounds` | how many fix rounds before it gives up (and records the open findings in Engram) |
| `reviewer.model`, `reviewer.effort` | a stronger model or more thinking for tougher reviews |
| `language` | `en` or `tr` for the review text |

## 🧭 Commands

| Command | What it does |
|---|---|
| `horus-review install` | setup wizard |
| `horus-review on` / `off` | enable / disable automatic review in this project |
| `horus-review status` | reviewer, Engram and project status |
| `horus-review test` | live check of the reviewer |
| `horus-review doctor` | health check of the whole installation |
| `horus-review run --git` | review uncommitted changes now |
| `horus-review run --files a.js,b.js` | review specific files now |
| `horus-review rules [show]` | the instructions the reviewer gets, plus your active rules files |
| `horus-review rules init [--project \| --full]` | create your own rules file |
| `horus-review logs` | latest reviews of this project |
| `horus-review reset` | forget the reviewer session and round counter |
| `horus-review uninstall [--purge]` | remove the hooks (`--purge` also deletes `~/.horus-review`) |

### In CI or with other editors

Cursor, Copilot or a CI job can call it directly:

```bash
horus-review run --git --json          # vs HEAD; use --base origin/main for a PR
```

| Exit code | Meaning |
|---|---|
| `0` | APPROVE |
| `1` | CHANGES_REQUESTED |
| `2` | reviewer answer could not be read |
| `3` | error (CLI missing, timeout) |

## 🧩 Supported coding agents

| Agent | Status | Hooks written to |
|---|---|---|
| **Claude Code** | ✅ stable | `~/.claude/settings.json` |
| **Codex** | 🧪 experimental | `~/.codex/hooks.json` — trust the hooks once in Codex with `/hooks` |
| Anything else | via `horus-review run --git` | — |

## 🐘 Why Engram?

[Engram](https://github.com/Gentleman-Programming/engram) is a persistent, local project memory for AI agents. horus-review uses it for two things:

- **Context** — the reviewer reads earlier decisions (architecture, rules, known pitfalls), so it can say *"this project decided X, and this change breaks it"*.
- **Follow-up** — findings still open after the last fix round are saved, so the next session — of the agent and of the reviewer — remembers them.

Your data stays on your machine (`~/.engram`). Without Engram everything still works; these two features are simply off.

## 🛡️ Safety by design

- **Opt-in per project** — nothing runs until you type `horus-review on`.
- **Read-only reviewer** — every built-in backend runs in its read-only mode; `horus-review test` verifies it.
- **Never blocks your work** — a missing CLI, a timeout or a garbled answer lets the agent continue; you get a one-line `horus-review:` warning and a log entry.
- **No review loops** — the reviewer runs with hooks disabled and is never reviewed itself.
- **Careful with your settings** — hook files are backed up, foreign entries are never touched, an invalid file is never rewritten.
- **Everything is logged** — `~/.horus-review/logs/<project>.md`.

## 🔧 Troubleshooting

| Symptom | Try |
|---|---|
| Nothing happens after a turn | `horus-review status` — is the project `on`? Did the agent actually edit files? |
| `reviewer CLI "agy" not found` | install it, or set `reviewer.binPath` in the config |
| Reviewer fails with a login error | log in with the reviewer's own CLI, then `horus-review test` |
| Hooks look broken after a Node upgrade | `horus-review doctor`, then `horus-review install` again |
| Codex never triggers a review | open Codex and trust the hooks with `/hooks` |
| The 𓂀 shows as a box | your terminal font lacks Egyptian hieroglyphs; Windows Terminal and most macOS terminals fall back to a font that has them |

## 🗑️ Uninstall

```bash
horus-review uninstall      # removes the hooks (backups are kept), the subagent and the claude-hud mark
npm uninstall -g horus-review
```

## 📄 License

[MIT](LICENSE) © mfb14
