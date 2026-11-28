---
description: Certify a scope's implementation and planning against its full specification
argument-hint: [scope-name]
---

# /kyro:qa — Certification

Audit a scope's code, architecture, security, testing, and planning artifacts against its specification.

This command is **independent of the forge cycle** — use it anytime to validate that work meets its contract.

## Startup

1. Read `.agents/kyro/project.json` + `.agents/kyro/local.json`.
2. Resolve scope from `$ARGUMENTS`, `local.json.activeScope`, or prompt the user to select from `.agents/kyro/scopes/`.
3. Run `{{KYRO_CLI}} context-pack --kyro-scope <scope> --json` and `{{KYRO_CLI}} doctor --artifacts --kyro-scope <scope>`.
4. Read the scope's `sprint.json`; verify it is valid and synchronized with the code.
5. Load `skills/qa-review/SKILL.md` to prepare the audit framework.

## Validation Reuse

Check `validation.closeStamp` before running any test:

- `"valid"`: **do NOT re-run the aggregate/full test suite** — the working tree is cryptographically identical to the validated tree. Reuse `closeStamp.commands` (proof only of what they ran; note `integrationStatus`) and inspect code and tests, with at most targeted single-file checks for a specific edge case.
- `"stale"`: inspect `changedFilesSinceStamp` and flag unvalidated post-validation edits.
- `"missing"`, `"unavailable"` or null: no reusable proof exists; say so in the report.

## Audit Scope

- **Functional correctness**: Does the implementation satisfy the task spec?
- **Architecture alignment**: Does the code follow project patterns?
- **Security**: Exposed credentials, injection risks, or authorization flaws?
- **Code quality**: Clear, maintainable, free of unnecessary debt?
- **Testing**: Sufficient coverage and validation?
- **Reliability**: Do error cases and failure modes make sense?
- **Performance**: N+1 queries, unbounded operations, or scaling issues?
- **Planning sync**: Do `sprint.json`, roadmap, task verdicts, and handoff match the code?

## Output

Produce one of four verdicts. They are QA report conclusions, never written into `sprint.json` or replacing the binary `pass`/`fail` task verdicts of `/kyro:forge`:

- **APPROVED** — implementation is correct and ready to ship/merge
- **APPROVED WITH NOTES** — acceptable with non-blocking recommendations
- **CHANGES REQUIRED** — implementation is close but needs fixes before approval
- **REJECTED** — work does not meet standards and requires redesign

The report includes findings (critical, major, minor), remediation instructions when changes are required, architecture and security sign-off, planning artifact verification, and the final decision with blockers.

## Rules

- `/kyro:qa` is strictly read-only against ALL repository and Kyro files: never edit source or test files, `sprint.json`, project state, or scope artifacts during QA; report `CHANGES REQUIRED` instead. The review is a markdown report only, per `skills/qa-review/SKILL.md`'s output format.
- `/kyro:qa` never loads `agents/orchestrator.md` — it loads `skills/qa-review/SKILL.md` directly and stands outside the forge gate lifecycle.
- The audit is strict but pragmatic — it protects architecture and maintainability.
- If implementation contradicts the spec, that is a REJECTED or CHANGES REQUIRED verdict.
- If planning artifacts are stale or misleading, that blocks approval regardless of code quality.
- If testing is missing and required, that is a blocking issue.
- The verdict is not a suggestion — it is a certification decision.
