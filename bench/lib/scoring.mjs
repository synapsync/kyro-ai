import { cpSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scoringCopy, prepareRepo, applySolution, applyEdits } from './ticket.mjs';
import { checkedFile, cleanEnv, insist, command, noLinks, discardTree, safeError, settleAll } from './common.mjs';
import { sandboxCommand, hasBwrap } from './sandbox.mjs';

export function inWorkspace(work, home, argv, { sandbox = true, network = false, tools, metricsLog, env, stdio, input, encoding = 'utf8', maxBuffer = 2 * 1024 * 1024, timeoutMs = 30_000 } = {}) {
  const cmd = sandbox ? sandboxCommand({ work, home, tools, metricsLog, network, env }, argv)
    : { bin: argv[0] === 'node' ? process.execPath : argv[0], args: argv.slice(1) };
  return spawnSync(cmd.bin, cmd.args, {
    cwd: work, stdio, input, env: cleanEnv(home), encoding, timeout: timeoutMs,
    killSignal: 'SIGKILL', maxBuffer,
  });
}

// Hidden tests arrive only in fresh disposable copies, after the agent process group is dead.
// A copy per test prevents one hidden test from altering the next test's state.
export function score(ticket, stage, work, { sandbox = true } = {}) {
  return [...stage.hiddenTests, ...stage.earlierTests ?? []].map(test => {
    const from = test.from === undefined ? {} : { from: test.from };
    const start = performance.now();
    const root = mkdtempSync(join(tmpdir(), 'kyro-score-'));
    try {
      const copy = join(root, 'work');
      const home = join(root, 'home');
      const tools = join(root, 'tools');
      mkdirSync(home);
      mkdirSync(tools);
      scoringCopy(work, copy);
      const evaluator = join(tools, 'evaluate.cjs');
      cpSync(fileURLToPath(new URL('./evaluate.cjs', import.meta.url)), evaluator);
      const input = readFileSync(checkedFile(ticket.root, test.file));
      const result = inWorkspace(copy, home, ['node', sandbox ? '/tools/evaluate.cjs' : evaluator],
        { sandbox, tools, input, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
      const report = result.output?.[3];
      const verdict = result.status === 0 && !result.error && !result.signal && ['passed', 'failed'].includes(report)
        ? report : 'error';
      return {
        id: test.id, tag: test.tag, ...from, verdict, passed: verdict === 'error' ? null : verdict === 'passed',
        exitCode: result.status, signal: result.signal, timedOut: result.error?.code === 'ETIMEDOUT',
        wallTimeMs: performance.now() - start,
      };
    } catch (error) {
      return { id: test.id, tag: test.tag, ...from, verdict: 'error', passed: null, errorMessage: safeError(error),
        exitCode: null, signal: null, timedOut: false, wallTimeMs: performance.now() - start };
    } finally { discardTree(root); }
  });
}

const trustedFixtures = new Set(['tiny', 'lantern-rota', 'dockside-pick', 'waybill-ledger', 'kiln-studio']
  .map(id => fileURLToPath(new URL(`../tickets/${id}`, import.meta.url))));

export function trustedOfflineFixture(root) {
  return trustedFixtures.has(resolve(root));
}

// Prepares every workspace and returns check groups in report order: each names the
// scoring runs it needs and the assertions to apply to their results.
// `referenceOnly` proves just that each stage's own tests pass on its reference: no careless,
// mutant or earlier-test runs. It is the quick development check, not ticket validation.
function planValidation(ticket, root, { sandbox, fullMutantMatrix, referenceOnly = false }) {
  // Stage solutions are cumulative edits applied to the preceding REFERENCE state.
  // A careless stage cannot inherit an earlier stage's failure and pass validation by accident.
  const baseline = join(root, 'reference');
  const home = join(root, 'home');
  mkdirSync(home);
  prepareRepo(ticket, baseline);
  const setup = inWorkspace(baseline, home, ticket.setup, { sandbox, network: true });
  const detail = setup.error?.code ?? (setup.stderr?.trim().split(/\r?\n/)[0]?.slice(0, 120) || `status ${setup.status}`);
  insist(setup.status === 0 && !setup.error, `Ticket setup failed (${detail})`);
  const report = [];
  const groups = [];
  for (const stage of ticket.stages) {
    const careless = join(root, `careless-${stage.id}`);
    if (!referenceOnly) {
      scoringCopy(baseline, careless);
      applySolution(ticket, stage, 'careless', careless);
    }
    applySolution(ticket, stage, 'reference', baseline);
    // Careless and mutant expectations are about the stage's own tests.
    const own = { ...stage, earlierTests: [] };
    const reference = join(root, `reference-${stage.id}`);
    scoringCopy(baseline, reference);
    const mutants = [];
    const passes = good => {
      insist(good.every(test => test.verdict !== 'error'), `Evaluator error at ${stage.id}`);
      insist(good.every(test => test.passed), `Reference failed at ${stage.id}: ${good.filter(test => !test.passed).map(test => test.id).join(', ')}`);
    };
    if (referenceOnly) {
      groups.push({
        runs: [{ stage: own, work: reference }],
        check([good]) { passes(good); report.push({ stage: stage.id, reference: good }); },
      });
      continue;
    }
    groups.push({
      runs: [{ stage: own, work: careless }, { stage, work: reference }],
      check([bad, good]) {
        insist(bad.every(test => test.verdict !== 'error'), `Evaluator error at ${stage.id}`);
        passes(good);
        insist(bad.some(test => test.tag === 'core' && test.verdict === 'failed'),
          `Careless solution must fail a core test at ${stage.id}`);
        report.push({ stage: stage.id, reference: good, careless: bad, mutants });
      },
    });
    for (const mutant of stage.mutants ?? []) {
      // Nested: joining the ids with "-" would give ("a", "b-c") and ("a-b", "c") one directory.
      const work = join(root, 'mutants', stage.id, mutant.id);
      scoringCopy(baseline, work);
      applyEdits(ticket, mutant.file, work);
      const scored = mutant.test && !fullMutantMatrix
        ? { ...own, hiddenTests: stage.hiddenTests.filter(test => test.id === mutant.test) }
        : own;
      groups.push({
        runs: [{ stage: scored, work }],
        check([tests]) {
          insist(tests.every(test => test.verdict !== 'error'), `Evaluator error at ${stage.id} mutant ${mutant.id}`);
          insist(tests.some(test => test.verdict === 'failed'), `Surviving mutant at ${stage.id}: ${mutant.id}`);
          mutants.push({ id: mutant.id, tests });
        },
      });
    }
  }
  return { groups, report };
}

function validationRoot(ticket, { sandbox, trustedFixture }) {
  insist(sandbox || trustedFixture || trustedOfflineFixture(ticket.root), 'Untrusted ticket validation requires bubblewrap');
  return mkdtempSync(join(tmpdir(), 'kyro-validate-'));
}

export function validateTicket(ticket, { sandbox = hasBwrap(), trustedFixture = false, fullMutantMatrix = false } = {}) {
  const root = validationRoot(ticket, { sandbox, trustedFixture });
  try {
    const { groups, report } = planValidation(ticket, root, { sandbox, fullMutantMatrix });
    for (const group of groups) group.check(group.runs.map(run => score(ticket, run.stage, run.work, { sandbox })));
    return report;
  } finally { discardTree(root); }
}

// Same checks, report and first failure as validateTicket, with the scoring done by a pool.
export async function validateTicketParallel(ticket, pool,
  { sandbox = hasBwrap(), trustedFixture = false, fullMutantMatrix = false, referenceOnly = false } = {}) {
  const root = validationRoot(ticket, { sandbox, trustedFixture });
  try {
    const { groups, report } = planValidation(ticket, root, { sandbox, fullMutantMatrix, referenceOnly });
    const scored = await Promise.allSettled(groups.map(group =>
      settleAll(group.runs.map(run => pool.score(ticket, run.stage, run.work, { sandbox })))));
    groups.forEach((group, i) => {
      if (scored[i].status === 'rejected') throw scored[i].reason;
      group.check(scored[i].value);
    });
    return report;
  } finally { discardTree(root); }
}

export function scrubSnapshot(root, redact, { skipGit = false } = {}) {
  let changed = false;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (skipGit && entry.name === '.git') continue;
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      if (scrubSnapshot(path, redact)) changed = true;
    }
    else if (entry.isFile()) {
      const bytes = readFileSync(path);
      // Round-trip arbitrary bytes, replacing ASCII credential forms BEFORE Git binary encoding.
      const scrubbed = Buffer.from(redact(bytes.toString('latin1')), 'latin1');
      if (!bytes.equals(scrubbed)) {
        writeFileSync(path, scrubbed);
        changed = true;
      }
    }
  }
  return changed;
}

const gitTree = (work, trustedGit) => ['--git-dir', trustedGit, '--work-tree', work];
const productPaths = ['.', ':(exclude,top).agents'];
const gitPaths = (work, args) => command('git', args, { cwd: work }).split('\0').filter(Boolean);

export function preparedFiles(work, trustedGit) {
  return new Set(gitPaths(work, [...gitTree(work, trustedGit), 'ls-files', '-z', '--others', '--', '.']));
}

export function finalDiff(work, trustedGit, snapshot, redact = value => value, prepared = new Set()) {
  const source = gitTree(work, trustedGit);
  const others = ['ls-files', '-z', '--others', '--exclude-standard'];
  const ignoredPaths = gitPaths(work, [...source, ...others, '--ignored', '--', ...productPaths])
    .filter(path => !prepared.has(path));
  const paths = gitPaths(work, [...source, ...others, '--cached', '--', ...productPaths])
    .filter(path => !prepared.has(path));
  const include = new Set(paths);
  for (const path of paths) {
    for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) include.add(dir);
  }
  // Git's trusted baseline index classifies product files. The agent's
  // staging choices and config cannot force ignored files into the patch.
  cpSync(work, snapshot, { recursive: true, verbatimSymlinks: true,
    filter: path => path === work || include.has(relative(work, path)) });
  noLinks(snapshot);
  scrubSnapshot(snapshot, redact);
  const args = gitTree(snapshot, trustedGit);
  // A file chosen by ls-files stays chosen even when an omitted ignore file
  // (e.g. one created by setup) would change classification in the snapshot.
  command('git', [...args, 'add', '-A', '-f', '--', ...productPaths], { cwd: snapshot });
  const result = spawnSync('git', [...args, 'diff', '--cached', '--binary', '--no-ext-diff', 'HEAD', '--'], {
    cwd: snapshot, env: cleanEnv('/nonexistent'), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 30_000,
  });
  insist(result.status === 0 && !result.error, 'Cannot save final diff');
  return { patch: result.stdout, ignoredPaths };
}
