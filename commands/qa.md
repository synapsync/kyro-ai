---
description: Certify a scope's implementation and planning against its full specification
argument-hint: [scope-name]
---

# /kyro:qa — Certification

This command is **independent of the forge cycle** — use it anytime to validate that work meets its contract.

## Startup

1. Read `.agents/kyro/project.json` + `.agents/kyro/local.json`.
2. Resolve scope from `$ARGUMENTS`, `local.json.activeScope`, or prompt the user to select from `.agents/kyro/scopes/`.
3. Run the read-only preflight in one shell call:
   `{{KYRO_CLI}} context-pack --kyro-scope <scope> --json && {{KYRO_CLI}} doctor --artifacts --kyro-scope <scope>`
4. Load `skills/qa-review/SKILL.md`: audit dimensions, severity, verdicts and output format.
5. Read the scope's `sprint.json`; verify it is valid and synchronized with the code.

## Validation Reuse

Check `validation.closeStamp` before running any test:

- `"valid"`: **do NOT re-run the aggregate/full test suite** — the working tree is cryptographically identical to the validated tree. Reuse `closeStamp.commands` (proof only of what they ran; note `integrationStatus`) and inspect code and tests, with at most targeted single-file checks for a specific edge case.
- `"stale"`: inspect `changedFilesSinceStamp` and flag unvalidated post-validation edits.
- `"missing"`, `"unavailable"` or null: no reusable proof exists; say so in the report.

## Output

One verdict — **APPROVED**, **APPROVED WITH NOTES**, **CHANGES REQUIRED** or **REJECTED** — plus the skill's report sections. Verdicts are QA report conclusions, never written into `sprint.json`, and do not replace the binary `pass`/`fail` task verdicts of `/kyro:forge`.

Always emit the complete `# QA Certification: <scope>` report first. When `/kyro:qa` was invoked from an active `/kyro:forge` session (`qa_or_close`), do NOT stop after printing that report: immediately continue `qa-or-close.md` (on APPROVED or APPROVED WITH NOTES, load `close-sprint.md` and close the sprint; on CHANGES REQUIRED or REJECTED, materialize corrective tasks).

## Rules

- `/kyro:qa` is strictly read-only against ALL repository and Kyro files: never edit source or test files, `sprint.json`, project state, or scope artifacts during QA; report `CHANGES REQUIRED` instead. The review is a markdown report only, per `skills/qa-review/SKILL.md`'s output format.
- `/kyro:qa` never loads `agents/orchestrator.md` — it loads `skills/qa-review/SKILL.md` directly and stands outside the forge gate lifecycle.
- Spec contradiction, stale planning artifacts, or missing required tests block approval (CHANGES REQUIRED or REJECTED).
