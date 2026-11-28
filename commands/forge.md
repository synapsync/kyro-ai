---
description: "Route Kyro sprint work: plan, execute, review, close a sprint, or complete a finished scope. Not for obsolete or superseded scopes."
argument-hint: <scope or request>
---

# /kyro:forge — Router

## Startup

1. Read `.agents/kyro/project.json` + `.agents/kyro/local.json` if present. Unreadable/corrupt → stop.
2. Resolve the active scope from `$ARGUMENTS`, `local.json.activeScope`, or the only directory under `.agents/kyro/scopes/`. Ambiguous or none → ask the user.
3. A scope that does not exist yet — neither in `project.json` nor on disk — is creation, not corruption: skip `repair` and `context-pack`, load `skills/sprint-forge/assets/modes/INIT.md`, and never route it to recovery.
4. Only for an existing scope, silently run one chained read-only preflight:
   `{{KYRO_CLI}} repair integrity prepare --kyro-scope <scope> --json && {{KYRO_CLI}} capabilities --json && {{KYRO_CLI}} context-pack --kyro-scope <scope> --json`
   Never omit `--kyro-scope` (isolates drift). Read integrity first: findings/blockers → load `skills/sprint-forge/assets/modes/recover.md` and stop; capability failure → ABORT; else continue without asking.
5. Route on that lean pack. For a blocker with `remedyCommand`, follow `skills/sprint-forge/assets/helpers/live-work.md`, then resolve its fresh pack. Open the full `sprint.json` only to write or in `plan_sprint`/`close_sprint`; to route, never open it, archive Markdown, findings, or templates.

## User intent (before `nextAction`)

`$ARGUMENTS` may carry intent; apply this first.

- **Complete / close / finish the scope**, objective met, no more sprints, "cierre del scope": **completion**, not retirement.
  1. Preview `{{KYRO_CLI}} scope complete --kyro-scope <scope>` (no `--yes`).
  2. Ask to confirm completion (reopenable).
  3. After yes, rerun with `--yes` and stop; do not load plan-sprint. Forge never retires.
  - Explicit pending-debt acceptance: add `--accept-open-debt --reason "<decision>"`; never infer acceptance or change debt statuses.
  - Unrecorded debt-only drift: preview `--reconcile-debt --reason "<confirmation>" --dry-run`; apply with `--expect-digest <plan-digest> --yes`. Combine acceptance only when authorized. Never create an administrative sprint or rewrite history; other drift blocks.
- **Obsolete / superseded / discarded** (irreversible): STOP. That is the operator-only `kyro-scope-retire` router.
- Otherwise route on `nextAction` below.

## Route (on the pack's `nextAction`)

| `nextAction` / condition | Load next |
|-----------|-----------|
| `project.json`/`local.json` absent | Tell the user to run install, then continue routing. |
| No `sprint.json` for the scope | `skills/sprint-forge/assets/modes/INIT.md` |
| `"clarify"` | `skills/sprint-forge/assets/modes/clarify.md` |
| `"plan_sprint"` | `skills/sprint-forge/assets/modes/plan-sprint.md` |
| `"await_scope_completion"` | Ask: complete the finished scope or explicitly expand it. Complete → `scope complete`; expand → `plan_sprint`. |
| `"execute_task"` | `skills/sprint-forge/assets/modes/execute-task.md` |
| `"review_task"` | `skills/sprint-forge/assets/modes/review-task.md` |
| `"qa_or_close"` | `skills/sprint-forge/assets/modes/qa-or-close.md` |
| `"close_sprint"` | `skills/sprint-forge/assets/modes/close-sprint.md` |
| `"done"` | Stop — already complete or retired. |
| `sprint.json` missing/unparseable or inconsistent | `skills/sprint-forge/assets/modes/recover.md` |

## Rules

- Load only the routed mode plus the helpers it names; never preload sprint/debt/learner helpers.
- Enforce orchestrator gates from `agents/orchestrator.md` only at gate moments.
- Kyro state writes use their CLI verb (clarifications: `kyro clarify --from <file>`, never reading or writing `sprint.json`).
- Register Kyro rules with `kyro rule add` (ask whether also global); never create `RULES.md` or hand-edit conventions.
- Immutable `archive/` files are created only at close.
