---
title: 'kyro-8-proof-over-process — Sprint 4: Process by size'
date: '2026-12-27'
scope: 'kyro-8-proof-over-process'
sprint: 4
slug: 'process-by-size'
outcome: 'shipped'
type: 'sprint-archive'
---

# Sprint 4: Process by size

> Closed: 2026-12-27
> Outcome: shipped

## Objective

A small change costs at most three kyro calls and keeps the same guarantees; Forge proposes the level and the user decides.

## Git range

- Branch: feat/kyro-8-proof-over-process
- Start commit: ee0381ad57148d58b112938b46d9b5a42741e2ce
- End commit: 23b1d01a9c2eef9368c95a8bbe1ba6193c04ce4a

## Definition of Done

- All tasks done with evidence and an independent verdict
- One independent review of the whole sprint
- npm run check passes once at integration

## Phases

### P1 — Levels

> Add quick, make standard light and keep roadmap for multi-sprint work.

#### T4.1: quick: one command to start, one to finish

**Status**: done

**Description**: High risk: a close path without a reviewer. Add kyro quick start and kyro quick finish on top of the existing scope, sprint, verification and close code.

**Evidence**:
- Summary: kyro quick start and finish: 2 calls when executed checks cover every criterion, 3 with a review or waiver; criteria stay owed when a task is disposed or edited.
- Validation: node scripts/check-levels.mjs: exit 0
- Validation: npm run check: 84 of 84 steps passed (maker's run on the final source; one test-only change after it, check:levels rerun: exit 0)
- Files changed: `src/cli/commands/quick.ts`, `src/cli/commands/quick-finish.ts`, `src/cli/core/process.ts`, `src/cli/core/close-gate.ts`, `scripts/check-levels.mjs`

**Verdict**: pass

---
#### T4.2: Forge chooses the level and quick can grow

**Status**: done

**Description**: Forge proposes quick, standard or roadmap with a one-line reason, the user can change it, and a quick change can become standard without losing evidence.

**Evidence**:
- Summary: Forge proposes the level; a standard scope is created and planned in one call (11 calls for 4 tasks); quick grows into standard and then needs the final review.
- Validation: node scripts/check-levels.mjs: exit 0
- Validation: npm run check: 84 of 84 steps passed (maker's run on the final source; one test-only change after it, check:levels rerun: exit 0)
- Files changed: `commands/forge.md`, `internal/skills/sprint-forge/assets/modes/quick.md`, `internal/skills/sprint-forge/assets/modes/standard.md`
- Notes: Whether a live agent follows the level rules is not verified; sprint 6 measures it.

**Verdict**: pass

---

## Unfinished work

_None — every task is done with a passing verdict._

## Learnings

- Test the shortest path against every way of removing or rewriting the obligation, not only against missing proof.
- Compressing a prompt loses rules silently: compare it with its parent line by line.

## Resolved Debt

_No debt resolved in this sprint._

## Recommendations for Sprint 5

- Sprint 5: fix the unreadable blockers and the routing of a sprint with only disposed tasks.
- Sprint 6: measure quick on the small tickets first; it decides whether quick ships.
