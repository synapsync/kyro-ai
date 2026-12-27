---
title: 'kyro-8-proof-over-process — Sprint 5: Migration, docs and Kyro Lens'
date: '2026-12-27'
scope: 'kyro-8-proof-over-process'
sprint: 5
slug: 'migration-docs-lens'
outcome: 'shipped'
type: 'sprint-archive'
---

# Sprint 5: Migration, docs and Kyro Lens

> Closed: 2026-12-27
> Outcome: shipped

## Objective

Users and teams can move from 7.x to 8.0 knowing what changes, and Kyro Lens shows the new records truthfully.

## Git range

- Branch: feat/kyro-8-proof-over-process
- Start commit: 23b1d01a9c2eef9368c95a8bbe1ba6193c04ce4a
- End commit: 51ba683bc5071cb326982d36cfe1fff10d0baa60

## Definition of Done

- All tasks done with evidence and an independent verdict
- One independent review of the whole sprint
- npm run check passes once at integration
- Lens typecheck, tests and build pass

## Phases

### P1 — Users, teams and Lens

> Explain the change and display it.

#### T5.1: Migration notes, docs and team floor

**Status**: done

**Description**: Write the 7.x to 8.0 migration guide and changelog, align the docs with the shipped behaviour, warn teams that share a scope with older runtimes, and fix the human status output found while reviewing.

**Evidence**:
- Summary: Migration guide, changelog, docs aligned with 8.0, advisory for teams on older runtimes, readable blockers. Unknown quick and adapters subcommands are refused.
- Validation: node scripts/check-docs-examples.mjs: exit 0
- Validation: npm run check on 535c840: 85 of 85 steps passed (run by the orchestrator)
- Files changed: `docs/migrating-to-8.md`, `README.md`, `CHANGELOG.md`, `scripts/check-docs-examples.mjs`, `src/cli/commands/quick.ts`, `src/cli/commands/adapters.ts`, `src/cli/commands/close-sprint.ts`
- Notes: 7.1.0 reports a scope completed as abandoned under 8.0 as diverged; documented, not fixed. Windows and Node 18 not run.

**Verdict**: pass

---
#### T5.2: Kyro Lens reads and shows Kyro 8

**Status**: done

**Description**: In the Kyro Lens repository, on a separate branch and worktree: show level, executed or reported proof, final review results per criterion, waivers and abandoned completions, and keep 7.x scopes as they are.

**Evidence**:
- Summary: Kyro Lens reads and shows Kyro 8 sprints; 7.x output is unchanged. Local branch feat/kyro-8 at b1f74f2 in a private clone, not published.
- Validation: Lens on a copy of b1f74f2: tsc -b exit 0; vitest 1437 passed, 2 skipped (run by the orchestrator)
- Validation: Lens npm run build: exit 0 (maker's run)
- Validation: 7.x output compared with a24eb00: identical (run by the orchestrator)
- Files changed: `kyro-lens: src/domain/process.ts`, `kyro-lens: src/components/kyro/process.tsx`, `kyro-lens: src/data/parse.ts`
- Notes: Not looked at in a browser. Task and sprint titles still show invisible characters raw, as in 7.x.

**Verdict**: pass

---

## Unfinished work

_None — every task is done with a passing verdict._

## Learnings

- Run every documented procedure to its end with the released old version, not only command by command.
- A viewer must read the proof before it claims coverage; a delivered state does not imply it.

## Resolved Debt

_No debt resolved in this sprint._

## Recommendations for Sprint 6

- Sprint 6: prepare the kyro-8 arm and the hard tickets first; ask for budget only when they are reviewed.
