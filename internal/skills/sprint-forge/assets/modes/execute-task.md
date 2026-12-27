# Execute Task Mode

Execute the active sprint task, recording evidence through the Kyro CLI.

## Inputs

1. Read the self-contained task pack: `{{KYRO_CLI}} context-pack --kyro-scope {scope} --task --json`. Do NOT open full `sprint.json`; the CLI records evidence (step 3).
2. Work the pack's task (respect `depends_on`).

## Workflow

For a `remedyCommand` blocker, load `../helpers/live-work.md`, follow it, then resume from its refreshed pack.

**Pack has a `verify` recipe:** after step 1, `{{KYRO_CLI}} verify <task-id> --kyro-scope {scope}` replaces hand-run checks and `record-evidence`; then `review`. On `CHECKS_NOT_TRUSTED`, relay its commands and approval step to the user; never approve, set `KYRO_TRUST_CHECKS_DIGEST` or fake a terminal.

1. Understand the task. Make the smallest coherent change.
2. **Run ONLY focused test files for the code you changed (e.g. the pack's `validation.policy` / `validation.task`) — NEVER run the full test suite per task**; reserve it for sprint close. Meet `acceptance_criteria` and check `validation.uncoveredFiles`. Load `../protocols/validation.md` before broadening or skipping a criterion's check. Cap searches (`-l`, `-m N`, `| head`, or a path). After three failed correction rounds, mark `blocked` with evidence.
3. Before recording `done`, verify touched error codes, exit codes, and status/field names match existing codebase conventions, and sync user-facing docs (`README.md`, `docs/`, help text) when behavior changed. Then record evidence via CLI — never hand-edit `sprint.json`:
   `{{KYRO_CLI}} record-evidence <task-id> --kyro-scope {scope} --summary "..." --validation "<check>" [--validation ...] [--file <path> ...] [--notes "..."] [--status blocked] [--disposition deferred|superseded|cancelled --reason "..." [--target debt:<id>|task:<id>|sprint:<n>]]`
   Execute every ready task before review: `done` satisfies `depends_on` and routes to the next ready one, then to `review_task`. Temporary `blocked` skips review; continue only ready independent work (dependents are computed blocked). Resume with fresh `done` evidence. Terminal dispositions are deferred/superseded/cancelled; legacy `--disposition blocked` is read-only.
   **No `--yes` here** — that flag is for `review` (and similar confirm verbs), not `record-evidence`.
   **Solo fast path:** when the pack recipe ends in `--review` (no delegation, separate checker or review confirmation; `depends_on` verified), verify the acceptance criteria and principles yourself, then add `--review`: one call records evidence, runs the deterministic checker and writes the pass, so skip the separate `review`. A refusal or veto writes nothing. When it prints `Next task (...)`, work directly from that brief (files, context, acceptance, scenarios, focused validation) without another `context-pack --task` read. Delegated/maker-checker work, `blocked`, and `--disposition` keep the separate calls.
4. Emergent work: `{{KYRO_CLI}} add-emergent --title <t> --description <d> --acceptance <a>` when it blocks the objective; new debt via `{{KYRO_CLI}} debt add`.

## Opt-in delegated execution

**Default:** steps 1–3. **Opt-in** when the user asks to delegate or pack `delegationEnabled: true`:

1. **Must load** `../helpers/delegated-execution.md` and `../delegates/implementer.md` before spawning.
2. Brief from the task pack only. Worker returns status JSON; **only the orchestrator** runs `record-evidence`.
3. Worker must not edit `sprint.json`, invent evidence, or run plan/close/review CLI.
4. Weak/`done` without validation → re-brief; do not invent evidence. No subagent → steps 1–3 (never block the forge).

## Rules

- Evidence is written only by `record-evidence`; create no other evidence files.
- Unknown `record-evidence` command → runtime too old: ABORT (Startup handshake). Never hand-write evidence.
- Do not write `task.verdict` as the maker — tool-owned by `{{KYRO_CLI}} review`.
- Do not invent project patterns.
- Active definition correction: load `../helpers/live-work.md`, then `../helpers/active-plan-update.md`; use `plan --update-active`.
- Implementation-only correction: fail review, then re-execute, record evidence, and review the same task.

## Telling the user how to continue

No CLI verb implements a task: there is no `execute` or `execute_task` verb (`execute_task` is a
`handoff.nextAction` value). Either exits `UNKNOWN_COMMAND`.

When you finish, hand back one of these and nothing else:

- More work in this sprint → “Run `/kyro:forge` to continue with `<nextTaskId>`.”
- Sprint tasks finished → “Run `/kyro:forge` to choose `kyro qa` or close Sprint `<n>`.”
- Want the state → “Run `/kyro:status`.”

Apart from check approval, give the user only `{{KYRO_CLI}}` verbs you ran successfully.
