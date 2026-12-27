---
title: 'kyro-8-proof-over-process — Sprint 2: kyro verify: executed evidence'
date: '2026-12-27'
scope: 'kyro-8-proof-over-process'
sprint: 2
slug: 'kyro-verify'
outcome: 'shipped'
type: 'sprint-archive'
---

# Sprint 2: kyro verify: executed evidence

> Closed: 2026-12-27
> Outcome: shipped

## Objective

Kyro runs the project's declared and trusted checks itself and stores a receipt bound to the code tree it ran on.

## Git range

- Branch: feat/kyro-8-proof-over-process
- Start commit: c07cda40afebf6d0cc06f647ef23655352a5f56b
- End commit: 9f49290338fcb484824dee1a0c1eb33a2ae64ff8

## Definition of Done

- All tasks done with evidence and an independent verdict
- One independent review of the whole sprint, T2.1 trust and execution first
- npm run check passes once at integration

## Phases

### P1 — Executed evidence

> One command runs a task's checks, records the result and prints the next task.

#### T2.1: Check definitions, machine trust and the check runner

**Status**: done

**Description**: High risk: executes commands declared by a repository. Add validation.json v2, the machine trust store, and a runner that executes one trusted check and returns a receipt. No lifecycle write yet.

**Evidence**:
- Summary: validation.json v2, machine trust store and a shell-free check runner with receipts.
- Validation: node scripts/check-verify.mjs: exit 0 (47 cases, Linux; also Node 18)
- Validation: npm run check: 81 of 82 on the final code; the one failure was an outdated test expectation, updated and rerun: exit 0
- Files changed: `src/cli/core/validation-checks.ts`, `src/cli/core/check-trust.ts`, `src/cli/core/check-runner.ts`, `scripts/check-verify.mjs`

**Verdict**: pass

---
#### T2.2: kyro verify <task> runs and records in one call

**Status**: done

**Description**: Add the verify command for one task: run its checks, store receipts as evidence on success, reuse valid receipts, and print the next task.

**Evidence**:
- Summary: kyro verify <task> runs trusted checks, stores receipts, reuses only receipts produced on this machine and labels evidence executed or reported.
- Validation: node scripts/check-verify.mjs: exit 0 (47 cases, Linux; also Node 18)
- Validation: npm run check: 81 of 82 on the final code; the one failure was an outdated test expectation, updated and rerun: exit 0
- Files changed: `src/cli/commands/verify.ts`, `src/cli/core/receipt-ledger.ts`, `src/cli/core/evidence-proof.ts`, `docs/cli.md`

**Verdict**: pass

---
#### T2.3: verify --init, --trust and --final

**Status**: done

**Description**: Add the setup and closing paths: propose checks from project files, approve them on this machine, and write the close stamp from real results.

**Evidence**:
- Summary: verify --init, --trust and --final; the close stamp comes from executed checks and is bound to the definitions.
- Validation: node scripts/check-verify.mjs: exit 0 (47 cases, Linux; also Node 18)
- Validation: npm run check: 81 of 82 on the final code; the one failure was an outdated test expectation, updated and rerun: exit 0
- Files changed: `src/cli/commands/verify-setup.ts`, `src/cli/commands/verify-final.ts`, `.github/workflows/ci.yml`, `docs/validation-tiers.md`, `docs/guardrails.md`
- Notes: check:verify is in the Windows CI job but has never run there; nothing has been pushed.

**Verdict**: pass — [object Object]

---

## Unfinished work

_None — every task is done with a passing verdict._

## Learnings

- Attack the approval screen: anything a repository can print is part of the trust boundary.
- A receipt in shared state is a claim; only a machine-local ledger allows reuse.

## Resolved Debt

_No debt resolved in this sprint._

## Recommendations for Sprint 3

- Run check:verify on Windows and macOS CI before any release.
- Sprint 3: keep the completion rule in one module and leave 7.x sprints untouched.
