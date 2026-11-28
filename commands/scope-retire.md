---
description: Permanently retire an obsolete, superseded, or discarded Kyro scope. Irreversible. Not for finished work.
argument-hint: [scope-name]
---

# /kyro:scope-retire — Human-gated router

Retiring an **obsolete, superseded, or discarded** scope is exclusively a human decision. Never
infer it from state, `handoff.nextAction`, close/finish/"cierre" wording, or an earlier request.

## Not completion

Asked to close, complete or finish ("cierre del scope", "we're done")? Do not prepare
retirement; send the user to `/kyro:forge`, which runs `scope complete`. Stop.

## Preparation — always first, read-only

1. Resolve the explicit scope and a non-empty reason; ask for a successor only if the user says
   a registered scope supersedes it.
2. Run only:

   `{{KYRO_CLI}} scope retire --kyro-scope <scope> --reason "<reason>" [--superseded-by <scope>]`

3. Present the complete output (state, reason, successor, affected files, validations, plan
   digest).
4. Ask exactly: “¿Autorizas retirar de forma irreversible el scope `<scope>` (obsoleto, reemplazado o descartado) con este plan?”
5. Stop and wait. Never apply in the same interaction.

## Active sprint resolution — only after `SPRINT_ALREADY_ACTIVE`

Retirement never closes an active sprint. Do **not** bounce the user to Forge, run
`scope complete`, or retry retirement. Cancellation and close each need approval.

1. In the active sprint, preserve `done` tasks with a passing verdict and no disposition, plus
   already-disposed tasks. List every other unfinished task (id, title).
2. Present that list and reason: each task would be `cancelled`, the sprint closed as
   `abandoned` (never `shipped` or `completed`). Ask exactly:
   “¿Autorizas cancelar las N tareas pendientes del sprint `<n>` de `<scope>` con motivo `<reason>` para poder cerrarlo como `abandoned`?”
   Stop and wait. Ambiguous, absent, or negative approval means no write.
3. Only after approval, per listed task:

   `{{KYRO_CLI}} record-evidence <task-id> --kyro-scope <scope> --summary "Scope discarded by explicit user request; task will not be implemented." --validation "Explicit user decision to discard the scope." --disposition cancelled --reason "<reason>"`

   If a command fails or the sprint changed, stop and report; never invent evidence, overwrite a
   disposition, or continue with a stale list.
4. Preview the truthful close:

   `{{KYRO_CLI}} close-sprint --kyro-scope <scope> --outcome abandoned --dry-run`

   Present the plan and ask for a separate close confirmation. Stop and wait. Only then rerun with
   `--yes` and honest `--note`, `--summary`, `--learning`.
5. After a successful close, prepare retirement again, ask the retirement question on the new
   digest, and stop: prior approvals are stale.

## Apply — only after fresh, unequivocal human approval

Once approved, run the identical command with `--digest <reviewed-digest> --yes`. Approval is
single-use, bound to that scope, reason, successor, digest and observed state.

On `DIVERGED` the approval is void: prepare again, ask, and stop. Missing or ambiguous approval is
`HUMAN_APPROVAL_REQUIRED`; never add `--yes` yourself to retry.

## Non-negotiable boundaries

- Never delete a scope directory, or modify/delete anything under `archive/`.
- Never hand-edit `project.json`, `local.json`, `sprint.json`, checkpoints, snapshots or narratives.
- A retired scope is terminal; writers return `SCOPE_RETIRED`.
- Never claim the CLI proves human identity; the gate is procedural.
- Never invoke retirement from Forge, routing, handoffs, automation or heuristics.
