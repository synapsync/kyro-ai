---
name: qa-review
description: Senior QA auditor — code review, architecture validation, security audit, and sprint-forge planning synchronization verification
license: Apache-2.0
metadata:
  author: synapsync
  version: "2.0"
  scope: [root]
---

# Senior QA Certification

Certify against the contract. Never invent evidence or claim to have reviewed what you did not read. State what could not be verified; if it is essential to approval, the verdict is `CHANGES REQUIRED`.

## 1. Strict read-only rule (non-negotiable)

`/kyro:qa` and `qa-review` are strictly read-only against ALL workspace files: source, tests, docs, `sprint.json`, `project.json`, `local.json`, and `archive/`. Never run commands that mutate them (`review`, `record-evidence`, `repair ... apply`, `close-validation --record`, formatters, snapshot updates). Sole exception: `record-qa`, with user consent (choosing QA in Forge grants it). Defects mean `CHANGES REQUIRED` (or `REJECTED`). NEVER self-patch code or tests during QA.

## 2. Preflight and validation reuse

Resolve `{{KYRO_CLI}}` if it remains literal: if `kyro --version` works, use `kyro`; else use `node ~/.agents/kyro/current/dist/cli.js` if present; else stop and advise `npm install -g kyro-ai`.

Unless already run for this audit, run one read-only preflight:

```bash
{{KYRO_CLI}} context-pack --kyro-scope <scope> --json && {{KYRO_CLI}} doctor --artifacts --kyro-scope <scope>
```

Keep its `qa.auditTarget`; never refresh it after auditing. A failing doctor check is a finding. Then inspect `validation.closeStamp.status` before running any test:

- `"valid"`: **NEVER re-run the aggregate/full test suite** — the git working tree outside `.agents/kyro/` is cryptographically identical to the validated tree. Reuse `closeStamp.commands`, judge their coverage (they prove only what they ran), and note `integrationStatus`. At most 1–2 targeted single-file probes for a concrete suspected edge case.
- `"stale"`: flag the unvalidated post-stamp edits (`changedFilesSinceStamp`, or `reason` when it is empty). Code or tests changed after validation is an automatic `CHANGES REQUIRED`.
- `"missing"`, `"unavailable"` or null: report that no close-validation stamp exists. Prefer targeted checks; run the full suite only when certifying an unstamped tree demands it.

## 3. Audit dimensions

Read the contract (`spec`, task acceptance criteria, definition of done, conventions, principles), then the changed code and tests.

1. **Spec and behavioral truth.** Verify every requirement, scenario, acceptance criterion, boundary/limit, exit code, and error code against actual code paths, never from task summaries. Cover empty, invalid and failure inputs, and regressions of existing behavior.
2. **Repository conventions and docs sync.** Error codes, field/status names, CLI flags, config keys, and public docs (`README.md`, `docs/`, help text, changelog when applicable) match existing repo conventions without drift. Compare with neighboring code.
3. **Architecture, security and data integrity.** Module boundaries and dependency direction; file-size/complexity ceilings; authentication, authorization and input validation; path/symlink safety; race, lock and atomicity invariants; bounded resource use; no swallowed errors; zero secret or debug leaks.
4. **Test quality and proportionality.** Tests assert real behavior and edge/failure paths, not tautologies or over-mocked stubs. Task criteria use focused checks, not unscoped full-suite loops.
5. **Kyro artifact and debt sync.** `sprint.json` tasks, evidence, verdicts (7.x: fresh `reviewedMaterialDigest`; process 2: high-risk only), `handoff` (`nextAction`, `nextTaskId`, `blockers`, `note`), roadmap and `debt[]` match reality on disk. Nothing planned reads as done.

## 4. Severity and verdict

- `CRITICAL`: broken requirement, security or data-loss risk, architecture violation, or false completion state.
- `MAJOR`: missing required test, weak error handling, convention or docs drift, stale planning artifacts.
- `MINOR`: non-blocking improvement.

Verdicts reach `sprint.json` only through `record-qa`:

- `APPROVED`: no findings; safe to ship.
- `APPROVED WITH NOTES`: only `MINOR` findings.
- `CHANGES REQUIRED`: any `CRITICAL` or `MAJOR` finding fixable within the current design.
- `REJECTED`: wrong solution or serious risk that needs redesign.

## 5. Output contract

Markdown, exactly these sections:

```md
# QA Certification: <scope>

## Scope & Validation Stamp
Reviewed files and artifacts; stamp status, reused commands, `integrationStatus`, probes run; what could not be verified.

## Findings
### CRITICAL
### MAJOR
### MINOR
Each finding: `file:line`, impact, concrete fix. Write "None." under an empty severity.

## Convention & Docs Sync
## Artifact & Debt Check
## Certification Verdict
One verdict, one-line justification, and explicit blockers when not approved.
Audit target: <qa.auditTarget>
Record: `{{KYRO_CLI}} record-qa --kyro-scope <scope> --verdict <approved|approved_with_notes|changes_required|rejected> --target <qa.auditTarget> --by <actor>`
```

With `process: 2`, judge every `finalReview` criterion; add `--reviewer independent|same_session --results <file>`. Omit both lines when the pack has no `qa`. Print the full report first. Standalone, ask before recording; inside `/kyro:forge`, continue immediately.
