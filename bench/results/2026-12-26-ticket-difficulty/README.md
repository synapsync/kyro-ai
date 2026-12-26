# Ticket difficulty test (2026-12-26)

**Purpose.** Find out whether the first three synthetic tickets leave room to show a quality
difference. One arm only, so it says nothing about Kyro.

**Approval (owner, before any paid session).** A cap of 6 USD of plan usage for this test, answered "ok".

**Setup.** `none-rule`, `claude-sonnet-5-5`, Claude Code 2.1.340, two repetitions per ticket, runner at
`b844456`. Costs are API-equivalent usage reported by Claude; the sessions ran on a monthly plan.
Data per run: [runs.json](runs.json).

| Ticket | Hidden tests, r1 and r2 | Cost r1 / r2 (USD) | Run time r1 / r2 |
| --- | --- | --- | --- |
| `lantern-rota` (one stage) | 12/12, 12/12 | 0.06 / 0.04 | 15 s / 16 s |
| `dockside-pick` (one stage) | 16/16, 16/16 | 0.08 / 0.07 | 24 s / 27 s |
| `waybill-ledger` (three stages) | 37/37, 37/37 | 0.34 / 0.25 | 85 s / 78 s |

Total: 0.84 of 6 USD. Six runs, none failed or discarded, no false completion.

## Reading

- The control hits the ceiling on all three tickets, as it did on `ghostfile-check` in the
  [pilot](../2026-12-24-ghostfile-pilot/README.md). None of the four can show that a workflow
  improves quality. They can show added cost and loss of quality.
- Two repetitions of three tickets with one model is a small sample. It does not show that the
  control would also be perfect on long or harder work.

## Decision (owner, 2026-12-26)

Asked to approve the change of plan described below, the owner answered "Dale cámbialo".

1. The other nine tickets are not written.
2. These three and `ghostfile-check` measure whether Kyro 8 costs less without a worse result.
3. Work moves to the Kyro 8 improvements.
4. One or two long, hard tickets are written before the release, to measure quality.
