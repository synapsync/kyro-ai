# Standard — one sprint, no roadmap

One `plan` call creates the scope and starts its sprint.

1. `{{KYRO_CLI}} capabilities --json`. Unknown command or missing verb: ABORT, `npm install -g kyro-ai`.
2. Read only the code the change needs. Write this plan outside the repository:
   `{"scope":"kebab-case","title":"","objective":"","phases":[{"id":"P1","title":"","objective":"","tasks":[{"id":"T1","title":"","description":"","context":"","files_to_touch":[],"acceptance_criteria":[],"depends_on":[]}]}],"definitionOfDone":[]}`
   - 2–4 verifiable vertical slices, each with its focused test. Criteria name focused tests; the full suite goes only in `definitionOfDone`.
   - With `validation.json` v2, a task may add `"checks":[{"check":"<id>","covers":[1]}]`.
   - `"risk":"high"` only where dependants must wait for its own review (security, data loss, migration).
   - Unknowns: `[NEEDS CLARIFICATION: <gap>]`, never guess. No violation of `project.json` `principles[]`.
3. `{{KYRO_CLI}} plan --from <file>`, then follow `process-2.md`. Never write `sprint.json` yourself.
