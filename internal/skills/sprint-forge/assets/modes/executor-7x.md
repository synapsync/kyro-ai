# Executor task loop — sprints without `process` (7.x)

For `kyro-sprint-executor` packs with no `process`.

## Step 2 — Task loop (repeat until routing leaves `execute_task`/`review_task`)

Routing executes every ready task first (stages 1–4; a `done` task already satisfies `depends_on`), then reviews in dependency order (stage 5). Do not stop between tasks.

1. **Pack**: `{{KYRO_CLI}} context-pack --kyro-scope <scope> --task --json` — the task is self-contained (`taskDescription`, `taskFiles`, `taskContext`, `taskAcceptanceCriteria`, `conventions`). Respect `depends_on`.
2. **Implement**: the smallest coherent change that satisfies the acceptance criteria, following the pack's conventions. Invent no unjustified patterns.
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
- Closed/shipped/archived tasks stay immutable even under a reopened scope. Stop and explain the closed parent. Repeat affected prior QA; add no optional certification just because a task changed.

## Route after the task loop

`qa_or_close`: **QA or close** (QA is optional; closing needs approval). `close_sprint`: **Sprint close**.

## QA or close

When routing reports `qa_or_close`:

1. Run **Close validation** (below), then verify completeness with `{{KYRO_CLI}} status full --kyro-scope <scope>` and `{{KYRO_CLI}} analyze --kyro-scope <scope>`.
2. Ask: run QA, or close without it? Both are valid.
3. QA selected: invoke the installed command/skill `kyro qa <scope>` through the host — it is not a verb for the resolved CLI binary — and follow `sprint-forge/assets/modes/qa-or-close.md`: record the verdict with `record-qa`, then handle emergent work and mandatory re-QA after a failure.
4. Close selected: go to Sprint close; record no omission.

## Close validation

Once per sprint, follow the runtime's `sprint-forge/assets/protocols/close-validation.md`: reconcile the sprint's changes with git (`context-pack --sprint-file`), run `validation.sprint.commands` plus applicable task-created checks and focused checks for uncovered files, broaden with reason, and record the integration status in the close note. The aggregate runs at close only when declared in `close`, escalated, or justified. A failure blocks close.

After it passes, stamp the tree: `{{KYRO_CLI}} close-validation --kyro-scope <scope> --record --command "<cmd>" [--status ran|reused|deferred]`. Reuse a `validation.closeStamp` that is `valid`; when `stale`, run checks for `changedFilesSinceStamp` and record again.

## Sprint close (USER GATE)

When routing reports `close_sprint`, or QA-or-close has selected the close path:

1. Run **Close validation** unless it already passed on this state in QA-or-close (`validation.closeStamp.status` is `valid`). Verify completeness with `{{KYRO_CLI}} status full --kyro-scope <scope>`: no unfinished task without a disposition, no missing evidence or verdicts, no unresolved critical findings.
2. **Ask the user for explicit approval.** It is a lifecycle gate.
3. On approval: `{{KYRO_CLI}} close-sprint --kyro-scope <scope> --yes` (non-TTY shells require `--yes`; `--dry-run` previews instead). Never null `activeSprint` by hand. Confirm the CLI reports a successful close.
