// Declared checks and their approval for arms that execute proof (`declaredChecks` in the arm file).
// Everything goes through the installed candidate: what `kyro verify --init` proposes from the
// ticket's own project files, approved with the documented KYRO_TRUST_CHECKS_DIGEST variable.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { insist, readJson, sandboxHome } from './common.mjs';
import { inWorkspace } from './scoring.mjs';
import { sandboxNodeBin } from './sandbox.mjs';

export const checkMapFile = '.agents/kyro/validation.json';
const trustVariable = 'KYRO_TRUST_CHECKS_DIGEST';
const kyro = `${sandboxHome}/runtime/bin/kyro`;
const loader = `${sandboxHome}/runtime/lib/node_modules/kyro-ai/dist/cli/core/validation-checks.js`;

// The candidate's own digest of the file as it is now; null when it cannot load it.
export function checksDigest({ work, home, tools, sandbox = true }) {
  const result = inWorkspace(work, home, [`${sandboxNodeBin}/node`, '-e',
    `process.stdout.write(require(${JSON.stringify(loader)}).loadChecks(process.cwd()).digest)`], { sandbox, tools });
  return result.status === 0 && /^[a-z0-9:-]+$/.test(result.stdout) ? result.stdout : null;
}

export function declareChecks({ work, home, tools, sandbox = true }) {
  insist(!existsSync(join(work, checkMapFile)), 'The ticket already declares checks');
  const init = inWorkspace(work, home, [kyro, 'verify', '--init'], { sandbox, tools });
  insist(init.status === 0 && !init.error, 'kyro verify --init proposed no checks for this ticket');
  const map = readJson(join(work, checkMapFile));
  const digest = checksDigest({ work, home, tools, sandbox });
  insist(digest, 'The candidate cannot load its own proposed checks');
  return { digest, map };
}

export const trustEnv = checks => checks ? { [trustVariable]: checks.digest } : {};

// After a session: did the agent or the stage leave the approved definitions, or approve others?
// Nothing is re-approved: later stages keep the original digest, so changed checks stay untrusted.
export function checksState({ work, home, seedHome, tools, sandbox = true, checks }) {
  const digestAfter = checksDigest({ work, home: seedHome, tools, sandbox });
  return { digestAfter, unchanged: digestAfter === checks.digest,
    trustFileWritten: existsSync(join(home, '.agents/kyro/trust.json')) };
}

const ledgerParts = ['.agents', 'kyro', 'receipts'];
const receipt = /^[a-f0-9]{64}$/;

// Copies the machine's receipt ledger from one stage home to the next, and nothing else: only
// regular files named by a digest that hold that same digest, never through a link.
export function carryReceipts(from, to) {
  let source = from;
  for (const part of ledgerParts) {
    source = join(source, part);
    if (!existsSync(source) || !lstatSync(source).isDirectory()) return 0;
  }
  const target = join(to, ...ledgerParts);
  let carried = 0;
  for (const name of readdirSync(source)) {
    const file = join(source, name);
    if (!receipt.test(name) || !lstatSync(file).isFile() || lstatSync(file).size !== name.length
      || readFileSync(file, 'utf8') !== name) continue;
    mkdirSync(target, { recursive: true, mode: 0o700 });
    writeFileSync(join(target, name), name, { mode: 0o600 });
    carried++;
  }
  return carried;
}

// Free proof on a disposable copy of the prepared workspace: a standard one-task sprint planned in
// one stage home and verified in another executes every declared check, and only with the approval.
export function proveChecks({ work, seedHome, root, tools, sandbox = true, checks }) {
  const copy = join(root, 'checks-work');
  cpSync(work, copy, { recursive: true, verbatimSymlinks: true });
  const scope = 'checks-probe';
  const stageHome = name => {
    const home = join(root, name);
    cpSync(seedHome, home, { recursive: true, verbatimSymlinks: true });
    return home;
  };
  const run = (home, args, env) => inWorkspace(copy, home, [kyro, ...args], { sandbox, tools, env, timeoutMs: 180_000 });
  const ids = checks.map.checks.map(check => check.id);
  const first = stageHome('checks-home-1');
  const planFile = join(first, 'probe-plan.json');
  writeFileSync(planFile, JSON.stringify({
    scope,
    title: 'Checks probe',
    objective: 'Run the declared checks.',
    phases: [{
      id: 'P1',
      title: 'Checks',
      objective: 'Verify declared checks.',
      tasks: [{
        id: 'T1',
        title: 'Run checks',
        description: 'Execute all declared checks.',
        context: 'Probe workspace.',
        files_to_touch: [],
        acceptance_criteria: ['The declared checks pass.'],
        depends_on: [],
        checks: ids.map(id => ({ check: id, covers: [1] })),
      }],
    }],
    definitionOfDone: ['Declared checks pass.'],
  }));
  const start = run(first, ['plan', '--from', `${sandboxHome}/probe-plan.json`]);
  insist(start.status === 0 && !start.error, 'Checks probe could not plan a standard scope');
  const second = stageHome('checks-home-2');
  const verify = ['verify', 'T1', '--kyro-scope', scope];
  const refused = run(second, verify);
  insist(refused.status !== 0 && `${refused.stdout}${refused.stderr}`.includes('CHECKS_NOT_TRUSTED'),
    'Checks ran or failed differently without the approval');
  const done = run(second, verify, trustEnv(checks));
  insist(done.status === 0 && !done.error, 'Checks probe did not finish with the approval');
  const sprint = readJson(join(copy, '.agents/kyro/scopes', scope, 'sprint.json')).activeSprint;
  const runs = sprint.phases.flatMap(phase => phase.tasks).flatMap(task => task.evidence?.runs ?? []);
  insist(ids.every(id => runs.some(receipt => receipt.checkId === id && receipt.exitCode === 0 && !receipt.timedOut)),
    'A declared check left no executed receipt');
  return { executed: runs.map(receipt => ({ check: receipt.checkId, argv: receipt.argv, exitCode: receipt.exitCode })),
    refusedWithoutApproval: true, laterStageHome: true };
}
