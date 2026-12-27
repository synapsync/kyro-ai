---
title: 'kyro-8-proof-over-process — Sprint 3: One final review per sprint'
date: '2026-12-27'
scope: 'kyro-8-proof-over-process'
sprint: 3
slug: 'final-review'
outcome: 'shipped'
type: 'sprint-archive'
---

# Sprint 3: One final review per sprint

> Closed: 2026-12-27
> Outcome: shipped

## Objective

New sprints are judged once, criterion by criterion, by one reviewer; per-task review remains only for high-risk tasks.

## Git range

- Branch: feat/kyro-8-proof-over-process
- Start commit: 9f49290338fcb484824dee1a0c1eb33a2ae64ff8
- End commit: ee0381ad57148d58b112938b46d9b5a42741e2ce

## Definition of Done

- All tasks done with evidence and an independent verdict
- One independent review of the whole sprint
- npm run check passes once at integration

## Phases

### P1 — Process v2

> Replace per-task approvals with executed proof and one final review, without changing 7.x sprints.

#### T3.1: Process v2 task completion and routing

**Status**: done

**Description**: High risk: changes what completes a task. Mark new sprints as process v2, and let recorded evidence satisfy an ordinary task while high-risk tasks keep their own review.

**Evidence**:
- Summary: Process v2 marker, one completion rule in core/process.ts, and high-risk tasks that block every descendant until they pass.
- Validation: node scripts/check-process-v2.mjs: exit 0
- Validation: npm run check: 83 of 83 steps passed on the final code (2026-12-27)
- Files changed: `src/cli/core/process.ts`, `src/cli/core/recordable.ts`, `src/cli/core/status.ts`, `scripts/check-process-v2.mjs`

**Verdict**: pass

---
#### T3.2: Final review with a result per criterion

**Status**: done

**Description**: Extend the sprint QA record with one judgement per acceptance criterion and the reviewer's independence, and reopen tasks whose criteria are not met.

**Evidence**:
- Summary: record-qa takes one result per criterion plus reviewer independence; not_met reopens the task and the next session sees why.
- Validation: node scripts/check-process-v2.mjs: exit 0
- Validation: npm run check: 83 of 83 steps passed on the final code (2026-12-27)
- Files changed: `src/cli/core/final-review.ts`, `src/cli/commands/record-qa.ts`

**Verdict**: pass

---
#### T3.3: Close gate, waiver and shorter prompts

**Status**: done

**Description**: Make the close of a v2 sprint require a fresh final verification and a fresh review or a recorded human waiver, and rewrite the Forge prompts for the shorter path.

**Evidence**:
- Summary: Close gate with fresh verification and review or a human waiver; prompts have one v2 path; 11 calls for a 4-task sprint, 15 with a high-risk task and a repair.
- Validation: node scripts/check-process-v2.mjs: exit 0
- Validation: npm run check: 83 of 83 steps passed on the final code (2026-12-27)
- Files changed: `src/cli/core/close-gate.ts`, `src/cli/commands/close-sprint.ts`, `internal/skills/sprint-forge/assets/modes/process-2.md`
- Notes: No live agent has followed the new prompts yet; the call counts come from scripted replays.

**Verdict**: pass

---

## Unfinished work

_None — every task is done with a passing verdict._

## Learnings

- A changed completion rule must be checked against recorded work, not only against routing.
- Prompts are part of the contract: search all of them for the old rule when a rule changes.
- Read the full-check result before recording evidence; a script that ignored a red step produced a false close, which was undone before anything was pushed.

## Resolved Debt

_No debt resolved in this sprint._

## Recommendations for Sprint 4

- Sprint 4: reuse the close and verification code for quick; do not add a second path.
- Try the prompts with a live agent before the full measurement.
