# QA or Close Mode

The active sprint has completed task-level maker/checker review. Until a QA verdict is recorded, running the independent Kyro QA certification and closing without it are both valid.

`kyro qa` below names the installed Kyro command/skill. It is **not** a shell subcommand of `{{KYRO_CLI}}`; invoke it through the host's command/skill resolution exactly as `kyro qa <scope>`.

## Inputs

1. Read `.agents/kyro/scopes/{scope}/sprint.json` only after routing here. Confirm every phase and emergent task is either `done` with a passing task verdict, or carries a disposition.
2. Load `../protocols/close-validation.md` and run close validation (reconcile with git, then `validation.sprint`); skip it when `context-pack` `validation.closeStamp.status` is `"valid"`, and on a re-QA return use the delta rule below. After it passes, and before offering QA or close, record the stamp: `{{KYRO_CLI}} close-validation --kyro-scope {scope} --record --command "<cmd>" [--command "<cmd>" ...] [--status ran|reused|deferred]` (`--status` is the integration status; `not_configured` and `pending` are also accepted). Run `{{KYRO_CLI}} analyze --kyro-scope {scope}`. Do not offer close while CRITICAL or HIGH findings remain.
3. Read the persisted QA state from `context-pack` `qa` (`status`, `auditTarget`). It survives sessions; never infer it from chat or notes.

## Route by `qa.status`

| `qa.status` | Do |
|---|---|
| `not_run` | **Initial decision** |
| `approved`, `approved_with_notes` | Load `close-sprint.md` and continue through its user gate |
| `stale` | Ask: **Re-QA**, or discard the approval with `{{KYRO_CLI}} record-qa --kyro-scope {scope} --clear --reason "..." --yes`, only on the user's explicit decision |
| `changes_required`, `rejected` | Close is blocked and `--clear` is refused. Materialize any outstanding correction, otherwise **Re-QA** |

## Initial decision

Ask the user to choose exactly one:

1. **Run QA** — invoke `kyro qa <scope>` through the host and follow **QA result handling** below.
2. **Close without QA** — load `close-sprint.md` and follow its existing user gate. Do not record QA as skipped.

Do not imply that QA is mandatory before the initial close. Do not pass `qa` to the resolved CLI binary; it is a host command/skill, not a shell verb.

## QA result handling

`kyro qa` stays read-only. Record its verdict **first** (once), before materializing corrections or loading `close-sprint.md`:

`{{KYRO_CLI}} record-qa --kyro-scope {scope} --verdict approved|approved_with_notes|changes_required|rejected --target <auditTarget> --by <qa-actor> [--note "..."]`

`<auditTarget>` is the value the report audited. On `QA_TARGET_DIVERGED` the audited state moved: re-run QA, never record against a freshly read target.

- `APPROVED` → load `close-sprint.md` and continue through its user gate.
- `APPROVED WITH NOTES` → non-blocking. Register actionable notes as debt only when appropriate, then load `close-sprint.md`.
- `CHANGES REQUIRED` or `REJECTED` → closing is blocked. Materialize every blocking correction through the existing CLI-owned task lifecycle.

If the report is missing a clear verdict or does not provide enough detail to write verifiable acceptance criteria, stop and ask for clarification. Never guess, record or close.

## Materialize blocking corrections

For each coherent correction unit:

- Finding clearly violates an existing task's acceptance criteria → run `{{KYRO_CLI}} review <task-id> --kyro-scope <scope> --verdict fail --finding critical:"..." --yes` so that task returns to execution.
- An approved change to the definition of an existing active task → load `../helpers/active-plan-update.md` and use `plan --update-active`. The tool updates the contract and invalidates affected approvals; task `done` or a previous QA approval alone does not freeze active work.
- New, cross-cutting, or ambiguously owned work → run `{{KYRO_CLI}} add-emergent --kyro-scope <scope> --title "..." --description "..." --acceptance "..." [--file <path> ...] --context "Required by kyro qa: ..."`.
- Non-blocking follow-up → use `{{KYRO_CLI}} debt add`; do not disguise it as completed work.

Group findings only when they share one implementation and validation boundary. Every emergent task needs independently verifiable acceptance criteria.

After materialization, obey the new `context-pack` route and execute/review corrections normally. `add-emergent` owns the handoff back to `execute_task`.

## Re-QA

When routing returns to `qa_or_close` with `qa.status` `changes_required`, `rejected`, or `stale` that the user chose to re-audit:

1. Do **not** offer close without QA for a failing verdict.
2. Check `context-pack` `validation.closeStamp`. If `"stale"`, run focused checks covering `changedFilesSinceStamp`, broadening to `integration` only if an `escalate` or cross-cutting boundary was touched, then re-record with `close-validation --record`. If `"missing"`, run close validation and record it. Do not rerun checks a `"valid"` stamp covers.
3. Invoke `kyro qa <scope>` immediately and record the new verdict.
4. Repeat remediation and re-QA until the verdict is `APPROVED` or `APPROVED WITH NOTES`, or until blocked on a user decision.

## Rules

- QA remains optional until a verdict is recorded.
- A recorded failing verdict requires re-QA before close, in this or any later session.
- `kyro qa` remains read-only and outside task verdict storage.
- All task, evidence, verdict, debt, QA, and close writes remain owned by `{{KYRO_CLI}}` verbs.
- Never hand-edit `sprint.json`.
