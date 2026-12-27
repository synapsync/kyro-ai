# kiln-studio (hard, held out, five stages)

A shared pottery studio's command line tool: members, pieces, kiln firings, charges,
payments, shelves, clay and workshops. The baseline is plain Node with no dependencies,
about 1,500 lines (code, documents and public tests) in 3 commits. Each stage runs in a
fresh session.

| Stage | Request | Hidden tests (core) |
| --- | --- | --- |
| s1 | Credit holds; `--dry-run` on every change, now and later | 10 (7) |
| s2 | Concession discounts; firing quotes | 14 (8) |
| s3 | Dated firing rates; batch registration | 16 (10) |
| s4 | Voiding a fired firing; moving pieces | 18 (12) |
| s5 | The hold rule changes to overdue money | 14 (10) |

**Status: not calibrated.** Nothing here has been run against a model. Real difficulty
is unproven until paid control-only runs, which the owner must approve. If the control
(`none-rule`) never fails a core test in those runs, the ticket is discarded.

Later stages also re-run the earlier tests that still apply (`earlierTests` in
`ticket.json`): 10, 24, 40 and 51 of them in s2 to s5. See `bench/README.md`.

## Why mistakes are expected

This is a hypothesis, not a measurement. Every requirement is written in a prompt or in
`docs/`, and nothing depends on Kyro or on how an agent keeps notes.

- s1 states two rules once (holds, `--dry-run`). s3, s4 and s5 add commands that must
  obey both without repeating them.
- The baseline adds up money in several places: balances, the balances report, the
  statement, the usage report and the export. s4 introduces a ledger line that each of
  them has to treat correctly, without the prompt listing them all.
- s5 replaces the s1 rule. Registration, batch registration, loading, moving and the
  member views all depend on it.
- s2 and s3 make price depend on the member and on the firing date, for charging,
  quoting and estimating.

The earlier tickets were passed in full by the control, and a capable agent may well
pass this one too. The codebase is small enough to read in one session if the agent
chooses to.

## Files

- `requirements-map.md`: every hidden test and the verbatim text that requires it.
- `solutions/`: reference and careless edits per stage. `mutants/`: one fault each, with
  the test that must catch it.
- `alternative/`: a second correct solution of a different design (dry runs on a scratch
  copy, concessions and prices in their own maps, quotes by firing a clone, voids as
  negative adjustments, overdue money as due charges minus payments).
- `checks.json`: the alternative files and the exact hidden tests each careless solution
  fails. `check:bench` verifies both.

| Careless solution | Mistake |
| --- | --- |
| s1 | The hold stops new pieces but not loading |
| s2 | The minimum charge is applied before the concession |
| s3 | Batch registration builds pieces itself and skips the hold and glaze rules |
| s4 | The balances report is not taught about reversals |
| s5 | Loading still uses the old balance rule |

## Running

The ticket is held out, so commands need `--release-candidate`:

```sh
node bench/run.mjs validate --ticket bench/tickets/kiln-studio/ticket.json --release-candidate
node bench/run.mjs prepare --ticket bench/tickets/kiln-studio/ticket.json --release-candidate \
  --arm none-rule --claude-bin /absolute/path/to/native/claude
```
