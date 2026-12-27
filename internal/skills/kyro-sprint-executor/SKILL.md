---
name: kyro-sprint-executor
description: >
  Manual-only. Strict end-to-end Kyro sprint execution: capability handshake,
  execute every ready task (context-pack → implement → validate → record-evidence), then review
  them in dependency order (process 2: one final review), fail-closed on missing CLI verbs, and
  user-approved sprint close. Invoke explicitly when executing a Kyro sprint outside the full forge workflow.
license: Apache-2.0
metadata:
  author: synapsync
  version: "2.0"
  scope: [root]
allowed-tools: Bash, Read, Edit, Write, Grep, Glob
---

# Kyro Sprint Executor — Strict Sprint Execution

Execute the active Kyro sprint exclusively through the Kyro CLI. All state lives in `sprint.json`; every state write goes through a tool-owned verb. You never hand-edit Kyro-managed state — no exception exists.

## Step 0 — Capability handshake (MANDATORY, once per session)

**First, resolve `{{KYRO_CLI}}` if it remains literal.** Try `kyro --version`; if available, use `kyro`. Else use `node ~/.agents/kyro/current/dist/cli.js` if present. Otherwise STOP and advise `npm install -g kyro-ai`, then from the project root global `kyro` with `install --scope workspace --init-workspace --yes`. Never hand-edit `sprint.json` or bypass a missing verb.

Then resolve the scope (user input or `local.json.activeScope`; ambiguous → ask) and run the session-start preflight as one chained shell call:

`{{KYRO_CLI}} capabilities --json && {{KYRO_CLI}} context-pack --kyro-scope <scope> --json`

- If `capabilities` is unknown or fails, or `record-evidence`/`review` are absent from the list, the installed runtime is too old for this skill. **ABORT** before any state write: report `{{KYRO_CLI}} --version` output and ask the user to upgrade. There is NO manual fallback.

## Step 1 — Route

Use the preflight's pack; later, re-route with `{{KYRO_CLI}} context-pack --kyro-scope <scope> --json` alone. If the pack exposes a blocker with `remedyCommand`, load `sprint-forge/assets/helpers/live-work.md` from the Kyro runtime. For an already-authorized local active-plan, scope-rule, or planned-roadmap remedy, consume it with the checkout `{{KYRO_CLI}}`, run `doctor --artifacts`, then obtain a fresh pack. Discard, project-policy, authority-expanding, or ambiguous remedies still require the user. Obey `nextAction` from that fresh pack:

- `clarify`: STOP — resolve every `[NEEDS CLARIFICATION: <gap>]` with the user first; `record-evidence`/`review` refuse while markers remain (`CLARIFICATION_REQUIRED`).
- `plan_sprint`: planning is not this skill's job — report and stop.
- `done`: scope complete — report and stop.
- `execute_task`, `review_task`, `qa_or_close`, `close_sprint`: Step 2.

Never infer routing from file presence. Never open the full `sprint.json` to route.

## Step 2 — Execute to close

Load exactly one file from the Kyro runtime and follow it through the sprint close:

- **Pack has `process: 2`:** `sprint-forge/assets/modes/process-2.md` — execute, one final review, close. No `pass` verdict on an ordinary task. Emergent work, rule registration and the hard rules still apply.
- **No `process`:** `sprint-forge/assets/modes/executor-7x.md` — task loop, corrections, QA or close, close validation and close.

## Emergent work and debt

- Required work discovered mid-sprint: `{{KYRO_CLI}} add-emergent --title <t> --description <d> --acceptance <a> [--acceptance ...] --kyro-scope <scope>` — the new task then enters the same task loop.
- Non-blocking issues: `{{KYRO_CLI}} debt add --title "..." --priority <critical|high|medium|low> --kyro-scope <scope>`. Debt never disappears; only its status changes.

## Rule registration

When the user asks to register, save, or remember a rule **with Kyro**, interpret it as a scope convention, never as a Markdown file:

1. Resolve the active scope through `context-pack` or `scope list`; do not invent a destination.
2. Propose a specific actionable rule and appropriate tags.
3. Ask whether the rule should also be persisted globally for every Kyro scope. If the user already said scope-only or global, do not ask again.
4. Scope only: `{{KYRO_CLI}} rule add --rule "<rule>" --tag <tag> --kyro-scope <scope>`.
5. Scope + global: run the same command with `--global` only after explicit confirmation. Kyro writes scope `sprint.json.conventions[]` and shared `project.json.conventions[]`; future `context-pack` calls inherit the global rule.

Never create `RULES.md`, `rules.md`, or another rule artifact. If `rule` is missing from `capabilities`, abort and request a runtime upgrade; never hand-edit Kyro state.

## Hard rules (non-negotiable)

- Never hand-edit `sprint.json`, `project.json`, evidence, verdicts, conventions, or any Kyro-managed state.
- If any tool-owned verb fails as an unknown command, the runtime is too old: ABORT and report the version (Step 0). A missing verb is never a license to improvise.
- Never fabricate, backdate, or adjust `recordedAt`/`reviewedAt` — the CLI stamps its own clocks and the checker vetoes tampering.
- On any CLI refusal (`INVALID_INPUT`, `CHECKER_FAILED`, `CLARIFICATION_REQUIRED`, ...): read the `Remedy:` line and follow it exactly. Do not retry unchanged; do not route around it.
- Never close a partially completed sprint; never mark a task complete without tool-recorded evidence and, without `process`, a `pass` verdict.

## Final report

Per task: id, validations run and their results, evidence summary, final verdict, and correction rounds (if any). For the sprint: emergent tasks and debt added, close result, and explicit confirmation that every state write went through the CLI.
