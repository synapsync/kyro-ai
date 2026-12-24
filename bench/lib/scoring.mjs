import { cpSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scoringCopy, prepareRepo, applySolution } from './ticket.mjs';
import { checkedFile, cleanEnv, insist, command, noLinks, discardTree, safeError } from './common.mjs';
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
  return stage.hiddenTests.map(test => {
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
        id: test.id, tag: test.tag, verdict, passed: verdict === 'error' ? null : verdict === 'passed',
        exitCode: result.status, signal: result.signal, timedOut: result.error?.code === 'ETIMEDOUT',
        wallTimeMs: performance.now() - start,
      };
    } catch (error) {
      return { id: test.id, tag: test.tag, verdict: 'error', passed: null, errorMessage: safeError(error),
        exitCode: null, signal: null, timedOut: false, wallTimeMs: performance.now() - start };
    } finally { discardTree(root); }
  });
}

export function validateTicket(ticket, { sandbox = hasBwrap() } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kyro-validate-'));
  const report = [];
  try {
    // Stage solutions are cumulative edits applied to the preceding REFERENCE state.
    // A careless stage cannot inherit an earlier stage's failure and pass validation by accident.
    const baseline = join(root, 'reference');
    const home = join(root, 'home');
    mkdirSync(home);
    prepareRepo(ticket, baseline);
    const setup = inWorkspace(baseline, home, ticket.setup, { sandbox, network: true });
    insist(setup.status === 0 && !setup.error, 'Ticket setup failed');
    for (const stage of ticket.stages) {
      const careless = join(root, `careless-${stage.id}`);
      scoringCopy(baseline, careless);
      applySolution(ticket, stage, 'careless', careless);
      const bad = score(ticket, stage, careless, { sandbox });
      applySolution(ticket, stage, 'reference', baseline);
      const good = score(ticket, stage, baseline, { sandbox });
      insist([...good, ...bad].every(test => test.verdict !== 'error'), `Evaluator error at ${stage.id}`);
      insist(good.every(test => test.passed), `Reference failed at ${stage.id}`);
      insist(bad.some(test => test.tag === 'core' && test.verdict === 'failed'),
        `Careless solution must fail a core test at ${stage.id}`);
      report.push({ stage: stage.id, reference: good, careless: bad });
    }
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
