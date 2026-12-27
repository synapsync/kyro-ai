---
title: 'kyro-8-proof-over-process — Sprint 1: Versioned benchmark and ghostfile pilot'
date: '2026-12-26'
scope: 'kyro-8-proof-over-process'
sprint: 1
slug: 'benchmark-and-pilot'
outcome: 'shipped'
type: 'sprint-archive'
---

# Sprint 1: Versioned benchmark and ghostfile pilot

> Closed: 2026-12-26
> Outcome: shipped

## Objective

A reproducible benchmark lives in the repository, has been proven by a paid pilot on a real ghostfile feature, and has its full ticket set ready.

## Git range

- Branch: feat/kyro-8-proof-over-process
- Start commit: 9b2fbdb1fa7c0f6a512510f01ec040b6409fd054
- End commit: c07cda40afebf6d0cc06f647ef23655352a5f56b

## Definition of Done

- All tasks done with evidence and an independent verdict
- G1: the owner has approved or rejected the budget for the full run, and the decision is recorded
- npm run check passes once at integration
- No held-out ticket has been run with a model

## Phases

### P1 — Runner and pilot ticket

> Everything needed for the pilot works without spending on a model.

#### T1.1: Benchmark runner with isolation, scoring and summaries

**Status**: done

**Description**: Create bench/ with a runner that takes ticket, arm, model and repetition; prepares an isolated clone without a remote; runs one clean headless session per ticket stage on the same working tree; scores with hidden tests; and writes a versioned summary. Include a fake agent so the whole path is testable offline.

**Evidence**:
- Summary: Benchmark runner in bench/: isolation, three arms, hidden-test evaluator, call counters, journal, saved trees with rescore, shared campaign budget and free prepare command. Two reviews rejected earlier versions; all their findings are closed.
- Validation: node scripts/check-bench.mjs: exit 0
- Validation: npm run check:package-contents: exit 0, 514 files, bench/ excluded
- Validation: bench/run.mjs prepare on ghostfile 2a5ce69: none-rule and kyro-7.1 pass, 12/12 public tests
- Files changed: `bench/README.md`, `bench/run.mjs`, `scripts/check-bench.mjs`, `scripts/check-package-contents.mjs`, `scripts/lib/check-steps.mjs`, `package.json`
- Notes: Not verified without a paid call: sign-in, real Claude stream, provider cost and a real Forge session.

**Verdict**: pass

---
#### T1.2: ghostfile check ticket with hidden tests

**Status**: done

**Description**: Write the pilot ticket: three stage prompts, hidden tests tagged core, convention and regression, one reference solution and one careless solution, on ghostfile pinned at 2a5ce69.

**Evidence**:
- Summary: ghostfile check ticket: three stage prompts, 23 hidden tests, requirements map, reference and careless solutions, pinned at 2a5ce69.
- Validation: bench/run.mjs validate on ghostfile-check: exit 0; reference 7/7, 6/6, 10/10; careless fails 3, 3 and 4 tests
- Validation: ghostfile npm test with the reference (maker): 14/14, 15/15, 19/19
- Validation: mutation that deletes its working directory: 11 failed, 12 passed, 0 error (repeated by the orchestrator)
- Files changed: `bench/tickets/ghostfile-check/ticket.json`, `bench/tickets/ghostfile-check/requirements-map.md`

**Verdict**: pass

---
### P2 — Pilot and full ticket set

> Know the real cost and have the tickets for the final measurement.

#### T1.3: Run the pilot and report its cost

**Status**: done

**Description**: GATE: starts only after the owner approves the pilot budget. Run none-rule and kyro-7.1 twice each on ghostfile-check (4 runs, 12 sessions), then report the results and an estimate for the full run.

**Evidence**:
- Summary: Pilot run on the owner's monthly plan: 4 valid runs (none-rule and kyro-7.1, twice each) plus one run invalidated by a harness fault, 4.97 of 40 USD. All valid runs scored 23/23; kyro-7.1 averaged 1.45 USD against 0.72. Estimate for 144 runs: 76-112 USD at pilot difficulty, about 225 if tickets cost twice as much. Best implementation: none-rule r1, by hidden tests and a blind review.
- Validation: node scripts/check-bench.mjs: exit 0
- Validation: prepare with the real Claude binary, none-rule and kyro-7.1: exit 0; exit 1 when the original permission fault is reintroduced
- Validation: Independent recalculation of every report figure from the raw records: no material difference
- Files changed: `bench/results/2026-12-24-ghostfile-pilot/README.md`, `bench/results/2026-12-24-ghostfile-pilot/runs.json`, `bench/results/2026-12-24-ghostfile-pilot/best-as-produced.diff`, `bench/README.md`, `bench/lib/runner.mjs`, `bench/lib/session.mjs`, `bench/lib/metrics.mjs`, `bench/lib/prepare-session.mjs`, `scripts/check-bench.mjs`
- Notes: kyro-7.1 r1 recorded 0 Kyro calls because of a counter fault fixed later; about 78 were reconstructed from its transcript.

**Verdict**: pass

---
#### T1.4: Three synthetic tickets and their difficulty test

**Status**: done

**Description**: Write one small, one medium and one large (three stages) ticket, measure their difficulty with the control arm, and record what they can and cannot measure.

**Evidence**:
- Summary: Three synthetic tickets with mutants, and a difficulty test: the control passed every hidden test in 6 runs for 0.84 of 6 USD, so the owner dropped the other nine tickets.
- Validation: node scripts/check-bench.mjs: exit 0
- Validation: npm run check: 81 of 81 steps passed (2026-12-26)
- Validation: Full mutant matrix: every mutant caught by its witness, 0 evaluator errors (maker's run)
- Validation: Six paid runs completed, 65 hidden tests each repetition, all passed
- Files changed: `bench/tickets/lantern-rota/ticket.json`, `bench/tickets/dockside-pick/ticket.json`, `bench/tickets/waybill-ledger/ticket.json`, `bench/lib/score-pool.mjs`, `bench/lib/record.mjs`, `bench/results/2026-12-26-ticket-difficulty/README.md`, `bench/results/2026-12-26-ticket-difficulty/runs.json`, `bench/README.md`, `scripts/check-bench.mjs`
- Notes: Two independent reviews failed the tickets for untested sentences and a name leak; all findings were fixed. The last fix was checked by the orchestrator, not by a third review.

**Verdict**: pass

---

## Unfinished work

_None — every task is done with a passing verdict._

## Learnings

- Measure ticket difficulty with one cheap control run before writing a full ticket set.
- Repeated general review rounds cost more time than the defects they found late; use one review at the end of a block.

## Resolved Debt

_No debt resolved in this sprint._

## Recommendations for Sprint 2

- Build kyro verify first and measure the call count and cost against the pilot.
- Write one or two hard held-out tickets in sprint 6; the control must fail some calibration runs.
