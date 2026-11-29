# INIT Mode — Scope Analysis & sprint.json Bootstrap

Use INIT when a scope has no `sprint.json`. The agent may write analysis findings and a temporary lean plan input; `{{KYRO_CLI}} plan` is the exclusive writer of `sprint.json`, `project.json`, and `local.json`.

## Inputs

- User request and current repository path.
- `.agents/kyro/project.json` (optional `principles[]` and global `conventions[]`) and `.agents/kyro/scopes/` (existing on-disk scopes).
- One work-type helper under `../helpers/analysis/` after work-type detection.
- **Optional:** consume a referenced matured-idea document's plan-grade sections (Step 5 mapping). Legacy briefs: use `Problem / Motivation`, `Who it's for`, `What success looks like`. Never re-ask what it captures.

## Step 1 — Resolve scope

Determine `scope` (kebab-case work topic) and `codebasePath`. Output dir: `.agents/kyro/scopes/{scope}/`. If `sprint.json` already exists there, stop and route to `plan-sprint.md` instead.

## Step 2 — Detect work type

Classify as `feature`, `bugfix`, `audit`, `refactor`, `new-project`, or `tech-debt`. Load only the matching helper: `../helpers/analysis/{workType}.md`.

## Step 3 — Analyze

Read only what the work type requires. Write each distinct finding to `{outputDir}/findings/NN-slug.md` (summary, severity, affected files, recommendation) — write-only, never re-read to route.

Record in findings or `spec` the repo conventions the work touches (error codes, exit statuses, field/status naming, config keys) and affected user-facing docs (`README.md`, `docs/`), so planning inherits them.

## Step 4 — Size the roadmap

Produce sizing before writing anything:

```json
{
  "plannedSprintCount": 2,
  "sizingRationale": "Why this many sprints — explicit split triggers and why not fewer/more.",
  "sprints": [
    { "n": 1, "slug": "foundation-cleanup", "title": "Foundation: cleanup", "state": "planned" },
    { "n": 2, "slug": "validation-hardening", "title": "Validation hardening", "state": "planned" }
  ]
}
```

Every sprint needs a distinct verifiable objective. Multi-sprint plans need explicit split triggers. Never pad to look thorough.

## Step 5 — Materialize sprint.json through the CLI

Load `../templates/sprint.json`. Fill:

- `scope`, `title`, `status: "planning"`, `objective` (one sentence).
- `successCriteria: [...]` — 2–5 **technology-agnostic, measurable** outcomes (WHAT/WHY, not HOW). Example: "A user completes checkout in under 2 minutes."
- `spec` (optional but preferred when the scope has explicit product/business requirements):
  - `requirements[]`: stable ids (`R1`, `R2`) with technology-agnostic statements, optional `priority` (`must|should|could`), and optional rationale.
  - `nonGoals[]`: explicit out-of-scope outcomes.
  - `openQuestions[]`: unresolved requirement-level questions that need `clarify.md`.
  - `scenarios[]`: start empty unless already unambiguous; `plan-sprint.md` normally adds them.
  - `requirements[]` and `scenarios[]` must preserve every explicit behavioral rule, state-transition invariant, limit, and edge case in the request — never compress concrete edge cases into vague summaries.
- `roadmap` from the sizing above.
- `conventions: []` (operational learned rules populated later by `learner.md`), `adrs: []` (durable architectural decisions, no markdown ADR files), `clarifications: []` (populated by `clarify.md`), `activeSprint: null`.
- `handoff.nextAction`: `"clarify"` if any design-affecting unknown remains (write `[NEEDS CLARIFICATION: ...]` markers rather than guessing), otherwise `"plan_sprint"`. `handoff.nextTaskId: null`.
- **Do not invent `author`.** Only `{{KYRO_CLI}} plan` captures it, from git `user.name`/`user.email` when set.

**Plan-grade Seedbed mapping:** when a matured-idea document is referenced, load `../helpers/seedbed-init-mapping.md` and apply its exact schema-safe mapping. Account for every material item before writing. Do not load this helper on the normal one-line INIT path.

**Mandatory: materialize `sprint.json` via the CLI.** Write a compact lean plan JSON (`scope`, `title`, `objective`, `successCriteria`, `spec` carrying those conventions and doc updates, `roadmap` — **no `author` field**) and run `{{KYRO_CLI}} plan --from <file>`. This tool-owned, validated verb materializes `sprint.json` (which defines the scope on disk), sets `activeScope` in `local.json`, and validates `project.json` + `local.json`. The startup handshake (`{{KYRO_CLI}} capabilities --json`, `../../SKILL.md` Step 0) already confirmed `plan`, so never skip it.

If `{{KYRO_CLI}} plan --from <file>` returns a validation error (e.g. `INVALID_INPUT`, `INVALID_SPRINT_SHAPE`), fix the lean plan JSON and retry the CLI. If the runtime is absent, the handshake fails, or `plan` is unknown, STOP without creating or changing Kyro-managed files. Report the observed runtime version (or `not installed`) and the exact remedy `npm install -g kyro-ai`, then from the project root global `kyro` with `sync --scope workspace --yes`.

## Step 6 — Project state invariants (do not hand-write it)

Scopes are derived from `scopes/{scope}/sprint.json` (`project.json` never stores `scopes[]`), and
`plan --from` already set `activeScope` in `.agents/kyro/local.json` and validated both layers.
**Never hand-author `project.json` or `local.json`:** if either file is missing, project state was
never bootstrapped — tell the human to run `npm install -g kyro-ai`, then from the project root
global `kyro` with `install --scope workspace --init-workspace --yes` once (full npm package only,
never via the projected runtime CLI), then retry.

The runtime version lives in `~/.agents/kyro/current/manifest.json.packageVersion`, never in
project state.

**Optional — seed `principles[]`:** if the user states non-negotiable project rules, add them to
`project.json.principles[]` as objects `{ id, rule, severity, rationale, check? }`. Use a built-in
`check` (`tasks-have-acceptance-criteria`, `no-clarification-markers`, `success-criteria-present`)
when it maps to the rule, so `{{KYRO_CLI}} analyze` enforces it deterministically.

## Output

Report: scope, work type, finding count, sprint count, sizing rationale, files created. Next action: run `/kyro:forge` to plan Sprint 1.

## Rules

- Write only the lean plan input and write-only `findings/`; the CLI writes all Kyro-managed state. Do not edit repository `README.md` or source files during INIT; create no getting-started guide or scope-level Markdown.
- Never generate the first sprint (`plan-sprint.md` does).
- Do not load sprint templates, debt tracker, execution modes, or unrelated analysis helpers during INIT.
