# Quick — one small change

No other Kyro file is needed. An unknown `quick` command means an old runtime: stop, `npm install -g kyro-ai`.

1. Start (runs nothing). Check ids come from `.agents/kyro/validation.json`:
   `{{KYRO_CLI}} quick start --objective "..." --criterion "..." --check <id>:1,2 --file <path>`
   One `--criterion` per observable result. The numbers after the check are the criteria it really tests; never claim more. No `validation.json`: `{{KYRO_CLI}} verify --init`, or work without Kyro if nothing can be executed.
2. Make the change.
3. `{{KYRO_CLI}} quick finish --kyro-scope <scope> --yes` runs the checks, closes and completes.
4. Report its last lines. Never call the change reviewed or approved unless a review was recorded.

`CHECKS_NOT_TRUSTED`: relay the commands; the user runs `{{KYRO_CLI}} verify --trust`. Never approve them yourself.
Finish asks for a review: do what it prints. Waive only when the user says so.
Grew past 2 files, or touches a public contract, permissions, money or migration: `{{KYRO_CLI}} quick grow --kyro-scope <scope>`, then follow `process-2.md`.
