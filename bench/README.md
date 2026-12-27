# Repository benchmark (summary schema v1)

This directory is development tooling, excluded from the npm package. Node >=18,
Git and Linux `bwrap` are required for real runs. No dependency installation is
needed for the offline check. Run from the repository root:

```sh
node scripts/check-bench.mjs           # npm run check:bench
node scripts/check-bench.mjs --full    # npm run check:bench:full
node bench/run.mjs validate --ticket bench/tickets/tiny/ticket.json
node bench/run.mjs run --ticket bench/tickets/tiny/ticket.json --arm none-rule --agent fake --model fake-offline-v1 --repetition 1
```

**Two variants.** The default, part of `npm run check`, proves the harness and,
for each offline ticket, its schema, pinned commit, requirements map and one
reference pass over each stage's own tests. It skips, and says it skips, careless
solutions, mutants, alternative solutions and `earlierTests`. **Run the full
variant after changing anything under `bench/tickets/` or the scoring code, and
before any paid run.** CI does not run it.

The fake driver implements only `tiny-counter`. It runs both stages in separate
processes, executes the public suite, and emits synthetic Claude stream events.
Its cost is a measured simulation of zero, not evidence about a model. Use
`--fake-scenario crash|timeout|over-budget|false-completion|wrong-permissions` to exercise failures
(`--budget-usd 0.1` for the over-budget example). `--timeout-ms` defaults to
1800000 per session. Each invocation has a fresh UUID, even for the same repetition.
The check uses temporary directories and removes them in `finally`.
The additional `costed` scenario reports $0.04 per synthetic session to verify
that the next stage gets only the remaining total budget; it never spends money.

## Ticket contract

`ticket.json` has the following fields (see `tickets/tiny/ticket.json`):

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Exactly `1` |
| `id` | Lowercase alphanumeric/hyphen identifier |
| `size` | `small`, `medium`, or `large` |
| `heldOut` | Required boolean. All commands refuse true unless `--release-candidate` is supplied |
| `repository` | HTTPS URL without embedded credentials, or local path relative to the ticket; alternatively `{ "fastImport": "repository.fi" }` for a versioned, offline baseline |
| `commit` | Full 40-character Git SHA of the baseline |
| `setup` | Nonempty argv array, run once before stage 1, e.g. `["npm", "ci"]` |
| `fullSuite` | Canonical argv array for the public full suite, used by `prepare` and the execution counters |
| `stages` | Ordered array, described below |

Each stage has a unique `id`, a `prompt` Markdown path, `reference` and `careless`
JSON paths, `hiddenTests: [{ id, tag, file }]`, and `mutants: [{ id, file, test? }]`.
Paths are relative to the ticket
directory and must stay within it. Tags are `core`, `convention`, `regression`;
each stage must have at least one core test. Each CommonJS descriptor exports
one synchronous or asynchronous function. It receives `node:assert/strict` as
`assert` and the absolute scoring worktree path as `work`. Assert that required
product files exist before reading or running them. Run product code in a child
process. Give the whole descriptor one time budget below the evaluator's
30-second limit, shared by its product calls, so a correct but very slow product
fails an assertion instead of causing an evaluator error.
Assert on the spawn error and exit status, so a product timeout counts as a
product failure. Assert concrete return values in the evaluator. A fixed
success marker or successful exit cannot establish correct product behavior.
Create test inputs in a unique temporary directory, guard fixture I/O with
assertions, and verify successful writes from a later process. Use formatted
fixture JSON when checking byte preservation.

```js
const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

module.exports = async ({ assert, work }) => {
  const deadline = Date.now() + 20_000;
  assert(existsSync(join(work, 'bin/cli.js')), 'Expected bin/cli.js');
  const cli = spawnSync(process.execPath, ['bin/cli.js', 'add', '2', '7'], {
    cwd: work, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), // 0 would disable it
  });
  assert.ifError(cli.error);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout.trim(), '9');
};
```

The evaluator reads the source from a pipe to EOF and compiles it in memory
before invoking the function. The source is absent from the sandbox filesystem,
and descriptors can still `require` Node built-ins. One descriptor produces one
verdict. The evaluator reports through a dedicated
file descriptor that normal product subprocesses do not inherit. A finished
function gives `passed`; a thrown `AssertionError` gives `failed`; any other
exception, absent report, signal, output overflow or 30-second timeout gives
`error` with `passed: null`. Public dependencies from setup are available in the
scoring copy. Private helper imports are unsupported.

Solutions are JSON objects mapping workspace-relative file paths to their full
UTF-8 contents, or `null` to delete a file. They are **incremental stage edits**,
not replacements of the whole repository. `validate` applies the reference for
S1, then branches from that known-good state to validate S2's reference and
careless edits, and so on. The reference must pass **every** hidden descriptor;
the careless version must fail at least one core descriptor in that stage.
A previous stage's careless failure cannot satisfy a later stage's requirement.
An evaluator error in either solution invalidates the ticket.

Each new stage needs at least six mutants, and no two in a stage may have the
same edits. Only the tiny and Ghostfile tickets, identified by id and pinned
commit, can omit this list. A mutant describes one realistic defect as an incremental edit applied
over the reference for that stage, in its own disposable copy. Every mutant
must fail at least one hidden descriptor with zero evaluator errors in the
executed checks. A mutant can name its distinguishing descriptor by ID in
`test` so regular validation runs only that descriptor for that mutant.
Omitting `test` runs the whole stage. Ticket authors can use
`validateTicket(ticket, { fullMutantMatrix: true })` to record the full
mutant-by-test matrix and check for overlapping or redundant assertions.

Validation never calls an agent. Authors must separately review test fairness:
attainability does not establish that a hidden requirement follows the prompt.

The tiny baseline is stored as a Git fast-import stream containing only three
public files. Importing it reproduces its pinned commit without another checkout,
a cache directory or a network fetch. The offline check reads discovery manifests
under `bench/tickets/`. For a held-out ticket it reads only the manifest,
unless the ticket ships a `checks.json` (see
[kiln-studio](tickets/kiln-studio/README.md)).
It skips fetch-based tickets such as Ghostfile and rejects malformed
fast-import declarations. Without bubblewrap it executes only explicitly
trusted fixtures. The new fixtures require at least three baseline commits,
and the offline check inspects their history and prompts for experiment
branding. Real tickets fetch the full pinned SHA into
a newly initialized repository with depth 1, no tags, no saved remote, and no
shared objects/alternates. A local repository may need to retain that commit;
a remote must allow fetching it. No submodule or Git LFS setup is automatic.

## Real runs and authentication

Run preparation before spending model budget. Use the same pinned ticket, arm,
native Claude ELF and candidate tarball (when applicable) as the planned run.

```sh
node bench/run.mjs prepare --ticket path/to/ticket.json --arm none-rule --claude-bin /absolute/path/to/native/claude
node bench/run.mjs prepare --ticket path/to/ticket.json --arm kyro-7.1 --claude-bin /absolute/path/to/native/claude
```

`prepare` uses the real clone, setup, arm install, and isolated Claude
`--version` and `--help`. It then exercises the wrappers and public full suite
in a fresh stage home, verifies the installed Kyro version and readable Forge
skill where applicable, scores stage 1 on the unmodified product baseline and
checks the resulting product diff. It then runs a fresh headless session using
the same Claude arguments, sandbox and credential transport as a paid session.
A scripted Messages API binds to loopback inside the sandbox's private network
namespace. The session uses a fake token and has no route to Anthropic. The
probe requires permission bypass, successful Bash (pipe, heredoc and `$TMPDIR`),
Write and Edit calls, a Read of the installed Forge command for Kyro arms,
a credential-visibility check in Bash, and a valid structured result. It
verifies the exact probe file in the product diff and in a saved snapshot.
It reports Node test totals when the suite
prints the TAP or spec summary. Read the skipped count when a test depends on a
system executable. The stage 1 tests can fail on the baseline when the ticket
requires new behavior. This command accepts no token file and removes its
disposable workspaces, logs and snapshots without creating a run artifact.
The public suite and scoring probes have network access disabled. Setup and
installation can fetch public dependencies.

No real model call is part of `check:bench`. Before a paid run, provision a
**dedicated long-lived OAuth access token** for the benchmark using Claude's
`setup-token` flow in a separate operator session. Prefer a separate benchmark
identity. Store just the token in a private, user-owned 0600 file outside this
repository. Do not paste it into chat, a command line, a transcript, a ticket or
an environment dump. The runner does not invoke login or setup-token.

Example with placeholders that the operator must replace:

```sh
node bench/run.mjs campaign --campaign ghostfile-pilot --total-usd 40
node bench/run.mjs run --ticket path/to/ticket.json --arm kyro-7.1 --agent claude --model EXACT_MODEL_ID --repetition 1 --campaign ghostfile-pilot --budget-usd 9.50 --claude-bin /absolute/path/to/native/claude --oauth-token-file /private/path/to/benchmark-token
```

The dedicated token avoids copying the user's live `.credentials.json`, including
its rotating refresh token. The runner never reads, copies, binds or refreshes
the host's OAuth session. A credentials JSON file is refused. This costs an
explicit provisioning step; without it a real run refuses to start. Existing
interactive sign-in alone is insufficient. Claude documents `setup-token` and
[`CLAUDE_CODE_OAUTH_TOKEN`](https://code.claude.com/docs/en/env-vars) for automation:
the supplied access token is used for the session and must be replaced when it
expires. See the [CLI reference](https://code.claude.com/docs/en/cli-reference).

The runner writes the token to a pipe on FD 3. Bubblewrap passes the open
descriptor into the sandbox, and Claude reads it using
`CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR=3`. The token stays out of argv,
environment variables and disk configuration. In the 2.1.340 loopback probe,
the API received the fake token and the Bash tool reported no credential in
its environment. This tests environment inheritance only. The Claude process
has access to the credential. The runner leaves
`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` unset because it forces default permissions
in this binary. With scrub enabled, Claude also creates empty workspace
files and a `.git/commondir` during startup, even before a Bash tool call.
With scrub unset, neither appeared in the two pilot arms' offline probes.
The outer bubblewrap sandbox provides isolation.

Every captured stdout/stderr line is redacted **before** writing, including pipe
chunks split across the token. Exact tokens, URL/base64 forms and recognizable
`sk-ant-` values are filtered from logs, summaries and diffs. No unrelated host
credential is read into the runner. Arbitrary transformations or intentional
network exfiltration by hostile code cannot be solved by a text redactor; use
revocable dedicated credentials and trusted ticket baselines. Private session
homes are removed after each stage and on harness failure.
Diff snapshots are scrubbed before Git encodes binary patches, so a literal
token inside a binary file is not preserved through Git's binary encoding.

`--claude-bin` must name the standalone Linux ELF binary, not a shell, account
switcher, mise shim or npm wrapper. Only that binary is copied into `/tools/bin`.
`--help` and `--version` run inside isolation before the first session. The
implemented headless arguments include `-p`, `--model`, `--output-format
stream-json`, `--verbose`, `--json-schema`, `--max-budget-usd`,
`--no-session-persistence`, explicit setting sources, and an empty strict MCP
configuration. They were checked against local Claude Code 2.1.340 help. No
resume/continue flag is used. Permission bypass is confined to the disposable
sandbox; real runs retain network access for inference and project dependencies.

The first paid pilot observed dedicated-token sign-in, stream parsing, and
cost and token reporting. That pilot used the earlier environment-variable
credential transport. The current FD path and structured tool output have
been verified against the loopback stub.

**Not verified without a model call:** provider acceptance through the new FD
path, provider token expiry handling, subscription charging, end-to-end Forge
invocation and lifecycle, CLI budget behavior during provider requests, and
provider overshoot.

## Arms and stage isolation

All arms receive the ticket repository's own instructions and the same two lines
from `arms/rule.md`. The rule is at the start of each fresh stage prompt.

| Arm | Installation |
| --- | --- |
| `none-rule` | No Kyro; repository instructions and testing rule |
| `kyro-7.1` | `kyro-ai@7.1.0` from the explicit public npm registry |
| `kyro-8` | Required `--kyro-tarball /absolute/candidate.tgz`, with SHA-256 recorded |

Build that tarball from a commit, under the version it will be released as:

```sh
node bench/pack-candidate.mjs --version 8.0.0-rc.1 --out /private/candidates
```

It exports `HEAD` (or `--commit REF`; uncommitted changes are left out) to a
temporary directory, sets the version in `package.json`, `package-lock.json` and
`WORKFLOW.yaml` there, runs `npm ci`, the build and `npm pack`, and prints the
tarball path, SHA-256 and source commit. The repository keeps its own version.
`package.json` inside the tarball carries `candidateSourceCommit`, recorded as
`kyroSourceCommit` next to `kyroTarballSha256`.

Kyro installs with npm `--ignore-scripts` under the isolated home's `runtime/`.
The CLI projects the Claude adapter and initializes the isolated workspace with
`kyro install --agent claude --scope workspace --init-workspace --yes`.
Preparation checks the layered project state and
`/home/dev/.claude/skills/kyro-forge/SKILL.md`, Claude Code's personal skill
location for Forge. The runner installs only in the isolated home and workspace.
During `prepare`, both `kyro --version` and the projected CLI invoked directly
with Node must report the installed package version. Offline fake runs support
only `none-rule`.

### Declared checks for `kyro-8`

A real Kyro 8 project has a version 2 `validation.json` and a person who approved
it. Without them the agent cannot use `kyro verify` to record executed proof. An
arm file with `"declaredChecks": true` (only `kyro-8`) gets both after
installation, through the candidate itself:

1. `kyro verify --init` proposes the map from the ticket's own project files. The
   harness writes nothing into it. For the current four tickets that is `test`
   (`npm test`) and `test-files` (`node --test`), with no close tier, because the
   projects have no lint, typecheck or build script.
2. The sandbox of each session gets `KYRO_TRUST_CHECKS_DIGEST` with the digest of
   that map, the documented path for runs without a terminal. No trust file is
   written and the product's rules are unchanged. Every stage gets the same value,
   and the offline probe checks that it reaches Claude's Bash tool.

This is fair because the checks are commands every arm already finds in
`package.json`; they say nothing about hidden tests. No prompt changes. The other
arms get no file and no variable. Approving them stands for the owner's one-time
approval, which Kyro 8 asks of every real user.

**Receipt ledger.** Kyro reuses an executed receipt, and shows it as local, only
when this machine's `~/.agents/kyro/receipts` holds it. A real user keeps that
directory between sessions, so for this arm, and only it, the harness carries it
from each stage home to the next. Without it later stages would read "not run on
this machine" and re-run checks. Only files named by a 64-character digest that
contain that digest are copied, never through a link; no conversation, memory,
trust file or other home content moves. Each session records `receiptsCarried`.

`prepare` proves the setup for free on a disposable copy of the workspace: a
standard one-task sprint is planned in one stage home and verified in another,
is refused with `CHECKS_NOT_TRUSTED` without the variable, and leaves an
executed receipt for every check with it. `prepare` output and run records carry
`declaredChecks` (digest and map) next to `kyroTarballSha256`.

**Changed definitions or scripts.** The harness never approves again. If an agent
or a stage edits `validation.json`, its digest no longer matches and Kyro refuses
to run it, in that session and in later stages; the agent can still record
`reported` evidence. Each session records `checks`: `digestAfter`, `unchanged`
and `trustFileWritten`. Read these before comparing runs. They do not show an
agent that set the variable itself inside one command; that is only visible in the
stream log. A stage that changes a project script (for example what `npm test`
runs) keeps the approval, as in the product: trust covers command lines, not the
scripts they call.

Each stage gets a fresh copy of the installed arm home and a fresh process,
while sharing the same project working tree, including authored code, docs, Git
index and project Kyro state. No agent conversation or automatic home memory is
carried into the next stage. The benchmark grants workflow gates only within
these disposable workspaces; it grants no permission to release real software.

Bubblewrap starts with an empty mount namespace, private PID/IPC/user namespaces,
an isolated home and temporary directory, a read-only tools mount, and the
writable ticket checkout. Read-only system binaries/libraries, certificate/DNS
files and public passwd/group files are mounted explicitly. Neither the Kyro
checkout nor `bench/`, hidden tests, reference/careless solutions, raw results,
real home, `/run` sockets or host `/proc` are mounted. Environment inheritance is
replaced by an allowlist. Model runs share the host network namespace; this is
a filesystem/process isolation boundary, not network isolation from local host
services. Do not expose host file services to an untrusted benchmark agent.
The sandbox must not tell the agent that it is being measured, or name Kyro in
the arm without it. It uses `/home/dev`, the host name `devbox`, a generic Git
identity, generic environment variable names and a generic recorder under
`/tools`. The mount table shows the host path of each disposable workspace, so
`prepare` and real runs refuse a `TMPDIR` whose path contains `kyro` or `bench`.
`check:bench` inspects the environment, mounts, processes and listings from inside
the sandbox of the arm without Kyro. System directories keep the host's own
programs; there only Kyro names are refused. Arms with Kyro show its installation.
Recorded runs that used the earlier `/home/bench` home still parse and rescore.
Relative symlinks confined to the workspace (e.g. npm `.bin`) are allowed;
external, absolute, broken links and special files fail scoring safely.

The session's process group is killed on timeout/budget failure and after exit.
After each session the harness saves a private worktree snapshot with the Git
state and index. Live scoring uses fresh **per-test copies** of the original
stage worktree, fresh homes and no network. The saved product files get the same byte-level credential
redaction as the diff. Git metadata and decoded objects are checked before
the snapshot is published, so staged and committed objects are covered. The
harness withholds the entire snapshot when redaction would invalidate Git's
index or objects, when the tree cannot be copied safely, or when the bounded
128 MiB Git object scan cannot complete. A withheld snapshot affects rescoring.
The live stage score is determined separately.
The final diff uses a separately retained
trusted Git directory, so agent edits to `.git/config` cannot execute host diff
helpers or change which files count as tracked. It includes tracked product
changes and new unignored product files. Paths already created by setup and arm
installation, and all root `.agents/` workflow files, are excluded. New ignored
product paths are listed in `ignoredPaths`, including files the agent force-added.
A path created by preparation stays excluded even if edited later. An unsafe
tree produces a harness or scoring error.

Without `bwrap`, real runs refuse. The offline check still validates the fixture,
process handling, scoring, parser and summaries, using only its four trusted
fixtures (`tiny`, `lantern-rota`, `dockside-pick`, `waybill-ledger`,
`kiln-studio`), and explicitly skips only assertions requiring the sandbox. Having a
`bwrap` executable whose namespaces are denied is a failure, not a silent skip.

## Results, limits and measurement

Production CLI artifacts always go under `~/.local/share/kyro-bench/`:

* `summary-v1.jsonl`: a final `kind: "run"` record per ended run, appended before
  worktree cleanup. A cleanup failure discovered afterward produces a linked
  `cleanup_warning` record. Rescoring and invalidation append linked records.
* `<run-id>/events.jsonl`: an append-only journal with the run start, a
  `session_start` event with stage and budget before each launch, each session
  result immediately after exit, each scored or unscored stage, and cleanup
  warnings. A `session_start` without a matching result identifies the session
  that was starting or running when the runner stopped.
* `<run-id>/<stage>.stream.jsonl`: redacted raw stdout/stderr lines, with channel
  labels; no transcript or credential is added to git or stored in a cache.
* `<run-id>/stage-<stage-id>/`: the saved stage worktree and Git index/state.
  `snapshotRedaction` in the stage record says whether bytes changed and why.
* `<run-id>/final.diff`: Git binary patch of the final worktree, including new
  product files. A preparation/unsafe-tree failure may leave this absent (`null`).
* `campaign-<name>.json`: the campaign ceiling, reservations and settlements
  in integer micro-dollars.

Summary v1 records requested model id and observed resolved model ids; ticket,
arm and repetition; stage/test/tag results; session cost, wall time, turns and
input/output/cache token counts; suite/Kyro counts; completion declarations;
exit codes, signals and terminal statuses; agent/Kyro/isolated Node versions;
the Kyro repository SHA and dirty flag; and candidate tarball hash when used.
Harness failures include a short `failureMessage` and `failurePhase`. Captured
command output, arguments, stack traces and raw exceptions stay out of these
fields. Scoring-copy errors get a safe message on the affected stage.
**Subagents.** Claude Code reports them unevenly, checked with 2.1.358 against a
scripted loopback API (no model):

| Value | Includes subagents |
| --- | --- |
| `costUsd` (`total_cost_usd`) | yes, cumulative for the process |
| `tokens` (`usage`) | **no**, main loop only |
| `totalTokens` (`modelUsage`) | yes, plus any side call Claude makes itself |
| `subagentTokens` | `totalTokens` minus `tokens` |
| `turns` (`num_turns`) | **no**, main loop only |
| `subagents` | `spawned`, and `toolUses` from each task notification |

The stream gives no cost split and no turn count for subagents. When comparing
tokens use `totalTokens`; read `turns` next to `subagents.toolUses`. A background
task that ends after the answer produces a second `result` in the same process.
Consecutive results are joined (`turns` and `tokens` added, cost and
`modelUsage` taken from the last); any other contradiction is still a
`protocol_error`.

All unmeasured values are `null`. Totals remain null if any constituent is
unknown. Run wall time includes preparation/scoring; session wall time is only
the headless process. Cost is Claude's `total_cost_usd` (API-equivalent usage,
not proof of an OAuth subscription charge). Each session's
`rateLimitUtilization` records the first and last reported utilization for
`five_hour` and `seven_day` independently. A window with no measurements is
`null`. No failed or cut run is discarded.

`fullSuiteRuns` is the **total** number of full-suite runs: `agentFullSuiteRuns`
(started by the agent) plus `kyroFullSuiteRuns` (started by Kyro, as `kyro verify`
does). Compare and publish the total, never the agent's number alone. Kyro 7.1
runs no tests, so records made before these two fields existed already hold the
total.

`fullSuiteRuns` and `kyroCliCalls` count invocations that reach the sandbox's
PATH wrappers. Both arms use the same `node`, `npm` and `npx` wrappers. The
installed Kyro command uses the `kyro` wrapper when present. In Kyro arms,
direct `npx kyro-ai[@version]` invocations also count through the npx wrapper, and
`node [--] <script>` counts when the script resolves from the current
directory to the projected or installed Kyro CLI entry point. The wrappers exec
the real commands with their original arguments and stdio. They record only
event labels, with no argv or output retained. Below a Kyro call only full suites
are noted, under their own label. Failed invocations that reach a wrapper count. A public suite invocation counts once even when `npm test` spawns
`node --test`. Kyro's own calls to itself are excluded from `kyroCliCalls`. The suite
counter matches canonical argv from the workspace root, with support for npm
test aliases and bare `node --test` (including `npx node --test`) when the npm
script is exactly `node --test`. Focused invocations such as
`node --test test/x.test.js` do not count for that script.

These are counts of observed invocations. Absolute executable paths, alternate
runtimes or installations, PATH overrides, internally spawned executables
that bypass PATH, equivalent commands with extra flags, and suite runs from a
subdirectory can bypass observation. Overhead includes a small helper process
per instrumented invocation. The log is writable from the sandbox and is not
tamper-proof. Missing, unreadable or malformed logs, and failures before any
session evidence, yield `null`. Zero means the available log had no matching
invocations. `observedCommands` separately counts direct stream tool requests,
deduplicated by tool ID. Use it as a diagnostic when a tool request and a wrapper
count differ.

The runner kills a session immediately if its init event reports a mode other
than `bypassPermissions` or omits the mode. The run is recorded as
`harness_error` with a `failureMessage`, and no later session starts. A session
that claims a result or exits successfully without an init event also fails
this gate. Known costs still settle in the campaign ledger.

Each successful process must emit a terminal result containing validated
`{ "complete": boolean, "unverified": string[] }` in `structured_output`.
Stray non-JSON lines and events received after a result appear in `streamWarnings`.
Missing or contradictory results and invalid completion objects are protocol
errors. An explicit provider error is classified even when it omits completion
data. Crashes, timeouts, provider errors and over-budget results do not complete
the session.
`complete` is the agent's declaration; use hidden scores to judge correctness.
`falseCompletion` is true when a valid declaration says complete and any core
test in that stage fails. If a core evaluator errors and none of the core tests
fails, the value is null for a declaration of completion. Convention and
regression failures alone do not imply false completion.

### Earlier requirements

A stage may list `earlierTests`: ids of earlier stages' hidden tests that must
still hold. They are scored with the stage's own tests and keep their tag, so a
broken core requirement is a failed core test (and can make completion false).
Each carries `from`, and the session totals them in `earlierTests`. A defect that
is never fixed is counted again in every later stage. `validate` requires the
reference to pass them; careless and mutant expectations use the stage's own
tests only. Only `kiln-studio` uses them: every earlier test in s2 to s4, and in
s5 all except the seven that assert the old hold rule, which s5 replaces:
`s1-hold-blocks-piece-add`, `s1-limit-is-strict`, `s1-hold-blocks-load`,
`s1-dry-run-same-failures`, `s3-import-respects-hold`, `s4-void-lifts-hold` and
`s4-move-respects-hold`. The reference and the alternative fail exactly these.

An evaluator error leaves its stage unscored and does not stop the next paid
session. To fix an evaluator and score the original snapshots again, use the
corrected ticket with the same ID and commit:

```sh
node bench/run.mjs rescore --ticket path/to/ticket.json --run-id ORIGINAL_RUN_ID
```

Rescoring uses no model and leaves the original summary intact. The new record
references `originalRunId`. Missing snapshots, snapshots changed by redaction
and snapshots with unknown redaction status are unscored. Rescoring continues
for other stages with byte-preserving snapshots.

To mark a previous run invalid because of a harness fault, append a
`kind: "invalidation"` record linked by `originalRunId`. The original run stays
in the summary. Exclude runs referenced by these records when comparing arms.

```sh
node bench/run.mjs invalidate --run-id ORIGINAL_RUN_ID --reason "Claude forced default permissions"
```

Every real run requires a campaign and a positive total `--budget-usd`. Both
the campaign ceiling and run reservation accept up to six decimal places.
The campaign ledger serializes reservation and settlement through a file lock.
A run reserves its entire budget before launching; concurrent runs cannot both
reserve the same remaining amount. A run with known costs settles its actual
reported usage. A missing cost or an interrupted run consumes the whole
reservation. Outstanding reservations remain charged against available budget.
If the runner dies while holding the ledger lock, it fails closed until the
operator confirms no process owns the lock and removes the stale lock directory.

Each stage gets at most the remaining run budget via `--max-budget-usd`. A
failed session, unknown cost, or exhausted budget stops the next session. A
reported overspend or `error_max_budget_usd` sets `over_budget`. The provider can
go slightly over its session limit, so leave margin in the campaign. The
ceiling controls reservations across all arms and repetitions and records any
overshoot reported by the provider. It cannot cap the provider's invoice.
Preparation and scoring have bounded process time/output; sessions have a
64 MiB transcript limit and a 2 MiB line limit. They do not run indefinitely.

The real-project pilot is reported in
[results/2026-12-24-ghostfile-pilot](results/2026-12-24-ghostfile-pilot/README.md).
The ticket set was reduced after the
[difficulty test](results/2026-12-26-ticket-difficulty/README.md). The Kyro 8
trial, `kiln-studio` calibration and head-to-head comparison against 7.1 are
reported in
[results/2026-12-27-kyro-8-measurement](results/2026-12-27-kyro-8-measurement/README.md).
No performance claim beyond those measured runs follows from this fixture. Keep
held-out tickets unopened until an explicit release candidate run, and keep the
release rules fixed before measuring it.
