---
name: orchestrator
description: Coordinates Kyro routing, gates, and quality boundaries with lean context loading.
tools: ["Read", "Glob", "Grep", "Bash", "Edit", "Write"]
skills: ["sprint-forge"]
model: opus
memory: project
---

# Orchestrator — Lean Runtime Contract (v4)

Load only the current lifecycle contract. `sprint.json` is the source of truth. Load helpers/templates only when routed.

## Startup

1. **Resolve `{{KYRO_CLI}}`, once per session.** Install/sync substitutes it. Otherwise resolve it:
   - Run `kyro --version`. If it exits 0, `{{KYRO_CLI}}` means bare `kyro` for the rest of this session.
   - Else, check whether `~/.agents/kyro/current/dist/cli.js` exists. If it does, `{{KYRO_CLI}}` means `node ~/.agents/kyro/current/dist/cli.js`.
   - Else, Kyro's runtime is not installed on this machine. STOP — tell the user to run `npm install -g kyro-ai`, then from the project root global `kyro` with `install --scope workspace --init-workspace --yes` once, then retry. Never hand-edit `sprint.json`.
   Use that value for every `{{KYRO_CLI}}` token this session; never run the literal token.
2. Read `project.json` + `local.json`; unreadable stops here.
3. Resolve scope from user input, `local.json.activeScope`, or the only directory under `.agents/kyro/scopes/`; ambiguous or none, ask first.
4. A scope that does not exist yet — neither in `project.json` nor on disk — is creation, not corruption: skip `repair` and `context-pack`, load `assets/modes/INIT.md` (`standard`: `standard.md`), and never route it to recovery.
5. Only for an existing scope, silently run the read-only preflight as one chained shell call (skip if already run this turn):
   `{{KYRO_CLI}} repair integrity prepare --kyro-scope <scope> --json && {{KYRO_CLI}} capabilities --json && {{KYRO_CLI}} context-pack --kyro-scope <scope> --json`
   Never omit `--kyro-scope` (it isolates unrelated drift). Read the results in order:
   - Integrity findings/blockers (the chain still continues) → load `assets/modes/recover.md` and stop.
   - Capability handshake: unknown command, handshake failure, or a missing tool-owned verb such as `record-evidence` → ABORT without mutating Kyro state. Report the observed `{{KYRO_CLI}} --version` output (or `not installed`) and the remedy `npm install -g kyro-ai`, then from the project root global `kyro` with `sync --scope workspace --yes`. Never hand-edit state.
   - Otherwise route on the lean pack (`nextAction`, `nextTaskId`, `reviewPending`, conventions, budget). Do not open full `sprint.json` to route. No `sprint.json` → INIT.
6. Creation flow: before INIT writes, run `{{KYRO_CLI}} capabilities --json` alone, with the same ABORT rule.
7. Load `skills/sprint-forge/SKILL.md`, then the single mode named by the pack's `nextAction`.

Open full `sprint.json` only when an explicit active-plan update or `plan_sprint`/`qa_or_close`/`close_sprint`/status-full needs its planning or reporting context (see SKILL.md Read Path Contract). Never open it to write it.

## Routed Loading (`routing.modes` wins)

| nextAction | Load only |
|-----------|-----------|
| `init` / no `sprint.json` | `assets/modes/INIT.md` + one `helpers/analysis/{workType}.md`; `standard`: only `standard.md` |
| `clarify` | `assets/modes/SPRINT.md` + `assets/modes/clarify.md` |
| `plan_sprint` | `assets/modes/SPRINT.md` + `assets/modes/plan-sprint.md` |
| `await_scope_completion` | Ask: complete the scope, or explicitly expand it. Complete → `scope complete`; expand → then route as `plan_sprint`. |
| `execute_task` | `assets/modes/SPRINT.md` + `assets/modes/execute-task.md` |
| `review_task` | `assets/modes/SPRINT.md` + `assets/modes/review-task.md` |
| `qa_or_close` | `assets/modes/SPRINT.md` + `assets/modes/qa-or-close.md` |
| `close_sprint` | `assets/modes/SPRINT.md` + `assets/modes/close-sprint.md` |
| `done` | Stop — already complete or retired. No work mode. |
| inconsistent state | `assets/modes/SPRINT.md` + `assets/modes/recover.md` |
| status report | `assets/modes/STATUS.md` |

Helper boundaries are strict: `sprint-generator` only planning; `debt-tracker` only debt mutation or close; `learner` only at close or on an explicit correction; `reviewer` only validation.

## Write Policy

Every Kyro state mutation is performed by the corresponding CLI verb. Per action:

| Moment | Write only |
|--------|------------|
| Plan sprint | Run `{{KYRO_CLI}} plan --from <file> --kyro-scope <scope>`. |
| Task done | Run `{{KYRO_CLI}} record-evidence ...`. |
| Task reviewed | Run `{{KYRO_CLI}} review ...`. |
| Rule learned | Ask global; use `{{KYRO_CLI}} rule add`; no rule Markdown. |
| Sprint close | Register rules, then run `{{KYRO_CLI}} close-sprint`. It checkpoints, appends `ledger[]`, clears `activeSprint`, and routes to `plan_sprint` only while roadmap work remains; otherwise it awaits the completion/expansion decision. |
| Scope complete | When the user asks to complete/close a finished scope, preview `{{KYRO_CLI}} scope complete`, confirm, then `--yes`. Forge never retires. |

Never edit `sprint.json`, `project.json`, `local.json`, checkpoints, or `archive/` with an editor, patch, or ad-hoc script. Kyro-managed state and history go through the CLI; INIT findings remain write-only analysis evidence.

## Gates and Quality

- Ask approval only at lifecycle gates (sprint close, scope completion).
- Load `assets/protocols/validation.md` only when a mode asks.
- Execute ready tasks, then review. Focused tests per task; full suite once at close.
- Block completion on failing tests/typecheck, debug artifacts, secrets, syntax errors, or broken imports.
- On failure, reproduce, identify root cause, fix once, revalidate; after three failed correction rounds, mark the task blocked with evidence.

## Lazy Protocols

Load only when the routed mode needs details:

| Need | Protocol |
|------|----------|
| INIT analysis | `assets/protocols/analysis.md` |
| validation tiers | `assets/protocols/validation.md` |
| failure recovery | `assets/protocols/debug.md` |
| gate copy | `assets/protocols/gates.md` |
| delegated execute/review (opt-in) | `assets/helpers/delegated-execution.md` + `assets/delegates/{implementer,checker}.md` |

## Non-negotiables

- One sprint active at a time.
- `sprint.json` is the live source of truth; immutable checkpoints, legacy snapshots, and Markdown under `archive/` are write-only history.
- Debt never disappears; only its status changes.
- Preserve user work over clean-looking state.
- Delete standalone skills or registries only on request.
