#!/usr/bin/env node
// Entirely offline: never launches the actual Claude executable or installs an npm package.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync, copyFileSync, renameSync, symlinkSync, cpSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadTicket, prepareRepo, applyEdits } from '../bench/lib/ticket.mjs';
import { validateTicket, validateTicketParallel, trustedOfflineFixture, inWorkspace, finalDiff, preparedFiles, score } from '../bench/lib/scoring.mjs';
import { preflight, repoRoot, rescoreBenchmark, runBenchmark, sessionEnv } from '../bench/lib/runner.mjs';
import { claudeArgs, streamParser } from '../bench/lib/claude.mjs';
import { runSession } from '../bench/lib/session.mjs';
import { hasBwrap, hostNodeBinary, sandboxCommand, sandboxNodeBin } from '../bench/lib/sandbox.mjs';
import { redactor, command, cleanEnv } from '../bench/lib/common.mjs';
import { parseArgs } from '../bench/run.mjs';
import { copyInstalledHome, stagePrompt } from '../bench/lib/arms.mjs';
import { installWrappers, readMetrics, startMetrics, sessionPath, projectedKyroCli } from '../bench/lib/metrics.mjs';
import { createCampaign } from '../bench/lib/campaign.mjs';
import { saveStage, stageScore } from '../bench/lib/artifacts.mjs';
import { createScorePool } from '../bench/lib/score-pool.mjs';
import { checkDeclaredChecks } from './check-bench-checks.mjs';

// `--full` adds the exhaustive ticket proofs. Mandatory after changing a ticket and before paid runs.
const full = process.argv.includes('--full');
const root = mkdtempSync(join(tmpdir(), 'check-kyro-bench-'));
const sandbox = hasBwrap();
const ticketsRoot = resolve(repoRoot, 'bench/tickets');
const ticketFile = join(ticketsRoot, 'tiny/ticket.json');
// Ordinary runs must not time out on a loaded machine; only the timeout scenarios use a short limit.
const ordinaryTimeoutMs = 60_000;
const base = { ticket: ticketFile, arm: 'none-rule', model: 'fake-offline-v1', agent: 'fake', repetition: 1, timeoutMs: ordinaryTimeoutMs };
const storage = join(root, 'results');
const execute = promisify(execFile);

function assertNeutralFixture(ticket, work) {
  const history = command('git', ['log', '--all', '--full-history', '-m', '--format=fuller', '--root', '--patch',
    '--no-ext-diff', '--no-color'],
    { cwd: work });
  assert(command('git', ['rev-list', '--count', 'HEAD'], { cwd: work }) >= 3,
    'Expected at least three baseline commits');
  const branding = /\b(?:kyro(?:[-_ ]?ai)?|bench(?:mark)?s?|test[\s_-]+design)\b/i;
  assert(!branding.test(history), 'Fixture history exposes experiment branding');
  for (const stage of ticket.stages) {
    assert(!branding.test(readFileSync(join(ticket.root, stage.prompt), 'utf8')),
      'Fixture prompt exposes experiment branding');
  }
}

const runs = (agent, kyro, calls) =>
  ({ fullSuiteRuns: agent + kyro, agentFullSuiteRuns: agent, kyroFullSuiteRuns: kyro, kyroCliCalls: calls });

// A ticket with checks.json also proves a second correct design and the exact careless failures.
async function assertTicketChecks(fixture, report, work, pool) {
  const checks = JSON.parse(readFileSync(join(fixture.root, 'checks.json'), 'utf8'));
  assert.deepEqual(Object.fromEntries(report.map(({ stage, careless }) =>
    [stage, careless.filter(test => !test.passed).map(test => test.id)])), checks.carelessFails);
  prepareRepo(fixture, work);
  assert.equal(checks.alternative.length, fixture.stages.length);
  for (const [index, stage] of fixture.stages.entries()) {
    applyEdits(fixture, checks.alternative[index], work);
    const tests = await pool.score(fixture, stage, work, { sandbox });
    assert.deepEqual(tests.filter(test => !test.passed).map(test => test.id), [], `Alternative failed at ${stage.id}`);
  }
}

// Every hidden test is listed in the ticket's requirements map, and the map names no other.
function assertRequirementsMap(directory, manifest) {
  const map = join(directory, 'requirements-map.md');
  if (!existsSync(map)) return;
  // Rows name their test with a link to its file, or with the file's name in the first column.
  const text = readFileSync(map, 'utf8');
  const listed = new Set([...text.matchAll(/hidden\/([a-z0-9-]+)\.cjs|^\| `([a-z0-9-]+)` \|/gm)].map(match => match[1] ?? match[2]));
  const names = new Set(manifest.stages.flatMap(stage => stage.hiddenTests.map(test => basename(test.file, '.cjs'))));
  assert.deepEqual([...listed].sort(), [...names].sort(), `Requirements map out of date: ${manifest.id}`);
}

// What an agent in the arm without Kyro can list or read must not name the experiment.
function assertNeutralSandbox() {
  const base = /kyro|bench/i.test(realpathSync(tmpdir())) ? '/tmp' : tmpdir();
  const area = mkdtempSync(join(base, 'run-'));
  try {
    const [work, home, tools] = ['work', 'home', 'tools'].map(name => join(area, name));
    for (const path of [work, home, join(tools, 'bin')]) mkdirSync(path, { recursive: true });
    command('git', ['init', '-q', work]);
    writeFileSync(join(work, 'package.json'), JSON.stringify({ scripts: { test: 'env' } }));
    installWrappers(tools, ['npm', 'test'], null);
    const metricsLog = join(area, 'log-s1');
    startMetrics(metricsLog);
    const inside = script => {
      const result = inWorkspace(work, home, ['/bin/sh', '-c', script], { tools, metricsLog, env: sessionEnv(null) });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    const visible = inside([
      'env', 'cat /proc/self/mountinfo', 'uname -n', 'git var GIT_AUTHOR_IDENT', 'git var GIT_COMMITTER_IDENT',
      'for p in /proc/[0-9]*; do cat $p/cmdline $p/environ 2>/dev/null | tr "\\0" "\\n"; done',
      'ls -AR /tools /home /tmp /var /work', 'cat /tools/bin/* /tools/record.*', 'npm test 2>/dev/null',
      'cat /var/log/usage.log',
    ].join('; '));
    assert(visible.includes('/tools/bin') && visible.includes('devbox') && visible.includes('\nsuite\n'));
    assert.deepEqual(visible.split('\n').filter(line => /kyro|bench/i.test(line)), []);
    // System directories hold unrelated host programs (e.g. library benchmarks); none may be Kyro.
    for (const directory of sessionPath(null).split(':')) {
      const names = inside(`ls -A ${directory}`).split('\n');
      const pattern = directory.startsWith('/tools') ? /kyro|bench/i : /kyro/i;
      assert(!pattern.test(directory) && !names.some(name => pattern.test(name)), `Experiment name listed in ${directory}`);
    }
  } finally { rmSync(area, { recursive: true, force: true }); }
}

try {
  const ticket = loadTicket(ticketFile);
  assert.equal(ticket.stages.length, 2);

  // Tickets validate concurrently on one bounded pool; outcomes are read back in name
  // order, so the first failure reported does not depend on scheduling.
  const validated = [];
  const validations = [];
  const skipped = { careless: 0, mutants: 0, alternatives: 0, earlier: 0 };
  const pool = createScorePool();
  try {
    for (const entry of readdirSync(ticketsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const file = join(ticketsRoot, entry.name, 'ticket.json');
      if (!existsSync(file)) continue;
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      // Validation calls no agent, so a held-out ticket that ships its own proofs is checked here.
      const proofs = existsSync(join(ticketsRoot, entry.name, 'checks.json'));
      if (manifest.heldOut === true && !proofs) continue;
      // Schema and map are file checks, so tickets that need a fetch get them too.
      assertRequirementsMap(join(ticketsRoot, entry.name), loadTicket(file, { releaseCandidate: proofs }));
      if (typeof manifest.repository === 'string') continue;
      assert.equal(typeof manifest.repository?.fastImport, 'string', `Invalid fast-import repository for ${entry.name}`);
      if (!sandbox && !trustedOfflineFixture(join(ticketsRoot, entry.name))) {
        console.log(`check:bench — SKIP ${entry.name}: fixture requires bubblewrap`);
        continue;
      }
      const validation = (async () => {
        const fixture = loadTicket(file, { releaseCandidate: proofs });
        if (fixture.stages.some(stage => stage.mutants)) {
          const work = join(root, 'neutrality', entry.name);
          prepareRepo(fixture, work);
          assertNeutralFixture(fixture, work);
        }
        if (!full) {
          for (const stage of fixture.stages) {
            skipped.careless++;
            skipped.mutants += stage.mutants?.length ?? 0;
            skipped.earlier += stage.earlierTests?.length ?? 0;
          }
          if (proofs) skipped.alternatives++;
        }
        const report = await validateTicketParallel(fixture, pool, { sandbox, referenceOnly: !full });
        if (proofs && full) await assertTicketChecks(fixture, report, join(root, 'alternative', entry.name), pool);
      })();
      // Settle immediately so an early rejection is never unhandled.
      validations.push({ name: entry.name, outcome: validation.then(() => null, error => ({ error })) });
    }
    for (const { name, outcome } of validations) {
      const failure = await outcome;
      if (failure) throw new Error(`Offline fixture validation failed for ${name}`, { cause: failure.error });
      validated.push(name);
    }
  } finally {
    // Every validation removes its own workspaces before the workers stop.
    await Promise.all(validations.map(validation => validation.outcome));
    await pool.close();
  }
  console.log(`check:bench — validated offline tickets: ${validated.join(', ')}`);
  if (!full) {
    console.log(`check:bench — SKIPPED ${skipped.careless} careless solutions, ${skipped.mutants} mutants, `
      + `${skipped.alternatives} alternative solution set(s) and ${skipped.earlier} earlier-test runs; `
      + 'reference solutions ran on their own stage tests only. Run npm run check:bench:full after changing any ticket and before paid runs.');
  }

  // A failing job must not leave workspaces behind: running tests finish before the pool closes.
  const poolTmp = join(root, 'pool-tmp');
  mkdirSync(poolTmp);
  const poolModule = name => JSON.stringify(new URL(`../bench/lib/${name}.mjs`, import.meta.url).href);
  // A real file: workers cannot inherit the options of a script passed with -e.
  const poolProbe = join(root, 'pool-probe.mjs');
  writeFileSync(poolProbe, `
    import { loadTicket, prepareRepo } from ${poolModule('ticket')};
    import { createScorePool } from ${poolModule('score-pool')};
    const ticket = loadTicket(process.argv[2]);
    prepareRepo(ticket, process.argv[3]);
    const pool = createScorePool(3);
    const hiddenTests = [null, ...ticket.stages[0].hiddenTests, ...ticket.stages[0].hiddenTests];
    let failure;
    await pool.score(ticket, { hiddenTests }, process.argv[3], { sandbox: ${sandbox} }).catch(error => { failure = error; });
    await pool.close();
    // The null job itself must be what failed, after its workers really started.
    if (!(failure instanceof TypeError)) process.exit(1);
  `);
  await execute(process.execPath, [poolProbe, ticketFile, join(root, 'pool-work')], { env: { ...process.env, TMPDIR: poolTmp } });
  assert.deepEqual(readdirSync(poolTmp), []);

  // Stage and mutant ids may contain "-"; their scoring workspaces must still be distinct.
  // The first mutant is harmless and must survive; the second one, broken, must not replace it.
  const collisionRoot = join(root, 'collision');
  cpSync(ticket.root, collisionRoot, { recursive: true });
  writeFileSync(join(collisionRoot, 'harmless.json'), JSON.stringify({ 'note.txt': 'unused' }));
  writeFileSync(join(collisionRoot, 'broken.json'), JSON.stringify({ 'counter.cjs': 'process.exit(1);' }));
  const colliding = { ...ticket, root: collisionRoot, stages: [
    { ...ticket.stages[0], id: 'a', mutants: [{ id: 'b-c', file: 'harmless.json' }] },
    { ...ticket.stages[1], id: 'a-b', mutants: [{ id: 'c', file: 'broken.json' }] },
  ] };
  assert.throws(() => validateTicket(colliding, { sandbox, trustedFixture: true }), /Surviving mutant at a: b-c/);

  // The pool scores each own and earlier test exactly once, in score()'s order.
  const carriedWork = join(root, 'carried-work');
  prepareRepo(ticket, carriedWork);
  const carrying = { ...ticket.stages[1], earlierTests: ticket.stages[0].hiddenTests.map(test => ({ ...test, from: 's1' })) };
  const carriedPool = createScorePool(3);
  try {
    const scored = await carriedPool.score(ticket, carrying, carriedWork, { sandbox });
    assert.deepEqual(scored.map(test => [test.id, test.from]),
      [...carrying.hiddenTests, ...carrying.earlierTests].map(test => [test.id, test.from]));
  } finally { await carriedPool.close(); }

  // Only the two original tickets, at their pinned commits, may omit mutants.
  const contractFile = join(collisionRoot, 'contract.json');
  const loadStages = (changes, mutants) => {
    writeFileSync(contractFile, JSON.stringify({ ...ticket, ...changes,
      stages: ticket.stages.map(stage => ({ ...stage, mutants })) }));
    return loadTicket(contractFile);
  };
  assert.throws(() => loadStages({ commit: '0'.repeat(40) }), /at least six mutants/);
  const mutants = [1, 2, 3, 4, 5, 6].map(n => {
    writeFileSync(join(collisionRoot, `mutant-${n}.json`), JSON.stringify({ 'a.txt': `${n}`, 'b.txt': 'same' }));
    return { id: `m${n}`, file: `mutant-${n}.json` };
  });
  loadStages({}, mutants);
  writeFileSync(join(collisionRoot, 'mutant-6.json'), JSON.stringify({ 'b.txt': 'same', 'a.txt': '1' }, null, 2));
  assert.throws(() => loadStages({}, mutants), /Duplicate mutant content/);

  const good = await runBenchmark({ ...base, storage });
  assert.equal(good.status, 'completed');
  assert.equal(good.complete, true);
  assert.equal(good.sessions.length, 2);
  assert.equal(good.falseCompletion, false);
  assert.equal(good.costUsd, 0); // Measured fake cost, not a missing real metric.
  assert.equal(good.fullSuiteRuns, 2);
  assert.equal(good.kyroCliCalls, 0);
  assert.equal(good.turns, 2);
  assert(good.sessions.every(s => s.permissionMode === 'bypassPermissions'));
  assert.deepEqual(good.sessions.map(s => s.rateLimitUtilization), [
    { five_hour: { first: 0, last: 0.05 }, seven_day: { first: 0.59, last: 0.60 } },
    { five_hour: null, seven_day: null },
  ]);
  assert.deepEqual(good.tokens, { input: 40, output: 20, cacheRead: 0, cacheCreation: 0 });
  assert.equal(good.modelId, base.model);
  assert.match(good.kyroRepositoryCommit, /^[0-9a-f]{40}$/);
  assert.equal(typeof good.versions.node, 'string');
  assert.equal(good.versions.kyro, null);
  assert.equal(good.versions.agentCli, 'fake-offline-v1');
  assert(good.sessions.every(s => s.hiddenTests.length === 3 && s.completion.complete && s.exitCode === 0));
  assert(good.sessions.every(s => Object.values(s.hiddenByTag).every(tag => tag.passed === tag.total)));
  assert(readFileSync(good.finalDiff, 'utf8').includes('Math.min'));
  assert(!readFileSync(good.finalDiff, 'utf8').includes('score-only-marker'));
  assert.equal(readFileSync(join(storage, 'summary-v1.jsonl'), 'utf8').trim().split('\n').length, 1);

  for (const [scenario, status] of [['crash', 'crash'], ['timeout', 'timeout'], ['over-budget', 'over_budget']]) {
    const result = await runBenchmark({ ...base, storage, fakeScenario: scenario,
      budgetUsd: 0.1, timeoutMs: scenario === 'timeout' ? 250 : ordinaryTimeoutMs });
    assert.equal(result.status, status);
    assert.equal(result.complete, false);
    assert.equal(result.sessions.length, 1);
    assert.equal(result.sessions[0].completion, null);
    if (scenario !== 'over-budget') assert.equal(result.costUsd, null);
  }
  const falseDone = await runBenchmark({ ...base, storage, fakeScenario: 'false-completion' });
  assert.equal(falseDone.falseCompletion, true);
  assert.equal(falseDone.sessions[0].falseCompletion, true);
  const costed = await runBenchmark({ ...base, storage, fakeScenario: 'costed', budgetUsd: 0.06 });
  assert.equal(costed.sessions.length, 2);
  assert.equal(costed.sessions[0].budgetUsd, 0.06);
  assert.equal(costed.sessions[1].budgetUsd, 0.02);
  assert.equal(costed.status, 'over_budget');
  assert.equal(costed.complete, false);

  await createCampaign(storage, 'decimal', 0.30);
  const decimal = await runBenchmark({ ...base, storage, campaign: 'decimal', fakeScenario: 'decimal-budget', budgetUsd: 0.30 });
  assert.equal(decimal.status, 'completed');
  assert.equal(decimal.sessions[1].budgetUsd, 0.20);
  assert.equal(decimal.costUsd, 0.30);
  assert.equal(decimal.campaignSpentUsd, 0.30);

  await createCampaign(storage, 'permissions', 0.30);
  const denied = await runBenchmark({ ...base, storage, campaign: 'permissions',
    fakeScenario: 'wrong-permissions', budgetUsd: 0.30 });
  assert.equal(denied.status, 'harness_error');
  assert.equal(denied.failurePhase, 'session');
  assert.match(denied.failureMessage, /permissionMode bypassPermissions/);
  assert.equal(denied.complete, false);
  assert.equal(denied.sessions.length, 1);
  assert.equal(denied.sessions[0].permissionMode, 'default');
  assert.equal(denied.sessions[0].signal, 'SIGKILL');
  assert.equal(denied.sessions[0].completion, null);
  assert.equal(denied.campaignSpentUsd, 0.04);
  assert.deepEqual(readFileSync(join(denied.artifacts, 'events.jsonl'), 'utf8').trimEnd().split('\n')
    .map(line => JSON.parse(line).kind), ['start', 'session_start', 'session']);

  await createCampaign(storage, 'unknown-cost', 0.30);
  const unknown = await runBenchmark({ ...base, storage, campaign: 'unknown-cost',
    fakeScenario: 'timeout', timeoutMs: 250, budgetUsd: 0.30 });
  assert.equal(unknown.status, 'timeout');
  assert.equal(unknown.costUsd, null);
  assert.equal(unknown.campaignSpentUsd, 0.30);
  await assert.rejects(runBenchmark({ ...base, storage, campaign: 'unknown-cost', budgetUsd: 0.01 }), /insufficient/);
  await createCampaign(storage, 'concurrent', 0.3);
  const campaignModule = new URL('../bench/lib/campaign.mjs', import.meta.url).href;
  const reserve = `import { reserveCampaign } from ${JSON.stringify(campaignModule)};
    try { await reserveCampaign(process.argv[1], 'concurrent', process.argv[2], 300000); }
    catch (error) { console.error(error.message); process.exitCode = 1; }`;
  const reservations = await Promise.allSettled(['first', 'second'].map(id =>
    execute(process.execPath, ['--input-type=module', '-e', reserve, storage, id])));
  assert.equal(reservations.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(reservations.find(result => result.status === 'rejected').reason.stderr, /insufficient remaining budget/);

  const cleaned = await runBenchmark({ ...base, storage, fakeScenario: 'cleanup', budgetUsd: 0.25 });
  assert.equal(cleaned.status, 'completed');
  const entries = readFileSync(join(cleaned.artifacts, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(entries.slice(0, 7).map(record => record.kind),
    ['start', 'session_start', 'session', 'stage', 'session_start', 'session', 'stage']);
  assert.deepEqual(entries.filter(record => record.kind === 'session_start').map(({ stage, budgetUsd }) => ({ stage, budgetUsd })),
    [{ stage: 's1', budgetUsd: 0.25 }, { stage: 's2', budgetUsd: 0.25 }]);
  assert(entries[2].session.costMicros === 0 && entries[2].session.hiddenTests === undefined);
  assert(readFileSync(join(storage, 'summary-v1.jsonl'), 'utf8').includes(cleaned.runId));
  if (process.getuid() !== 0) {
    assert(cleaned.cleanupWarnings.some(warning => warning.target === 'run-workspace' && warning.removed));
    assert.equal(entries.at(-1).kind, 'cleanup_warning');
  }

  const buggyTicket = join(root, 'buggy-hidden');
  cpSync(ticket.root, buggyTicket, { recursive: true });
  const buggyFile = join(buggyTicket, 'ticket.json');
  const core = ticket.stages[0].hiddenTests.find(test => test.tag === 'core');
  const corePath = join(buggyTicket, core.file);
  writeFileSync(corePath, "module.exports = async () => { throw new Error('evaluator bug'); };");
  const buggy = loadTicket(buggyFile);
  assert.throws(() => validateTicket(buggy, { sandbox, trustedFixture: true }), /Evaluator error/);
  const unscored = await runBenchmark({ ...base, storage, ticket: buggyFile });
  assert.equal(unscored.status, 'completed');
  assert.equal(unscored.sessions.length, 2);
  assert.equal(unscored.sessions[0].scoringStatus, 'unscored');
  assert.equal(unscored.sessions[0].scoringError, true);
  assert.equal(unscored.sessions[0].falseCompletion, null);
  assert.equal(unscored.sessions[0].hiddenTests.find(test => test.id === core.id).passed, null);
  // Fake runs use none-rule. Give this saved run a kyro-7.1 ID without installing the arm.
  const dottedRunId = unscored.runId.replace('-none-rule-', '-kyro-7.1-');
  renameSync(unscored.artifacts, join(storage, dottedRunId));
  const summaryPath = join(storage, 'summary-v1.jsonl');
  const summaryBeforeRescore = readFileSync(summaryPath, 'utf8').replaceAll(unscored.runId, dottedRunId);
  writeFileSync(summaryPath, summaryBeforeRescore);
  copyFileSync(join(ticket.root, core.file), corePath);
  const rescoreHome = join(root, 'rescore-home');
  mkdirSync(join(rescoreHome, '.local/share'), { recursive: true });
  symlinkSync(storage, join(rescoreHome, '.local/share/kyro-bench'));
  const rescoreArgs = [join(repoRoot, 'bench/run.mjs'), 'rescore', '--ticket', buggyFile, '--run-id'];
  for (const unsafeId of ['..', '../outside', '.hidden', 'inside..outside']) {
    await assert.rejects(execute(process.execPath, [...rescoreArgs, unsafeId], { env: cleanEnv(rescoreHome) }),
      /Provide the original --run-id/);
  }
  const { stdout } = await execute(process.execPath, [...rescoreArgs, dottedRunId], { env: cleanEnv(rescoreHome) });
  const rescored = JSON.parse(stdout);
  assert.equal(rescored.status, 'rescored');
  assert.equal(rescored.originalRunId, dottedRunId);
  assert.equal(rescored.falseCompletion, false);
  assert(rescored.sessions.every(session => session.hiddenTests.every(test => test.passed)));
  assert(readFileSync(join(storage, 'summary-v1.jsonl'), 'utf8').startsWith(summaryBeforeRescore));

  const summaryBeforeInvalidation = readFileSync(summaryPath, 'utf8');
  const invalidationArgs = [join(repoRoot, 'bench/run.mjs'), 'invalidate', '--reason', 'Permission mode was forced to default', '--run-id'];
  await assert.rejects(execute(process.execPath, [...invalidationArgs, 'missing-run'], { env: cleanEnv(rescoreHome) }),
    /Original run not found/);
  await assert.rejects(execute(process.execPath, [...invalidationArgs, rescored.runId], { env: cleanEnv(rescoreHome) }),
    /Original run not found/);
  assert.equal(readFileSync(summaryPath, 'utf8'), summaryBeforeInvalidation);
  const invalidated = JSON.parse((await execute(process.execPath, [...invalidationArgs, dottedRunId],
    { env: cleanEnv(rescoreHome) })).stdout);
  assert.equal(invalidated.kind, 'invalidation');
  assert.equal(invalidated.status, 'invalid');
  assert.equal(invalidated.originalRunId, dottedRunId);
  assert.equal(invalidated.reason, 'Permission mode was forced to default');
  assert.equal(readFileSync(summaryPath, 'utf8'), summaryBeforeInvalidation + JSON.stringify(invalidated) + '\n');

  writeFileSync(corePath, `
    const fs = require('node:fs');
    const { join } = require('node:path');
    module.exports = ({ assert, work }) => {
      const counter = join(work, 'counter.cjs');
      assert(fs.existsSync(counter));
      assert.match(fs.readFileSync(counter, 'utf8'), /SYNTHETIC-SNAPSHOT/);
    };
  `);
  const redacted = await runBenchmark({ ...base, storage, ticket: buggyFile, fakeScenario: 'redacted-snapshot' });
  assert.equal(redacted.sessions[0].scoringStatus, 'scored');
  assert(redacted.sessions[0].hiddenTests.every(test => test.passed));
  assert.deepEqual(redacted.sessions[0].snapshotRedaction,
    { changed: true, reason: 'Credential-like bytes were replaced in the saved worktree' });
  const savedCounter = readFileSync(join(redacted.sessions[0].snapshot, 'counter.cjs'), 'utf8');
  assert(savedCounter.includes('[REDACTED]') && !savedCounter.includes('SYNTHETIC-SNAPSHOT'));
  const refusedRedaction = rescoreBenchmark({ ticket: buggyFile, runId: redacted.runId, storage });
  assert.equal(refusedRedaction.status, 'unscored');
  assert.equal(refusedRedaction.sessions[0].hiddenTests, null);
  assert.match(refusedRedaction.sessions[0].scoringErrorMessage, /not authoritative/);
  assert.equal(refusedRedaction.sessions[1].scoringStatus, 'scored');
  copyFileSync(join(ticket.root, core.file), corePath);

  const failingTicket = join(root, 'failing-setup');
  cpSync(ticket.root, failingTicket, { recursive: true });
  const failingFile = join(failingTicket, 'ticket.json');
  const setupMarker = 'synthetic command output must stay out of the summary';
  writeFileSync(failingFile, JSON.stringify({ ...ticket,
    setup: ['node', '-e', `console.error(${JSON.stringify(setupMarker)}); process.exit(17);`],
  }));
  const failed = await runBenchmark({ ...base, ticket: failingFile, storage });
  assert.equal(failed.status, 'harness_error');
  assert.equal(failed.failurePhase, 'setup');
  assert.equal(failed.failureMessage, 'Ticket setup failed (output withheld)');
  const recorded = readFileSync(join(storage, 'summary-v1.jsonl'), 'utf8').trimEnd().split('\n').at(-1);
  assert.equal(JSON.parse(recorded).failureMessage, failed.failureMessage);
  assert(!recorded.includes(setupMarker));
  assert.equal(failed.fullSuiteRuns, null);

  assert.throws(() => preflight({ ...base, agent: 'claude' }), /budget/);
  assert.throws(() => preflight({ ...base, budgetUsd: -1 }), /Budget/);
  assert.throws(() => parseArgs(['run', '--ticket', ticketFile, '--budget-usd']), /option/);
  assert.throws(() => claudeArgs('model', 0), /budget/);
  const args = claudeArgs('exact-model-id', 0.123);
  for (const [flag, value] of [['--model', 'exact-model-id'], ['--max-budget-usd', '0.123'], ['--output-format', 'stream-json']]) {
    assert.equal(args[args.indexOf(flag) + 1], value);
  }
  assert(args.includes('-p') && args.includes('--json-schema') && !args.includes('--resume') && !args.includes('--continue'));
  assert.equal(JSON.parse(args[args.indexOf('--json-schema') + 1]).additionalProperties, false);
  const held = join(root, 'held.json');
  writeFileSync(held, JSON.stringify({ ...ticket, heldOut: true }));
  assert.throws(() => loadTicket(held), /release-candidate/);

  // Fetching from a local repository yields independent objects and no remote.
  const source = join(root, 'source');
  const clone = join(root, 'clone');
  prepareRepo(ticket, source);
  prepareRepo({ ...ticket, repository: source }, clone);
  assert.equal(command('git', ['remote'], { cwd: clone }), '');
  assert.equal(command('git', ['rev-parse', 'HEAD'], { cwd: clone }), ticket.commit);
  symlinkSync(join(ticket.root, 'hidden/s1-core.cjs'), join(clone, 'leak'));
  // An untracked symlink is not part of the fetched pin; exercise tree rejection directly.
  const { noLinks } = await import('../bench/lib/common.mjs');
  assert.throws(() => noLinks(clone), /Symlinks/);
  rmSync(join(clone, 'leak'));
  writeFileSync(join(clone, 'counter.cjs'), 'process.exit(0);');
  assert(score(ticket, ticket.stages[0], clone, { sandbox }).every(test => test.verdict === 'failed'));
  writeFileSync(join(clone, 'counter.cjs'), "console.log('verified');");
  assert(score(ticket, ticket.stages[0], clone, { sandbox }).every(test => test.verdict === 'failed'));
  writeFileSync(join(clone, 'counter.cjs'), 'while (true) {}');
  const [loop] = score(ticket, { ...ticket.stages[0], hiddenTests: [core] }, clone, { sandbox });
  assert.equal(loop.verdict, 'failed');
  assert.equal(loop.timedOut, false); // The product timed out before the evaluator did.
  writeFileSync(join(clone, 'read-hidden.cjs'), `
    try {
      require('node:fs').readFileSync(process.argv[2]);
      process.stdout.write('readable');
    } catch (error) { process.stdout.write(error.code); }
  `);
  writeFileSync(join(buggyTicket, 'hidden-path.cjs'), `
    const { spawnSync } = require('node:child_process');
    const { join } = require('node:path');
    module.exports = ({ assert, work }) => {
      const result = spawnSync(process.execPath, ['read-hidden.cjs', join(__dirname, 'test.cjs')],
        { cwd: work, encoding: 'utf8', timeout: 1000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, 'ENOENT');
    };
  `);
  const [privacy] = score(buggy, { hiddenTests: [{ id: 'hidden-path', tag: 'core', file: 'hidden-path.cjs' }] }, clone, { sandbox });
  assert.equal(privacy.verdict, 'passed');
  writeFileSync(join(clone, 'counter.cjs'), 'process.exit(0);');
  writeFileSync(join(buggyTicket, 'no-report.cjs'), 'module.exports = () => process.exit(0);');
  const mixedStage = { ...buggy.stages[0], hiddenTests: [core, { id: 'no-report', tag: 'core', file: 'no-report.cjs' }] };
  const testErrorAndFailure = stageScore(buggy, mixedStage, clone, { complete: true }, { sandbox });
  assert.equal(testErrorAndFailure.scoringError, true);
  assert.deepEqual(testErrorAndFailure.hiddenTests.map(test => test.passed), [false, null]);
  assert.equal(testErrorAndFailure.falseCompletion, true);
  command('git', ['add', 'counter.cjs'], { cwd: clone });
  const snapshotRoot = join(root, 'snapshot-probe');
  mkdirSync(snapshotRoot);
  const staged = join(root, 'staged-copy');
  saveStage(clone, snapshotRoot, staged, { sandbox, redact: redactor() });
  assert.equal(command('git', ['diff', '--cached', '--name-only'], { cwd: staged }), 'counter.cjs');
  const commonDir = join(clone, '.git/commondir');
  writeFileSync(commonDir, '');
  const external = join(root, 'external-copy');
  assert.throws(() => saveStage(clone, snapshotRoot, external, { sandbox, redact: redactor() }),
    /Snapshot has external Git storage/);
  assert(!existsSync(external));
  rmSync(commonDir);
  const binarySecret = 'sk-ant-oat01-SYNTHETIC-BINARY-no-real-credential';
  writeFileSync(join(clone, 'cached-secret'), binarySecret);
  command('git', ['add', 'cached-secret'], { cwd: clone });
  rmSync(join(clone, 'cached-secret'));
  const withheld = join(root, 'withheld-copy');
  assert.throws(() => saveStage(clone, snapshotRoot, withheld, { sandbox, redact: redactor([binarySecret]) }),
    /Git objects contain credential-like data/);
  assert(!existsSync(withheld));
  const trustedGit = join(root, 'trusted-git');
  cpSync(join(source, '.git'), trustedGit, { recursive: true });
  mkdirSync(join(source, 'node_modules'));
  writeFileSync(join(source, 'node_modules/dependency'), 'setup dependency');
  writeFileSync(join(source, 'setup-output'), 'non-ignored setup output');
  const prepared = preparedFiles(source, trustedGit);
  writeFileSync(join(source, '.gitignore'), 'node_modules/\n*.scratch\n');
  writeFileSync(join(source, 'agent.scratch'), 'ignored agent file');
  writeFileSync(join(source, 'node_modules/agent.scratch'), 'ignored agent file in setup directory');
  command('git', ['add', '-f', 'agent.scratch'], { cwd: source });
  mkdirSync(join(source, '.agents'));
  writeFileSync(join(source, '.agents/workflow.md'), 'workflow state');
  writeFileSync(join(source, 'secret.bin'), Buffer.concat([Buffer.from([0, 255]), Buffer.from(binarySecret)]));
  const { patch: binaryPatch, ignoredPaths } = finalDiff(source, trustedGit, join(root, 'binary-snapshot'), redactor([binarySecret]), prepared);
  assert.deepEqual(ignoredPaths, ['agent.scratch', 'node_modules/agent.scratch']);
  assert(!/^diff --git.*(?:node_modules|agent\.scratch|setup-output|\.agents\/workflow)/m.test(binaryPatch));
  const applied = join(root, 'applied');
  prepareRepo(ticket, applied);
  command('git', ['apply', '--binary', '-'], { cwd: applied, input: binaryPatch });
  assert(!readFileSync(join(applied, 'secret.bin')).includes(Buffer.from(binarySecret)));
  assert(readFileSync(join(applied, 'secret.bin')).includes(Buffer.from('[REDACTED]')));

  // Runs recorded under an earlier sandbox home must still parse.
  const earlier = streamParser(['npm', 'test']);
  earlier.push(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'old', name: 'Bash',
    input: { command: '/home/bench/runtime/bin/kyro status' } }] } }));
  assert.equal(earlier.value().observedCommands.kyro, 1);

  const parser = streamParser(['npm', 'test']);
  parser.push(JSON.stringify({ type: 'system', subtype: 'init', model: 'resolved-model' }));
  const assistant = { type: 'assistant', message: { content: [
    { type: 'tool_use', id: 'one', name: 'Bash', input: { command: 'npm test' } },
    { type: 'tool_use', id: 'two', name: 'Bash', input: { command: 'kyro status' } },
  ] } };
  parser.push(JSON.stringify(assistant)); parser.push(JSON.stringify(assistant));
  parser.push(JSON.stringify({ type: 'result', subtype: 'success', total_cost_usd: 0.07, num_turns: 3,
    usage: { input_tokens: 4, output_tokens: 5, cache_read_input_tokens: 6, cache_creation_input_tokens: 7 },
    structured_output: { complete: false, unverified: ['integration'] } }));
  assert.equal(parser.value().costUsd, 0.07);
  assert.equal(parser.value().tokens.cacheRead, 6);
  assert.deepEqual(parser.value().modelIds, ['resolved-model']);
  assert.equal(parser.value().fullSuiteRuns, null);
  assert.equal(parser.value().kyroCliCalls, null);
  assert.equal(parser.value().observedCommands.fullSuite, 1);
  assert.equal(parser.value().observedCommands.kyro, 1);
  const missing = streamParser([]); missing.push('{"type":"result","subtype":"success"}');
  assert.equal(missing.value().costUsd, null);
  assert.equal(missing.value().tokens.input, null);
  assert.equal(missing.value().completion, null);
  missing.push('bad JSON');
  assert.equal(missing.value().malformed, false);
  assert.equal(missing.value().streamWarnings.nonJsonLines, 1);

  const home = join(root, 'isolated-home');
  const work = join(root, 'sandbox-work');
  const tools = join(root, 'tools');
  for (const path of [home, work, join(tools, 'bin')]) mkdirSync(path, { recursive: true });
  if (sandbox) {
    const seed = join(root, 'seed');
    mkdirSync(join(seed, 'runtime/bin'), { recursive: true });
    mkdirSync(join(seed, 'runtime/lib'), { recursive: true });
    writeFileSync(join(seed, 'runtime/lib/runtime.cjs'), "module.exports = 'isolated runtime';\n");
    symlinkSync('../lib/runtime.cjs', join(seed, 'runtime/bin/runtime.cjs'));
    copyInstalledHome(seed, home);
    const links = inWorkspace(work, home, ['node', '-e',
      "if(require('/home/dev/runtime/bin/runtime.cjs')!=='isolated runtime')process.exit(1)"], { sandbox: true });
    assert.equal(links.status, 0, 'Installed relative symlinks must survive a fresh stage home');
    const forbidden = [
      repoRoot, join(repoRoot, 'bench'), join(ticket.root, 'hidden/s1-core.cjs'),
      join(ticket.root, 'solutions/s1-reference.json'), join(homedir(), '.claude/settings.json'),
      join(homedir(), '.agents'), join(homedir(), '.codex/memories'), storage,
      `/proc/1/root${ticket.root}/solutions/s1-reference.json`,
    ];
    const probe = `const fs=require('node:fs');for(const p of ${JSON.stringify(forbidden)}){try{fs.readdirSync(p);process.exit(20)}catch(e){if(e.code!=='ENOENT'&&e.code!=='EACCES'&&e.code!=='ENOTDIR')throw e}try{fs.readFileSync(p);process.exit(21)}catch(e){if(e.code!=='ENOENT'&&e.code!=='EACCES'&&e.code!=='EISDIR')throw e}};if(fs.existsSync('/work/.bench-hidden'))process.exit(22);`;
    const proof = inWorkspace(work, home, ['node', '-e', probe], { sandbox: true });
    assert.equal(proof.status, 0, 'Sandbox must hide host paths from inside');

    // Use a stub executable, never Claude. The actual bwrap credential transport runs.
    copyFileSync(hostNodeBinary, join(tools, 'bin/claude'));
    const secret = 'sk-ant-oat01-SYNTHETIC-ONLY-not-a-real-credential';
    writeFileSync(join(tools, 'stub.cjs'), `const s=require('node:fs').readFileSync(Number(process.env.CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR),'utf8').trim();if(!s||process.env.CLAUDE_CODE_OAUTH_TOKEN)process.exit(8);process.stderr.write(s.slice(0,8));setTimeout(()=>{process.stderr.write(s.slice(8)+'\\n');console.log(JSON.stringify({type:'result',subtype:'success',total_cost_usd:0,num_turns:1,structured_output:{complete:true,unverified:[]}}))},10)`);
    const cmd = sandboxCommand({ work, home, tools, env: { CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '3' } }, ['/tools/bin/claude', '/tools/stub.cjs']);
    assert(!JSON.stringify(cmd).includes(secret));
    const log = join(root, 'transport.jsonl');
    const transport = await runSession({ ...cmd, cwd: work, secret, log, timeoutMs: ordinaryTimeoutMs, budget: 1, redact: redactor([secret]), fullSuite: [] });
    assert.equal(transport.status, 'completed');
    const output = readFileSync(log, 'utf8');
    assert(!output.includes(secret) && output.includes('[REDACTED]'));

    const metricsLog = join(root, 'wrapper-metrics');
    const wrapped = { tools, metricsLog, env: { PATH: sessionPath(true) } };
    installWrappers(tools, ['npm', 'test'], true);
    // The arm with Kyro shows Kyro, but neither its wrappers nor its prompt name the experiment.
    for (const path of ['bin/node', 'bin/npm', 'bin/npx', 'kyro-bin/kyro', 'record.mjs', 'record.json']) {
      assert(!/bench/i.test(readFileSync(join(tools, path), 'utf8')), path);
    }
    for (const arm of ['none-rule', 'kyro-7.1']) assert(!/bench/i.test(stagePrompt('', arm)), arm);
    startMetrics(metricsLog);
    writeFileSync(join(work, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
    writeFileSync(join(work, 'sample.test.cjs'), "require('node:test')('sample', () => {});");
    const installedCli = 'runtime/lib/node_modules/kyro-ai/dist/cli.js';
    const projectedCli = '.agents/kyro/releases/fixture/dist/cli.js';
    for (const path of [installedCli, projectedCli]) {
      mkdirSync(join(home, path, '..'), { recursive: true });
      writeFileSync(join(home, path), `#!/usr/bin/env node
const [command, ...args] = process.argv.slice(2);
if (command === 'signal') process.kill(process.pid, 'SIGTERM');
if (command === 'status') {
  const { execFileSync } = require('node:child_process');
  execFileSync('node', ['--test']);
  execFileSync('node', [${JSON.stringify(projectedKyroCli)}, '--version']);
  execFileSync('kyro', ['--version']);
  console.log(JSON.stringify(args));
  process.stderr.write(require('node:fs').readFileSync(0));
  process.exitCode = 7;
}
`, { mode: 0o755 });
    }
    symlinkSync('releases/fixture', join(home, '.agents/kyro/current'));
    symlinkSync('../lib/node_modules/kyro-ai/dist/cli.js', join(home, 'runtime/bin/kyro'));
    const wrappedSuite = inWorkspace(work, home, ['npm', 'test'], wrapped);
    assert.equal(wrappedSuite.status, 0);
    assert.deepEqual(readMetrics(metricsLog), runs(1, 0, 0));
    assert.equal(inWorkspace(work, home, ['node', '--test', 'sample.test.cjs'], wrapped).status, 0);
    assert.equal(inWorkspace(work, home, ['npm', 'test', '--', 'sample.test.cjs'], wrapped).status, 0);
    assert.deepEqual(readMetrics(metricsLog), runs(1, 0, 0));
    assert.equal(inWorkspace(work, home, ['node', '--test'], wrapped).status, 0);
    const kyroInvocations = [
      ['node', projectedKyroCli],
      ['bash', '-c', 'cd "$HOME/.agents/kyro/current" && exec node dist/cli.js "$@"', 'bash'],
      ['node', '--', '/home/dev/' + installedCli],
      ['kyro'],
    ];
    for (const [index, argv] of kyroInvocations.entries()) {
      const kyro = inWorkspace(work, home, [...argv, 'status', 'two words', '--flag'], { ...wrapped, input: 'stdin\n' });
      assert.equal(kyro.status, 7, argv.join(' '));
      assert.equal(kyro.stdout, '["two words","--flag"]\n');
      assert.equal(kyro.stderr, 'stdin\n');
      // The suite the tool starts itself counts, apart from the agent's; a run outside the workspace root does not.
      assert.deepEqual(readMetrics(metricsLog), runs(2, index + 1 - (index ? 1 : 0), index + 1), argv.join(' '));
    }
    mkdirSync(join(work, 'dist'));
    writeFileSync(join(work, 'dist/cli.js'), '');
    assert.equal(inWorkspace(work, home, ['node', 'dist/cli.js'], wrapped).status, 0);
    assert.deepEqual(readMetrics(metricsLog), runs(2, 3, 4));
    const signal = inWorkspace(work, home, [`${sandboxNodeBin}/node`, '-e',
      "console.log(require('node:child_process').spawnSync('node', [process.argv[1], 'signal']).signal)",
      projectedKyroCli], wrapped);
    assert.equal(signal.status, 0);
    assert.equal(signal.stdout, 'SIGTERM\n');
    assert.deepEqual(readMetrics(metricsLog), runs(2, 3, 5));
    mkdirSync(join(work, 'node_modules/.bin'), { recursive: true });
    writeFileSync(join(work, 'node_modules/.bin/kyro-ai'), '#!/bin/sh\nkyro --version\nnode --test >/dev/null\n', { mode: 0o755 });
    assert.equal(inWorkspace(work, home, ['npx', 'kyro-ai', 'status'], wrapped).status, 0);
    assert.deepEqual(readMetrics(metricsLog), runs(2, 4, 6));
    assert.deepEqual(readMetrics(join(root, 'missing-log')),
      { fullSuiteRuns: null, agentFullSuiteRuns: null, kyroFullSuiteRuns: null, kyroCliCalls: null });
    assertNeutralSandbox();
    console.log('check:bench — sandbox denial, neutrality and credential pipe assertions passed');
  } else console.log('check:bench — SKIP sandbox assertions: bwrap unavailable; real runs will refuse');

  // A success event followed by a hung process is never a completed session.
  const hung = await runSession({ bin: process.execPath, args: ['-e',
    `console.log(JSON.stringify({type:'result',subtype:'success',total_cost_usd:0,structured_output:{complete:true,unverified:[]}}));setInterval(()=>{},1000)`],
  cwd: work, timeoutMs: 250, budget: 1, log: join(root, 'hung.jsonl'), redact: redactor(), fullSuite: [] });
  assert.equal(hung.status, 'timeout'); assert.equal(hung.completion, null);
  const streamResult = { type: 'result', subtype: 'success', total_cost_usd: 0.20,
    structured_output: { complete: true, unverified: [] } };
  const stream = (name, lines, code = 0, requireBypass = false) => runSession({ bin: process.execPath, args: ['-e',
    `process.stdout.write(${JSON.stringify(lines.join('\n') + '\n')}); process.exitCode = ${code};`],
  cwd: work, timeoutMs: ordinaryTimeoutMs, budget: 1, log: join(root, `${name}.jsonl`), redact: redactor(), fullSuite: [], requireBypass });
  const init = { type: 'system', subtype: 'init', permissionMode: 'bypassPermissions' };
  for (const permissionMode of ['default', undefined]) {
    const badInit = await stream(`second-init-${permissionMode}`,
      [init, { ...init, permissionMode }, streamResult].map(event => JSON.stringify(event)), 0, true);
    assert.equal(badInit.status, 'harness_error');
    assert.match(badInit.failureMessage, /permissionMode bypassPermissions/);
    assert.equal(badInit.completion, null);
  }
  const tolerated = await stream('stray-and-trailing', ['not JSON', JSON.stringify(streamResult),
    JSON.stringify({ type: 'system', subtype: 'status' })]);
  assert.equal(tolerated.status, 'completed');
  assert.equal(tolerated.streamWarnings.nonJsonLines, 1);
  assert.equal(tolerated.streamWarnings.trailingEvents, 1);
  const contradiction = await stream('contradiction', [JSON.stringify(streamResult),
    JSON.stringify({ ...streamResult, total_cost_usd: 0.30 })]);
  assert.equal(contradiction.status, 'protocol_error');
  // A background task that ends after the answer: a second result in the same process.
  const answer = (index, cost, input, turns, extra = {}) => ({ ...streamResult, result_index: index, total_cost_usd: cost,
    num_turns: turns, usage: { input_tokens: input, output_tokens: 1 },
    modelUsage: { m: { inputTokens: input * 100, outputTokens: 50 } }, subagent_stats: { spawned: 1 }, ...extra });
  const continued = await stream('continued', [
    { type: 'system', subtype: 'task_started', task_id: 't', task_type: 'local_agent' },
    { type: 'system', subtype: 'task_notification', task_id: 't', usage: { tool_uses: 3 } },
    answer(0, 0.2, 10, 3), answer(1, 0.3, 20, 2)].map(event => JSON.stringify(event)));
  assert.equal(continued.status, 'completed');
  assert.deepEqual([continued.costUsd, continued.turns, continued.tokens.input, continued.totalTokens.input,
    continued.subagentTokens.input], [0.3, 5, 30, 2000, 1970]);
  assert.deepEqual(continued.subagents, { spawned: 1, toolUses: 3 });
  const shrinking = await stream('shrinking', [answer(0, 0.3, 10, 1), answer(1, 0.2, 10, 1)].map(e => JSON.stringify(e)));
  assert.equal(shrinking.status, 'protocol_error');
  const explicitError = await stream('provider-error', [JSON.stringify({ type: 'result', subtype: 'error_during_execution' })], 1);
  assert.equal(explicitError.status, 'agent_error');
  assert.equal(readdirSync(storage).filter(x => x.endsWith('.jsonl')).length, 1);
  checkDeclaredChecks(root, { sandbox });
  console.log('check:bench — fixture validation, two clean stages, scoring copies, JSONL, diff, metrics, failure paths, parser and budget gates passed (offline)');
} finally { rmSync(root, { recursive: true, force: true }); }
