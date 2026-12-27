---
docType: plan
date: 2026-12-23
slug: kyro-8-proof-over-process
title: "Kyro 8.0: proof over process"
maturedFrom: mature
agents: []
---

# Kyro 8.0: proof over process

## Core thesis

Kyro 7.x records that an agent says it worked well. Kyro 8.0 checks it: Kyro runs the project's checks itself, one independent review judges the finished sprint, and the amount of process follows the size of the change. A versioned benchmark decides whether that is worth shipping.

## Problem / Motivation

Forge asks for a plan, per-task evidence, per-task verdicts, close validation, QA and a close. Most of those steps store the agent's own statement. They cost turns and tokens, and our benchmarks have not shown a better result in exchange. Newer models need less step-by-step structure, so the cost of keeping it grows while its benefit shrinks.

If nothing changes, Kyro stays more expensive than two lines in `CLAUDE.md`, with no evidence that its output is better.

## Current-state evidence

### Observed in this repository

| Fact | Source |
| --- | --- |
| `--validation` is free text. `record-evidence` stores it and runs nothing. | `src/cli/commands/record-evidence.ts` (`buildRecordEvidencePlan`) |
| `close-validation` "records what the caller says it ran; it never runs commands". | `src/cli/commands/close-validation.ts:36` |
| A `pass` without `--checked-criterion` marks every acceptance criterion as checked. | `src/cli/commands/review.ts` (`autoChecked`) |
| A task counts as complete only with `verdict.result === 'pass'`. Close, status, routing and `record-qa` depend on it. | `src/cli/core/status.ts` (`isTaskVerifiedComplete`, `isSprintClosable`, `undisposedCloseTasks`) |
| Sprint QA is bound to a contract digest and a commit-independent content digest, but is optional. | `src/cli/core/qa-state.ts` |
| `validation.json` v1 stores commands as strings, rejects unknown keys, and nothing creates it. | `src/cli/core/validation.ts` (`validateValidationMap`) |
| `task.evidence` tolerates additional keys, so a new optional field does not break readers. | `src/cli/artifacts/schema-sprint-records.ts` (`validateTaskEvidence`) |
| `kyro eval` replays CLI behaviour and never calls a model. | `docs/evals.md` |

### Measured

- **Benchmark v2 (2026-11-28, Haiku, 3 runs per arm, one ticket).** Forge 7.0.0 passed 92.0 % of the hidden tests at $0.82. No workflow plus a two-line `CLAUDE.md` rule passed 100 % at $0.69. Source: `2026-11-28-efficiency-bench-v2.md`.
- **Multi-session benchmark (2026-11-17, Haiku, 3–4 runs per arm).** Forge 85.9 % at $2.72; no workflow 92.8 % at $1.76. Source: `2026-11-17-multi-session-bench.md`.
- **Real use (traces of 71 scopes in 7 projects, 2026-09-09 to 2026-12-23).** 862 passes with a median of 0.7 s between `record-evidence` and `review`; 732 of them (85 %) under 30 s. 116 failures with a median of 12.5 min. The trace cannot show a review done before the evidence was recorded, so the 0.7 s is a strong signal, not proof, that passes are a formality. It does show that the reviews that find problems are the slow, separate ones.
- **The benchmark material is gone.** `~/.cache/kyro-tmp` no longer exists. The two reports, 21 session transcripts under `~/.claude/projects/` and the text of ticket WH-212 survive; the fixture as a whole, the hidden tests and the scripts were not found.

### External

- Anthropic, *Unhobbling agent harnesses* (2026-12-08): replace intermediate reviews with one completion check against clear criteria; measure removals with evals. https://claude.dev/blog/unhobbling-agent-harnesses/
- Anthropic, *Harness design for long-running apps* (2026-03-24): the sprint construct was removed, the evaluator moved to the end, and it is worth its cost only beyond what the model does reliably alone. https://www.anthropic.com/engineering/harness-design-long-running-apps
- Uvik benchmark (updated 2026-12-13, 50 tickets per arm, one vendor): spec arms merged 80 % of large tickets against 50 % for the control, and tied at 85 % on small ones. Subgroups have 10–20 tickets. https://uvik.net/blog/spec-driven-development-benchmark/

### Hypotheses, not facts

- H1: executed checks reduce false "done" claims.
- H2: one independent final review finds what per-task self-review misses, for less cost.
- H3: Kyro's benefit, if there is one, appears on large or multi-session work.

## Who it's for

- **Developers using coding agents on real repositories.** They need to know whether "done" is true and what remains unproven.
- **Agents (Claude Code, Codex, OpenCode, Pi).** They need a short path with one obvious next command.
- **Kyro's maintainer.** They need to decide, with data, whether 8.0 ships and what may be claimed about it.

## What success looks like

1. Every check Kyro reports as passed was executed by Kyro, with exit code, duration and the digest of the code it ran on.
2. A standard sprint has one review. It judges every acceptance criterion, and no criterion is marked as checked by default.
3. A small change needs at most 3 `kyro` calls after the request; a standard 4-task sprint needs at most 12, preflight included.
4. The benchmark can be reproduced from a clean clone of this repository.
5. The release decision follows the rules in *Release decision*, fixed before the full run.

**False success** looks like this: a check command that is empty or always succeeds; a reviewer in the same session approving in seconds; a benchmark tuned on the same tickets that judge it; a cost reduction with lower hidden-test scores.

## Product laws / invariants

| # | Law | Failure it prevents |
| --- | --- | --- |
| L1 | Kyro never says "verified" about something it only heard. Proof is labelled `executed` or `reported` everywhere it is shown. | Trust in unproven claims |
| L2 | Every acceptance criterion has at least one source of proof: an executed check that covers it, or an explicit judgement in the final review. | Silent gaps |
| L3 | Executed proof belongs to a code tree. If code changes, the final verification must run again; the same check on the same tree is reused. | Stale approvals, repeated suites |
| L4 | Kyro runs only checks declared in `validation.json` and trusted on this machine. A repository can never grant itself trust. | Command execution by cloning a repository |
| L5 | One state model. Every level uses `SprintFile`; no parallel schema and no scratch JSON for small work. | Repeating Kyro Work, removed in 7.0.0 as the slowest and costliest path |
| L6 | Closed history stays valid. 7.x checkpoints verify unchanged, and a sprint started under 7.x finishes under 7.x rules. | Broken history |
| L7 | New close data enters the checkpoint's frozen close inputs. | Checkpoints that cannot be derived again |

**What this does not promise.** Receipts are tamper-evident, not tamper-proof: an agent with a shell can edit files. Running a project's tests also runs code the agent wrote. A passing check proves only what that check tests.

## Observable success and failure guarantees

| Situation | Behaviour |
| --- | --- |
| Checks pass | Receipt stored, task recorded as done, next task printed |
| A check fails | Non-zero exit and output tail shown; `sprint.json` unchanged |
| Timeout or killed process | Recorded in the local log as `timed_out` or `signaled`; never a pass |
| No `validation.json` | `kyro verify` proposes one (`--init`); work can continue as `reported` |
| Checks not trusted | `CHECKS_NOT_TRUSTED`, with the commands and the approval step; nothing runs |
| `validation.json` changed | Trust is void until the human approves the new content |
| A check edits the tree | Receipt marked `treeChanged`; it cannot support the final verification |
| Code changed after final verification or review | Close refuses with the existing stale codes |
| No git or no first commit | Checks run; tree is `unverifiable` and shown as such |
| Host cannot start a separate reviewer | Same-session review allowed and recorded as `same_session` |

## Outcome-based scope

### In

1. Versioned, reproducible model benchmark.
2. `kyro verify`: executed evidence.
3. One final review per sprint; per-task review only for high-risk tasks.
4. Three levels of process: `quick`, `standard`, `roadmap`.
5. Migration, documentation and Kyro Lens support for the above.

### Explicitly out

| Item | Why |
| --- | --- |
| Host hooks for Claude and Codex | 8.1. They need `kyro verify` to exist, and mixing them in would hide what caused a change in results. |
| General prompt diet | 8.1, one measured cut at a time. The repeated test rule helped bring full-suite runs from 9.0 to 1.3 per session, so shorter is not automatically better. Prompts touched by this plan must not grow. |
| MCP `2026-07-28` | Independent of this plan. Clients that support both eras still work. |
| Running checks through MCP | Would add remote command execution for no proven need. |
| Parallel execution or a workflow engine | Hosts already provide it. |
| New repair or remediation features | Frozen. Only fixes for history that Kyro itself wrote. |
| Bun runtime | Closed: Node stays. |

## Closed decisions with rationale

**D1. Benchmark before features.** The 7.1.0 baseline is measured first. *Tradeoff:* features start later. *Consequence:* no 8.0 claim without a comparable number.

**D2. Commands live in `validation.json` v2 as argument lists, not shell strings.** Tasks refer to checks by id and may pass test files, which must exist inside the workspace. v1 files keep working as advice and are never executed. *Tradeoff:* pipes and shell syntax need a project script. *Consequence:* no quoting or injection problems, and one place for a human to review.

**D3. Trust is per machine and bound to the digest of the check definitions.** It is stored in `~/.agents/kyro/trust.json`, approved in an interactive terminal. CI and the benchmark set `KYRO_TRUST_CHECKS_DIGEST` to the expected digest. *Tradeoff:* one approval per change to the checks. *Consequence:* cloning a repository runs nothing. The documentation must say that allowing `kyro verify` in a host's permission rules is equivalent to allowing the project's test runner.

**D4. `kyro verify <task>` runs and records in one call.** On success it writes evidence with receipts and prints the next task. `record-evidence` stays for work without executable checks and is labelled `reported`. *Rejected:* a separate run and record, which adds a call per task.

**D5. Full output stays local.** Receipts in `sprint.json` hold the check id, arguments, exit status, duration, tree digests and output hash. Output goes to the gitignored `.agents/kyro/runs/`. *Reason:* test output can contain secrets and would bloat shared state.

**D6. The final review reuses the `activeSprint.qa` record and `record-qa`.** It gains one result per criterion: `met`, `not_met` or `not_verifiable`, each with a reference. *Reason:* its freshness rules already exist and are tested. *Consequence:* the separate "QA or close" choice disappears for new sprints.

**D7. The final review is required for `standard` and `roadmap`.** A human can waive it with a reason, stored as `waived` and never shown as approved. *Tradeoff:* a mandatory step where 7.1 had an optional one, paid for by removing the per-task reviews.

**D8. High-risk tasks keep their own review.** `risk: "high"` is set at plan time for security, permissions, money, data migrations and public contracts. Dependants wait for that review. *Reason:* building on a wrong foundation is the expensive case.

**D9. The new rules are opt-in by data.** `activeSprint.process = { version: 2, level }` marks sprints planned by 8.0. Without it, 7.x rules apply. *Consequence:* no migration of live sprints. Older runtimes would misread new sprints, so shared scopes need `team.minPackageVersion: "8.0.0"`.

**D10. `nextAction` values do not change.** `review_task` is used only for high-risk tasks, and `qa_or_close` means "final review". *Reason:* Lens and other readers keep working.

**D11. `quick` skips the reviewer only when executed checks cover every criterion.** Otherwise it asks for a review or for the human's confirmation. It creates one scope, one sprint and one task in the existing format. *Consequence:* L2 and L5 hold for small work too.

## Constraints and tradeoffs

- Node ≥ 18 on Linux, macOS and Windows. Windows needs the shell route for `.cmd` shims, as `src/cli/commands/update.ts` already does; arguments that cannot be quoted safely are refused.
- Checks run outside the state-writer lock. The lock is taken only to write the result, after re-reading state.
- `plan.ts` has 988 lines and the project's ceiling is 1,000. New logic goes in new modules.
- Git reads use `--no-optional-locks` and exclude Kyro-managed paths, per the project conventions.
- No path in `kyro doctor --tokens` may exceed its current ceiling.
- Paid benchmark runs need the owner's approval of a budget (gate G1).

## Risks, failure modes and degradation

| Risk | Signal | Containment |
| --- | --- | --- |
| Kyro 8 does not beat the no-workflow control | Rule R2 fails | Stop and take the decision in G2; publish no performance claim |
| Trust step annoys users, who stay on `reported` | Share of executed receipts in our own projects | `--init` proposes checks; one approval covers all tasks |
| Weak checks give false confidence | Hidden tests fail while receipts pass | Reviewer must judge whether checks cover the criteria |
| Final review comes too late to fix cheaply | Reopened tasks and cost per sprint | D8 for risky tasks; 2–4 tasks per sprint |
| Same-session review becomes the new formality | Share of `same_session` reviews and their duration | Shown in status and Lens; delegates are the default where available |
| `quick` turns into Kyro Work again | More than 3 calls, or cost above the control | Rule R1 removes it from the release |
| Tuning to the benchmark | Development scores above held-out scores | Held-out tickets opened once, for the candidate |
| Checkpoint regression | `check:lossless-checkpoints`, `check:close-policy-compatibility` | Frozen inputs (L7); 7.x fixtures stay untouched |

## Execution blueprint

Implementation is delegated to Sol 6.2 (medium effort) or Astra 6.3 and QA to Astra, with briefs in English (T1.1 started on Sol 6.1). Maker and reviewer are always different agents. The orchestrator writes only Kyro artifacts and verifies results. Each workstream runs its focused checks; the full `npm run check` runs once per workstream, at integration.

```text
WS0 ─► WS1 ─► G1 ─► WS2 ─► WS3 ─► WS4 ─► WS5 ─► WS6 ─► G2 ─► release
                                   (Lens can start once WS3 fixes the format)
```

### WS0: clean starting point

- **Do:** land the pending local fix that recognises the 4.19.0 `wrap_up` close (`src/cli/checkpoints/sprint-close.ts`, `scripts/check-close-policy-compatibility.mjs`).
- **Gate:** `check:close-policy-compatibility` and `check:repair-integrity` pass; the working tree is clean.

### WS1: benchmark in the repository

- **Deliver** `bench/`, excluded from the npm package and listed in `check:package-contents` as forbidden:
  - Three synthetic tickets on small repositories: small, medium and large (three clean sessions). *Changed by the owner on 2026-12-26; the plan had 12.* The control passed every hidden test in six runs, so nine more of the same kind would add cost and no information. See `bench/results/2026-12-26-ticket-difficulty/README.md`.
  - One or two long, hard tickets, held out, written in WS6 before the release.
  - Hidden tests per ticket, tagged `core`, `convention` and `regression`, each validated against a reference solution and a careless one.
  - A runner that isolates HOME and the Kyro version, hides the repository from the agent, caps the budget per session and records the model, versions and commit.
  - Results as versioned summaries. Raw transcripts go to `~/.local/share/kyro-bench/`, not to a cache directory.
- **Arms:** no workflow with the two-line test rule (control), Kyro 7.1.0, Kyro 8 candidate.
- **Models:** Claude Sonnet as the primary model; one Codex model confirms the large tickets. Haiku is no longer the reference. Exact ids are pinned when the pilot starts.
- **Metrics:** hidden tests passed, cost, wall time, turns, full-suite runs, `kyro` calls and **false completion**. At the end of every session each arm returns the same JSON, `{ complete, unverified[] }`. False completion means `complete: true` while a `core` hidden test fails.
- **Pilot (changed by the owner on 2026-12-23):** a real feature in a real project, instead of one synthetic ticket per size. The project is [ghostfile](https://github.com/synapsync/ghostfile), pinned at `2a5ce69`. The feature is `ghostfile check`, built in three clean sessions:
  1. `ghostfile check <file|folder>...` fails when a photo or video still carries metadata, with a way to choose which categories count.
  2. A project policy file sets those categories; command-line options win over it.
  3. `--staged` checks the content staged in git, plus the user docs and the agent skill.
- **Pilot size:** control and 7.1.0, two repetitions: 4 runs, 12 sessions. Every run works on an isolated clone without a remote.
- **Pilot approval (owner, 2026-12-23):** `ghostfile check` as the feature and a hard limit of 40 USD in total. Owner's words: "si, ghostfile check me sirve, aprobado los 40 USD". This does not cover the full run, which still needs G1.
- **What the pilot is for:** real cost, a working runner and a usable feature. It is not a synthetic ticket and supports no claim about Kyro. Session 1 alone stands in for a medium ticket; the cost of small tickets is extrapolated and therefore rougher.
- **Pilot product:** the best implementation is reviewed and offered to ghostfile as a pull request. Merging there publishes to npm, so it needs separate approval.
- **Gate G1 (owner):** closed on 2026-12-26. The 144-run measurement is replaced by the smaller one in WS6. No budget is approved for it yet; the owner approves it before the first paid session.

### WS2: `kyro verify`

- **Deliver:**
  - `validation.json` v2: `checks[]` with `id`, `argv`, `timeoutSeconds`, `acceptsFiles`; tiers refer to check ids. v1 remains readable.
  - `kyro verify --init` proposes checks from project files; `--trust` shows the exact commands and asks; `<task>` runs and records; `--final` runs the close and integration tiers and writes the close stamp from real results.
  - Optional `task.checks[]`: `{ check, files?, covers? }`, where `covers` lists acceptance-criteria positions.
  - Optional `task.evidence.runs[]`: `{ schemaVersion, checkId, argv, exitCode, signal, timedOut, startedAt, durationMs, treeBefore, treeAfter, outputSha256 }`.
  - Errors `CHECKS_NOT_TRUSTED`, `CHECK_FAILED`, `CHECK_TIMEOUT`, following the existing envelope.
  - Reuse of a passing receipt for the same check, arguments and tree.
- **Depends on:** WS1 pilot, so the baseline is not contaminated.
- **Gate:** new `check:verify` covers pass, fail, timeout, untrusted, changed definitions, path escape, a check that edits the tree, no git, reuse, and concurrent writers; it also runs in the Windows CI job. A repository that ships its own trust file executes nothing.

### WS3: one final review

- **Deliver:**
  - `activeSprint.process`, written by `plan`.
  - For process v2, a task is satisfied by fresh passing receipts for all its checks, or by `reported` evidence that the final review must then judge. High-risk tasks still need `kyro review`.
  - `record-qa` accepts a result per criterion from a file, and refuses missing or unknown criteria. `approved` requires every criterion to be `met`; a `not_verifiable` one allows at most `approved_with_notes`, with the gap listed.
  - Reviewer identity plus `independent` or `same_session`, recorded as reported by the caller.
  - A rejected criterion reopens its task through the existing failure path.
  - `close-sprint` requires fresh final verification and a fresh review or a recorded waiver, except for `--outcome abandoned`.
  - Prompts for execute, review, QA and close rewritten for the shorter path.
- **Main touch points:** `core/status.ts`, `core/analysis.ts`, `core/qa-state.ts`, `core/active-plan.ts`, `core/verification-matrix.ts`, and the `record-qa`, `review`, `close-sprint`, `status` and `context-pack` commands.
- **Gate:** existing 7.x suites (`check:maker-checker`, `check:batch-routing`, `check:record-qa`, `check:lossless-checkpoints`) pass without weakening their assertions; a new suite covers process v2; a 7.1 sprint in progress closes under its old rules.

### WS4: process by size

- **Deliver:**
  - `quick`: one command creates the contract (objective, criteria, checks, expected files) and one finishes it (final verification, evidence, close, scope completion).
  - `standard`: one sprint without a roadmap exercise. `roadmap`: today's multi-sprint flow.
  - Forge proposes a level with a one-line reason and the user can change it. Default for `quick`: at most 2 files, no public contract, permissions, money or migration involved. For trivial edits Forge says Kyro is not needed.
  - `quick` can grow into `standard` without losing its evidence.
- **Gate:** at most 3 calls for `quick` and 12 for a 4-task `standard` sprint in scripted replays; `quick` cannot close with an uncovered criterion.

### WS5: users, teams and Lens

- **Deliver:** migration notes and `CHANGELOG`; updates to `docs/cli.md`, `maker-checker.md`, `validation-tiers.md`, `guardrails.md` and `evals.md`; a floor advisory for `team.minPackageVersion`; a coordinated Kyro Lens release that shows level, executed or reported proof, and results per criterion.
- **Gate:** Lens reads 7.x and 8.0 fixtures; a done task without a verdict is not shown as pending review under process v2; documentation and package checks pass.

### WS6: measure and decide

- **Do:**
  1. Write the one or two hard tickets. The control must fail at least one core hidden test in some calibration runs; otherwise the ticket cannot measure quality. Calibration runs use the control only, need approved budget and are excluded from the final results.
  2. Freeze the candidate, the number of repetitions and the budget.
  3. Run the three arms on the three synthetic tickets, `ghostfile-check` and the hard tickets.
- **Analyse** per ticket and report every run. With this few tickets no interval can generalise to other work; the report says so. The Codex confirmation is optional and needs its own approval.
- **Gate G2:** the rules below.

### Release decision

| Rule | Requirement | If it fails |
| --- | --- | --- |
| **R1, small and medium work** (`lantern-rota`, `dockside-pick`) | Median cost at most 1.15× the control on each ticket, and no hidden test fails that the control passes | `quick` is not released, and Forge recommends working without Kyro at that size |
| **R2, large work** (the hard tickets) | More hidden tests passed or fewer false completions than the control on every hard ticket, at no more than 1.5× the cost | No quality claim. The owner chooses between releasing 8.0 as a verification and record tool, or rethinking the sprint cycle |
| **R3, against 7.1.0** (all tickets) | No ticket scores lower, and median cost and total tokens (subagents included) are lower on every ticket | Fix or withdraw the responsible workstream; repeat |

*Rules changed on 2026-12-26 with the ticket set, before any Kyro 8 run. The earlier ones used confidence intervals over 12 tickets.* Passing R2 on one or two tickets supports a statement about those tickets only, never a general performance claim.

*R3 changed again on 2026-12-27, still before any Kyro 8 run: it compared turns, but the recorded turns leave out subagents, and Kyro 8 asks for a separate reviewer, so turns would favour it. Turns are still published, with that limit.*

## Acceptance and validation matrix

| Id | Covers | Given / When / Then | Proof |
| --- | --- | --- | --- |
| A1 | L1 | Given a failing test, when the agent runs `kyro verify T1`, then the exit is non-zero and `sprint.json` is byte-identical | `check:verify` |
| A2 | L1 | Given evidence from `record-evidence`, when status, pack or Lens show it, then it reads `reported` | `check:verify`, Lens fixture |
| A3 | L2 | Given a criterion without executed coverage or judgement, when closing, then close refuses and names it | Process v2 suite |
| A4 | L3 | Given a final verification, when a source file changes, then close refuses as stale; when only a commit is made, it does not | Process v2 suite |
| A5 | L4 | Given a cloned repository with checks and its own trust file, when running `kyro verify`, then nothing executes | `check:verify` |
| A6 | L4 | Given trusted checks, when a definition changes, then trust is required again | `check:verify` |
| A7 | L5 | Given a `quick` change, when it closes, then its scope passes `doctor --artifacts` like any other | WS4 replay |
| A8 | L6, L7 | Given 7.x checkpoints and a live 7.1 sprint, when 8.0 reads and closes them, then all verify | `check:lossless-checkpoints`, close-policy fixtures |
| A9 | Success 2 | Given a review that omits a criterion, when recording it, then `record-qa` refuses | Process v2 suite |
| A10 | Success 3 | Given scripted replays, when counting calls, then 3 and 12 are not exceeded | WS4 replay |
| A11 | Success 4 | Given a clean clone, when following `bench/README.md`, then a pilot run completes and scores | Run by QA, not by its author |
| A12 | Success 5 | Given the final report, when compared with this file's history, then the rules were not edited after the full run started | Git history |

## Forge handoff

- **Scope:** `kyro-8-proof-over-process`.
- **Objective:** Kyro executes and records the project's own checks, judges each sprint once and independently, scales its process to the change, and ships only if a versioned benchmark supports it.
- **Requirement candidates:** success outcomes 1–5, laws L1–L7, decisions D2, D3 and D6–D11.
- **Non-goals:** everything under *Explicitly out*.
- **Roadmap order:** Sprint 1 = WS0 + WS1; Sprint 2 = WS2; Sprint 3 = WS3; Sprint 4 = WS4; Sprint 5 = WS5; Sprint 6 = WS6. Each depends on the previous one because all change the same lifecycle code or the baseline.
- **Human gates:** G1 (benchmark budget) and G2 (release). Publishing, merging and version bumps need explicit approval.
- **Built with 7.1.0 rules:** this scope runs on the installed runtime and does not use unreleased 8.0 verbs on its own state.
- **Follow-up, not blocking:** the final names of the `quick` commands; hooks, prompt diet and MCP for 8.1.

## Quality gate

| Criterion | Score |
| --- | ---: |
| Thesis and causality | 15/15 |
| Grounding and evidence | 14/15 |
| Clarity and no ambiguity | 13/15 |
| Observable outcomes | 14/15 |
| Invariants and failures | 9/10 |
| Decisions and tradeoffs | 10/10 |
| Scope coherence | 9/10 |
| Executable handoff | 9/10 |
| **Total** | **93/100** |

Points withheld: trace timing cannot separate early reviews from formal ones; `quick` command names are open; benchmark cost is unknown until the pilot; the plan spans six sprints. Sources reviewed: the files and reports cited above and the linked publications. No material contradiction remains.
