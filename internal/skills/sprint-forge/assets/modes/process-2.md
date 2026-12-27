# Process 2 — execute, one final review, close

For a pack with `process: 2`, this file replaces the execute, review, QA-or-close and close modes. An ordinary task continues on its evidence (**satisfied**, never "approved") and is judged once, at the end. Never open `sprint.json` to route or write it.

## `execute_task`

1. Work from the printed `Next task (...)` brief, or `{{KYRO_CLI}} context-pack --kyro-scope {scope} --task --json`. For a `remedyCommand` blocker, follow `../helpers/live-work.md`.
2. Smallest coherent change that meets the acceptance criteria. Run only focused tests for it, **never the full suite per task** (`../protocols/validation.md` before broadening or skipping). Sync docs when behavior changes.
3. Record it, once:
   - Pack has a `verify` recipe: `{{KYRO_CLI}} verify <task-id> --kyro-scope {scope}`. On `CHECKS_NOT_TRUSTED`, relay its commands and approval step to the user; never approve, set `KYRO_TRUST_CHECKS_DIGEST` or fake a terminal.
   - Otherwise: `{{KYRO_CLI}} record-evidence <task-id> --kyro-scope {scope} --summary "..." --validation "<check>" [--file <path> ...]` (no `--yes`). After three failed correction rounds add `--status blocked`.
4. No `review` for an ordinary task. Emergent work: `add-emergent`; new debt: `debt add`.

Delegation (only when asked or `delegationEnabled: true`): `../helpers/delegated-execution.md`; only the orchestrator records.

## `review_task` — `risk: "high"` tasks only

Check the real change against its criteria, then `{{KYRO_CLI}} review <task-id> --kyro-scope {scope} --verdict pass --yes` (or `--verdict fail --finding critical:"..." --yes`). Its dependants wait for the pass.

## `qa_or_close` — the one final review

1. Final verification on the finished tree (close protocol `../protocols/close-validation.md`): `{{KYRO_CLI}} verify --final --kyro-scope {scope}`. With no executable checks, run the close checks and stamp them: `{{KYRO_CLI}} close-validation --kyro-scope {scope} --record --command "<cmd>"` (shown as reported).
2. `{{KYRO_CLI}} context-pack --kyro-scope {scope} --json` → `finalReview`: `target`, and each task's criteria ids, files and evidence.
3. Review the code against **every** criterion; evidence is a claim to check, not the answer. Prefer a fresh reviewer that did not implement; say `same_session` when it is you. Write outside the repository:
   `{"results":[{"id":"<criterion id>","result":"met|not_met|not_verifiable","reference":"<file:line, check or reason>"}]}`
4. `{{KYRO_CLI}} record-qa --kyro-scope {scope} --verdict approved|approved_with_notes|changes_required|rejected --target <finalReview.target> --reviewer independent|same_session --results <file> --by <actor>`
   - `not_met` reopens its task: fix, record again, re-check dependants, then repeat from step 1. Any `not_verifiable` allows at most `approved_with_notes`.
   - A code or contract change makes verification and review stale: repeat them. A finding outside the criteria: `add-emergent`.
5. **Waiver, a human decision only.** Never propose it to skip work: `{{KYRO_CLI}} record-qa --kyro-scope {scope} --waive --reason "<their reason>" --by <human> --yes`. It is stored and shown as waived, not reviewed.

## `close_sprint`

Ask for explicit approval, reporting the verdict, `independent`/`same_session` and any gaps. Before closing, register approved rules (`rule add`; ask if global) and debt changes (`../helpers/learner.md`, `../helpers/debt-tracker.md` only if there are any). Then `{{KYRO_CLI}} close-sprint --kyro-scope {scope} --outcome shipped|completed|partial|abandoned --yes [--note ...] [--summary ...] [--learning ...] [--recommendation ...]`. It runs `analyze` itself and writes the archive. `abandoned` needs neither verification nor review.

After closing: `plan_sprint` → new session; `await_scope_completion` → ask to complete (`scope complete`, confirm) or expand.

No CLI verb implements a task. Hand back with “Run `/kyro:forge` to continue.”
