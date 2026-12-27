// Offline part of check:bench for the declared checks of the kyro-8 arm. The candidate runtime is
// this repository's own build, copied into an isolated home: nothing is downloaded or approved on
// the real machine.
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkMapFile, checksState, declareChecks, proveChecks, trustEnv } from '../bench/lib/checks.mjs';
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
  for (const path of [runtime, join(seedHome, 'runtime/bin'), join(tools, 'bin')]) mkdirSync(path, { recursive: true });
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
