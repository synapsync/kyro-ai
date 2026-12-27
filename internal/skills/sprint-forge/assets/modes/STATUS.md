# STATUS Mode — Project Report

Report progress from the single source of truth.

## Inputs

1. Read `.agents/kyro/project.json` + `.agents/kyro/local.json`.
2. Resolve scope, then run `{{KYRO_CLI}} status brief|full|debt --kyro-scope {scope} --json`. Its counts are authoritative.
3. Open `sprint.json` only for what `full` lacks: roadmap, `ledger[]`, ADR text, resume note.

## Report variants

| Variant | Content |
|---------|---------|
| `brief` or empty | scope + status, active sprint + next action (`handoff`), task progress, open debt count, next recommended command. |
| `full` | roadmap health, sprint table (from `roadmap` + `ledger[]`), debt trend (`debt[]`), ADR summary/recent ADRs (`adrs[]`), recommendations from the latest `ledger[]` entry. |
| `debt` | `debt[]` grouped by status; oldest open item; critical count. |
| `debt-*` | Load `../helpers/debt-tracker.md`, then run the matching `{{KYRO_CLI}} debt` verb. |

## Metrics

| Metric | Source |
|--------|--------|
| Planned / closed sprints | `roadmap.sprints` + `ledger[]` |
| Task counts | `status full`: `taskSummary` |
| Debt | `status debt` |
| ADRs | `status full`: `adrSummary`, `recentAdrs` |
| Review debt | `reviewDebt` (brief: `pendingReviewCount`; pack: `reviewPending`). Never derive it: 7.x counts done tasks without a current `pass`; process 2 only high-risk ones. |
| Awaiting the final review (process 2) | `taskSummary.forFinalReview` |
| Next action | `nextAction`, `nextTask` |

## Output

- `brief`: scope, status, active sprint, next action, task progress, open debt count, review debt count, next command.
- `full`: add roadmap health, sprint table, debt trend, review-debt task ids, ADR summary/recent ADRs, and `handoff.note`.

## Health check (optional)

For a deeper read than counts, run `{{KYRO_CLI}} analyze --kyro-scope {scope}` — it surfaces clarity,
coverage, dependency, and overdue-debt issues with severity. Read-only.

## Rules

- A report is read-only unless an explicit `debt-*` mutation is requested.
- Debt mutations are CLI-owned; runtime or verb failure stops without mutation.
- Debt items are never deleted; only `status` changes.
- `brief` and `debt` need only the command output. No other files.
