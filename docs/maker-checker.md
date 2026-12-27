# Maker/Checker Boundary

Kyro separates the maker from the checker where the boundary can be enforced deterministically.

Which review applies depends on the sprint. A sprint planned by 8.0 (process 2) has one [final review](cli.md#process-2-one-final-review); only `"risk": "high"` tasks are also reviewed one by one. A sprint without `process` (7.x) reviews every task.

By default the maker may be the reviewer. `requireSeparateChecker` changes that, but it compares names the callers declare. Neither `--by` nor `independent` / `same_session` is authenticated.

## Honest contract

Kyro checks that you checked the right criteria — not that the code is correct. Criterion truth remains agent/human judgment.

Enforced by `kyro analyze`:

- `done` tasks must have valid evidence.
- `done` tasks must have a valid verdict (process 2: only `"risk": "high"` ones).
- `pass` verdicts must include every task `acceptance_criteria` entry in `checked_criteria`. Matching is normalization-insensitive (ignores backticks, surrounding/collapsed whitespace, and case), and `kyro review` fails fast with the exact expected list when a supplied `--checked-criterion`/`--waive-criterion` matches no acceptance criterion.
- `pass` verdicts are blocked while non-negotiable principle gates are violated.
- Verdict timestamps must not predate evidence timestamps.
- Self-review is blocked only when policy enables `maker_checker.requireSeparateChecker`.
- For live verdicts carrying `reviewedMaterialDigest`, a material mismatch makes the pass stale.
  Analyze/close refuse it; context-pack and status expose review debt. Legacy verdicts without a
  digest remain readable, but a supported active-plan change still invalidates them before reuse.

Always advisory:

- Whether the implementation actually satisfies prose acceptance criteria.

## Process 2 sprints

The rules above and below apply per task in 7.x sprints and to `"risk": "high"` tasks. Ordinary tasks have no per-task verdict: one [final review](cli.md#process-2-one-final-review) judges every criterion, and `requireSeparateChecker` applies to it. A human can waive the final review, which is recorded as `waived` and never as approved. A quick change whose criteria are all covered by executed checks closes without one.

## Evidence schema

```json
{
  "summary": "Implemented the task.",
  "validation": "npm test -- demo",
  "files_changed": ["src/demo.ts"],
  "notes": "optional",
  "by": "maker",
  "recordedAt": "2026-07-02T00:00:00.000Z"
}
```

## Verdict schema

```json
{
  "result": "pass",
  "checked_criteria": ["Validation passes."],
  "findings": [],
  "by": "checker",
  "reviewedAt": "2026-07-02T00:01:00.000Z"
}
```

When no separate checker or review confirmation is required, `kyro record-evidence --review` writes the evidence and this same checker's pass verdict in one transaction (see [cli.md](cli.md)). It automates the structural check only; criterion truth stays with the agent.

## Tool-owned evidence (maker)

The maker records evidence through the CLI instead of hand-editing `sprint.json`, so a whole-file
read/rewrite of the (10–20k token) sprint file is never needed just to record a task:

```bash
kyro record-evidence T1.1 --kyro-scope demo \
  --summary "Implemented the demo task." \
  --validation "npm test -- demo" \
  --file src/demo.ts
```

No `--yes` / `--confirm` on `record-evidence` (those flags are for `kyro review` and similar confirm
verbs). Passing `--yes` here fails with `INVALID_INPUT`.

It writes `task.evidence` and sets `task.status`. Execution runs ahead of review: `done` (default)
routes to the next dependency-ready task, and only when none is ready to `review_task`. A `done` task
awaiting review already satisfies `depends_on` for execution. `--status blocked` is a temporary block
that skips review and routes an independent, dependency-satisfied task when one exists. A blocked task
resumes only after fresh `done` evidence, then follows normal review. It never writes `task.verdict` — the checker owns that. Multiple
`--validation`/`--file` flags are accepted; `--by` defaults to `maker`.

A checker review of a temporary blocked task is rejected. `status` and `context-pack` expose derived
ready/waiting/blocked dependency state, so a blocked prerequisite never authorizes its dependents but
also never stops unrelated ready work.

`record-evidence` always stamps `recordedAt` with its own clock — evidence is safe by construction
at write time. The checker enforces this at read time: a `recordedAt` more than 5 minutes ahead of
the review clock (or unparsable) proves a hand-edit and vetoes the pass. The same 5-minute skew
tolerance applies to the verdict-predates-evidence ordering check, so honest cross-host clock drift
does not false-positive.

If the CLI rejects `record-evidence` or `review` as an unknown command, the installed runtime
predates these verbs. That is an abort condition — report `kyro --version` and upgrade — never a
license to hand-write evidence or verdicts. The orchestrator verifies this up front with the
`kyro capabilities` handshake (see [cli.md](cli.md)).

## Tool-owned review

```bash
kyro review T1.1 --kyro-scope demo --verdict pass --yes
kyro review T1.1 --kyro-scope demo --verdict fail --finding critical:"Missing test evidence" --yes
```

`--dry-run` and `--yes` are mutually exclusive on `review` (and `close-sprint`): preview or confirm, not both.

`review_task` defaults to `tool_owned`: the deterministic checker (coverage, evidence, self-review, principle vetoes) is the gate, and per-task review is reversible, so a pass does not need `--yes`. A project that wants a human confirmation on every review can set `review_task` to `confirm` in `policy.json`, after which CLI review needs `--yes` (the flag above is always safe to pass either way).

### Dependency-ordered review

Review is routed one task at a time, only for tasks whose `depends_on` are all verified. A pass on
anything else fails with `DEPENDENCY_NOT_VERIFIED`. A fail is always allowed: it returns only that
task to execution and reports verified or awaiting-review downstream tasks as
`advisoryDownstreamTaskIds`. Re-check them before passing; their records are not invalidated.

The rest of this section describes sprints without `process` (7.x).

Run the union of the awaiting tasks' focused checks once on the integrated tree. When QA is chosen,
one post-sprint independent pass verifies task criteria in dependency order and emits the sprint QA
certification. Do not start a per-task QA mid-sprint. `record-evidence --review` is inline task
verification, not independent QA.

When every phase and emergent task is verified or disposed (at least one verified), `kyro review` routes to `qa_or_close`, not directly to close. Forge then asks whether to invoke the existing read-only `kyro qa <scope>` command/skill or close without QA.

### Persisted sprint QA verdict

The verdict is recorded with `kyro record-qa`, bound to the audit target read before the audit (the sprint contract plus the code tree). A passing record routes to `close_sprint` while it stays fresh; changed code or contract makes it `stale` (`STALE_QA_VERDICT`). A `changes_required` or `rejected` record blocks close (`QA_REMEDIATION_REQUIRED`) across sessions until a new passing verdict replaces it, and cannot be cleared. Corrections still go through `review fail` or `add-emergent`: the sprint QA record is not a task verdict. See [cli.md](cli.md#sprint-qa-record-kyro-record-qa).

## Correcting active tasks

`done` is reversible while the task belongs to the current unclosed sprint of an open scope:

- Implementation defect, unchanged definition: `review --verdict fail`, correct, validate,
  `record-evidence`, then fresh `review` on the same task ID.
- Definition change: `plan --update-active` previews the exact change and atomically invalidates
  affected approvals when applied with its digest and `--yes`. See [cli.md](cli.md#update-existing-active-tasks-plan---update-active).
- Previous evidence remains reference material, not proof of the changed contract. Live task
  records store the latest evidence/verdict; this is not an append-only per-task review history.
- Repeating existing task review is required. Optional QA is repeated only when prior audited
  material changed or policy requires it; no new optional certification is added solely for editing.
- Closed/shipped/archived tasks remain immutable, including after scope reopen. Product source files
  may still evolve for later work; the historical task records do not.

Material digests cover task metadata and evidence, not source file contents or scenario bodies.
The workflow must invalidate approval before implementation changes; active plan updates explicitly
invalidate shared-spec consumers. Never reuse an old digest as a fresh review. An identical retry
with unchanged material remains a no-op.

## Separate checker policy

```json
{
  "policyVersion": 1,
  "operations": {},
  "allow": [],
  "maker_checker": {
    "requireSeparateChecker": true
  }
}
```

When enabled, a `pass` where `verdict.by === evidence.by` is blocked as `SELF_REVIEW_BLOCKED`.

## Checker delegate (opt-in)

During `review_task`, the orchestrator may spawn a **fresh-context checker delegate** when maker-checker separation is needed or when `context-pack` reports `delegationEnabled: true` (L1).

| Rule | Detail |
|------|--------|
| Input | Lean brief from `kyro context-pack --task` — not full `sprint.json` |
| Output | Findings-only JSON (`findings[]`, `checkedCriteria[]`, `notes`) — no verdict |
| Verdict | **Only** `kyro review` writes `task.verdict` |
| Self-review | The implementer delegate must not be the checker when `requireSeparateChecker` applies |

If subagents are unavailable, the orchestrator reviews in `review-task` mode directly. See [Architecture — Delegated execution](architecture.md#delegated-execution-protocol-opt-in).

## Error codes

- `CONFIRMATION_REQUIRED` — a guarded operation needs explicit confirmation (only for review when `review_task` is set to `confirm` in policy).
- `CHECKER_FAILED` — deterministic checker findings vetoed the pass.
- `SELF_REVIEW_BLOCKED` — policy requires a separate checker actor.
- `CLARIFICATION_REQUIRED` — `record-evidence`/`review` refuse while any `[NEEDS CLARIFICATION]` marker remains; resolve them in clarify mode first. The gate counts only unresolved markers in the closed colon form `[NEEDS CLARIFICATION: <gap>]`; it ignores references that merely document the syntax — backtick-wrapped (`` `[NEEDS CLARIFICATION: …]` ``) or placeholder payloads (`<gap>`, `...`) — so a spec that talks *about* the marker does not trip the gate.
