# Executor task loop — sprints without `process` (7.x)

Loaded by `kyro-sprint-executor` only when the pack has no `process`. Stage numbers below are this file's.

## Step 2 — Task loop (repeat until routing leaves `execute_task`/`review_task`)

Routing executes every ready task first (stages 1–4; a `done` task already satisfies `depends_on`), then reviews in dependency order (stage 5). Do not stop for review or QA between tasks.

1. **Pack**: `{{KYRO_CLI}} context-pack --kyro-scope <scope> --task --json` — the task is self-contained (`taskDescription`, `taskFiles`, `taskContext`, `taskAcceptanceCriteria`, `conventions`). Respect `depends_on`.
2. **Implement**: the smallest coherent change that satisfies the acceptance criteria, following the pack's conventions. Do not invent project patterns without justification.
3. **Validate** per the runtime's `sprint-forge/assets/protocols/validation.md`: focused by default (`validation.task` plus checks for `validation.uncoveredFiles`); broaden only with a stated reason; avoid redundant aggregate runs. Cap searches (`-l`, `-m N`, `| head`, or a path).
4. **Record evidence** (maker):
   `{{KYRO_CLI}} record-evidence <task-id> --kyro-scope <scope> --summary "..." --validation "<check>" [--validation ...] [--file <path> ...] [--notes "..."]`
   - **No `--yes`/`--confirm` here** — those flags belong to `review`; passing them fails with `INVALID_INPUT`.
   - **Solo fast path:** when the pack's `delegationEnabled` is `false` and `policy.json` requires neither a separate checker nor review confirmation, and every `depends_on` task is verified, check the acceptance criteria and principles yourself, then add `--review`. One call records evidence, runs the checker and writes the pass: skip stage 5 for that task (inline task verification, not independent QA), and when it prints `Next task (...)` start directly from that brief (files, context, acceptance, scenarios, focused validation) without another stage 1 or stage 6 read. A refusal or veto writes nothing. Delegated/maker-checker work, `blocked`, and `--disposition` use separate calls.
   - After **three** failed correction rounds: rerun with `--status blocked`, then stop that task and report — do not grind further. Do **not** review it: this is temporary, and Kyro routes any independent dependency-satisfied task. Re-read `context-pack`; dependents stay pending but are reported as derived blocked. Resume only through fresh `done` evidence, then review.
5. **Review** (checker, only when routed to `review_task`) — run the union of the awaiting tasks' focused checks once on the integrated tree and reuse it while the tree is unchanged; reuse maker evidence only with a verifiable tested-state reference (same protocol):
   - Pass: `{{KYRO_CLI}} review <task-id> --kyro-scope <scope> --verdict pass [--by <actor>] --yes`
   - Fail: `{{KYRO_CLI}} review <task-id> --kyro-scope <scope> --verdict fail --finding critical:"..." --yes`
   - `--dry-run` and `--yes` are mutually exclusive.
   - A pass needs verified `depends_on` tasks (`DEPENDENCY_NOT_VERIFIED`). A fail changes only that task; re-check its `advisoryDownstreamTaskIds`.
   - The CLI vetoes a pass on missing/malformed evidence, unchecked acceptance criteria, tampered timestamps, non-negotiable principle violations, or self-review policy (`CHECKER_FAILED`, `SELF_REVIEW_BLOCKED`). A veto is a blocking finding: return to stage 2 and fix the cause. Never argue with, retry unchanged, or route around the checker.
6. Follow the route the write returned (or re-run Step 1). One task at a time — never run stages in parallel or override the routed order.

## Existing task corrections

- An implementation defect in an existing active task uses `review --verdict fail`, then the normal task loop on the same ID. `done` is not immutable while the sprint is still active.
- A definition change uses the existing `plan --update-active` operation. Load `sprint-forge/assets/helpers/live-work.md` and then `sprint-forge/assets/helpers/active-plan-update.md` from the Kyro runtime for the authority decision and exact input/preview/digest/apply protocol; an explicit planning update may inspect the full sprint but only edits a temporary input file. Never hand-edit managed state. Unknown option → stop and request a runtime upgrade.
- Closed/shipped/archived tasks stay immutable even under a reopened scope. Stop and explain the closed parent. Repeat affected prior QA when applicable; do not introduce optional certification merely because a task changed.
