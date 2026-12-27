# Kyro AI

[![npm](https://img.shields.io/npm/v/kyro-ai)](https://www.npmjs.com/package/kyro-ai) [![CI](https://github.com/SynapSync/kyro-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/SynapSync/kyro-ai/actions/workflows/ci.yml) [![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-green.svg)](LICENSE)

**A workflow for AI coding agents where the agent proposes and a CLI decides what gets written.**

An agent that plans in a chat window forgets the plan when the session ends, marks its own work as done, and leaves nothing a second person can check. Kyro moves the plan, the evidence and the review out of the conversation and into the repository, behind a command-line tool that validates every change to that state.

- **State lives in the project.** Plans, tasks, evidence, reviews and debt are JSON and Markdown under `.agents/kyro/`, committed with the code.
- **The CLI owns the writes.** Agents call `kyro` verbs; the CLI checks the schema and the transition, takes a lock, and writes. Changes to closed history are detected.
- **Proof is labelled.** `kyro verify` runs the checks you approved and records them as `executed`. Anything you only tell Kyro is `reported`.
- **One review per sprint.** It answers every acceptance criterion and says whether the reviewer was `independent` or the `same_session`. A human can waive it. There is none for an abandoned sprint or for a sprint whose tasks were all disposed. A task marked high risk also gets its own review.
- **Closed work stays closed.** Closing a sprint writes a checkpoint with SHA-256 digests of the scope before and after, plus the git range of the code.
- **One install, several hosts.** Claude Code, Codex, OpenCode and Pi use the same skills and the same state.

## Quick start

Requires Node.js 18 or newer and Git. Run this from the root of the project where you want Kyro:

```bash
npm install -g kyro-ai
kyro install --init-workspace --yes
kyro doctor --artifacts
```

Then ask your agent for an outcome:

```text
/kyro-forge Add OAuth login with Google and GitHub
```

That is the Claude Code spelling; see [Supported hosts](#supported-hosts) for the others. The agent plans, stops at the approval gates, implements, verifies or records evidence, and has the sprint reviewed. You can stop at any point and continue in a fresh session with `/kyro-task-context`: the state is on disk, not in the chat.

## How it works

```text
you ──► agent command (/kyro-forge)
              │  reads a context pack built from project state
              ▼
        agent proposes: plan, evidence, review
              │  kyro plan · verify · record-evidence · record-qa · close-sprint
              ▼
        kyro CLI validates schema and transition, locks, writes
              │
              ▼
        .agents/kyro/   plans, tasks, evidence, reviews, debt, checkpoints
```

The agent never edits `sprint.json` directly. Each verb is revision-bound, so a stale or conflicting write is refused instead of merged, and an interrupted transaction is either finished by an exact retry or fails closed.

## The workflow

Forge picks a level by size (`standard` or `roadmap`; see the [CLI reference](docs/cli.md#process-by-size)) and you can override it. For small changes it recommends working without Kyro. It goes from a scope to a sprint and its tasks, then to one final review and a checkpoint. Only tasks marked high risk are reviewed one by one. Sprints planned before 8.0 keep their rules: every task is reviewed and QA is optional ([moving from 7.1](docs/migrating-to-8.md)). State lives in `.agents/kyro/scopes/<scope>/sprint.json`. It gives you sprint checkpoints, a roadmap, tracked debt and independent certification.

Before it, `/kyro-idea` can mature a rough idea into a plan. It does not choose or create a scope for you.

## Footprint

The CLI has no runtime dependencies. A workflow adds steps, so it adds agent turns and tokens; for a one-line fix with a clear test, skip it. Use Kyro when the work spans sessions or people, or when someone has to be able to check it later.

Do not expect better code from it. In a [pilot on one feature](https://github.com/SynapSync/kyro-ai/blob/main/bench/results/2026-12-24-ghostfile-pilot/README.md) (two runs per arm, one model), Kyro 7.1 cost 2.0 times as much as no workflow, took 1.6 times as long, and no difference in hidden tests appeared. In the [Kyro 8 measurement](https://github.com/SynapSync/kyro-ai/blob/main/bench/results/2026-12-27-kyro-8-measurement/README.md) (two runs per arm on two three-session tickets, `claude-sonnet-5-5`), Kyro 8 matched 7.1 on hidden tests while costing 11–37% less and using 18–39% fewer total tokens (with `same_session` final reviews and more full-suite runs), but remained costlier than no workflow. The `quick` mode was withdrawn after costing 2–3× no workflow on small tickets. No quality advantage over working without Kyro has been shown.

## Supported hosts

One `kyro install` publishes canonical skills under `~/.agents/skills/` and projects them to every detected host.

| Host | Invoke Forge as | How it gets the skills |
| --- | --- | --- |
| Claude Code | `/kyro-forge` | Native skills linked under `~/.claude/skills/` |
| Codex | `kyro-forge` | Reads the canonical skills directly |
| OpenCode | `/kyro/forge` | Native skills and slash commands |
| Pi | `/skill:kyro-forge` | Reads the canonical skills directly |

The other commands follow the same pattern. Manage hosts per machine:

```bash
kyro adapters list
kyro adapters disable claude              # persistent opt-out; keeps the canonical skills
kyro adapters enable codex --integrations # also write the Codex MCP and AGENTS.md blocks
kyro doctor --adapters
```

Config integrations are opt-in: without `--integrations`, a fresh install does not touch a host's own configuration. If you used the old Claude Kyro plugin, check the new skills and then disable the plugin yourself; Kyro never changes plugin settings. Details are in [Agent adapters](docs/agent-adapters.md).

## Commands

Agent commands guide the agent. The CLI makes the deterministic state changes.

| Agent command | Purpose |
| --- | --- |
| `/kyro-forge` | Plan, execute, review and close a Forge sprint, or complete a finished scope |
| `/kyro-idea` | Mature an idea before starting a scope |
| `/kyro-status` | Read progress, roadmap and debt |
| `/kyro-task-context` | Write a handoff prompt for a fresh session |
| `/kyro-qa` | Audit a scope and its implementation independently of the executor |
| `/kyro-scope-retire` | Retire an obsolete scope through a separate human-gated operation |

| CLI | Purpose |
| --- | --- |
| `kyro status` · `kyro context-pack` | Read-only view of a scope, and the context package an agent starts from |
| `kyro verify` | Run the approved checks and record executed evidence |
| `kyro plan` · `record-evidence` · `review` · `close-sprint` | The sprint write path |
| `kyro record-qa` | Record the final review or a waiver; a failing or stale one blocks close |
| `kyro debt` · `adr` · `rule` · `scenario` · `clarify` | Tracked debt, decisions, conventions and requirements |
| `kyro doctor [--artifacts] [--adapters] [--tokens]` | Diagnose the install, the artifacts and the prompt budgets |
| `kyro capabilities --json` | The verbs this installed runtime supports |
| `kyro update` · `sync` · `uninstall` | Maintain the install |

The state verbs accept `--json` for a machine-readable envelope, and mutating verbs accept `--dry-run` where a preview makes sense. Check `kyro capabilities --json` before relying on a verb: an older installed runtime does not gain new ones because a repository was built. See the [CLI reference](docs/cli.md) and the [commands reference](docs/commands-reference.md).

## Project state and teams

```text
.agents/kyro/
├── project.json        # shared project policy; commit
├── local.json          # your active scope and local settings; ignored
└── scopes/<scope>/     # Forge sprint state and close archives; commit
```

Kyro writes its own `.agents/kyro/.gitignore`, which excludes local state, locks and pending-transaction scratch. Each team member runs `kyro install` in their own clone and picks their own active scope with `kyro scope set-active <scope> --yes`. Host choices are per machine, in `~/.agents/kyro/adapters.json`. See the [teams guide](docs/teams.md).

The runtime lives at `~/.agents/kyro/current/` and is not a project file. `kyro uninstall` removes workspace assets and keeps the machine install; `kyro uninstall --machine` removes Kyro's skills, projections, integration blocks and registry.

Checkpoints that record a sprint's git range (`close.git`, written since 6.5.0) cannot be verified by older runtimes, so teams that share scopes should set `team.minPackageVersion`; see [Sprint git range](docs/sprint-close-checkpoints.md#sprint-git-range). Runtimes older than 8.0.0 read a process 2 sprint as 7.x, so set the floor to `8.0.0` before planning one; see [moving from 7.1](docs/migrating-to-8.md#shared-scopes-with-teammates-on-7x).

## What Kyro guarantees, and what it does not

- **It guarantees the record.** `sprint.json` has a validated schema and transitions, and only CLI verbs write it. A checkpoint commits to its content with SHA-256, so a later edit to a closed sprint is detectable.
- **It does not prove the work is correct.** A `reported` result is the maker's claim. An `executed` one means Kyro ran that command on that code and it exited 0; it proves only what the check tests, and running it runs code the agent wrote. A review is the reviewer's attestation. `independent` and `same_session` are declarations; Kyro does not check who reviewed.
- **Trust and waivers rest on your machine.** Check approval is stored under your home, outside the repository, but covers the command lines and not the scripts they call. A process that can write your home can write it. A waiver records a typed name and `--yes`, not proof that a human decided.
- **Receipts are tamper-evident, not tamper-proof.** Anything with a shell can edit the project files. A receipt is reused only if this machine also recorded it. Closing a sprint or completing a scope is its own approval-gated action.
- **It recovers without guessing.** An interrupted transaction, such as a sprint close, is either finished by an exact retry or fails closed on conflicting or corrupted state.
- **Its tamper evidence has a boundary.** Someone who can rewrite both a checkpoint and its entry in the live ledger can replace both. If you need adversarial authenticity, protect history with signed commits as well; see [Sprint checkpoints](docs/sprint-close-checkpoints.md).

## Upgrading

`kyro update` installs the latest release and refreshes the runtime and the workspace. Upgrading never rewrites an existing scope, `kyro doctor` diagnoses rather than repairs, and closed-scope checkpoints remain immutable. The [changelog](CHANGELOG.md) lists what changed in each version.

Kyro Work, the separate brief-and-task workflow, has been removed. Install, sync and update delete the retired `kyro-work` skills and command that Kyro owns and leave foreign files in place; see [Retired projections](docs/agent-adapters.md#retired-projections). Existing `.agents/kyro/work/` directories in your project are ignored, not deleted.

### Legacy debt remediation

Kyro **4.43.5 is origin-only**: `debt.origin.set` changes `origin` but cannot repair an entire legacy debt record. Kyro **4.44.0 and later**, including the current release **7.1.0**, supports `debt.canonicalize` (remediation protocol v3) for a record with missing canonical fields or legacy-only keys. Protocol v5 also records post-close debt transitions, so an owner can reconcile debt and complete a scope without changing historical checkpoints. Nothing is migrated for you.

The explicit path is doctor → prepare → supply values → preview → apply with confirmation → doctor → recertify. Kyro does not guess `priority` or `targetSprint`; a suggestion is never an authorization. [Kyro Lens](https://github.com/synapsync/kyro-lens) verifies the resulting commitments read-only and does not repair them. See the [CLI remediation guide](docs/cli.md) and the [release checklist](docs/release-checklist.md).

## Documentation

| Guide | What it covers |
| --- | --- |
| [Getting started](docs/getting-started.md) | First install and first Forge scope |
| [Moving from 7.1](docs/migrating-to-8.md) | What 8.0 changes, checks and trust, shared scopes, going back |
| [CLI](docs/cli.md) | Verbs, invocation, upgrades and remediation |
| [Agent adapters](docs/agent-adapters.md) | Claude Code, Codex, OpenCode, Pi and other hosts |
| [Teams](docs/teams.md) | Shared and personal state, clone bootstrap |
| [Architecture](docs/architecture.md) | Components, storage and data flow |
| [Maker/checker](docs/maker-checker.md) | Who records evidence and who reviews it |
| [Validation tiers](docs/validation-tiers.md) | Focused checks per task, the full suite at integration |
| [Sprint checkpoints](docs/sprint-close-checkpoints.md) | Lossless closure, the git range and recovery |
| [Cost model](docs/cost-model.md) | Prompt budgets per route and how they are kept |
| [MCP](docs/mcp.md) · [Trace](docs/trace.md) · [Evals](docs/evals.md) | Structured tools and diagnostics |

## Develop Kyro

```bash
git clone https://github.com/SynapSync/kyro-ai.git
cd kyro-ai
npm ci
npm run build
npm run check
```

`npm run check` runs every validation step in parallel and prints only the output of the steps that failed. Narrow it while you work:

```bash
node scripts/run-checks.mjs --list
node scripts/run-checks.mjs --only flag --bail
npm run check:serial
```

Use `node dist/cli.js` to try a checkout without touching your installed runtime. Versions in `package.json`, `package-lock.json` and `WORKFLOW.yaml` must agree; the [release checklist](docs/release-checklist.md) has the rest.

Licensed under [Apache-2.0](LICENSE). [Report an issue](https://github.com/SynapSync/kyro-ai/issues).
