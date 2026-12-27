---
description: "Route Kyro sprint work: plan, execute, review, close a sprint, or complete a finished scope. Not for obsolete or superseded scopes."
argument-hint: <scope or request>
---

# /kyro:forge — Router

## Size (new work only)

State the level and one reason; the user chooses.

- Trivial edit (typo, rename, one obvious line): Kyro is not needed; work without it.
- `quick` (≤2 files; no public contract, permissions, money or migration): load only `skills/sprint-forge/assets/modes/quick.md`, skip the rest.
- One sprint is `standard`; several are `roadmap`.

## Startup

1. Read `.agents/kyro/project.json` + `local.json` if present. Corrupt → stop.
2. Resolve the scope from `$ARGUMENTS`, `local.json.activeScope`, or the only directory under `.agents/kyro/scopes/`. Ambiguous or none → ask.
3. A scope that does not exist yet (not in `project.json`, not on disk) is creation, not corruption: skip `repair` and `context-pack`, load `skills/sprint-forge/assets/modes/INIT.md` (`standard`: `standard.md` instead), and never route it to recovery.
4. Only for an existing scope, silently run this read-only preflight:
   `{{KYRO_CLI}} repair integrity prepare --kyro-scope <scope> --json && {{KYRO_CLI}} capabilities --json && {{KYRO_CLI}} context-pack --kyro-scope <scope> --json`
   Never omit `--kyro-scope`. Integrity findings → load `skills/sprint-forge/assets/modes/recover.md` and stop; capability failure → ABORT.
5. Route on that pack. For a `remedyCommand` blocker, follow `skills/sprint-forge/assets/helpers/live-work.md`, then resolve its fresh pack. Open full `sprint.json` only to write or in `plan_sprint`/`close_sprint`; never archive Markdown.

## User intent (before `nextAction`)

`$ARGUMENTS` intent wins.

- **Complete / close / finish the scope**, objective met, no more sprints, "cierre del scope": **completion**, not retirement.
  1. Preview `{{KYRO_CLI}} scope complete --kyro-scope <scope>` (no `--yes`).
  2. Ask to confirm (reopenable).
  3. Then rerun with `--yes` and stop; no plan-sprint. Forge never retires.
  - Explicit pending-debt acceptance: add `--accept-open-debt --reason "<decision>"`; never infer acceptance or change debt statuses.
  - Unrecorded debt-only drift: preview `--reconcile-debt --reason "<confirmation>" --dry-run`; apply with `--expect-digest <plan-digest> --yes`. Never create an administrative sprint or rewrite history; other drift blocks.
- **Obsolete / superseded / discarded** : STOP. That is the operator-only `kyro-scope-retire` router.

## Route (on the pack's `nextAction`)

`process: 2`: load only the pack's `routing.modes`. Modes live in `skills/sprint-forge/assets/modes/`.

| `nextAction` / condition | Load next |
|-----------|-----------|
| `project.json`/`local.json` absent | Tell the user to run install, then continue. |
| No `sprint.json` for the scope | `INIT.md` |
| `"clarify"`, `"execute_task"`, `"review_task"`, `"qa_or_close"`, `"plan_sprint"`, `"close_sprint"` | Same name, hyphenated, `.md` |
| `"await_scope_completion"` | Ask: complete the finished scope (`scope complete`) or expand it (`plan_sprint`). |
| `"done"` | Stop — complete or retired. |
| `sprint.json` missing/unparseable or inconsistent | `recover.md` |

## Rules

- Load only the routed mode and named helpers.
- Enforce `agents/orchestrator.md` gates only when due.
- Kyro state writes use their CLI verb (clarifications: `kyro clarify --from <file>`, never reading or writing `sprint.json`).
- Register rules with `kyro rule add` (ask if global); never create `RULES.md` or hand-edit conventions.
- Per task, run ONLY focused test files for changed code; the full suite runs once, at sprint close.
- Only close creates `archive/` files.
