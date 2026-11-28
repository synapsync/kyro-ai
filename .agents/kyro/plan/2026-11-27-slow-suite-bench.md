# Slow-suite bench: where Kyro spends test time

Date: 2026-11-27. Model under test: Claude Haiku (`--model haiku`), headless, real HOME, Kyro 6.6.1. Material and raw results: `~/.cache/kyro-tmp/bench10/` (not versioned). Trigger: a recurring user reported that Kyro "runs the whole backend suite every time it does QA" and that it takes very long.

## Design

- Fixture: bench9's warehouse CLI, first ticket (S1) only, one session per run. Scored by bench9's 29 hidden S1 tests and 19 `pre` regression tests.
- Slow suite, controlled from outside the workspace: an `--import` preload passed through `NODE_OPTIONS` delays each test file by 650 ms per test, serialized per runner, and logs every run. A full `npm test` takes about 59 s, which the agent sees in the runner's `duration_ms` line; one file takes 5–9 s. Agents can neither see nor edit the mechanism. A probe confirmed that Claude Code's Bash tool passes `NODE_OPTIONS` through.
- Four arms, 3 runs each: 12 sessions, $10.30 at API-equivalent prices.
  - No workflow.
  - Kyro Work.
  - Kyro Forge, with QA requested in the prompt.
  - The same Forge prompt plus a two-line `CLAUDE.md`: "During each task, run only the test files for the code you changed (for example `node --test test/orders.test.mjs`). Run the full suite (`npm test`) only once, at the end of the sprint, before you finish."
- Counting:
  - The number of full runs comes from the preload log, which is the ground truth.
  - The step of each full run comes from the transcript: the next Kyro write verb, or `qa` after a QA skill call. Log and transcript agree within one run per arm.

## Results (mean per session, range in parentheses)

| | No workflow | Kyro Work | Forge + QA | Forge + `CLAUDE.md` rule |
| --- | --- | --- | --- | --- |
| Full-suite runs | 5.0 (3–7) | 14.0 (11–20) | 11.0 (9–14) | 2.0 (1–3) |
| Focused runs | 3.3 | 8.3 | 3.0 | 14.7 |
| Time in tests | 6.1 min | 17.0 min | 12.8 min | 5.6 min |
| Share of session in tests | 43% | 65% | 60% | 42% |
| Session wall time | 14.2 min (10.4–17.1) | 25.8 min (22.8–30.2) | 21.7 min (18.2–26.2) | 13.3 min (11.2–15.1) |
| Hidden S1 tests passed | 96.6% | 89.7% | 93.1% | 94.3% |
| Cost | $0.64 | $1.02 | $0.86 | $0.90 |

Full runs by step, summed over the three runs:
- Work: task 40, plan 2, close 1.
- Forge: task 29, QA 2, close 2. QA ran once in each run.
- Forge with the rule: task 2, plan 1, QA 1, close 1.

## Findings

1. **Kyro multiplies full runs even when the suite is visibly slow.** Kyro sessions run the full suite 2–3× as often as no workflow. Tests then take 60–65% of a Kyro session, and sessions last 53% (Forge) to 82% (Work) longer than without a workflow. The ranges do not overlap.
2. **Most full runs happen inside tasks, not in QA.** 88–93% happen during task execution. QA ran the full suite in two of its three invocations, and close about once. QA is the visible step, but it is not where most of the time goes. No QA failed, so re-QA did not occur.
3. **A two-line project rule removed most of the waste.** In Forge + QA it cut full runs from 11 to 2, test time from 12.8 to 5.6 min, and session time from 21.7 to 13.3 min, on par with no workflow; the ranges do not overlap. Kyro's own task prompt already says "focused by default" and had no such effect.
4. **No sign of lost quality.** Every hidden-test failure in every arm is the same set of core tests: re-reserving a backordered order and the three-shipment limit. That set also fails in Work runs with 20 full runs. Regressions are 0 everywhere and own tests pass everywhere.

## Limits

- Three runs per arm, one ticket, Haiku only, headless with self-approval. A suite that takes minutes, or a larger model, may behave differently.
- The rule arm confounds two things: placement (always-loaded project instructions) and phrasing (explicit, with a project-specific example command). A Kyro prompt cannot carry a project-specific example.
- Bash timeouts were raised (`BASH_DEFAULT_TIMEOUT_MS=300000`) so that no run was cut. With the default 2-minute timeout, a slow suite also causes killed runs and retries.
- With a suite of 5 minutes, the same counts would mean about 55 minutes of full runs per ticket for Forge and about 10 with the rule. That is arithmetic, not a measurement.

## Consequence

- Users with slow suites can apply the rule in their project instructions now.
- Proposed Kyro fix (6.7.0):
  - State the explicit rule in the parts of Kyro that load at the start of every Forge and Work session, not only in the lazily loaded validation protocol.
  - Run the full suite once on the final state, at close or in CI.
  - Let QA reuse close validation when the code has not changed.
- Before release, measure the fix with this harness on an isolated install. If the prompt-level rule does not reach the rule arm's numbers, fall back to an opt-in Kyro-managed block in the project's AGENTS.md or CLAUDE.md.
