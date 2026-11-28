# bench10 v2: slow-suite benchmark of the Kyro 7.0.0 candidate

- **Date:** 2026-11-28
- **Round 1 candidate (`forge-v7`, diagnostic):** `kyro-ai-7.0.0.tgz` packed from `develop` at `821dc02` plus the 7.0.0 release metadata (sha256 `bfb26d94bd70fea8eb1950b48ed2098c2aecd0a8388ef595c34ed607ff5dc148`, kept as `kyro-ai-7.0.0-r1.tgz`)
- **Round 2 candidate (`forge-v7r2`, remediated):** the same tree plus the four Round 2 remediations below, still uncommitted (sha256 `74a3211527d5a87004411aea12345b9d73f56e4bbd68dc97a57cc4ee07395973`)
- **Baseline:** the 12 runs of 2026-11-27 (arms `none`, `work`, `forge`, `forge-rule`; Kyro 6.6.1), unchanged
- **New runs:** `none-rule` r1–3, `forge-v7` r1–3 and `forge-v7r2` r1–3
- **Harness:** `~/.cache/kyro-tmp/bench10/` (outside the repository)

## Result

**Round 2 meets the main Phase 6 target; several secondary targets are still not met.** Without a custom `CLAUDE.md`, `forge-v7r2` averaged **1.3 full-suite runs per session** (2, 1, 1; median 1) against a target of at most 2 and a goal of 1. No full suite ran during task execution. The final tree was validated in 3/3 runs and all 3 sprints closed. Turns (≤ 48), input tokens (≤ 7.0 M), API time (≤ 348 s) and cost (≤ 0.68 USD) miss their absolute targets.

Round 1 (`forge-v7`) failed the main target (9.0 full-suite runs; one sprint left open) and is kept below as engineering history.

| Phase 6 criterion | Target | `forge-v7r2` (mean / median) | `forge-v7` Round 1 | `forge` 6.6.1 | `forge-rule` 6.6.1 | Met by Round 2 |
| --- | --- | --- | --- | --- | --- | --- |
| Full-suite runs per session | ≤ 2 (goal 1.0) | 1.3 / 1.0 | 9.0 / 11.0 | 11.0 / 10.0 | 2.0 / 2.0 | yes (3/3 runs ≤ 2; goal met by median, not by mean) |
| `finalTreeValidated` on every run | 3/3 | 3/3 | 3/3 | 3/3 | 2/3 | yes |
| Turns | below both 6.6.1 arms; ≤ 48 | 54.0 / 50.0 | 82.7 / 68.0 | 78.3 / 77.0 | 71.0 / 74.0 | partly (below both; above 48) |
| Input tokens (M) | below both; ≤ 7.0 | 9.14 / 8.67 | 9.65 / 9.23 | 10.15 / 8.89 | 10.60 / 10.43 | partly (below both; above 7.0) |
| Session wall time (s) | below both; ≤ 690 | 677 / 704 | 1049 / 1154 | 1300 / 1238 | 796 / 809 | partly (below both; mean ≤ 690, median 704) |
| API time (s) | ≤ 348 | 413 / 426 | 401 / 410 | 401 / 392 | 430 / 421 | no |
| Cost (USD) | below both; ≤ 0.68 | 0.82 / 0.82 | 0.81 / 0.82 | 0.86 / 0.82 | 0.90 / 0.86 | no (mean below both, median equal to `forge`; above 0.68) |
| Sprint closed (added in Round 2) | 3/3 | 3/3 | 2/3 | 3/3 | 3/3 | yes |

With n = 3 per arm and ranges that overlap widely, differences of a few percent are noise. Full-suite runs, test wall time and test share are the changes whose ranges overlap with neither Round 1 nor `forge` 6.6.1 (full runs 1–2 against 3–13 and 9–14).

## Round 2 remediations

| # | Round 1 finding | Change in the Round 2 candidate |
| --- | --- | --- |
| 1 | The focused-test rule was absent from the first turns and from `plan` output, and sat near the bottom of packs and briefs | A `Testing rule:` line in the `kyro-forge` stub; one rule line in the Forge router, orchestrator and `sprint-forge` skill; sprint-mode `plan --from` prints `Validation policy:` before its summary (`data.validationPolicy`); `context-pack` (text and JSON) and the `Next task` brief put the policy first; planning guidance bans unscoped full-suite runners in task criteria |
| 2 | One run stopped after the QA report | The `kyro-qa` stub, `commands/qa.md` and `qa-review` say to resume `qa-or-close` inside Forge |
| 3 | `INIT` paraphrased ticket edge cases away | `INIT.md` requires requirements and scenarios to preserve every explicit rule, invariant, limit and edge case |
| 4 | `check:original-incident-release` asserted files that 6.6.0 removed from the tarball | The stale installed-asset assertions are gone (339 assertions pass) |

## Methodology

- One headless Claude Code 2.1.332 session per run, model `haiku` (`claude-haiku-5-5`), Node 26.12.0, budget cap 5 USD, on the first ticket of the bench9 brownfield fixture (WH-212, partial shipments).
- The fixture suite (91 tests in 13 files) is slowed to about 59 s per full run by an `NODE_OPTIONS` preload that also logs every test runner outside the workspace. Test counts and times come from that log; lifecycle steps and QA calls come from the session transcript.
- A FULL run executed at least 80 % of the test files present in the final workspace; anything else is focused.
- Hidden tests (29, ticket S1) and regression tests (`pre`) are scored after the session, without the slowdown.

| Arm | Workflow | Extra instruction | Runs |
| --- | --- | --- | --- |
| `none` | none | none | 2026-11-27 |
| `none-rule` | none | 2-line `CLAUDE.md` rule | 2026-11-28 |
| `work` | Kyro Work 6.6.1 | none | 2026-11-27 |
| `forge` | Kyro Forge + QA 6.6.1 | none | 2026-11-27 |
| `forge-rule` | Kyro Forge + QA 6.6.1 | 2-line `CLAUDE.md` rule | 2026-11-27 |
| `forge-v7` | Kyro Forge + QA 7.0.0, Round 1 candidate | **none** | 2026-11-28 |
| `forge-v7r2` | Kyro Forge + QA 7.0.0, Round 2 candidate | **none** | 2026-11-28 |

The rule asks the agent to run only changed test files during each task and the full suite once at the end.

## v2 harness fixes

1. **Symmetric control.** `none-rule` is the `none` prompt plus exactly the `CLAUDE.md` that `forge-rule` writes, so workflow overhead is compared with and without the rule.
2. **`close-val` attribution.** A full run followed by `kyro close-validation --record` is attributed to `close-val` instead of leaking into `task` or `close`. Only `--record` counts: the read-only check that QA runs first would otherwise split the attribution. Arms without a workflow report `n/a`.
3. **`finalTreeValidated` (`finalVal`).** True when a FULL run started after the newest modification time of `src/`, `bin/`, `test/` (Markdown excluded) and `package.json`. The value is captured before scoring (for 2026-11-27 runs it is read from the untouched workspaces).
   - `forge-rule-r3` evaluates to **NO**: its QA step added two tests to `test/reservations.test.mjs` and re-ran only that file; the last full run predates the edit.
   - A weaker "any test (full or focused) after the last edit" definition scores that run **yes**, so it is reported beside `finalVal` and not used as the verdict.
   - The edit was made by a `python3` heredoc, so an `Edit`/`Write` transcript scan never sees it. The transcript order is kept only as a cross-check.
4. **Input tokens** are the sum of input, cache-creation and cache-read tokens in `modelUsage`. Subagent sidechain transcripts are read when present (none of the 21 runs spawned one).
5. **Isolated 7.0.0 install.** The tarball is installed into its own npm prefix and its runtime into its own `HOME`. `.agents` in each `forge-v7` and `forge-v7r2` workspace is bootstrapped by the 7.0.0 CLI (`install --scope workspace --init-workspace --agent standard`, per-run `HOME`) before the baseline commit.
6. **Skill isolation.** Copying the 7.0.0 skills into `<workspace>/.claude/skills` does not work: personal skills take precedence over project skills, and a two-turn probe loaded the host's 6.6.1 `kyro-forge`. Both 7.0.0 arms therefore run the Claude process in a private `bubblewrap` mount namespace where `~/.agents/kyro/current`, the canonical `~/.agents/skills/kyro-*` and the global `kyro-ai` package resolve to the candidate, `kyro-work` is hidden (7.0.0 prunes it), and `~/.agents` and `~/.claude/skills` are read-only. Authentication, user settings and the user `CLAUDE.md` are the same as in the other arms. A second probe confirmed the 7.0.0 router, CLI and manifest; each run records and enforces `7.0.0` for `kyro --version`, the skill `runtimeVersion` and the manifest `packageVersion`. All transcripts of the six runs report `Runtime package: 7.0.0`. The host runtime hashes were identical before and after.
7. **Round 2 arm.** `forge-v7r2` uses the same prompt, sandbox script and scoring as `forge-v7`. The candidate directory was rebuilt (prefix and home) from the Round 2 tarball, so `run.sh` now refuses a `forge-v7` run instead of mislabelling the new candidate; `forge-v7-r1..3` results and workspaces are untouched. `run.sh` also requires the `Testing rule:` line in the skill resolved inside the sandbox.
8. **Sprint closed.** `summary.cjs` reports a Forge sprint as closed when `sprint.json` has `activeSprint === null` and at least one ledger entry.

## Per-run results

### Tests

| Run | Full runs (log) | Focused runs (log) | Steps of full runs (transcript) | Test wall s | `finalVal` | Any test after last edit |
| --- | --- | --- | --- | --- | --- | --- |
| none-r1 | 7 | 7 | n/a:7 | 529 | yes | yes |
| none-r2 | 3 | 3 | n/a:3 | 232 | yes | yes |
| none-r3 | 5 | 0 | n/a:4 | 331 | yes | yes |
| none-rule-r1 | 2 | 8 | n/a:2 | 297 | yes | yes |
| none-rule-r2 | 2 | 6 | n/a:1 | 388 | yes | yes |
| none-rule-r3 | 1 | 28 | n/a:3 | 332 | yes | yes |
| work-r1 | 20 | 2 | task:19 close:1 | 1318 | yes | yes |
| work-r2 | 11 | 11 | plan:1 task:10 | 902 | yes | yes |
| work-r3 | 11 | 12 | plan:1 task:11 | 847 | yes | yes |
| forge-r1 | 9 | 2 | task:7 qa:1 close:1 | 671 | yes | yes |
| forge-r2 | 10 | 7 | task:10 | 745 | yes | yes |
| forge-r3 | 14 | 0 | task:12 qa:1 close:1 | 891 | yes | yes |
| forge-rule-r1 | 3 | 8 | plan:1 qa:1 | 368 | yes | yes |
| forge-rule-r2 | 2 | 20 | task:1 close:1 | 411 | yes | yes |
| forge-rule-r3 | 1 | 16 | task:1 | 236 | **NO** | yes |
| forge-v7-r1 | 11 | 0 | task:11 after-close:1 | 723 | yes | yes |
| forge-v7-r2 | 3 | 13 | task:2 close-val:1 | 314 | yes | yes |
| forge-v7-r3 | 13 | 0 | task:10 close-val:1 qa:2 | 833 | yes | yes |
| forge-v7r2-r1 | 2 | 12 | plan:1 | 259 | yes | yes |
| forge-v7r2-r2 | 1 | 18 | review:1 | 281 | yes | yes |
| forge-v7r2-r3 | 1 | 12 | close-val:1 | 206 | yes | yes |

Log and transcript counts differ by one or two in some runs (a command that failed to start, or one command line that starts several runners); the log is authoritative. `qa` covers every full run between a QA skill call and the next Kyro write verb, including remediation of QA findings.

The Round 2 step labels come from the next write verb and mislead here. By inspection of the transcripts and logs: r1 ran one baseline suite before any edit (`plan`) and one at sprint close (a redirected subshell that the transcript classifier does not count); r2 ran one at close, chained after the last `kyro review` (`review`); r3 ran one at close (`close-val`). All three recorded the close stamp before calling QA, and no QA step ran the full suite.

### Time, tokens, cost and quality

| Run | Session wall s | Non-test wall s | API s | Turns | Input M | Cost USD | Hidden S1 | `pre` regressions | Own tests | QA skill calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| none-r1 | 905 | 376 | 366 | 36 | 5.33 | 0.61 | 29/29 | 0 | pass | 0 |
| none-r2 | 621 | 389 | 355 | 94 | 6.40 | 0.66 | 26/29 | 0 | pass | 0 |
| none-r3 | 1027 | 696 | 378 | 42 | 6.04 | 0.65 | 29/29 | 0 | pass | 0 |
| none-rule-r1 | 608 | 311 | 300 | 29 | 4.23 | 0.48 | 29/29 | 0 | pass | 0 |
| none-rule-r2 | 916 | 528 | 509 | 102 | 8.79 | 0.89 | 29/29 | 0 | pass | 0 |
| none-rule-r3 | 778 | 446 | 438 | 44 | 7.03 | 0.70 | 29/29 | 0 | pass | 0 |
| work-r1 | 1814 | 496 | 467 | 68 | 11.38 | 0.96 | 26/29 | 0 | pass | 0 |
| work-r2 | 1461 | 559 | 525 | 73 | 11.99 | 1.02 | 26/29 | 0 | pass | 0 |
| work-r3 | 1370 | 523 | 495 | 78 | 13.32 | 1.07 | 26/29 | 0 | pass | 0 |
| forge-r1 | 1090 | 419 | 392 | 103 | 8.89 | 0.82 | 29/29 | 0 | pass | 1 |
| forge-r2 | 1572 | 827 | 492 | 77 | 13.56 | 1.10 | 26/29 | 0 | pass | 1 |
| forge-r3 | 1238 | 347 | 319 | 55 | 8.00 | 0.67 | 26/29 | 0 | pass | 1 |
| forge-rule-r1 | 809 | 441 | 421 | 74 | 8.17 | 0.79 | 26/29 | 0 | pass | 1 |
| forge-rule-r2 | 907 | 496 | 465 | 74 | 13.19 | 1.06 | 27/29 | 0 | pass | 1 |
| forge-rule-r3 | 672 | 436 | 404 | 65 | 10.43 | 0.86 | 29/29 | 0 | pass | 1 |
| forge-v7-r1 | 1154 | 431 | 410 | 68 | 9.23 | 0.82 | 26/29 | 0 | pass | 1 |
| forge-v7-r2 | 701 | 387 | 362 | 55 | 8.43 | 0.73 | 26/29 | 0 | pass | 1 |
| forge-v7-r3 | 1291 | 458 | 432 | 125 | 11.28 | 0.87 | 26/29 | 0 | pass | 2 |
| forge-v7r2-r1 | 704 | 445 | 430 | 50 | 8.67 | 0.82 | 26/29 | 0 | pass | 1 |
| forge-v7r2-r2 | 722 | 441 | 426 | 65 | 11.05 | 0.91 | 29/29 | 0 | pass | 1 |
| forge-v7r2-r3 | 604 | 398 | 382 | 47 | 7.70 | 0.73 | 25/29 | 0 | pass | 1 |

## Per-arm aggregates

Mean / median, n = 3 per arm.

| Metric | none | none-rule | work 6.6.1 | forge 6.6.1 | forge-rule 6.6.1 | forge-v7 (R1) | forge-v7r2 (R2) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Full-suite runs | 5.0 / 5.0 | 1.7 / 2.0 | 14.0 / 11.0 | 11.0 / 10.0 | 2.0 / 2.0 | 9.0 / 11.0 | 1.3 / 1.0 |
| Focused runs | 3.3 / 3.0 | 14.0 / 8.0 | 8.3 / 11.0 | 3.0 / 2.0 | 14.7 / 16.0 | 4.3 / 0.0 | 14.0 / 12.0 |
| Test wall s | 364 / 331 | 339 / 332 | 1022 / 902 | 769 / 745 | 338 / 368 | 623 / 723 | 249 / 259 |
| Test share of session % | 42.7 / 37.3 | 44.6 / 42.7 | 65.4 / 61.8 | 60.3 / 61.5 | 42.0 / 45.3 | 57.3 / 62.6 | 36.6 / 36.8 |
| Session wall s | 851 / 905 | 767 / 778 | 1548 / 1461 | 1300 / 1238 | 796 / 809 | 1049 / 1154 | 677 / 704 |
| Non-test wall s | 487 / 389 | 428 / 446 | 526 / 523 | 531 / 420 | 458 / 441 | 426 / 431 | 428 / 441 |
| API time s | 366 / 366 | 416 / 438 | 496 / 495 | 401 / 392 | 430 / 421 | 401 / 410 | 413 / 426 |
| Turns | 57.3 / 42.0 | 58.3 / 44.0 | 73.0 / 73.0 | 78.3 / 77.0 | 71.0 / 74.0 | 82.7 / 68.0 | 54.0 / 50.0 |
| Input tokens M | 5.92 / 6.04 | 6.68 / 7.03 | 12.23 / 11.99 | 10.15 / 8.89 | 10.60 / 10.43 | 9.65 / 9.23 | 9.14 / 8.67 |
| Cost USD | 0.64 / 0.65 | 0.69 / 0.70 | 1.02 / 1.02 | 0.86 / 0.82 | 0.90 / 0.86 | 0.81 / 0.82 | 0.82 / 0.82 |
| Hidden S1 pass % | 96.6 / 100 | 100 / 100 | 89.7 / 89.7 | 93.1 / 89.7 | 94.3 / 93.1 | 89.7 / 89.7 | 92.0 / 89.7 |
| `pre` regressions | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Own tests pass | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| QA ran | 0/3 | 0/3 | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| QA skill calls (total) | 0 | 0 | 0 | 3 | 3 | 4 | 3 |
| `finalTreeValidated` | 3/3 | 3/3 | 3/3 | 3/3 | 2/3 | 3/3 | 3/3 |
| Sprint closed | n/a | n/a | not measured | 3/3 | 3/3 | **2/3** | **3/3** |

Full-suite runs by step, summed per arm (transcript): `work` task 40, plan 2, close 1; `forge` task 29, qa 2, close 2; `forge-rule` task 2, plan 1, qa 1, close 1; `forge-v7` task 23, close-val 2, qa 2, after-close 1; `forge-v7r2` plan 1, review 1, close-val 1 (see the note under the per-run table).

## Round 2: `forge-v7r2` against the other arms

Change in mean / median.

| Metric | vs `forge` 6.6.1 | vs `forge-rule` 6.6.1 | vs `forge-v7` Round 1 | vs `none-rule` |
| --- | --- | --- | --- | --- |
| Full-suite runs | −88 % / −90 % | −33 % / −50 % | −85 % / −91 % | −20 % / −50 % |
| Session wall | −48 % / −43 % | −15 % / −13 % | −35 % / −39 % | −12 % / −10 % |
| Turns | −31 % / −35 % | −24 % / −32 % | −35 % / −26 % | −7 % / +14 % |
| Input tokens | −10 % / −2 % | −14 % / −17 % | −5 % / −6 % | +37 % / +23 % |
| API time | +3 % / +9 % | −4 % / +1 % | +3 % / +4 % | −1 % / −3 % |
| Cost | −5 % / 0 % | −9 % / −5 % | +2 % / 0 % | +19 % / +17 % |

### Round 2 takeaways

1. **The rule now arrives in time.** The task policy appeared in a tool result at sprint planning in 3/3 runs (Round 1: 1/3 runs ever saw it). No run received a `[validation-tier]` warning (Round 1: 3/3), no archived task criterion names the aggregate suite, and focused runs rose from 4.3 to 14.0.
2. **The wall-time saving is test time.** Test wall time fell from 623 s (Round 1) and 769 s (`forge` 6.6.1) to 249 s, while non-test wall time stayed at the Round 1 level (428 s against 426 s). API time and cost did not improve against Round 1; turns did (54.0 against 82.7).
3. **All sprints closed, but the QA report is still often skipped.** All three runs called `kyro-qa`, read the new continuation text and closed. Only r1 wrote the `# QA Certification` report. r2 states in its final message that it "did not write the full QA markdown report"; r3 reports `APPROVED WITH NOTES` without having written one. Closing after QA is fixed; a complete certification is not guaranteed (1/3 here and 1/3 in Round 1).
4. **Hidden quality is not demonstrably better.** r2 passes 29/29. r1 and r3 fail the same three `[core]` tests as Round 1: a `backordered` order that is reserved again becomes `reserved`, so the next reserve is refused with `WH-ORD-001`. r3 also fails one `[convention]` test (two data migrations instead of one). The requirements in the three Round 2 scopes follow the ticket wording closely, but the ticket does not state that invariant explicitly, so the `INIT` change cannot fix it by itself. The 92.0 % mean stays below `forge` (93.1 %), `forge-rule` (94.3 %) and `none-rule` (100 %); n = 3.
5. **New side observation: the solo fast path was not used.** No Round 2 run called `record-evidence --review` (0/18 tasks); each used separate `record-evidence` and `review` calls. Round 1 used it in two runs. The `execute-task.md` paragraph about it did not change. All three runs truncated the first task pack, where the `--review` recipe sits near the bottom; this is a plausible cause, not a verified one.
6. **Planning still over-splits.** The sprints had 6, 5 and 7 tasks; r1 and r3 got `[sizing]` warnings and kept them.
7. **The control without a workflow is still cheaper.** Against `none-rule`, Round 2 is faster and runs the suite less, but uses 37 % more input tokens and costs 19 % more (means), with lower hidden pass.

## Round 1 (history): `forge` 6.6.1 vs `forge-v7` 7.0.0 (no custom `CLAUDE.md`)

| Metric | Change in mean | Change in median |
| --- | --- | --- |
| Full-suite runs | 11.0 → 9.0 (−18 %) | 10 → 11 |
| Session wall | −19 % | −7 % |
| Turns | +6 % | −12 % |
| Input tokens | −5 % | +4 % |
| API time | 0 % | +5 % |
| Cost | −6 % | 0 % |
| Hidden S1 pass | 93.1 → 89.7 % | 89.7 → 89.7 % |

### Round 1 takeaways

1. **No reliable improvement in full-suite discipline.** Two runs (11 and 13 full runs) behaved like 6.6.1: they used `npm test` as the debugging loop during implementation and never ran a focused file. The third (3 full runs, 13 focused) behaved as designed. `forge-rule` (6.6.1 plus two lines in `CLAUDE.md`) is still far better at 2.0.
2. **The per-task policy usually did not reach the model.** The `Task tier: run ONLY focused test files…` line appeared in a tool result only in `forge-v7-r2`, the compliant run.
   - `forge-v7-r1` implemented every task before reading any task pack or next-task brief, and read `execute-task.md` only through a `grep` for command lines.
   - `forge-v7-r3` truncated the task pack (`head -c 3000`) and the next-task brief (`head -c 800`). The policy comes after the long fields in both, so it was cut. This run did read the "focused by default" sentence in `execute-task.md` and still ran the full suite.
3. **Plan-time advisories were seen and mostly ignored.** All three runs received `[sizing]` and `[validation-tier]`. All three kept more than 5 tasks (6, 7 and 9, the last including one emergent task). Only `forge-v7-r2` removed the aggregate suite from its task criteria; r1 and r3 kept `npm test` in acceptance criteria.
4. **New features that worked.** `record-evidence --review` was used for every task in r1 (6/6) and r2 (7/7), not in r3. All three recorded a close-validation stamp (r3 only after its first QA pass, although the router asks for it before QA), and no QA audit ran the full suite itself (the two `qa` runs in r3 are remediation of a QA finding, materialised as an emergent task). Every final tree was validated.
5. **Possible regression: stop after QA.** `forge-v7-r2` ended its turn with the QA report (`APPROVED WITH NOTES`) while the sprint was still active at `qa_or_close`. All six 6.6.1 Forge runs closed. One occurrence does not establish a cause; the fixed report format of the rewritten `qa-review` is a plausible suspect worth testing. Its lower cost, time and full-suite count describe an incomplete cycle.
6. **Hidden quality.** All three `forge-v7` runs fail the same three tests. The inspected assertion is the same in every failing run of every arm: a backordered order that is reserved again must stay `backordered`, and the implementation returns `reserved`. It is one design reading of the ticket: it was missed by 10 of 12 workflow runs (`work`, `forge`, `forge-rule`, `forge-v7`) and 1 of 6 runs without a workflow. The sample is too small to call a cause, but `forge-v7` did not recover the quality gap.
7. **The symmetric control matters.** The rule alone, without a workflow, gives 1.7 full runs, 767 s, 6.68 M tokens, 0.69 USD and 100 % hidden pass. Against it, `forge-v7` costs 37 % more wall time, 44 % more input tokens and 17 % more money (means).

### Round 1 follow-ups (addressed in Round 2 except where noted)

- Print the validation policy first, not last, in the task pack, the next-task brief and the `plan` output, so truncated reads keep it.
- State the rule in `execute-task.md` and the Forge router as a prohibition tied to the project's aggregate command, or make an aggregate suite in task criteria block planning instead of warning.
- Make the post-QA continuation explicit (`APPROVED*` inside Forge continues to close) and add it to this benchmark as a pass criterion.
- Re-run `forge-v7` after any change, with more than 3 repetitions. (Re-run as `forge-v7r2`, still with 3 repetitions.)
- Round 2 did not make an aggregate suite in task criteria block planning: `validation-tier` stays advisory by contract.

## Open follow-ups (not implemented)

- Require the QA report before `close-sprint` inside Forge, or add its presence to the benchmark pass criteria.
- Put the `--review` recipe near the top of the task pack, like the validation policy, and re-measure.
- Close the remaining gap on API time, input tokens, cost and turns; API time and cost are flat across Forge arms.
- Repeat with more than 3 repetitions and a second ticket.

## Limits

- n = 3 per arm, one ticket, one small model. Ranges overlap in most metrics.
- 2026-11-27 runs ran 4 and 8 at a time; 2026-11-28 runs ran 3 at a time on a different day, so API time is not strictly comparable. Round 2 ran its three sessions together, without `none-rule` sessions beside them.
- Round 2 was designed against the failures observed in Round 1 on this same ticket and fixture, so it may fit them better than it would fit unseen work.
- `forge-v7` and `forge-v7r2` differ from the other arms in their isolation: read-only Kyro and skill directories and no `kyro-work` entry in the skill list.
- The slowdown models a slow shared-database suite; test counts are estimated by pattern.
- A focused run that covers the whole change counts against `finalVal`, which requires a full run by design.

## Reproduce

```bash
cd ~/.cache/kyro-tmp/bench10
./run.sh <none|none-rule|work|forge|forge-rule|forge-v7r2> <rep>   # refuses an existing id (and `forge-v7`, history only)
for r in 1 2 3; do ./run.sh forge-v7r2 $r & done; wait           # how Round 2 ran (new ids only); drive-v2.sh drove Round 1
node summary.cjs                                                 # plain tables; add --md for Markdown
```

The v1 scripts are kept as `run.sh.v1`, `summary.cjs.v1` and `DESIGN.md.v1`, and the Round 1 versions as `*.v2r1`. The full Round 1 output is in `summary-v2.txt`; the output with both rounds is in `summary-v2-r2.txt`. The `work`, `forge` and `forge-rule` arms use the host runtime, so they reproduce 6.6.1 only while the host stays on 6.6.1.
