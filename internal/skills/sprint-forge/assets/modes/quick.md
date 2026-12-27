# Quick — one small change

No other Kyro file is needed. Unknown `quick` command: stop, `npm install -g kyro-ai`.

1. Start (runs nothing). Check ids come from `.agents/kyro/validation.json`:
   `{{KYRO_CLI}} quick start --objective "..." --criterion "..." --check <id>:1,2 --file <path>`
   One `--criterion` per observable result; number only those the check really tests. No `validation.json`: `{{KYRO_CLI}} verify --init`, or work without Kyro if nothing is executable.
2. Make the change, following the printed project rules and the repository's conventions. Run focused tests only, never the full suite.
3. `{{KYRO_CLI}} quick finish --kyro-scope <scope> --yes` checks, closes and completes.
4. Report its last lines. Never call the change reviewed or approved unless a review was recorded.

`CHECKS_NOT_TRUSTED`: the user runs `{{KYRO_CLI}} verify --trust`; never approve yourself.
Finish asks for a review: prefer a fresh reviewer that did not implement (`independent`; you are `same_session`), then run the printed command. Waive only when the user says so.
Grew past 2 files, or touches a public contract, permissions, money or migration: `{{KYRO_CLI}} quick grow --kyro-scope <scope>` (`--risk high` for security, money or migration), then `process-2.md`.
