# Moving from Kyro 7.1 to 8.0

Kyro 8.0 is not released yet. This page describes what the next major version does. It is for people who use 7.1 today.

## In short

- A sprint you plan with 8.0 follows the new rules ("process 2").
- A sprint you planned with 7.x keeps the 7.x rules until you close it.
- Nothing is migrated for you. Closed sprints stay as they are.
- Kyro can now run your checks itself. You approve them first.

## What changes for a new sprint

| 7.1 | 8.0, process 2 |
| --- | --- |
| You record what you ran. Kyro stores your words. | `kyro verify` runs the approved checks and records the result. `record-evidence` still works and is labelled `reported`. |
| Every task needs its own `kyro review`. | Only a task planned with `"risk": "high"` does. Other tasks continue on their evidence. |
| QA at the end is optional. | One final review answers every acceptance criterion. A human can waive it. |
| A passing review marks criteria as checked by default. | The reviewer gives each criterion `met`, `not_met` or `not_verifiable`. |
| One size of process. | Two levels: `standard` and `roadmap`. For small changes Forge recommends working without Kyro. |

A new sprint in a scope you created with 7.x is also a process 2 sprint.

## What stays for a sprint in progress

A sprint planned with 7.x has no `process` field. Kyro 8.0 keeps its rules: every task is reviewed, QA is optional, and it closes as before. You do not need to do anything.

`kyro verify` also works in such a sprint. It records executed evidence, but the task still needs `kyro review`.

## Upgrade

Each person upgrades their own machine. Once 8.0 is published:

```bash
npm install -g kyro-ai@8.0.0
kyro sync
kyro --version
```

`kyro sync` refreshes the runtime and the skills of your installed adapters. Your repositories do not change.

## Move `validation.json` to version 2

Version 1 still works as advice. Kyro never runs its commands. Version 2 is needed for `kyro verify`.

1. If you have a version 1 file, rename it. `--init` never overwrites a file.
2. Run `kyro verify --init`. It proposes checks from your project files and runs nothing.
3. Edit the file. A check is a list of arguments, not a shell line. Put pipes in a project script. Carry your version 1 keys over:
   - Each command becomes an entry in `checks`, with an `id` and its `argv`.
   - `task` keeps each rule's `id` and `paths`; `commands` becomes `checks`, a list of ids.
   - `fallback`, `close` and `integration` become lists of ids.
   - `integrationBoundary` and `escalate` stay as they are.
4. Run `kyro verify --trust` in your own terminal. Read the commands, then type `yes`.

The format is in [Validation tiers](validation-tiers.md#executed-checks-validationversion-2-kyro-verify).

Approval is stored on your machine, in `~/.agents/kyro/trust.json`. Any change to the file asks again. Each person approves on their own machine.

## Choosing a level

| Level | Use it for | Steps |
| --- | --- | --- |
| `standard` | One sprint without a roadmap. | One `kyro plan --from` call, then verify, review and close. |
| `roadmap` | Several sprints. | Create the scope, then plan each sprint. |

For trivial or small changes (≤2 files; no public contract, permissions, money or migration), Forge recommends working without Kyro. Details are in [Process by size](cli.md#process-by-size).

## Worked example

This example runs from start to end. It needs Node.js, Git and a repository with at least one commit.

The project has one file and one test:

<!-- example:file src/total.js -->
```js
exports.total = (items) => items.reduce((sum, item) => sum + item.price, 0);
```

<!-- example:file test/total.test.js -->
```js
const test = require('node:test');
const assert = require('node:assert');
const { total } = require('../src/total');

test('adds prices', () => assert.strictEqual(total([{ price: 2 }, { price: 3 }]), 5));
```

<!-- example:run -->
```bash
git add -A
git commit -m "start"
kyro install --init-workspace --yes
```

Declare the check in `.agents/kyro/validation.json`:

<!-- example:file .agents/kyro/validation.json -->
```json
{
  "validationVersion": 2,
  "checks": [{ "id": "test", "argv": ["node", "--test"], "timeoutSeconds": 300, "acceptsFiles": false }],
  "task": [],
  "fallback": ["test"],
  "close": ["test"],
  "integration": [],
  "integrationBoundary": null,
  "escalate": []
}
```

Approve it. You do this yourself, in a terminal:

<!-- example:run -->
```bash
kyro verify --trust
```

Write the plan in a file outside the repository, `../plan.json`:

<!-- example:file ../plan.json -->
```json
{
  "scope": "shipping",
  "title": "Shipping fee",
  "objective": "Charge shipping on small orders.",
  "phases": [
    {
      "id": "P1",
      "title": "Fee",
      "objective": "Add the fee.",
      "tasks": [
        {
          "id": "T1",
          "title": "Add the fee",
          "description": "Orders under 50 pay 5.",
          "context": "src/total.js",
          "files_to_touch": ["src/total.js", "test/shipping.test.js"],
          "acceptance_criteria": ["An order under 50 pays 5 more", "An order of 50 or more pays no fee"]
        }
      ]
    }
  ],
  "definitionOfDone": ["All tests pass"]
}
```

<!-- example:run -->
```bash
kyro plan --from ../plan.json --kyro-scope shipping
```

Change the code:

<!-- example:file src/total.js -->
```js
exports.total = (items) => {
  const sum = items.reduce((value, item) => value + item.price, 0);
  return sum < 50 ? sum + 5 : sum;
};
```

<!-- example:file test/total.test.js -->
```js
const test = require('node:test');
const assert = require('node:assert');
const { total } = require('../src/total');

test('adds prices and the fee', () => assert.strictEqual(total([{ price: 2 }, { price: 3 }]), 10));
```

<!-- example:file test/shipping.test.js -->
```js
const test = require('node:test');
const assert = require('node:assert');
const { total } = require('../src/total');

test('no fee from 50', () => assert.strictEqual(total([{ price: 50 }]), 50));
```

Commit the change, so the sprint's Git range holds it. Then let Kyro run the check and record the task, and run the final verification:

<!-- example:run -->
```bash
git add -A
git commit -m "add the shipping fee"
kyro verify T1 --kyro-scope shipping
kyro verify --final --kyro-scope shipping
```

The last command prints the review target and one id for each criterion. Review the code against each criterion. A fresh reviewer is better. Say `same_session` when it is you. Write the answers outside the repository, in `../review.json`. Replace each `<hash>` with the printed value:

<!-- example:file ../review.json -->
```json
{
  "results": [
    { "id": "T1/1-<hash>", "result": "met", "reference": "src/total.js:3" },
    { "id": "T1/2-<hash>", "result": "met", "reference": "test/shipping.test.js:5" }
  ]
}
```

Record the review, close the sprint and complete the scope. Replace `<target>` with the printed target. Closing and completing need your approval.

<!-- example:run -->
```bash
kyro record-qa --kyro-scope shipping --verdict approved --target <target> --reviewer same_session --results ../review.json --by sam
kyro close-sprint --kyro-scope shipping --outcome shipped --yes
kyro scope complete --kyro-scope shipping --yes
```

## CI and other runs without a terminal

`kyro verify --trust` needs a person at a terminal. For CI or a headless agent:

1. Run `kyro verify --trust` yourself and copy the digest it prints.
2. Set `KYRO_TRUST_CHECKS_DIGEST` to that digest in the CI configuration.
3. When `validation.json` changes, review it and copy the new digest.

The digest is not a secret. Anything that can set the environment can supply it. Set it only in configuration you control. Kyro does not run or check your CI.

## Shared scopes with teammates on 7.x

**Upgrade everyone before you plan a process 2 sprint.** A 7.1 runtime does not refuse one. In our test it read the sprint as 7.x, asked for a per-task review, and after that review closed the sprint without the final review.

A 7.1 runtime also has no `verify`, and ignores a version 2 `validation.json` with a warning. In the same test, 7.1 reported no failure for a sprint that 8.0 had closed.

Set the floor in `.agents/kyro/project.json`:

```json
{
  "schemaVersion": 4,
  "artifactRoot": ".agents/kyro/scopes",
  "team": { "minPackageVersion": "8.0.0" }
}
```

`kyro plan` and `kyro doctor` tell you when a process 2 sprint has no such floor. The floor only makes `kyro doctor` warn on older runtimes. It blocks nothing.

## How to go back

Do this **before** you install the old version.

**1. Close every process 2 sprint in 8.0.** 7.x would apply its own rules to it. If the work is finished, close it as usual. If not, give each unfinished task a disposition (`cancelled`, `deferred` or `superseded`), then abandon the sprint. A close without the dispositions is refused. For the sprint of the worked example, with nothing finished:

<!-- example:back -->
```bash
kyro record-evidence T1 --kyro-scope shipping --disposition cancelled --reason "going back to 7.1" --summary "Not finished." --validation "not run"
kyro close-sprint --kyro-scope shipping --outcome abandoned --yes
```

`deferred` and `superseded` also need `--target`. A high-risk task that is done but not reviewed cannot take a disposition, and the close is still refused: record its review with `kyro review` first. After a failing review it can take one.

**Do not then complete that scope in 8.0** (`kyro scope complete`). 8.0 records the completion as abandoned. 7.1.0 does not know that field: its `status` reports the scope as `diverged` and its `doctor --artifacts` fails. The history that 8.0 wrote is not damaged; 8.0 still reads it without failures, and `kyro scope reopen` does not repair it. Leave the scope open. 7.1.0 can complete it after you go back.

**2.** Restore your version 1 `validation.json`, or delete the version 2 file.

**3.** Remove `team.minPackageVersion`, or lower it.

**4.** Install the old version and refresh the runtime:

```bash
npm install -g kyro-ai@7.1.0
kyro sync
```

The files in `~/.agents/kyro/` that hold approvals and receipts can stay. 7.x does not read them. Closed sprints stay in the repository, and 7.1.0 accepted them in our test, except in a scope completed as abandoned.

## What this does not promise

- **A passing check proves only what that check tests.** Running it also runs code the agent wrote.
- **Trust covers the command lines, not the scripts they call.** A process that can write your home directory can write the approval.
- **Receipts are tamper-evident, not tamper-proof.** Anything with a shell can edit project files.
- **A waiver is not a review.** `--by` is a name someone typed. Kyro cannot tell a person from an agent that passes `--yes`.
- **`independent` and `same_session` are declarations.** Kyro does not check who reviewed.
- **No quality advantage over no workflow has been shown.** In the [2026-12-27 measurement](https://github.com/SynapSync/kyro-ai/tree/main/bench/results/2026-12-27-kyro-8-measurement) (`claude-sonnet-5-5`, two runs per arm on two three-session tickets), 8.0 matched 7.1 on hidden tests while costing 11–37% less and using 18–39% fewer total tokens (with `same_session` reviews and more full-suite runs), remained costlier than no workflow, and `quick` was withdrawn after costing 2–3× no workflow on small tickets.
