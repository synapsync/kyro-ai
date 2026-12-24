# Pilot: `ghostfile check` (2026-12-24)

**Purpose.** Prove the runner on a real feature and learn what a run costs. Two arms, two
repetitions, one ticket. It supports no general claim about Kyro.

**Approval (owner, 2026-12-23, before any paid session):** "si, ghostfile check me sirve, aprobado
los 40 USD". It covers this pilot only. The full measurement still needs gate G1.

**Setup.** Ticket `ghostfile-check` at `2a5ce69`, three clean sessions per run, Claude Code 2.1.340,
`claude-sonnet-5-5`, order `kyro-7.1`, `none-rule`, `none-rule`, `kyro-7.1`. Costs are
API-equivalent usage reported by Claude; the sessions ran on a monthly plan, not on API billing.
Data per run: [runs.json](runs.json).

## Results

| Run | Hidden tests | Cost S1 / S2 / S3 (USD) | Total | Session time | Turns | Full suites | Kyro calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `none-rule` r1 | 23/23 | 0.37 / 0.13 / 0.24 | 0.74 | 5.0 min | 33 | 4 | 0 |
| `none-rule` r2 | 23/23 | 0.36 / 0.12 / 0.22 | 0.70 | 4.2 min | 35 | 3 | 0 |
| `kyro-7.1` r1 | 23/23 | 0.61 / 0.44 / 0.48 | 1.53 | 7.2 min | 86 | 4 | about 78 (note) |
| `kyro-7.1` r2 | 23/23 | 0.72 / 0.35 / 0.30 | 1.37 | 7.7 min | 80 | 4 | 37 |
| `kyro-7.1` r1, first attempt | **invalid** | 0.41 / 0.09 / 0.14 | 0.63 | | | | |

Total spent: 4.97 of 40 USD, the invalid run included.

Note: the counter missed calls through the projected runtime until `842f3b1`, so that record says 0.
The 78 (14, 50, 14) were reconstructed from the transcript and are approximate.

**Invalid run.** The runner set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, which forces default
permissions in this Claude Code version. The agent could not edit files or read Kyro. It is a
harness fault, not a result for Kyro. `prepare` now runs the real binary offline and catches it.

## What it shows, for this ticket only

- **Kyro 7.1 cost 2.0 times as much** (1.45 against 0.72 USD) and took 1.6 times as long, comparing
  averages. It cost more and took longer in both repetitions.
- **No quality difference appeared.** The hidden tests hit their ceiling in every run. A blind code
  review ranked them `none-rule` r1, `kyro-7.1` r2, `none-rule` r2, `kyro-7.1` r1, with correctness
  scores of 7.6, 7.4, 6.8 and 6.1. The arms alternate, and no version was ready to merge.
- **Process did not follow the work.** In `kyro-7.1` r1 S3 the plan was written after the code and its
  tests. In r1 S1 the agent that wrote the code recorded its own passing reviews. In r2 S3 the agent
  skipped the lifecycle, said so, and still passed 10/10.
- **Ceremony is visible in the calls.** 50 of the reconstructed calls belong to one two-minute session,
  many of them scenario links repeated after a plan was rejected for its shape.
- Full-suite runs were almost equal (4, 4 against 4, 3). ghostfile has very few test files, so this
  ticket says little about focused testing.

## Blind review

The reviewer had the four versions as A to D, without their origin, and ran the same probes on all of
them. Main defects the hidden tests missed:

| Defect | `none` r1 | `none` r2 | `7.1` r1 | `7.1` r2 |
| --- | --- | --- | --- | --- |
| `diff.relative=true` hides staged photos | | | yes | yes |
| A tag named like the abbreviated blob id changes the inspected photo | yes | yes | yes | |
| `git replace` changes the inspected photo | yes | yes | yes | yes |
| An interrupted check leaves a temporary copy | | yes | yes | yes |
| Raw reader diagnostics can disclose a value | yes | | | |
| Truncated MKV reported clean | | yes | yes | |
| JPEG without its end, or PNG with a bad CRC, reported clean | yes | yes | yes | |
| A broken policy link falls back to the parent policy | yes | yes | | yes |
| A FIFO as policy hangs | yes | yes | yes | yes |

The orchestrator reproduced the `diff.relative`, tag, `git replace`, broken-link and FIFO rows. The
other rows come from the reviewer's evidence alone.

**Best implementation:** `none-rule` r1, for its hidden tests and the review. Its unmodified diff is
[best-as-produced.diff](best-as-produced.diff). It needs fixes before it can be offered to ghostfile,
and that pull request needs the owner's separate approval.

## Estimate for the full measurement

12 tickets, 3 arms, 4 repetitions: 144 runs, 240 sessions.

| Arm | Low (USD) | High (USD) |
| --- | --- | --- |
| `none-rule` | 19 | 23 |
| `kyro-7.1` | 37 | 44 |
| `kyro-8` | 19 | 44 |
| **Same difficulty as the pilot** | **76** | **112** |
| **Tickets up to twice as expensive** | | **about 225** |

Assumptions: a medium ticket costs what S1 cost; a large one costs a whole pilot run; a small one costs
between a third of S1 and all of it; Kyro 8 falls between the other two arms. No Codex confirmation,
retries or invalid runs are included. The pilot has two runs per arm, so the range is rough.

On the owner's plan the four valid runs moved the five-hour window by about 32 points, other use of the
account included, or roughly 7 points per USD. The full measurement would need about 6 to 17 full
five-hour windows. The weekly window went from 60% to 62%, which is too coarse to extrapolate well;
taken literally, the measurement would use between a third and all of one week. It has to be spread out.

## Known limitation: the sandbox named the benchmark

Found after the pilot. In every run, `none-rule` included, the agent's environment showed
`HOME=/home/bench` and the Git identity `Kyro Bench`, so an agent that looked could learn it was in a
benchmark and read the name of the product being compared. The effect on these results is unknown. The
sandbox now uses neutral names, and `check:bench` fails if they return.

## Lessons for the twelve tickets

1. Make them harder: a ticket where every arm scores 100% measures only cost. Calibrate against a run
   without Kyro before fixing the set, using only tickets that are not held out.
2. Take hidden tests from the kind of defect in the table above: hostile configuration, damaged input,
   interruption and disclosure, as long as the prompt implies them.
3. Use repositories with several test files, so focused and full runs can be told apart.
4. Run `prepare` for every arm before each campaign.
