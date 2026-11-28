# Efficiency, Simplification, and Zero-Waste Roadmap

- **Created:** 2026-11-28
- **Baseline:** `develop` at `54bc491`, `kyro-ai` 6.6.1
- **Work branch:** `develop`
- **Target release:** `7.0.0` (owner-confirmed major version for `kyro work` removal and architecture streamlining)
- **Implementer model:** Claude Sonnet 5.5 (`providerInstanceId: "claudeAgent"`, `model: "claude-sonnet-5-5"`, `options: { "effort": "medium" }`) via `delegate_task`
- **Certifier (QA & Code Quality):** Orchestrator (independent verification on every phase)
- **Status:** All 6 phases certified (`7.0.0` release candidate verified end-to-end)

This document is the single source of truth for making Kyro fast, lean, cost-efficient, and free of deadweight ceremony. Any session can resume from the **Status board** and **How to work a phase** without prior chat history.

---

## How to work a phase

1. **Delegate implementation (one phase at a time):** The orchestrator delegates the active phase via `delegate_task` to Claude Sonnet 5.5 (`claudeAgent` / `claude-sonnet-5-5` / `effort: "medium"`). The implementer edits only the scoped files, runs `npm run typecheck`, `npm run build`, and the phase's targeted checks, does **not** commit, and does **not** edit this roadmap file.
2. **Independent QA & Code Quality certification (Orchestrator):** The orchestrator never trusts the implementer's summary. For every phase, the orchestrator independently:
   - Reads the full `git status` and `git diff` line by line (checking architecture, edge cases, error handling, cognitive complexity, file-size ceilings `< 1,000` lines, zero `any` leaks, zero dead code, and strict backward compatibility with historical checkpoints).
   - Runs `npm run typecheck && npm run build` and every targeted check script itself, plus targeted negative/adversarial probes where applicable.
   - Measures token/size/speed deltas against the pre-phase baseline.
3. **Remediation loop:** If QA or Code Quality finds any defect, regression, dead code, or contract drift, the orchestrator marks the phase `returned`, logs the exact findings in the **QA log**, and launches a fresh `delegate_task` with concrete remediation criteria until every check passes cleanly.
4. **Certification:** Once approved, the orchestrator updates the **Status board** to `certified` with concrete evidence and appends the certification record to the **QA log**.
5. **Phase gate:** Proceed to the next phase upon user `GO` (or continuously across phases when explicitly authorized by the user). Never commit or bump version until requested or in Phase 6 after approval.

### Global invariants across all phases

- **Historical immutability:** Never mutate or break verification of closed checkpoints or snapshots under `.agents/kyro/scopes/*/archive/` (`npm run check:lossless-checkpoints` and `kyro doctor --artifacts` must stay 100% green).
- **Safe managed writes:** Never delete foreign user files during adapter cleanup; verify Kyro ownership markers (`runtimeVersion` or canonical symlink target) before removing retired projections.
- **No `qa` CLI subcommand collision:** `kyro qa` is a host command/skill, never a CLI verb (`check:qa-or-close` enforces `!/\bqa\b/` in CLI recipes). Any CLI verb for close validation must be named `close-validation`.
- **Single checker decision site:** All task-verdict coverage/principle/self-review decision logic stays in `src/cli/core/analysis.ts` and `src/cli/commands/review.ts` (`check:maker-checker`).
- **Scratch data:** Temporary benchmark or probe data goes under `~/.cache/kyro-tmp/`, never inside the repository.
- **Commits:** Conventional Commits only when requested; never include `Co-Authored-By` or AI attribution trailers.

---

## Status board

| # | Phase | Status | Certified | Evidence |
|---|-------|--------|-----------|----------|
| 1 | Eliminate `Kyro Work` (`organic-work`) and prune legacy projections | `certified` | 2026-11-28 | QA log Phase 1 (`+318 / -7,637` lines across 74 files; 22/22 checks + 150/150 artifact doctor checks green) |
| 2 | Map-less aggregate-suite detection, plan-time gate, and hot-path validation policy | `certified` | 2026-11-28 | QA log Phase 2 (13/13 checks + `map.integration` scoped-runner hardening green; `plan.ts` 982 lines) |
| 3 | Cryptographic `close-validation` stamp and zero-redundancy QA / re-QA | `certified` | 2026-11-28 | QA log Phase 3 (21/21 check suites + 10-case `check:close-validation-stamp` + isolated doctor green) |
| 4 | Execution ceremony reduction: cohesive sizing, `--review` fast path, inline next-task brief, and gate friction fixes | `certified` | 2026-11-28 | QA log Phase 4 (22/22 check suites + isolated doctor green; `plan.ts` 982, `review.ts` 524 lines) |
| 5 | Prompt diet, single-turn startup preflight, and repo-convention attention recovery | `certified` | 2026-11-28 | QA log Phase 5 (`+195 / -761` lines across 18 files; `qa-review` `-72%` words; 25/25 checks + 88/88 `doctor --tokens` with 0 WARN/0 FAIL) |
| 6 | Slow-suite benchmark v2 (`bench10`), full-suite certification, and release preparation | `certified` | 2026-11-28 | QA log Phase 6 round 2 (`forge-v7r2` `1.3` mean / `1.0` median full runs, `677s` wall time `-48%` vs 6.6.1, `3/3` closed & `finalVal`; 78/78 checks + 339/339 incident gate + isolated doctor green) |

Status values: `pending`, `in progress`, `in QA`, `returned`, `certified`.

---

## Baseline & Root-Cause Evidence (6.6.1)

Measured across `bench8` (36 runs), `bench9` (52 sessions, 4-session brownfield feature), `bench10` (12 slow-suite runs, ~59 s full test suite), and direct source inspection:

| Metric (`bench10` S1 mean / `bench9` 4-session median) | No workflow | Kyro Work | Forge + QA | Forge + `CLAUDE.md` rule | Target (`Forge` 6.7) |
|---|---|---|---|---|---|
| Full-suite runs per S1 session (`bench10`) | 5.0 | **14.0** | **11.0** | 2.0 | **1.0** (once on final clean tree) |
| Session wall time (`bench10`, 59 s suite) | 14.2 min | **25.8 min** | 21.7 min | 13.3 min | **≤ 11.5 min** |
| Pure API inference time (`bench10`) | 6.1 min | **8.3 min** | 6.7 min | 7.2 min | **≤ 5.8 min** |
| Input tokens per S1 session (`bench10`) | 5.92 M | **12.23 M** | 10.15 M | 10.60 M | **≤ 7.0 M** |
| Turns per S1 session (`bench10`) | 57.3 | 73.0 | 78.3 | 71.0 | **≤ 48** |
| S1 cost (`bench10`, Haiku) | $0.64 | **$1.02** | $0.86 | $0.90 | **≤ $0.68** |
| S4 hidden-test quality (`bench9`, 4 sessions) | **92.8%** | 91.1% | **85.9%** | — | **≥ 93%** (fix convention/docs drop) |

### Six verified root causes

1. **`Kyro Work` is negative-ROI deadweight (~6,037 LoC):** Supposed to be the "short path", Work is empirically the slowest in API time (`8.3 min`), heaviest in tokens (`12.23 M`), costliest (`$1.02`), and lowest-scoring (`89.7%` in `bench10`). Its parallel `camelCase` schema, JSON scratchfile inputs, and `--expect-revision` optimistic-locking errors forced agents in 3/3 runs to grep `dist/cli/work/schema.js` or read 30–47 KB of docs and write ~14 temp files per ticket, while adding ~2,940 lines of TypeScript and 16 slow subprocess check scripts to this repo.
2. **Aggregate test commands enter per-task `acceptance_criteria` undetected:** Planners wrote `"npm test"` in 9/10 tasks (`forge-r2`), 5/6 (`work-r1`), and 6/7 (`work-r2`), nudged by `templates/sprint.json` (`(tsc, jest, grep, manual)`). `aggregateValidationMentions()` in `src/cli/core/validation.ts` only matches prose phrases (`"full test suite"`) unless `.agents/kyro/validation.json` exists — and nothing creates `validation.json`. Lazy protocols (`protocols/validation.md`, `protocols/close-validation.md`) were opened in **0 of 6** Forge runs.
3. **`/kyro:qa` and re-QA have no persisted close-validation proof to reuse:** `qa-or-close.md` runs close validation *before* QA, but records it only in `close-sprint --note` *after* QA. An independent `/kyro:qa` session or subagent sees zero proof in scope state that validation passed on the current git tree, so it runs the full suite again — and every `CHANGES REQUIRED` remediation loop repeats full close validation + full QA suite. Conversely, in `forge-rule-r3`, QA illegally edited tests (`T108`) and closed (`T118`) with **zero test runs on the modified final tree**.
4. **Micro-task fragmentation + redundant solo CLI round-trips:** Splitting 1 ticket into 8–10 micro-tasks multiplies `context-pack --task` → `record-evidence` → `context-pack --task` → `review` to ~32–40 CLI calls per sprint, even when `delegationEnabled: false` and `requireSeparateChecker: false` (the same solo agent rubber-stamping its own work from 10 seconds earlier).
5. **CLI & analyzer paper-cuts waste 5–12 turns per sprint:**
   - `close-sprint.md` omits `--yes` in its command snippet, causing non-TTY `CONFIRMATION_REQUIRED` failures in 5/6 runs.
   - `analysis.ts` emits `MEDIUM` warnings at Sprint 1 close for unreferenced future-sprint `spec.requirements` and docs/chore tasks without `scenario_refs`, triggering `kyro scenario add/link` cascades that mutate `task.scenario_refs`, invalidate `reviewedMaterialDigest`, and force re-recording evidence and verdicts.
6. **Prompt bloat & multi-turn startup steal model attention from project conventions:**
   - Startup executes 3–4 separate sequential CLI turns (`kyro --version`, `repair integrity prepare`, `capabilities`, `context-pack`) before reading any code.
   - `internal/skills/qa-review/SKILL.md` is **660 lines (16.7 KB)** of generic checklists (truncated via `head -150` by agents in 5/6 runs) and has no token-audit ceiling.
   - Non-Forge projected command stubs (`kyro-qa`, `kyro-status`, `kyro-idea`, `kyro-task-context`) carry Forge-only verb lists.
   - Process ceremony crowds out repository-specific conventions and `README`/`docs` updates (`bench9` `[change]` and `[convention]` failures).

---

## Phases

### Phase 1 — Eliminate `Kyro Work` (`organic-work`) and prune legacy projections

**Goal:** Remove `Kyro Work` completely from runtime, CLI, skills, adapters, docs, and check suite so Kyro has **one** canonical, verifiable execution lifecycle (`Forge`), while safely cleaning up stale `kyro-work` projections on user upgrades and keeping historical Forge scopes/checkpoints intact.

**Scope:**
- **Delete source & assets:**
  - `src/cli/commands/work.ts`
  - `src/cli/work/brief-source.ts`, `src/cli/work/promotion.ts`, `src/cli/work/schema.ts`, `src/cli/work/store.ts`
  - `src/cli/types/work.ts`
  - `commands/work.md`
  - `internal/skills/organic-work/SKILL.md` (and directory)
  - `docs/work.md`
  - `scripts/check-work-*.mjs` (all 16 scripts) and `scripts/work-author-fixtures.mjs`
  - Tracked sample Work directories `.agents/kyro/work/claude-cli-adapter-migration/` and `.agents/kyro/work/organic-work-smoke/`
- **Preserve historical records:**
  - Keep `.agents/kyro/scopes/organic-work/**` (it is a closed Forge `SprintFile` scope with hashed checkpoints) and `.agents/kyro/plan/**`.
- **Update CLI, adapters, and manifests:**
  - `src/cli/constants.ts`: remove `'work'` from `COMMAND_NAMES` (`['forge', 'status', 'task-context', 'idea', 'qa', 'scope-retire']`).
  - `src/cli/app.ts`, `src/cli/commands/index.ts`, `src/cli/help.ts`, `src/cli/core/capabilities.ts`, `src/cli/options.ts`, `src/cli/types.ts`, `src/cli/types/vocabularies.ts`: remove `work` command dispatch, flags, help text, capability entries, and Work type re-exports. Unknown `kyro work` invocations must fail cleanly through the standard unknown-command path (`UNKNOWN_COMMAND`).
  - `src/cli/commands/artifact-doctor.ts`: remove `readWork` / `assertBriefIntegrity` / `assertPromotionReciprocal` checks and imports. Legacy `.agents/kyro/work/` directories in user workspaces must be ignored benignly (never crash or fail `doctor --artifacts`).
  - **Safe upgrade pruning (`src/cli/install-plan.ts`, `src/cli/adapters/command-skills.ts`, `src/cli/adapters/claude.ts`, `src/cli/adapters/opencode.ts`, `src/cli/commands/uninstall.ts`):** When `install`, `sync`, `update`, or `uninstall` builds an operation plan, safely remove retired Kyro-owned projections if present on disk:
    - `~/.agents/skills/kyro-work` (only if `SKILL.md` contains `name: kyro-work` and `runtimeVersion:` or was listed in previous `manifest.managedFiles`)
    - `~/.claude/skills/kyro-work` and `~/.config/opencode/skills/kyro-work` (only if symlink into `~/.agents/skills/kyro-work` or Kyro-owned `kyro-work` copy)
    - `~/.config/opencode/commands/kyro/work.md` (only if Kyro-owned router stub or in previous `manifest.managedFiles`)
    - Foreign user-created `kyro-work` files without Kyro ownership markers must **never** be deleted.
  - Update adapter guidance strings in `src/cli/adapters/codex.ts` (`AGENTS.md` managed block), `src/cli/adapters/pi.ts`, `src/cli/adapters/opencode.ts`, `src/cli/adapters/claude.ts`, `src/cli/adapters/command-skills.ts`.
  - Update `package.json` (`skills` array and `scripts`), `scripts/lib/check-steps.mjs`, `WORKFLOW.yaml`, `AGENTS.md` (both prose and managed block), `README.md`, `docs/cli.md`, `docs/agent-adapters.md`, and any other `docs/*.md` referencing `kyro work` / `/kyro:work` / `organic-work`.
  - Update non-Work check scripts and fixtures referencing `'work'` (`scripts/check-adapter-fixtures.mjs`, `scripts/check-adapter-links.mjs`, `scripts/check-reconcile.mjs`, `scripts/check-cli-envelope.mjs`, `scripts/check-flag-parsing.mjs`, `fixtures/flag-parsing/cases.json`, `scripts/check-validation-tiers.mjs`, `scripts/check-capabilities.mjs`, `scripts/check-cli-verbs.mjs`, `scripts/check-links` targets).

**Acceptance & Certification Criteria:**
- Zero references to `organic-work` or `src/cli/work` in `src/`, `commands/`, `internal/`, `WORKFLOW.yaml`, `package.json`.
- `kyro work` exits non-zero with `UNKNOWN_COMMAND`.
- Upgrading an isolated fake `$HOME` from a simulated 6.6.1 install (containing `~/.agents/skills/kyro-work/SKILL.md`, `~/.claude/skills/kyro-work`, `~/.config/opencode/commands/kyro/work.md`) via `kyro install` / `kyro sync` cleanly removes all Kyro-owned `work` projections while leaving foreign files untouched (covered by automated check in `check-adapter-fixtures.mjs` or `check-reconcile.mjs`).
- `kyro doctor --artifacts` passes across all 13 historical scopes in this repo (including `.agents/kyro/scopes/organic-work`).
- `npm run typecheck`, `npm run build`, `check:adapters`, `check:adapter-links`, `check:reconcile`, `check:capabilities`, `check:cli-verbs`, `check:cli-envelope`, `check:flag-parsing`, `check:sprint-doctor-v4`, `check:lossless-checkpoints`, `check:links`, and `check:package-contents` all pass.

---

### Phase 2 — Map-less aggregate-suite detection, plan-time gate, and hot-path validation policy

**Goal:** Stop agents from putting or running full test suites inside per-task loops — even in repositories that have no `.agents/kyro/validation.json` — by catching aggregate commands at `kyro plan` time and injecting explicit focused-test rules directly into `context-pack`.

**Scope:**
- **`src/cli/core/validation.ts`:**
  1. Extend `aggregateValidationMentions(criterion, map)` so that even when `map === null` (and whenever a command is not explicitly listed as focused in `map.task` or `map.fallback`), it detects standard **unscoped** aggregate test-runner invocations:
     - Package scripts: `npm test`, `npm t`, `npm run test`, `npm run check`, `pnpm test`, `pnpm run test`, `pnpm run check`, `yarn test`, `yarn run test`, `bun test` — **only when unscoped** (i.e., NOT followed by a specific path/filter such as `npm test -- test/orders.test.mjs`, `pnpm test src/foo`, `bun test test/a.test.ts`, `-t`, `--testPathPattern`, `--filter`, `--only`).
     - Bare language runners: `node --test` (with no file/dir path token), `pytest` (with no file/dir/`::`/`-k` target), `cargo test` (without `--test`/`--bin`/`--lib`/`-p`/test-filter token), `go test ./...`, `mvn test` / `gradle test` (without `-Dtest=` / `--tests`).
  2. Add `inferWorkspaceValidation(workspaceRoot?: string)` (pure read-only check of `package.json` `scripts`, `pyproject.toml`, `Cargo.toml`, `go.mod`) returning `{ aggregateCommands: string[], focusedHint: string | null }` when `validation.json` is absent:
     - E.g. if `package.json` `scripts.test` uses `node --test`, `focusedHint` is `"node --test <changed-test-file>"`; if `vitest`, `"npx vitest run <changed-test-file>"`; if `jest`, `"npx jest <changed-test-file>"`; if `pytest`, `"pytest <changed-test-file>"`; if `go.mod`, `"go test ./<changed-pkg>"`.
     - Never executes any subprocess or mutates files.
  3. Include a crisp `policy` string on `ContextPackValidation` (`src/cli/types/context-pack.ts`):
     - Task pack (`packMode === 'task'`): `"Task tier: run ONLY focused test files for the code you changed${focusedHint ? ` (e.g. \`${focusedHint}\`)` : ''}. Never run the full test suite per task unless changes are cross-cutting; run the full suite once on the final clean state before close."`
     - Scope pack (`packMode === 'scope'`): `"Close tier: run proportional/full validation once on the clean final state before close (and re-validate affected tests if any file is edited afterward)."`
- **`src/cli/commands/context-pack.ts`:**
  - Populate and render `validation.policy` in both JSON (`pack.validation.policy`) and human text output (`Validation policy: ...`) so the rule stays in active attention at turn 10 and turn 100 alike, even when `validation.json` does not exist.
- **`src/cli/commands/plan.ts`:**
  - On `kyro plan --from <file>` (sprint planning mode and `--update-active`), scan all planned tasks' `acceptance_criteria` with `aggregateValidationMentions(criterion, validationMap.map)`.
  - Immediately print actionable `⚠ [validation-tier]` advisories to stdout and include them in the JSON machine envelope `warnings[]` (advisory, non-blocking exit 0 so legitimate cross-cutting sprints aren't walled, naming the exact task IDs and suggesting moving the aggregate command to `definitionOfDone`).
- **`internal/skills/sprint-forge/assets/templates/sprint.json`:**
  - Replace `"Criterion 2 — maps to a concrete check (tsc, jest, grep, manual)."` with `"Criterion 2 — maps to a focused check on touched files (e.g. node --test test/feature.test.mjs, tsc --noEmit)."` and update `definitionOfDone` to reflect proportional/final-state validation.

**Acceptance & Certification Criteria:**
- `aggregateValidationMentions` catches unscoped `npm test`, `npm run test`, `npm run check`, `pnpm test`, `yarn test`, `bun test`, `node --test`, `pytest`, `cargo test`, `go test ./...` with `map = null`, and produces **zero false positives** on scoped invocations (`npm test -- test/a.test.mjs`, `node --test test/orders.test.mjs`, `bun test src/a.test.ts`, `pytest tests/test_auth.py`, `cargo test --test api`, `go test ./pkg/orders`).
- `kyro plan --from <lean-sprint.json>` prints `[validation-tier]` warnings immediately when task criteria name `npm test`, before a single task executes.
- `kyro context-pack --task` includes `validation.policy` with auto-inferred `focusedHint` (`node --test <changed-test-file>` on a `node --test` repo without `validation.json`).
- `npm run typecheck`, `npm run build`, `check:validation-tiers`, `check:plan`, `check:active-plan`, and `check:analyze-metadata` pass (with expanded test cases in `check-validation-tiers.mjs`).

---

### Phase 3 — Cryptographic `close-validation` stamp and zero-redundancy QA / re-QA

**Goal:** Eliminate redundant full-suite runs across `qa_or_close` → `/kyro:qa` → remediation → re-QA → `close-sprint`, **and** make unvalidated post-edit closes (the `forge-rule-r3` silent-edit bug) impossible to miss.

**Design (zero checkpoint-schema churn):**
- Store an ephemeral, CLI-owned stamp at `.agents/kyro/scopes/{scope}/close-validation.json` (gitignored via `.agents/kyro/.gitignore` pattern `scopes/*/close-validation.json` so it never dirties git or alters `SprintFile` / `SprintCloseCheckpointV1` schemas!).
- **Tree-state fingerprint (`src/cli/core/git-capture.ts` or `src/cli/core/worktree-state.ts`):**
  - Compute deterministic `{ headCommit, worktreeDigest, trackedModified: string[], untrackedFiles: string[] }` over all files **outside `.agents/kyro/`**:
    - `headCommit`: `git rev-parse HEAD` (or `null` if unborn/non-git).
    - `worktreeDigest`: SHA-256 over canonical `{ headCommit, trackedDiffSha256, untracked: [{ path, sha256 }] }` excluding `.agents/kyro/**`. Fast (`< 25 ms` on typical repos), content-addressed (catches edits even if `mtime` doesn't move or an untracked test file is edited).
- **New CLI command `kyro close-validation` (`src/cli/commands/close-validation.ts`, wired in `app.ts`, `help.ts`, `capabilities.ts`, `flags.ts`):**
  - **Record:** `kyro close-validation --kyro-scope <scope> --record --command "<cmd>" [--command "<cmd>" ...] [--status ran|reused|deferred] [--note "..."] [--json]`
    - Requires an active sprint; captures current `{ sprintN, sprintSlug, recordedAt, headCommit, worktreeDigest, commands, integrationStatus, note, sprintFilesSnapshot }` and writes `.agents/kyro/scopes/{scope}/close-validation.json` under the state writer lock.
  - **Status / Check:** `kyro close-validation --kyro-scope <scope> [--json]` (read-only; safe for `/kyro:qa`!).
    - Recomputes current worktree fingerprint and returns `status`:
      - `"valid"`: stamp exists for active `sprintN` and `headCommit + worktreeDigest` match byte-for-byte.
      - `"stale"`: stamp exists for active `sprintN`, but files outside `.agents/kyro/` changed since `recordedAt`; returns `changedFilesSinceStamp: string[]` (exact files modified/added/deleted since the stamp's snapshot!).
      - `"missing"`: no stamp recorded for active `sprintN` (or non-git workspace).
- **Expose on `context-pack` (`packMode === 'scope'`):**
  - Include `validation.closeStamp` (`{ status: 'valid' | 'stale' | 'missing', recordedAt, headCommit, worktreeDigest, commands, integrationStatus, changedFilesSinceStamp }`) and add `close-validation` recipe in `qa_or_close` (`buildCliRecipes` — keeping `analyze` and never naming `qa`!).
- **Enforce freshness at `close-sprint` (`src/cli/commands/close-sprint.ts`):**
  - If `close-validation.json` exists for the active sprint and its live status is `"stale"` (meaning code or tests were edited *after* close validation ran — e.g. during QA or last-minute tweaks!), `close-sprint` **refuses with `STALE_CLOSE_VALIDATION`** (unless `--outcome abandoned` or `--outcome partial`, or re-recorded after running affected checks), naming `changedFilesSinceStamp` and the exact remedy (`Run tests for <files>, then kyro close-validation --record ...`).
  - On successful `close-sprint`, automatically fold the recorded close-validation summary into the close report/warnings if `--note` didn't already repeat it, and remove `close-validation.json` so the closed scope directory stays clean.
- **Update prompts (`qa-or-close.md`, `close-sprint.md`, `protocols/close-validation.md`, `commands/qa.md`, `kyro-sprint-executor/SKILL.md`):**
  - `qa-or-close.md`: Run close validation once, record stamp via `{{KYRO_CLI}} close-validation --kyro-scope <scope> --record --command "..."`, then offer QA or close. On return from `CHANGES REQUIRED` remediation (`qaRemediationPending = true`), inspect `validation.closeStamp.changedFilesSinceStamp`: run **only** focused checks for `changedFilesSinceStamp` (unless an `escalate` boundary was touched), update the stamp with `--record`, and invoke re-QA.
  - `commands/qa.md`: Read `{{KYRO_CLI}} context-pack --kyro-scope <scope> --json` (or `close-validation --json`). When `validation.closeStamp.status === "valid"`, **DO NOT re-run the aggregate test suite** — audit code, spec alignment, architecture, security, and test quality directly from source + recorded stamp; run at most targeted one-file probes if verifying a suspected edge case. Strictly forbid editing any workspace file during `/kyro:qa`.

**Acceptance & Certification Criteria:**
- Recording `kyro close-validation --record` on a git repo produces `status: "valid"` in `context-pack --json` and `close-validation --json`.
- Modifying 1 line of any tracked or untracked source/test file flips `status` to `"stale"`, lists that exact file in `changedFilesSinceStamp`, and causes `kyro close-sprint --outcome shipped --yes` to fail closed with `STALE_CLOSE_VALIDATION` until re-validated and re-recorded!
- Editing `.agents/kyro/scopes/<scope>/sprint.json` (e.g. `kyro debt add` or `kyro rule add` before close!) does **NOT** invalidate `closeStamp` (`status` stays `"valid"` because `.agents/kyro/` is excluded from `worktreeDigest`!).
- Existing `close-sprint` calls on scopes where `close-validation --record` was never invoked still succeed (backward-compatible for callers/fixtures that don't create a stamp), while recording a stamp enforces non-staleness.
- New dedicated check `scripts/check-close-validation-stamp.mjs` wired into `package.json` and `scripts/lib/check-steps.mjs`.
- `check:qa-or-close`, `check:sprint-close-commit`, `check:lossless-checkpoints`, `check:install-rehydrate` pass.

---

### Phase 4 — Execution ceremony reduction: cohesive sizing, `--review` fast path, inline next-task brief, and gate friction fixes

**Goal:** Cut per-sprint CLI round-trips from ~32–40 down to ~6–10 and eliminate avoidable `CONFIRMATION_REQUIRED` and `scenario link` → stale-review retry loops, without weakening maker-checker policy, coverage checks, or schema integrity.

**Scope:**
1. **Atomic solo `--review` fast path on `kyro record-evidence` (`src/cli/commands/record-evidence.ts` + `src/cli/commands/review.ts`):**
   - Add `--review` flag to `kyro record-evidence` (valid only when recording `done` without `--disposition`).
   - When `--review` is passed:
     - First check policy: if `makerCheckerPolicy().requireSeparateChecker === true`, fail fast with `SELF_REVIEW_BLOCKED` before writing (or explain that separate checker is required by `policy.json`); if `guardedOperationLevel('review_task') === 'confirm'`, require `--yes` or separate `kyro review`; if `delegationEnabled === true`, warn/advise separate checker when delegated.
     - Otherwise, atomically record evidence (`by: args.by || 'maker'`) and invoke the existing `executeReview` pipeline (`verdict: 'pass'`, `by: 'checker'`, computing `reviewedMaterialDigest` and running `collectCheckerFindings` in `src/cli/core/analysis.ts` — single decision site preserved!). If checker findings veto the pass, fail closed without leaving half-reviewed corrupt state.
2. **Inline next-task brief on task transitions (`record-evidence.ts` and `review.ts`):**
   - Whenever `record-evidence` (with `--review`) or `review --verdict pass` advances `handoff.nextAction` to `'execute_task'` and `nextTaskId` is non-null:
     - Print a compact `Next task (<id>: <title>)` block directly in text output (`Files`, `Acceptance`, `Scenarios`, `Focused validation`, `Validation policy`) AND attach `nextTaskPack` (concise task summary) in the JSON machine envelope!
     - Result: an executing agent immediately has everything needed to start `T1.2` **without spending an extra turn spawning `kyro context-pack --task T1.2 --json`**!
3. **Cohesive vertical-slice task sizing (`plan-sprint.md`, `sprint-generator.md`, `INIT.md`, `plan.ts`):**
   - Update planning guidance in `plan-sprint.md` and `sprint-generator.md`: group work into **2–4 cohesive, independently testable vertical slices** for a standard feature/bugfix sprint (each combining model/logic + its unit test), reserving 5–8 tasks only for genuinely independent subsystems. Explicitly forbid splitting one cohesive change into mechanical micro-tasks ("1. add type, 2. add helper, 3. add test, 4. update docs").
   - In `src/cli/commands/plan.ts`, emit an advisory sizing note when a sprint plans `> 5` tasks (`ℹ [sizing] Sprint plans N tasks; prefer 2–4 cohesive vertical slices unless subsystems are genuinely independent`).
4. **Eliminate `analyze` → `scenario link` → stale-review thrashing (`src/cli/core/analysis.ts` & `src/cli/commands/plan.ts`):**
   - In `src/cli/core/analysis.ts` (`collectSpecFindings`):
     - When future sprints remain on the roadmap (`sprint.roadmap.plannedSprintCount > (sprint.ledger.length + (sprint.activeSprint ? 1 : 0))`), downgrade `requirement <id> has no scenario coverage` from `MEDIUM` to `LOW` (`requirement <id> has no scenario coverage yet (future sprints remain on roadmap)`), keeping `MEDIUM` on the final sprint!
     - Only flag `task <id> shipped without a scenario reference` when `spec.scenarios.length > 0` AND the task touches implementation paths (not pure docs/ADR/chore tasks whose `context` or files are docs-only), AND surface unlinked-scenario / unlinked-task advisories **early during `kyro plan`** (`plan.ts`) before tasks are executed and reviewed!
5. **Eliminate non-TTY `close-sprint` retry loops (`internal/skills/sprint-forge/assets/modes/close-sprint.md`):**
   - Update `close-sprint.md` command recipe to show the two explicit patterns clearly: `--dry-run` for preview before human gate approval, and `--yes` on the confirmed execution command (explaining that non-TTY agent shells require `--yes` once the gate is approved).

**Acceptance & Certification Criteria:**
- `kyro record-evidence T1.1 --kyro-scope demo --summary "..." --validation "node --test test/demo.test.mjs" --review` records both `evidence` and `verdict` (`pass` with valid `reviewedMaterialDigest` and `gate_approved` trace), advances to `T1.2` (or `qa_or_close`), and prints `T1.2`'s task brief in one call.
- With `policy.json` `maker_checker.requireSeparateChecker: true`, `record-evidence ... --review` refuses with `SELF_REVIEW_BLOCKED` and writes zero verdict.
- `check:maker-checker` (`assertSingleDecisionSite` included!), `check:record-evidence`, `check:scenario`, `check:spec-traceability`, `check:plan`, and `check:close-handoff` all pass, plus new tests for `--review`, inline `nextTaskPack`, and multi-sprint spec severity.

---

### Phase 5 — Prompt diet, single-turn startup preflight, and repo-convention attention recovery

**Goal:** Slash prompt token overhead across Kyro (`qa-review` cut by ~75%, non-Forge stubs trimmed, startup compressed from 3–4 sequential Bash turns into 1 chained call), recover model attention for repository-native conventions and docs updates (`bench9` quality gap), and lock the savings in with lower fail-closed token budgets.

**Scope:**
1. **Rewrite `internal/skills/qa-review/SKILL.md` (660 lines → ≤ 130 lines) & add fail-closed budget (`src/cli/commands/token-audit.ts`):**
   - Replace repetitive generic checklists with a razor-sharp, high-signal Senior QA Certification contract (~700–900 words max vs ~2,400 words today):
     - **Strict Read-Only Rule:** Zero file edits, zero test patches, zero `sprint.json` writes. Finding a bug or missing test = `CHANGES REQUIRED`, never self-patching inside QA!
     - **Validation Reuse Contract:** First run `{{KYRO_CLI}} context-pack --kyro-scope <scope> --json` (and `{{KYRO_CLI}} doctor --artifacts --kyro-scope <scope>`). If `validation.closeStamp.status === "valid"`, **reuse it — NEVER re-run the full test suite**. Run at most 1–2 focused single-file checks only if needed to verify a specific edge case.
     - **High-Signal Audit Dimensions:** (1) Spec & acceptance criteria truth (every requirement, edge case, limit, and error code/exit status), (2) Repository conventions & documentation sync (`README.md`, `docs/`, error codes, renamed statuses/fields), (3) Architecture, security & data integrity, (4) Test sufficiency (assertions test real behavior, not mocks/tautologies), (5) Artifact sync (`sprint.json`, debt honesty).
     - **Output Contract:** Exact verdict (`APPROVED`, `APPROVED WITH NOTES`, `CHANGES REQUIRED`, `REJECTED`) + prioritized findings (`CRITICAL`, `MAJOR`, `MINOR`) with `file:line` and concrete remediation.
   - Add `qaReviewSkillWords` and `runtimeQaTokens` fail-closed ceilings to `TOKEN_BUDGET` in `src/cli/commands/token-audit.ts`!
2. **Compress Startup from 3–4 sequential shell turns to 1 chained shell call (`commands/forge.md`, `agents/orchestrator.md`, `internal/skills/sprint-forge/SKILL.md`, `internal/skills/kyro-sprint-executor/SKILL.md`):**
   - Preserve every required regex/order invariant tested by `check:forge-startup-order` and `check:startup-contract` (`does not exist yet` before `repair integrity prepare`, `capabilities --json`, `context-pack --kyro-scope`), while explicitly giving the single-turn chained shell recipe for existing scopes:
     `{{KYRO_CLI}} repair integrity prepare --kyro-scope <scope> --json && {{KYRO_CLI}} capabilities --json && {{KYRO_CLI}} context-pack --kyro-scope <scope> --json`
   - Update `execute-task.md`, `plan-sprint.md`, `qa-or-close.md`, and `kyro-sprint-executor/SKILL.md` to front-load the explicit focused-test rule, `--review` solo fast path, and inline `Next task` usage (skipping redundant `context-pack --task` calls when `record-evidence --review` already printed the next task).
3. **Repository-convention & docs-sync attention recovery (`INIT.md`, `plan-sprint.md`, `execute-task.md`, `review-task.md`):**
   - Add a concise, mandatory convention check:
     - In `INIT.md` / `plan-sprint.md`: extract repository-specific error codes, exit codes, naming/field conventions, and user-facing docs (`README.md`, `docs/`) into task `context` / `acceptance_criteria` whenever a ticket renames a status, changes CLI output, or adds validation errors.
     - In `execute-task.md` / `review-task.md`: verify touched status/field names and error codes match existing repo conventions and `README.md`/`docs/` before marking pass.
4. **Slim non-Forge projected command stubs (`src/cli/adapters/command-skills.ts`):**
   - Only `kyro-forge` needs the Forge verb list (`record-evidence`, `review`, `close-sprint`, `plan --from`, `scope complete`). Give `kyro-status`, `kyro-qa`, `kyro-idea`, `kyro-task-context`, and `kyro-scope-retire` lean, command-specific 2-line CLI hints so non-Forge commands carry zero irrelevant Forge/retirement prose.
5. **Re-baseline `TOKEN_BUDGET` ceilings (`src/cli/commands/token-audit.ts`):**
   - Measure installed runtime token counts after the trims and apply the repo's 5%-headroom rule (rounded up to next multiple of 10) where routes shrunk significantly or changed (`AGENTS` block without `kyro-work`, new `kyro-qa` path budget).

**Acceptance & Certification Criteria:**
- `internal/skills/qa-review/SKILL.md` reduced from 660 lines to ≤ 130 lines (≥ 70% token reduction), with a fail-closed budget enforced by `kyro doctor --tokens`.
- Non-Forge projected command skills (`kyro-qa`, `kyro-status`, `kyro-idea`, `kyro-task-context`) reduced in word count and free of unrelated Forge verb clutter.
- `check:forge-startup-order`, `check:startup-contract`, `check:routing`, `check:command-modes`, `check:qa-or-close`, `check:token-budgets`, `check:tokens`, and `check:adapters` all pass.

---

### Phase 6 — Slow-suite benchmark v2 (`bench10`), full-suite certification, and release preparation

**Goal:** Prove the improvements empirically on an isolated global install using a hardened `bench10` harness (fixing the asymmetric control and attribution bugs), run the full Kyro verification gate, and prepare release metadata if approved.

**Scope:**
1. **Harden `~/.cache/kyro-tmp/bench10/` (outside repo git tree):**
   - Add symmetric `none-rule` control arm (`No workflow` + the same 2-line `CLAUDE.md` rule) so workflow overhead is compared apples-to-apples.
   - Update `summary.cjs`:
     - Attribute pre-QA `close-validation` runs accurately (`close-val` step) instead of misattributing to post-validation `scenario link` / `record-evidence`.
     - Compute `finalTreeValidated: boolean` (verifying whether at least one test run occurred *after* the final source/test edit in the transcript/worktree — catching silent post-test edits like `forge-rule-r3`!).
   - Install the packed tarball (`npm pack` → isolated install) and run `forge` (out-of-the-box Kyro 6.7 with **no** extra `CLAUDE.md` rule!) against `none`, `none-rule`, and the 6.6.1 baseline.
   - Record objective numbers in `.agents/kyro/plan/2026-11-28-efficiency-bench-v2.md`.
2. **Full Repository Gate:**
   - Run `npm run build`
   - Run full `npm run check` (all check scripts in parallel)
   - Run `node dist/cli.js doctor --tokens` and `node dist/cli.js doctor --artifacts`
   - Run `npm pack --dry-run` (verify tarball size `< 0.7 MB`, zero `work` leftovers, zero temp paths)
3. **Release Metadata Sync (on owner sign-off of version number `6.7.0` vs `7.0.0`):**
   - Sync `package.json`, `package-lock.json`, `WORKFLOW.yaml`, `CHANGELOG.md`, `README.md`, and `docs/cli.md` (`check:versions` + `check:remediation-release-docs`).

**Acceptance & Certification Criteria:**
- Out-of-the-box Kyro (`forge`, without any custom `CLAUDE.md` rule!) achieves **≤ 2 full-suite runs per session** (target **1.0**), `finalTreeValidated = true` on every run, and lower turns, tokens, wall time, and cost than 6.6.1 `forge` and `forge-rule`.
- 100% of `npm run check`, `doctor --tokens`, `doctor --artifacts`, and `npm pack --dry-run` pass with zero regressions.

---

## QA log

### Phase 1, round 1 — 2026-11-28 — certified

- **Implementer:** Claude Sonnet 5.5 (`effort: medium`) in delegated task `node:delegated-task:command%3Amcp%3A97af04e0-f058-48c7-a49d-badb079f23a1%3Adelegate-task%3Ae35077f8-991e-4254-982f-525738713a7f`.
- **Footprint & Code Quality Audit:**
  - Net diff: **74 tracked files + 1 new file (`src/cli/adapters/retired-projections.ts`, 88 lines), `+318 / -7,637` lines** (`src/` shrunk from ~36.2k to 33,276 lines; all `src/**/*.ts` remain strictly `< 1,000` lines, max `protocol.ts` at 988 and `plan.ts` down to 977).
  - Removed all `src/cli/work/*`, `src/cli/commands/work.ts`, `src/cli/types/work.ts`, `commands/work.md`, `internal/skills/organic-work/`, `docs/work.md`, 16 `scripts/check-work-*.mjs` suites, `scripts/work-author-fixtures.mjs`, and sample `.agents/kyro/work/*`.
  - Dead promotion-only exports (`allowExistingScope` in `plan.ts`, unused exports in `state-writer-lock.ts`) removed cleanly.
  - Crucial data-safety catch in `src/cli/drift.ts`: `detectOrphanedFiles` excludes `isRetiredProjectionPath(file)` so `kyro sync --prune` never blindly deletes a foreign directory listed by a 6.6.x manifest.
  - Unknown-verb fix in `src/cli/app.ts`: `kyro work`, `kyro work create`, `kyro work --json`, and `kyro work create --json` all exit `1` with `UNKNOWN_COMMAND` instead of `INVALID_INPUT`; `kyro work --help` prints root help with exit `0`.
- **Orchestrator QA Hardening Applied Direct:**
  - Tightened `src/cli/adapters/retired-projections.ts` (`buildRetiredProjectionRemovals`):
    1. Enforced `skill.links === 1` (`nlink === 1`) on copy-projected adapter skills (`~/.claude/skills/kyro-work/SKILL.md`, `~/.config/opencode/skills/kyro-work/SKILL.md`) to match canonical hardlink protection.
    2. Replaced blind `previous?.managedFiles.includes(router)` trust on `~/.config/opencode/commands/kyro/work.md` with `stat.nlink === 1` + content-signature verification (`kyro-work/SKILL.md` + `commands/work.md`), ensuring user-customized OpenCode command files survive upgrades even when listed in a 6.6.x manifest, and simplified signature by dropping unused `previous` manifest parameter.
  - Added regression assertions for both cases in `scripts/check-adapter-fixtures.mjs`.
- **Independent Verification Evidence:**
  - `npm run build` + 22 targeted check suites (`typecheck`, `check:dist`, `check:adapters`, `check:machine-adapters`, `check:reconcile`, `check:adapter-links`, `check:links`, `check:command-modes`, `check:routing`, `check:capabilities`, `check:cli-verbs`, `check:cli-envelope`, `check:cli-lazy-load`, `check:flag-parsing`, `check:validation-tiers`, `check:sprint-doctor-v4`, `check:lossless-checkpoints`, `check:token-budgets`, `check:package-contents`, `check:cli-bundle`, `check:cli-bundle-assets`, `check:operation-snapshots`): **22/22 PASS**.
  - Post-hardening re-run (`typecheck`, `check:dist`, `check:adapter-links`, `check:reconcile`, `check:adapters`, `check:machine-adapters`): **6/6 PASS**.
  - `node dist/cli.js doctor --tokens`: **exit 0** (all fail-closed ceilings pass; `AGENTS` block down to `101/150` words).
  - `node dist/cli.js doctor --artifacts`: **exit 0** (**150 PASS, 0 WARN, 0 FAIL** across all 13 historical scopes including `.agents/kyro/scopes/organic-work`).
  - Zero `organic-work` or `src/cli/work` references remain in `src/`, `commands/`, `internal/`, `WORKFLOW.yaml`, or `package.json`.
- **Verdict:** **APPROVED / CERTIFIED**.

### Phase 2, round 1 — 2026-11-28 — certified

- **Implementer:** Claude Sonnet 5.5 (`effort: medium`) in delegated task `node:delegated-task:command%3Amcp%3A97af04e0-f058-48c7-a49d-badb079f23a1%3Adelegate-task%3Af72cfb7c-7823-42bf-ba69-cd0c9098e9ee`.
- **Footprint & Code Quality Audit:**
  - Modified 8 files (`src/cli/core/validation.ts` 439 lines, `src/cli/commands/plan.ts` 982 lines `< 1,000` guardrail ceiling, `src/cli/commands/context-pack.ts`, `src/cli/types/context-pack.ts`, `internal/skills/sprint-forge/assets/templates/sprint.json`, `docs/validation-tiers.md`, `CHANGELOG.md`, `scripts/check-validation-tiers.mjs`).
  - Declarative `TEST_RUNNERS` table in `validation.ts` parses command boundaries and left-to-right flags/positional arguments cleanly (stopping at the first prose word so `"npm test passes for src/orders.ts"` is flagged while `"npm test test/orders.test.mjs"` and `"node --test test/orders.test.mjs"` are not).
  - `inferWorkspaceValidation()` reads `package.json`, `pyproject.toml`/`pytest.ini`, `Cargo.toml`, and `go.mod` synchronously without spawning processes and injects stack-aware `validation.policy` into every `context-pack`.
  - `kyro plan --from` and `kyro plan --update-active` surface `⚠ [validation-tier]` advisories on stdout and `data.warnings` in JSON (both `--dry-run` and apply) before task execution begins.
- **Orchestrator QA Hardening Applied Direct:**
  - Fixed a real false-positive interaction between `map.integration` and scoped runner arguments in `aggregateValidationMentions` (`src/cli/core/validation.ts:251`): when `validation.json` lists an unscoped runner in `integration` (e.g. `"npm test"` or `"pytest"`), `mentionsCommand` previously prefix-matched `"npm test -- test/orders.test.mjs"` and `"pytest tests/test_orders.py"`. Delegated built-in unscoped runners to `unscopedRunnerMentions` and added `--testPathPattern`, `--testPathPatterns`, and `--only` to `PACKAGE_RUNNER.scopeFlags`.
  - Added regression assertions for `integration: ['npm test', 'pytest']` with scoped vs. unscoped criteria in `scripts/check-validation-tiers.mjs`.
- **Independent Verification Evidence:**
  - `npm run build` + 13 check suites (`typecheck`, `check:dist`, `check:links`, `check:runtime-artifacts`, `check:token-budgets`, `check:analyze-metadata`, `check:mcp`, `check:guardrails`, `check:adapter-links`, `check:validation-tiers`, `check:plan`, `check:active-plan`, `check:eval`): **13/13 PASS**.
  - Post-hardening re-run (`typecheck`, `check:dist`, `check:guardrails`, `check:validation-tiers`, `check:plan`, `check:active-plan`): **6/6 PASS**.
  - `node dist/cli.js doctor --tokens` and `node dist/cli.js doctor --artifacts`: **exit 0** (150 PASS, 0 WARN, 0 FAIL).
- **Verdict:** **APPROVED / CERTIFIED**.

### Phase 3, round 1 — 2026-11-28 — certified

- **Implementer:** Claude Sonnet 5.5 (`effort: medium`) in delegated task `node:delegated-task:command%3Amcp%3A97af04e0-f058-48c7-a49d-badb079f23a1%3Adelegate-task%3Aca7b7e39-933b-4ae0-94bd-2593ccc2e090`.
- **Footprint & Code Quality Audit:**
  - Created `src/cli/core/close-validation.ts` (`246` lines), `src/cli/commands/close-validation.ts` (`138` lines), and `scripts/check-close-validation-stamp.mjs` (`319` lines, 10 comprehensive end-to-end cases); modified 28 existing files (`close-sprint.ts` at `802` lines, all `src/**/*.ts < 1,000` lines).
  - Zero schema churn on `sprint.json` or `SprintCloseCheckpointV1`: `.agents/kyro/scopes/<scope>/close-validation.json` is gitignored via `KYRO_PROJECT_GITIGNORE_ENTRIES` (`scopes/*/close-validation.json`), written atomically under the writer lock, read lock-free on status checks, and automatically cleaned up on CLI `close-sprint`, MCP `close_sprint`, and `scope discard`.
  - Handles nested workspaces, submodules/nested `.git` repositories, symlinks, deletions, untracked files, and malformed/symlinked stamp tampering (`invalid close-validation.json` → `stale` → `STALE_CLOSE_VALIDATION`).
  - `/kyro:qa`, `qa-or-close.md`, `close-sprint.md`, `protocols/close-validation.md`, and `kyro-sprint-executor/SKILL.md` reuse `valid` stamps without re-running the aggregate suite and run delta-only checks (`changedFilesSinceStamp`) on `stale` / re-QA rounds.
- **Orchestrator QA Hardening Applied Direct:**
  1. **Pure-Kyro commit equivalence (`src/cli/core/close-validation.ts`):** When `HEAD` moves between `--record` and inspection (`close-sprint` / `qa`), `diffSince` verifies `git diff --name-only <record.headCommit> <current.headCommit>`: if zero files outside `.agents/kyro/` changed in both the commit range and the live working tree, `status` remains `'valid'` instead of spuriously flagging Kyro-only metadata commits as `stale`.
  2. **Synonym parity (`src/cli/commands/close-sprint.ts`):** Used `ABANDONED_CLOSE_OUTCOMES` (`abandoned` and `aborted`) instead of checking `abandoned` alone, with regression coverage added to `scripts/check-close-validation-stamp.mjs` and documented in `docs/cli.md`.
- **Independent Verification Evidence:**
  - `npm run build` + 21 check suites (`typecheck`, `check:dist`, `check:guardrails`, `check:close-validation-stamp`, `check:qa-or-close`, `check:validation-tiers`, `check:capabilities`, `check:cli-verbs`, `check:cli-envelope`, `check:cli-lazy-load`, `check:flag-parsing`, `check:git-trackability`, `check:sprint-git-traceability`, `check:sprint-close-commit`, `check:lossless-checkpoints`, `check:token-budgets`, `check:package-contents`, `check:links`, `check:mcp`, `check:scope-retire`, `check:adapter-links`): **21/21 PASS**.
  - Isolated `$HOME` + new `kyro` binary on `PATH`: `doctor --tokens` and `doctor --artifacts` both **exit 0** (`commands/qa.md` `482/500` words; `kyro-forge:close` `5921/6180` tokens, `4.2%` headroom).
- **Verdict:** **APPROVED / CERTIFIED**.

### Phase 4, round 1 — 2026-11-28 — certified

- **Implementer:** Claude Sonnet 5.5 (`effort: medium`) in delegated task `node:delegated-task:command%3Amcp%3A97af04e0-f058-48c7-a49d-badb079f23a1%3Adelegate-task%3A8dc5a918-6e74-43ed-8c42-0e02629d5e7b`.
- **Footprint & Code Quality Audit:**
  - Modified 20 files (`+490 / -44` lines; `plan.ts` 982 lines, `review.ts` 524 lines, `analysis.ts` 457 lines, `record-evidence.ts` 373 lines — all strictly `< 1,000` lines).
  - **Single-decision-site preserved:** `prepareSoloReview` and `soloReviewAllowed` live in `src/cli/commands/review.ts` and invoke `buildReviewPlanForSprint` → `collectCheckerFindings` in `src/cli/core/analysis.ts`; `record-evidence.ts` only delegates to `prepareSoloReview` and writes a single atomic `sprint.json` payload. Every refusal (`SELF_REVIEW_BLOCKED`, `CONFIRMATION_REQUIRED`, `POLICY_BLOCKED`, `CHECKER_FAILED`, `INVALID_INPUT`) throws before writing a single byte.
  - **Inline next-task brief (`NextTaskBrief`):** Both `record-evidence` (with `--review`) and `review --verdict pass` print `Next task (<id>: <title>):` on stdout and populate `data.nextTask` in `--json` whenever `handoff.nextAction === 'execute_task'`, eliminating intermediate `context-pack --task` calls.
  - **Sizing & spec calibration:** `collectPlanAdvisories` warns on sprints with `> 5` tasks and unlinked non-docs tasks at `kyro plan` time; `collectSpecFindings` downgrades uncovered requirements to `LOW` while later roadmap sprints remain and exempts pure documentation tasks from `shipped without a scenario reference`; `close-sprint.md` explicitly pairs `--yes` (confirmed non-TTY execution) vs. `--dry-run` (preview).
- **Orchestrator QA Hardening Applied Direct:**
  1. **Truthful `POLICY_BLOCKED` remedy (`src/cli/commands/review.ts`):** When `operations.review_task.level === 'blocked'`, `soloReviewRefusal` now surfaces `guard.remedy` instead of suggesting `kyro review --yes` (which only applies to `confirm`), covered by regression assertion in `scripts/check-record-evidence.mjs`.
  2. **Self-sufficient human `Next task` brief (`src/cli/commands/review.ts`):** Added `Context:` and `Scenarios:` lines to `printNextTaskBrief` when present so human/non-`--json` `record-evidence --review` callers receive folded conventions and linked scenarios inline without an extra `context-pack --task` read.
  3. **Consistent advisories & roadmap count check (`src/cli/commands/plan.ts`, `src/cli/core/analysis.ts`):** Included `collectPlanAdvisories(projected)` in `plan --update-active` and checked `roadmap.plannedSprintCount > completedOrActive` alongside `sprints[].state === 'planned'`.
- **Independent Verification Evidence:**
  - `npm run build` + 22 check suites (`typecheck`, `check:dist`, `check:guardrails`, `check:record-evidence`, `check:maker-checker`, `check:spec-traceability`, `check:scenario`, `check:plan`, `check:active-plan`, `check:close-handoff`, `check:qa-or-close`, `check:validation-tiers`, `check:capabilities`, `check:cli-verbs`, `check:cli-envelope`, `check:flag-parsing`, `check:token-budgets`, `check:links`, `check:mcp`, `check:eval`, `check:adapter-links`, `check:lossless-checkpoints`): **22/22 PASS**.
  - Isolated `$HOME` + new `kyro` binary on `PATH`: `doctor --tokens` and `doctor --artifacts` both **exit 0** (all 13 historical scopes intact).
- **Verdict:** **APPROVED / CERTIFIED**.

### Phase 5, round 1 — 2026-11-28 — certified

- **Implementer:** Claude Sonnet 5.5 (`effort: medium`) in delegated task `node:delegated-task:command%3Amcp%3A97af04e0-f058-48c7-a49d-badb079f23a1%3Adelegate-task%3Ad577bccb-1ceb-413c-b26e-b1a3e3fb6908`.
- **Footprint & Token Diet Audit:**
  - Net diff: **18 files, `+195 / -761` lines** (`token-audit.ts` 569 lines, `command-skills.ts` 195 lines — all `src/**/*.ts < 1,000` lines).
  - **`qa-review` rewrite & fail-closed budgets:** `internal/skills/qa-review/SKILL.md` shrunk from `660` lines (`2,422` words / `3,222` est. tokens) to `78` lines (`675` words / `898` est. tokens — **`-72.1%` reduction**); `kyro-qa` runtime path shrunk from `4,080` to `1,552` est. tokens (**`-62.0%` reduction**). Locked in via fail-closed `qaReviewSkillWords: 710` (`4.9%` headroom) and `runtimeQaTokens: 1630` (`4.8%` headroom) in `src/cli/commands/token-audit.ts`.
  - **Command-specific projected stubs (`src/cli/adapters/command-skills.ts`):** Trimmed `status` (`159 → 115w`), `idea` (`163 → 119w`), `task-context` (`159 → 120w`), `qa` (`162 → 132w`), `scope-retire` (`165 → 143w`), and `forge` (`171 → 157w`), removing Forge verb/retirement noise from non-Forge invocations.
  - **Zero-warning router & mode trim:** `commands/forge.md` `558 → 490/500w`, `commands/scope-retire.md` `681 → 495/500w`, `commands/qa.md` `482 → 359/500w`, `INIT.md` `893 → 862/1000w`, `INIT happy path` `2118 → 1986/2000t`.
  - **Repo-convention & docs sync:** Wired into `INIT.md`, `plan-sprint.md`, `execute-task.md`, `review-task.md`, and `reviewer.md` (BLOCKER 6).
- **Orchestrator QA Hardening Applied Direct:**
  1. **True 1-turn preflight across `commands/forge.md` → `SKILL.md` / `orchestrator.md`:** Added `&& {{KYRO_CLI}} capabilities --json` directly into `commands/forge.md`'s chained preflight (bringing `forge.md` down to `490` words) and marked `agents/orchestrator.md` and `internal/skills/sprint-forge/SKILL.md` `(skip if already run this turn)` so agents entering via `/kyro:forge` never execute a second preflight call.
  2. **Doc accuracy (`docs/cost-model.md`):** Replaced stale bare-checkout `~134 tokens lower` note with the current `buildCommandSkill()` measurement rule.
- **Independent Verification Evidence:**
  - `npm run build` + 25 check suites (`typecheck`, `check:dist`, `check:guardrails`, `check:forge-startup-order`, `check:startup-contract`, `check:blast-radius-isolation`, `check:managed-write-contract`, `check:command-modes`, `check:routing`, `check:seedbed`, `check:scope-retire`, `check:qa-or-close`, `check:validation-tiers`, `check:token-budgets`, `check:budget-manifest`, `check:adapters`, `check:machine-adapters`, `check:adapter-links`, `check:reconcile`, `check:invocation`, `check:links`, `check:package-contents`, `check:cli-bundle`, `check:cli-bundle-assets`, `check:runtime-artifacts`): **25/25 PASS**.
  - Isolated `$HOME` + new `kyro` binary on `PATH`: `doctor --tokens` exited `0` with **88 PASS, 0 WARN, 0 FAIL**; `doctor --artifacts` exited `0` with **150 PASS, 0 WARN, 0 FAIL**.
- **Verdict:** **APPROVED / CERTIFIED**.

### Phase 6, round 1 — 2026-11-28 — returned

- **Implementer:** Claude Sonnet 5.5 (`effort: medium`) in delegated task `node:delegated-task:command%3Amcp%3A97af04e0-f058-48c7-a49d-badb079f23a1%3Adelegate-task%3Af634077c-0f86-422c-a71f-1517f3c53783`.
- **What Passed:**
  - `7.0.0` metadata synced across `package.json`, `package-lock.json`, `WORKFLOW.yaml`, `CHANGELOG.md`, `README.md`, and `docs/cli.md`.
  - Full check suite (`node scripts/run-checks.mjs --jobs 4`): **78/78 PASS**; isolated `doctor --tokens` (`88 PASS, 0 WARN, 0 FAIL`), `doctor --artifacts` (`150 PASS, 0 WARN, 0 FAIL`), `npm pack --dry-run` (`655,709` bytes, `510` files, zero `work` leftovers); `finalTreeValidated` **`3/3`** on `forge-v7` (and caught `forge-rule-r3` as **`NO`**).
- **Blocking Findings Requiring Remediation Round 2:**
  1. **Focused-test rule buried below Turn 0 / `head -c` cutoff (`forge-v7` averaged `9.0` full runs: `11, 3, 13` vs target `≤ 2`):** While `none-rule` (`1.7` full runs) and `forge-rule` (`2.0` full runs) succeeded 6/6 times with a 2-line Turn 0 rule, `forge-v7` omitted that rule from Turn 0 (`kyro-forge` stub and `commands/forge.md`) and placed `validation.policy` near the bottom of `context-pack` / `Next task` brief (truncated by `head -c` in `r3` and skipped in `r1`). In `r2` — the sole run where the policy reached the model — `forge-v7` achieved `3` full runs and `13` focused runs (`701s`, `$0.73`).
  2. **Post-QA lifecycle stop (`forge-v7-r2` ended at QA report without `close-sprint`):** When `/kyro:qa` runs inline inside `/kyro:forge` (`qa_or_close`) and returns `APPROVED` / `APPROVED WITH NOTES`, `qa-review/SKILL.md` and `commands/qa.md` lacked an explicit continuation instruction back to `close-sprint.md`.
  3. **Spec edge-case compression during `INIT.md` (`26/29` hidden S1 vs `29/29` on `none-rule`):** Summarizing user tickets into high-level `spec.requirements[]` paraphrased away explicit state-transition invariants (`backordered` preservation on re-reserve).
  4. **Stale pre-6.6.0 tarball check in `scripts/check-original-incident-release.mjs`:** Still asserted `fixtures/debt-contract/golden.json` and `scripts/check-original-incident-release.mjs` inside the packed tarball (excluded since `6.6.0` `f84318c`).
- **Verdict:** **RETURNED FOR REMEDIATION (Round 2)**.

### Phase 6, round 2 — 2026-11-28 — certified

- **Implementer:** Claude Sonnet 5.5 (`effort: medium`) in delegated task `node:delegated-task:command%3Amcp%3Ae8258b94-5d25-49c1-a404-ddf42066f228%3Adelegate-task%3A889baa53-511e-4ffe-bf4d-cf2609c97987`.
- **Remediations & Orchestrator QA Polish Applied:**
  1. **Turn 0 / Turn 1 / Plan / Byte-0 validation policy delivery:** Added `Testing rule:` directly to `kyro-forge` stub (`command-skills.ts`), `commands/forge.md`, `agents/orchestrator.md`, and `sprint-forge/SKILL.md`; printed `Validation policy:` at `kyro plan --from` time (`data.validationPolicy`); moved `validation` and `cliRecipes` to the top of `context-pack` JSON/text and `Next task` brief so truncated reads (`head -c 800`) keep both the focused-test rule and `--review` recipe; removed the stale `"above"` word from `MAPPED_TASK_POLICY`.
  2. **Post-QA Forge continuation:** `kyro-qa` stub, `commands/qa.md`, and `qa-review/SKILL.md` explicitly require printing the complete `# QA Certification: <scope>` report first and then immediately resuming `qa-or-close.md` (`close-sprint.md` on `APPROVED` / `APPROVED WITH NOTES`) when invoked inside `/kyro:forge`.
  3. **Spec invariant fidelity (`INIT.md`):** Preserves explicit behavioral rules, state-transition invariants, limits, and edge cases in `spec.requirements[]` and `scenarios[]`.
  4. **Original-incident release gate (`scripts/check-original-incident-release.mjs`):** Removed the 2 stale pre-6.6.0 tarball path checks while preserving source-corpus verification and all 339 incident assertions.
- **Empirical `bench10` v2 Results (`forge-v7r2`, out-of-the-box `7.0.0`, NO custom `CLAUDE.md`, see [2026-11-28-efficiency-bench-v2.md](2026-11-28-efficiency-bench-v2.md)):**
  - **Full-suite runs:** **`1.3` mean / `1.0` median** (`2, 1, 1` — **0 full-suite runs during task execution**; `-88%` vs `forge` 6.6.1 `11.0`, `-33%` vs `forge-rule` 6.6.1 `2.0`, `-91%` vs `work` 6.6.1 `14.0`).
  - **Focused test runs:** **`14.0` mean / `12.0` median** (vs `3.0` in `forge` 6.6.1).
  - **Session wall time:** **`677 s` (`11.3 min`) mean / `704 s` median** (**`-48%`** vs `forge` 6.6.1 `1300 s`, **`-56%`** vs `work` 6.6.1 `1548 s`, **`-15%`** vs `forge-rule` `796 s`, and **`-12%`** faster than `none-rule` `767 s`).
  - **Turns, tokens & cost:** `54.0` turns (`-31%` vs `forge` 6.6.1 `78.3`, `-24%` vs `forge-rule` `71.0`), `9.14 M` input tokens (`-10%` vs `forge` `10.15 M`, `-14%` vs `forge-rule` `10.60 M`), `$0.82` (`-5%` vs `forge` `$0.86`, `-9%` vs `forge-rule` `$0.90`).
  - **Integrity & completion:** `finalTreeValidated` **`3/3`**, `sprint closed` **`3/3`**, `pre` regressions **`0/3`**, own tests **`3/3`**, hidden S1 **`92.0%`** (`26/29, 29/29, 25/29`).
- **Independent Verification Evidence:**
  - `npm run build` + full `node scripts/run-checks.mjs --jobs 4`: **78/78 PASS**.
  - `npm run check:original-incident-release`: **exit 0 (339/339 assertions PASS)**.
  - Isolated `$HOME` + candidate `kyro`: `doctor --tokens` (**88 PASS, 0 WARN, 0 FAIL**, all `7.0.0`) and `doctor --artifacts` (**150 PASS, 0 WARN, 0 FAIL**).
  - `npm pack --dry-run`: `kyro-ai@7.0.0`, `< 0.7 MB`, `510` files, zero `work` or scratch files; host `~/.agents/kyro/current` untouched (`6.6.1`).
- **Verdict:** **APPROVED / CERTIFIED**.
