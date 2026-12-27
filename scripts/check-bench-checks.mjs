// Offline part of check:bench for the declared checks of the kyro-8 arm. The candidate runtime is
// this repository's own build, copied into an isolated home: nothing is downloaded or approved on
// the real machine.
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { carryReceipts, checkMapFile, checksState, declareChecks, proveChecks, trustEnv } from '../bench/lib/checks.mjs';
import { installWrappers, readMetrics, startMetrics, sessionPath } from '../bench/lib/metrics.mjs';
import { inWorkspace } from '../bench/lib/scoring.mjs';
import { loadTicket, prepareRepo } from '../bench/lib/ticket.mjs';
import { repoRoot, sessionEnv } from '../bench/lib/runner.mjs';
import { readJson } from '../bench/lib/common.mjs';

export function checkDeclaredChecks(root, { sandbox }) {
  // Only the kyro-8 arm declares checks; the others get the same environment as before.
  for (const [arm, declared] of [['none-rule', undefined], ['kyro-7.1', undefined], ['kyro-8', true]]) {
    assert.equal(readJson(join(repoRoot, `bench/arms/${arm}.json`)).declaredChecks, declared, arm);
  }
  for (const version of [null, '7.1.0']) {
    assert.deepEqual(sessionEnv(version), sessionEnv(version, null));
    assert(!Object.keys(sessionEnv(version)).some(key => key.startsWith('KYRO_')), 'No approval outside kyro-8');
  }
  assert.equal(sessionEnv('8', { digest: 'd' }).KYRO_TRUST_CHECKS_DIGEST, 'd');
  assert.deepEqual(trustEnv(undefined), {});
  if (!sandbox || !existsSync(join(repoRoot, 'dist/cli.js'))) {
    console.log('check:bench — SKIP declared-checks proof: needs bwrap and a built dist/');
    return;
  }

  const ticket = loadTicket(join(repoRoot, 'bench/tickets/lantern-rota/ticket.json'));
  const area = join(root, 'declared-checks');
  const [work, seedHome, tools] = ['work', 'seed', 'tools'].map(name => join(area, name));
  const runtime = join(seedHome, 'runtime/lib/node_modules/kyro-ai');
  for (const path of [runtime, join(seedHome, 'runtime/bin'), join(seedHome, '.claude'), join(tools, 'bin')]) mkdirSync(path, { recursive: true });
  for (const path of ['package.json', 'config.json', 'WORKFLOW.yaml', 'dist', 'commands', 'agents', 'internal']) {
    cpSync(join(repoRoot, path), join(runtime, path), { recursive: true });
  }
  chmodSync(join(runtime, 'dist/cli.js'), 0o755);
  symlinkSync('../lib/node_modules/kyro-ai/dist/cli.js', join(seedHome, 'runtime/bin/kyro'));
  prepareRepo(ticket, work);
  const install = inWorkspace(work, seedHome, ['/home/dev/runtime/bin/kyro', 'install', '--agent', 'claude',
    '--scope', 'workspace', '--init-workspace', '--yes'], { tools });
  assert.equal(install.status, 0, install.stderr);

  const checks = declareChecks({ work, home: seedHome, tools });
  // Nothing but the project's own public test command.
  assert.equal(JSON.parse(readFileSync(join(work, 'package.json'), 'utf8')).scripts.test, 'node --test');
  assert.deepEqual(checks.map.checks.map(check => check.argv), [['npm', 'test'], ['node', '--test']]);
  const proof = proveChecks({ work, seedHome, root: area, tools, checks });
  assert.deepEqual(proof.executed.map(run => run.check), ['test', 'test-files']);

  checkStandardSprint({ area, work, seedHome, tools, checks });

  const state = () => checksState({ work, home: seedHome, seedHome, tools, checks });
  assert.deepEqual(state(), { digestAfter: checks.digest, unchanged: true, trustFileWritten: false });
  // An edited definition is noticed and stays untrusted under the recorded approval.
  writeFileSync(join(work, checkMapFile), JSON.stringify({ ...checks.map, fallback: ['test-files'] }));
  assert.equal(state().unchanged, false);
  assert.notEqual(state().digestAfter, null);
  assert.throws(() => proveChecks({ work, seedHome, root: join(area, 'edited'), tools, checks }),
    /did not finish with the approval/);
  console.log('check:bench — declared checks execute in a later stage home, only with the approval');
}

// A standard sprint over two stage homes: the suite `kyro verify` runs is counted, and the receipt
// ledger carried to the next home keeps the first stage's proof local.
function checkStandardSprint({ area, work, seedHome, tools, checks }) {
  const copy = join(area, 'sprint-work');
  cpSync(work, copy, { recursive: true, verbatimSymlinks: true });
  installWrappers(tools, ['node', '--test'], true);
  const stageHome = name => {
    const home = join(area, name);
    cpSync(seedHome, home, { recursive: true, verbatimSymlinks: true });
    return home;
  };
  const log = join(area, 'log-sprint');
  startMetrics(log);
  const env = { ...trustEnv(checks), PATH: sessionPath(true) };
  const run = (home, args) => {
    const result = inWorkspace(copy, home, ['kyro', ...args], { tools, metricsLog: log, env, timeoutMs: 180_000 });
    assert.equal(result.status, 0, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return result.stdout;
  };
  writeFileSync(join(copy, 'plan.json'), JSON.stringify({ scope: 'sprint-probe', title: 'Probe', objective: 'Probe',
    phases: [{ id: 'P1', title: 'P', objective: 'o', tasks: [1, 2].map(n => ({ id: `T${n}`, title: `T${n}`,
      description: 'd', context: 'c', files_to_touch: ['rota.cjs'], acceptance_criteria: ['it works'],
      depends_on: [], checks: [{ check: 'test', covers: [1] }] })) }], definitionOfDone: ['done'] }));
  const first = stageHome('sprint-home-1');
  run(first, ['plan', '--from', 'plan.json']);
  run(first, ['verify', 'T1', '--kyro-scope', 'sprint-probe']);
  assert.deepEqual(readMetrics(log), { fullSuiteRuns: 1, agentFullSuiteRuns: 0, kyroFullSuiteRuns: 1, kyroCliCalls: 2 });
  const status = home => run(home, ['status', 'full', '--kyro-scope', 'sprint-probe']);
  assert.match(status(stageHome('sprint-home-fresh')), /not run on this machine/);
  const second = stageHome('sprint-home-2');
  const ledger = join(area, 'sprint-ledger');
  // Only digest-named receipts travel: nothing else in the home, and no link out of it.
  const receipts = join(first, '.agents/kyro/receipts');
  writeFileSync(join(receipts, 'notes.md'), 'remember this');
  writeFileSync(join(receipts, 'a'.repeat(64)), 'not its own digest');
  symlinkSync('/etc/hostname', join(receipts, 'b'.repeat(64)));
  assert.equal(carryReceipts(first, ledger), 1);
  assert.equal(carryReceipts(ledger, second), 1);
  assert.equal(readdirSync(join(second, '.agents/kyro/receipts')).length, 1);
  assert.doesNotMatch(status(second), /not run on this machine/);
}
