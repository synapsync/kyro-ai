# Sprint Generator Helper

Use only from `plan-sprint.md` after the next sprint number is known. Produces the `activeSprint` object that gets written into `sprint.json`. Writes nothing on its own.

## Required Inputs (all from sprint.json)

- `roadmap` section for Sprint N (focus, type, target, suggested phases).
- `ledger[]` last entry: previous outcome and recommendations.
- `previousSprint` summary.
- `debt[]` items due for Sprint N.
- `conventions[]` relevant to estimation and architecture.
- User overrides from the current request.

## Algorithm

1. Resolve Sprint N and verify Sprint N-1 is closed (present in `ledger[]`) when N > 1.
2. Extract title, focus, type, target version, suggested phases, dependencies, and verification needs. The `title` MUST be copied verbatim from `roadmap.sprints[]` for this sprint number and written into the `activeSprint` object (see shape below) — never leave it out, or the archive narrative renders `Sprint N: undefined`.
3. For Sprint 2+, create a disposition for every previous recommendation: incorporated, deferred, resolved, N/A, or converted to phase. Nothing is silently dropped.
4. Build `phases[]` from roadmap suggestions, incorporated recommendations, and due debt: **2–4 cohesive vertical slices** (implementation + focused test), not micro-tasks per file or layer. Task fields and `scenario_refs[]` (linked now; `[]` only for pure docs/chore tasks) follow `plan-sprint.md` steps 4–6.
5. Apply the `plan-sprint.md` validation tiers: task criteria NEVER contain unscoped full-suite runners; name focused test files and put the full suite ONLY in `definitionOfDone`. Fix any `[validation-tier]` warning before executing.
6. Carry debt forward completely in `debt[]`: add new debt objects, mark due items `in_progress`, never delete resolved rows.

## activeSprint shape produced

```json
{
  "n": 2, "slug": "validation-hardening", "title": "Validation hardening", "objective": "...", "status": "executing",
  "phases": [ { "id": "P1", "title": "...", "objective": "...", "status": "pending", "tasks": [ /* task objects */ ] } ],
  "emergentTasks": [],
  "definitionOfDone": ["All tasks done with evidence", "Every acceptance criterion met", "Proportional close validation passes"]
}
```

## Requirements

- Planned phases are reviewable and independently verifiable.
- `emergentTasks` starts empty; it is filled during execution only.
- Sprint numbers are sequential and never reused. Emergent tasks use `TE.{n}`.
- The generator hands this object back to `plan-sprint.md`, which passes a lean input to the tool-owned `{{KYRO_CLI}} plan` command. No direct `sprint.json`, `phases/`, `state.json`, or `index.json` writes.
