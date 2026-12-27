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

Check the real change against its criteria, then `{{KYRO_CLI}} review <task-id> --kyro-scope {scope} --verdict pass --yes` (or `--verdict fail --finding critical:"..." --yes`). Until it passes, nothing that depends on it, directly or transitively, can be recorded (`DEPENDENCY_NOT_VERIFIED`) or counts.

## `qa_or_close` — the one final review

1. Final verification on the finished tree. Reconcile first: `git status --porcelain` plus the sprint's commits; for files no task lists, run their checks too (`{{KYRO_CLI}} context-pack --kyro-scope {scope} --json --sprint-file <path>` names them).
   - Executable checks: `{{KYRO_CLI}} verify --final --kyro-scope {scope}`.
   - None: run the pack's `validation.sprint.commands` plus checks for its `uncoveredFiles`, then `{{KYRO_CLI}} close-validation --kyro-scope {scope} --record --command "<cmd>"` (shown as reported). Without git or a commit it still records, and every output says the tree is unverifiable.
2. That command prints the review sheet: target, start commit, and each task's criteria ids, files and evidence. No other read is needed (same data: `context-pack` → `finalReview`).
3. Review the code (`git diff <start commit>` plus untracked files) against **every** criterion; evidence is a claim to check, not the answer. Prefer a fresh reviewer that did not implement; say `same_session` when it is you. Write outside the repository:
   `{"results":[{"id":"<criterion id>","result":"met|not_met|not_verifiable","reference":"<file:line, check or reason>"}]}`
4. `{{KYRO_CLI}} record-qa --kyro-scope {scope} --verdict approved|approved_with_notes|changes_required|rejected --target <target> --reviewer independent|same_session --results <file> --by <actor>`
   - `not_met` reopens its task and prints the findings, its brief and its `Record with:` line. Fix, record with that line, repeat from step 1. Add no task for these; dependants are judged by that next review.
   - Any `not_verifiable` allows at most `approved_with_notes`.
   - A code or contract change makes verification and review stale: repeat them. A finding outside the criteria: `add-emergent` (`--risk high` if it needs its own review).
   - A failed task on unchanged code is recorded again only with `--notes "<why it was wrong>"`.
5. **Waiver, a human decision only.** Never propose it to skip work: `{{KYRO_CLI}} record-qa --kyro-scope {scope} --waive --reason "<their reason>" --by <human> --yes`. It is stored and shown as waived, not reviewed.

Every task disposed: nothing to review; verify, then close as `partial`.

## `close_sprint`

Ask for explicit approval, reporting the verdict, `independent`/`same_session` and any gaps. Before closing, register approved rules (`rule add`; ask if global) and debt changes (`../helpers/learner.md`, `../helpers/debt-tracker.md` only if there are any). Then `{{KYRO_CLI}} close-sprint --kyro-scope {scope} --outcome shipped|completed|partial|abandoned --yes [--note "integration: ran at close|reused|deferred to <boundary>|not configured|pending"] [--summary ...] [--learning ...] [--recommendation ...]`. It runs `analyze` itself and writes the archive. `abandoned` needs neither verification nor review.

After closing: `plan_sprint` → new session; `await_scope_completion` → ask to complete (`scope complete`, confirm) or expand.

No CLI verb implements a task. Hand back with “Run `/kyro:forge` to continue.”
