# Validation tiers

Kyro separates **task**, **sprint close** and **integration** validation so agents neither rerun a project's
aggregate suite after every task nor pay it as a fixed cost on every sprint. The agent-facing policy lives in
`internal/skills/sprint-forge/assets/protocols/validation.md` and `close-validation.md` (Forge, its delegates and the standalone executor). This page documents the policy for humans.

| Tier | When | What runs |
|------|------|-----------|
| task | `execute_task` / `review_task` | Focused checks: `context-pack --task` → `validation.task`, plus focused checks for `validation.uncoveredFiles` |
| close | `qa_or_close` / `close_sprint` | Proportional to the sprint's change: scope pack → `validation.sprint` (plus `integration` when escalated) |
| integration | integration boundary (e.g. CI before merging) | The aggregate suite: `integration`, declared at `integrationBoundary` |

## Policy

- **Focused by default.** Broaden, up to the aggregate suite, when a task changes cross-cutting contracts
  (shared types, build/packaging, install, wiring) and state the reason in `record-evidence --notes`.
  Avoid redundant aggregate runs.
- **Live criteria win.** The review checks every criterion: `kyro review` per task in 7.x and for high-risk tasks, the final review in process 2. A criterion in force is satisfied (reusing
  valid evidence first) or corrected/waived through the authorized flow (`plan --update-active`,
  `review --waive-criterion`); it is never silently skipped. Planners therefore name close validation in the
  sprint `definitionOfDone` and keep the aggregate suite out of task criteria; unscoped full-suite runners never
  belong in `acceptance_criteria`.
- **Expensive proofs** (mutation/revert, byte-identical history, package/install) run when the criteria or
  the contract under change require them, or when the task `context` starts with `High risk:`.
- **Evidence reuse.** A checker reuses maker evidence only when it records the command, a passing result
  and a verifiable reference to the tested state (a clean revision captured at test time that matches the
  current state, or the same session with verifiable absence of relevant changes, including other agents),
  and the relevant inputs have not changed since. `mtime` and `reviewedMaterialDigest` (task
  metadata/evidence, not source contents) are not proof. Otherwise the affected focused checks rerun.
- **Close tier** (`sprint-forge/assets/protocols/close-validation.md`): reconcile the sprint's changes
  with git first (working tree plus the sprint's commits; date-based commit selection is an approximation)
  and pass missing paths with `context-pack --sprint-file <path>`; then run `validation.sprint.commands`,
  task-created checks from `evidenceCandidates` that still apply, and focused checks for uncovered files.
  The aggregate runs at close only when declared in `close`, escalated, or justified by a cross-cutting
  change. Reconciliation only adds files, so selection may include extra checks.
- **Integration status.** Every close note records exactly one: `ran at close`, `satisfied by reused
  evidence` (with the tested-state reference), `deferred to <integrationBoundary>` (only when a named
  mechanism exists), `not configured`, or `pending: no integration mechanism identified`. Kyro neither
  runs nor verifies CI.

## Close-validation stamp

After close validation passes, `kyro close-validation --record --command "<cmd>"` stamps the tested tree so
QA, re-QA and close can reuse the result instead of running the suite again. Command reference:
[cli.md](cli.md#close-validation-stamp-kyro-close-validation).

| `validation.closeStamp.status` | Meaning | What to do |
|--------------------------------|---------|------------|
| `valid` | HEAD and every file outside `.agents/kyro/` match the stamp | Reuse `commands`; do not rerun the aggregate. At most targeted single-file probes |
| `stale` | Something changed after the record | Run focused checks for `changedFilesSinceStamp`, broaden only for an `escalate` or cross-cutting change, record again. Close refuses until then |
| `missing` | No stamp for the active sprint | No reusable proof; run close validation and record it |
| `unavailable` | A stamp exists but git cannot be read | No reusable proof; close is not blocked |

A stamp written by `close-validation --record` records what the caller says passed: Kyro does not run or
verify those commands, and it is labelled `reported`. A stamp written by `kyro verify --final` comes from
checks Kyro ran. In both cases `valid` means only that the tree is unchanged since then. `integrationStatus` says whether the aggregate ran.

## `.agents/kyro/validation.json`

Optional and project-owned (commit it with `project.json`):

```json
{
  "validationVersion": 1,
  "task": [
    { "id": "api", "paths": ["src/api/**"], "commands": ["npm test -- src/api"] },
    { "id": "docs", "paths": ["docs/"], "commands": ["npm run lint:md"] }
  ],
  "fallback": ["npm run typecheck"],
  "close": ["npm run build"],
  "integration": ["npm run build", "npm test"],
  "integrationBoundary": ".github/workflows/ci.yml job `test` on pull requests",
  "escalate": ["src/db/**", "package.json"]
}
```

- All seven keys are required (`[]` / `null` allowed); an omitted key makes the map invalid.
- `close`: required at **every** sprint close, respected verbatim (an aggregate may be declared here).
- `integration`: the aggregate suite; runs at the integration boundary and at close only when escalated.
- `integrationBoundary`: the existing mechanism that runs `integration`, or `null`. A declaration only.
- `escalate`: minimum deterministic high-impact paths (same globs as `task.paths`). A sprint touching one
  adds `integration` to close validation. `escalated: false` means no pattern matched, not "low risk".
- `paths` accept `*`, `**`, `?` globs or a directory prefix, relative to the project root, and are used
  verbatim (spaces included). `./` and `\` in task files are normalized.
- A task file may end with one recognized change marker — ` (new)`, ` (created)`, ` (modified)`,
  ` (deleted)`, ` (removed)`, ` (renamed)`, case-insensitive — which is ignored for matching. Any other
  parenthesized text is part of the file name (`docs/guide (draft)`).

### Selection

1. Commands of every rule that matches any task file, in declared rule order.
2. Then `fallback`, when any task file matched no rule, or the task lists no files.
3. Global de-duplication keeps each command at its first position.

`validation.uncoveredFiles` lists task files with no matching rule — "no rule", never "validated". When
uncovered files exist and `fallback` is empty, the pack adds a warning and agents choose focused checks for
those files themselves; an empty command list is never a validation. Scope packs return `task: []`, the
`close` list, and — with an active sprint — the proportional `validation.sprint` selection below.

### Absent and invalid maps

- Absent: normal informational state — `"source": "none"`, empty lists, no warning. `validation.policy` is
  still present.
- Invalid (bad JSON, unknown or missing keys, malformed rules): `"source": "none"`, a
  `validation map ignored: …` pack warning, and a MEDIUM `validation-tier` finding in `kyro analyze`.
  Routing is never blocked. In both cases there are no configured commands: close validation is a reasoned
  selection from criteria, the reconciled diff and project scripts, broadened to the project's full check
  for high-impact changes or with the limitation stated (`close-validation.md`).

### Hot-path rule (`validation.policy`)

Every pack carries one short `validation.policy` line (also printed as `Validation policy:`) near the top of the
text and JSON output; the `Next task` brief and sprint-mode `plan --from` (`data.validationPolicy`) print it too. Task packs with
mapped commands say to run only `validation.task`. Without mapped commands the line asks for focused test
files and, when `package.json`, `pyproject.toml`/`pytest.ini`, `Cargo.toml` or `go.mod` allow it, shows an
example for that runner. The inference only reads those files and never produces configured commands. Scope
packs carry the close-tier rule.

### Sprint selection (`validation.sprint`)

Scope packs with an active sprint add `validation.sprint`:

- `files`: `{ path, source }` from task `files_to_touch` (non-disposed), evidence `files_changed`,
  disposed tasks' evidence (`disposed-evidence`: partial changes may remain), and `--sprint-file`
  (`reconciled`).
- `commands`: rule commands, `fallback` when a file has no rule or the set is empty, `close`, then
  `integration` when escalated — globally de-duplicated. Only configured commands appear here.
- `evidenceCandidates`: raw evidence `validation` lines per task. Free text, never commands.
- `uncoveredFiles`, `escalated`, `escalatedBy`, `escalationUnconfigured` (escalated with
  `integration: []`, plus a warning — never satisfied validation), `integration`, `integrationBoundary`.

## Executed checks (`validationVersion: 2`, `kyro verify`)

Version 1 keeps working as above and its commands are never executed. Version 2 names each command once
and runs it without a shell. All top-level keys are required, unknown keys are rejected:

```json
{
  "validationVersion": 2,
  "checks": [
    { "id": "unit", "argv": ["npm", "run", "test"], "timeoutSeconds": 900, "acceptsFiles": false },
    { "id": "file", "argv": ["node", "--test"], "timeoutSeconds": 300, "acceptsFiles": true }
  ],
  "task": [{ "id": "api", "paths": ["src/api/**"], "checks": ["unit"] }],
  "fallback": ["unit"],
  "close": ["unit"],
  "integration": [],
  "integrationBoundary": null,
  "escalate": []
}
```

`argv` entries are non-empty strings, `timeoutSeconds` is an integer from 1 to 86400. Check ids and task rule
ids are unique and match `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`.

A bare program name in `argv[0]` is looked up in absolute `PATH` entries only and never resolves to a file
inside the workspace. Name a workspace program by path (`./scripts/test.sh`, `./node_modules/.bin/tool`).
A task may declare its own checks in `plan --from`:

```json
"checks": [{ "check": "file", "files": ["test/api.test.js"], "covers": [1, 2] }]
```

`files` needs `acceptsFiles: true` on that check; each must be an existing file inside the workspace (no leading `-`, no
link that leaves it, nothing inside `.git`). `covers` lists acceptance criteria by 1-based position and is a note for reviewers,
not proof. Without `checks`, the task runs the checks of the rules matching its files, plus `fallback`.
`plan --update-active` edits `checks` under the same rules and invalidates the affected approvals; an empty
list removes the selection. Reordering criteria does not renumber `covers`: update both together.

### Commands

| Command | Effect |
|---------|--------|
| `kyro verify --init` | Proposes a map from `package.json` scripts, `pytest`, Cargo, Go or a `test` make target. Never overwrites; runs and approves nothing |
| `kyro verify --trust` | Prints every command and records approval after a typed `yes` on a real terminal |
| `kyro verify <task>` | Runs the task's checks; when all pass, records receipts, marks the task done and prints the next one |
| `kyro verify --final` | Runs `close` and `integration` checks and writes the close-validation stamp from those results |

In a 7.x sprint `verify` does not change what completes a task. In a [process 2](cli.md#process-2-one-final-review) sprint the recorded evidence lets an ordinary task continue to the final review.

### Trust

A repository cannot approve itself. Approval is stored outside the workspace in
`~/.agents/kyro/trust.json`, keyed by the workspace's real path and bound to a digest of the whole v2 map:
any change to the map asks again. Unapproved checks fail with `CHECKS_NOT_TRUSTED` and nothing runs. CI
sets `KYRO_TRUST_CHECKS_DIGEST` to the digest `--trust` prints; review the map before updating it.

`KYRO_TRUST_CHECKS_DIGEST` is not a secret: anything that can set your process environment (an `.envrc`, a
host's workspace `env` settings) can supply it. Set it only in configuration you control, and do not let a
host load environment from a repository you have not reviewed.

Approval covers the command lines, not the programs and scripts they call. **Approving `npm run test`
means running whatever this checkout's test script does, now and after later edits.**

### Receipts and reuse

A receipt holds the check, its arguments, exit code, signal, timeout, duration, the content-tree digest
before and after, and a hash of the output. A failed, timed-out or signaled check writes nothing to
`sprint.json`. A passing receipt is reused only for the same definition and arguments on the same tree,
when the check did not edit the tree. Without git the tree is `unverifiable` and nothing is reused;
file arguments that git ignores or that live under `.agents/kyro/` are never reused. The tree digest does
not cover ignored files, installed dependencies, environment variables or services: a reused pass says the
tracked content did not change, no more.

Receipts travel in committed scope files, so reuse also needs a local record. Each passing receipt this
machine produces is noted in `~/.agents/kyro/receipts/` (bound to the workspace path, never inside the
workspace, oldest pruned past 4000). A receipt without that record — from a teammate, a clone, another
workspace path or an edited file — runs again, and so does everything when the ledger is missing or damaged.
`status`, `context-pack` and their JSON show it as `executed (not run on this machine)`. The record is a
file under your home: a process allowed to write there can forge it, like the trust file.

`status`, `context-pack`, `analyze --matrix` and the close narrative label evidence `executed` or
`reported`; `record-evidence` and `close-validation --record` are always `reported`. An executed stamp stays
valid across a commit that changes no content, and becomes stale when `validation.json` changes.

A check's process group is killed when it ends, times out or Kyro is interrupted (`SIGINT`, `SIGTERM`,
`SIGHUP`, `SIGQUIT`). A process that detaches with `setsid` (or a new session) leaves that group and can
outlive the check and edit files after its receipt. On Windows, background processes of a check that ends
before its timeout are not tracked.

Full output goes only to `.agents/kyro/runs/` (gitignored; it may contain secrets and is safe to delete),
capped per run. The terminal shows the last lines of a failure.

## `kyro analyze` and `kyro plan`

Pending task criteria that require the aggregate suite produce a MEDIUM `validation-tier` finding in
`kyro analyze`, and the same detection prints a `[validation-tier]` warning (JSON `data.warnings`) when a
sprint is planned (`plan --from`) or changed (`plan --update-active`), including `--dry-run`. It matches:

- an `integration` command from the map (other than commands also used by task rules or the fallback;
  membership in `close` does not exempt it);
- an explicit aggregate-suite phrase ("full test suite", "entire check", "suite completa", …);
- with or without a map, an unscoped runner invocation: `npm test|t`, `npm run test|check`,
  `pnpm test`, `pnpm run test|check`, `yarn test|check`, `yarn run test`, `bun test`, `node --test`,
  `pytest`, `cargo test`, `go test ./...`. A runner the map lists as a task or fallback command is exempt.

Namespaced scripts (`npm run test:unit`) and narrowed runs (a file or directory argument,
`npm test -- <arg>`, `-t`, `-k`, `--filter`, `cargo test -p core`, `go test ./pkg`) are not flagged, nor is
phrasing such as "all tests in `test/x.test.js` pass". Arguments are read until the first prose word, so a
narrowing argument must follow the command. Other project-specific aggregate commands are only known
through the map. Both outputs are advisory: they never change the exit code, block close or feed the review
veto.
