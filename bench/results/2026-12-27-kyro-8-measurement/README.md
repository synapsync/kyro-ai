# Kyro 8 measurement and release decision (2026-12-27)

**Purpose.** Trial the `kyro-8` candidate on live Claude Code runs, calibrate the held-out
`kiln-studio` ticket against the control, and compare `kyro-8` directly against `kyro-7.1` on the
two multi-session tickets (`waybill-ledger` and `ghostfile-check`).

**Setup.** `claude-sonnet-5-5`, Claude Code `2.1.340`, neutral sandbox, candidate `8.0.0-rc.1`
packed from `a48f81a` (`kyroTarballSha256: 44d99b4f51c2854e05a77b691ee533ad9491bfe491b42259d0f363ff32a777dc`).
Costs are API-equivalent usage reported by Claude on a monthly plan. `totalTokens` sums input,
output, cache read and cache creation tokens across `modelUsage` (subagents included). Raw data
per run: [runs.json](runs.json).

## Part A: trial and calibration (`kyro8-trial-2026-12-27`)

**Approval (owner):** cap of 4.00 USD. **Spent:** 1.339703 USD (3 runs, all completed, no false
completions).

Small/medium baseline from the earlier
[difficulty test](../2026-12-26-ticket-difficulty/README.md) (`none-rule`, median of 2 runs):
`lantern-rota` 12/12 at `$0.0488`, `dockside-pick` 16/16 at `$0.0738`.

| Ticket | Arm | Level | Hidden tests | Cost (USD) | vs. control | Turns | Time | Kyro calls | Suites (agent + Kyro) | `falseCompletion` |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `lantern-rota` | `kyro-8` r1 | `quick` | 12/12 | 0.1518 | 3.11× | 12 | 28 s | 2 | 2 (0 + 2) | `false` |
| `dockside-pick` | `kyro-8` r1 | `standard` | 16/16 | 0.1596 | 2.16× | 13 | 49 s | 7 | 2 (0 + 2) | `false` |
| `kiln-studio` | `none-rule` r1 | — | 100% (s1–s5) | 1.0283 | — | 54 | 421 s | 0 | 5 (5 + 0) | `false` |

- On `lantern-rota`, `kyro-8` used `quick` in exactly 2 calls (`quick start` and `quick finish`),
  yet still cost **3.11×** the control because reading Kyro instructions and project state added
  turns (12 vs. 7).
- On `dockside-pick`, `kyro-8` escalated to `standard` (> 2 files) and used 7 calls (one
  `scope complete` omitted `--yes`), with a `same_session` final review.
- Both `kyro-8` runs kept `validation.json` unchanged (`checks.unchanged: true`), wrote no
  `trust.json`, and ran the full suite twice through Kyro (`test-files` and `integration: ["test"]`).
- On `kiln-studio` (5 stages), the control passed every hidden test and every `earlierTests` check
  (s1 10/10, s2 24/24, s3 40/40, s4 58/58, s5 65/65, plus 51/51 earlier tests in s5). In this
  single calibration run it did not fail a core test, so `kiln-studio` does not establish room to
  measure a quality gain.

## Part B: Kyro 7.1 vs. Kyro 8 (`kyro8-vs-71-2026-12-27`)

**Approval (owner):** cap of 12.00 USD (2 repetitions per arm, interleaved order). **Spent:**
8.614372 USD (8 runs, no false completions).

| Ticket (3 sessions) | Arm | Hidden tests | Cost r1 / r2 (median) | Tokens r1 / r2 (median) | Kyro calls r1 / r2 (median) | Turns (median) | Suites (median) | Time (median) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `waybill-ledger` | `kyro-7.1` | 37/37, 37/37 | 1.0324 / 1.0626 (**1.0475**) | 2.56M / 2.64M (**2.60M**) | 56 / 57 (**56.5**) | 74.5 | 3 | 282 s |
| `waybill-ledger` | `kyro-8` | 37/37, 37/37 | 0.6358 / 0.6928 (**0.6643**, **-36.6%**) | 1.44M / 1.75M (**1.59M**, **-38.8%**) | 30 / 33 (**31.5**, **-44.2%**) | 58.5 | 5 | 191 s |
| `ghostfile-check` | `kyro-7.1` | 23/23, 23/23 | 1.3677 / 1.3853 (**1.3765**) | 3.64M / 3.51M (**3.57M**) | 63 / 42 (**52.5**) | 83 | 3 | 482 s |
| `ghostfile-check` | `kyro-8` | 23/23, 23/23 | 1.1284 / 1.3094 (**1.2189**, **-11.4%**) | 2.67M / 3.17M (**2.92M**, **-18.2%**) | 31 / 43 (**37.0**, **-29.5%**) | 75 | 6 | 530 s |

*(Median of 2 runs is their average. All `kyro-8` runs finished with `complete: true`,
`checks.unchanged: true`, `trustFileWritten: false`, and carried receipts across sessions:
`receiptsCarried` progressed `0 → 1–2 → 2–3`. In `ghostfile-check` `kyro-7.1` r2, stage s3
skipped Forge completely — 0 Kyro calls, `$0.2457` — and reported `complete: false`, yet `kyro-8`
still cost less in both repetitions.)*

## Limitations

- **All 11 standard final reviews in `kyro-8` were `same_session` (0 subagents spawned).** Spawning
  an independent reviewer subagent would add cost and tokens.
- **`kyro-8` ran more full suites (5–6 vs. 3 in 7.1)** because the agent ran `npm test` directly in
  addition to Kyro's `verify --final`, and because `test-files` (`node --test`) and `test`
  (`npm test`) are separate check entries. In `ghostfile-check` this contributed to longer median
  wall time (530 s vs. 482 s).
- **Task-level receipts were sparse:** across the 12 `kyro-8` scopes created in Part B, 3 stored
  `evidence.runs` on tasks; the others used `reported` evidence plus `verify --final`.
- **Small sample:** 2 repetitions, 2 multi-session tickets, and 1 model (`claude-sonnet-5-5`). These
  numbers describe these runs only and support no general claim across other repositories or models.
- **Cost vs. no workflow:** against earlier `none-rule` runs (`waybill-ledger` median `$0.2958`,
  `ghostfile-check` pilot mean `$0.72`), `kyro-8` remains more expensive.

## Release decision (Gate G2)

| Rule | Result | Action taken |
| --- | --- | --- |
| **R1, small and medium work** (`<= 1.15×` control cost, no regression) | **Failed** (3.11× on `lantern-rota`, 2.16× on `dockside-pick`) | `quick` is withdrawn from 8.0. Forge recommends working without Kyro for small changes. |
| **R2, large work** (better score or fewer false completions than control) | **Unproven** (control passed 100% on `kiln-studio` calibration run) | No quality claim over no workflow. Ship 8.0 as a verification and record tool. |
| **R3, against 7.1.0** (no lower score; lower median cost and total tokens) | **Passed** on both `waybill-ledger` (-36.6% cost, -38.8% tokens) and `ghostfile-check` (-11.4% cost, -18.2% tokens) | Proceed with 8.0 release prep after Windows CI and Kyro Lens review. |

Reducing duplicate full-suite runs and encouraging `kyro verify <task>` and independent final
reviews are deferred to 8.1 so this measurement stays tied to the tested behavior (aside from
withdrawing `quick` per R1).
