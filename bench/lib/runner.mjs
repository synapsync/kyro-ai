import { mkdirSync, mkdtempSync, cpSync, copyFileSync, readFileSync, statSync, realpathSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { command, cleanEnv, insist, redactor, writePrivate, safeError, discardTree, workspaceRoot } from './common.mjs';
import { loadTicket, prepareRepo } from './ticket.mjs';
import { hasBwrap, nativeClaude, sandboxCommand, sandboxNodeBin } from './sandbox.mjs';
import { score, inWorkspace, finalDiff, preparedFiles } from './scoring.mjs';
import { installArm, stagePrompt, copyInstalledHome, forgeSkill } from './arms.mjs';
import { trustEnv, checksState, proveChecks, carryReceipts } from './checks.mjs';
import { claudeArgs } from './claude.mjs';
import { runSession } from './session.mjs';
import { probeFile, probeText, probeToken, probeUrl } from './prepare-session.mjs';
import { campaignName, dollars, microDollars, reserveCampaign, settleCampaign } from './campaign.mjs';
import { appendRecord, saveStage, stageScore, runFalseCompletion } from './artifacts.mjs';
import { installWrappers, startMetrics, readMetrics, sessionPath, projectedKyroCli } from './metrics.mjs';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const defaultStorage = () => join(homedir(), '.local/share/kyro-bench');

export function preflight(options) {
  insist(['fake', 'claude'].includes(options.agent), 'Choose --agent fake or --agent claude');
  insist(options.model && options.arm && Number.isInteger(options.repetition) && options.repetition > 0, 'Provide model, arm and positive repetition');
  insist(['none-rule', 'kyro-7.1', 'kyro-8'].includes(options.arm), 'Unknown arm');
  insist(Number.isFinite(options.timeoutMs) && options.timeoutMs > 0, 'Positive timeout required');
  const fake = options.agent === 'fake';
  if (!fake) {
    insist(Number.isFinite(options.budgetUsd) && options.budgetUsd > 0, 'Real runs require an explicit positive --budget-usd TOTAL');
    insist(hasBwrap(), 'Real runs require Linux bubblewrap (bwrap)');
    insist(options.claudeBin && options.oauthTokenFile, 'Real runs require --claude-bin and a dedicated --oauth-token-file');
  }
  const budgetMicros = microDollars(options.budgetUsd ?? (fake ? 1 : null));
  insist(budgetMicros > 0 && dollars(budgetMicros) === (options.budgetUsd ?? 1),
    'Budget must be positive with at most six decimal places');
  if (!fake || options.campaign !== undefined) {
    campaignName(options.campaign);
    insist(options.budgetUsd !== undefined, 'Campaign runs require an explicit --budget-usd');
  }
  return { fake, sandbox: hasBwrap(), budgetMicros };
}

function credential(path) {
  const full = realpathSync(path);
  const stat = statSync(full);
  insist(stat.isFile() && stat.size < 4096 && (stat.mode & 0o077) === 0 && stat.uid === process.getuid(),
    'Dedicated token file must be private (0600), owned by this user, and smaller than 4096 bytes');
  const token = readFileSync(full, 'utf8').trim();
  insist(/^sk-ant-oat\S{20,}$/.test(token) && !/\s/.test(token), 'Expected a dedicated setup-token value, never a credentials JSON file');
  return token;
}

export function sessionEnv(kyroVersion, checks) {
  return {
    ...trustEnv(checks),
    PATH: sessionPath(kyroVersion), CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '3',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
  };
}

function claudeSession({ work, home, tools, metricsLog, kyroVersion, checks, model, budgetMicros, offline = false }) {
  startMetrics(metricsLog);
  const env = sessionEnv(kyroVersion, checks);
  if (offline) {
    env.ANTHROPIC_BASE_URL = probeUrl;
    if (kyroVersion) env.PROBE_SKILL_READ = '1';
  }
  const argv = ['/tools/bin/claude', ...claudeArgs(model, dollars(budgetMicros))];
  return sandboxCommand({ work, home, tools, metricsLog, network: !offline, env },
    offline ? [`${sandboxNodeBin}/node`, '/tools/prepare-session.mjs', ...argv] : argv);
}

function sumKnown(records, read) {
  const values = records.map(read);
  return values.every(x => typeof x === 'number') ? values.reduce((a, b) => a + b, 0) : null;
}

function initialMetadata(fake) {
  return { agentVersion: fake ? 'fake-offline-v1' : null, kyro: { version: null, tarballSha256: null }, node: null };
}

function prepareWorkspace(options, ticket, root, work, { fake, sandbox, setPhase, metadata }) {
  const seedHome = join(root, 'seed-home');
  const tools = join(root, 'tools');
  const trustedGit = join(root, 'trusted-git');
  mkdirSync(seedHome);
  mkdirSync(join(tools, 'bin'), { recursive: true });
  prepareRepo(ticket, work);
  cpSync(join(work, '.git'), trustedGit, { recursive: true });
  if (fake) copyFileSync(join(repoRoot, 'bench/fake-agent.mjs'), join(tools, 'fake-agent.mjs'));
  else {
    setPhase('agent_metadata');
    copyFileSync(nativeClaude(options.claudeBin), join(tools, 'bin/claude'));
    const version = inWorkspace(work, seedHome, ['/tools/bin/claude', '--version'], { sandbox, tools });
    insist(version.status === 0 && !version.error, 'Isolated Claude version check failed');
    metadata.agentVersion = version.stdout.trim();
    const help = inWorkspace(work, seedHome, ['/tools/bin/claude', '--help'], { sandbox, tools });
    insist(help.status === 0 && !help.error, 'Isolated Claude help failed');
    for (const flag of ['--model', '--output-format', '--json-schema', '--max-budget-usd', '--no-session-persistence',
      '--setting-sources', '--strict-mcp-config', '--mcp-config', '--dangerously-skip-permissions', '--no-chrome']) {
      insist(help.stdout.includes(flag), `Installed Claude lacks ${flag}`);
    }
  }
  setPhase('setup');
  const setup = inWorkspace(work, seedHome, ticket.setup, { sandbox, network: !fake, tools, timeoutMs: 120_000 });
  insist(setup.status === 0 && !setup.error, 'Ticket setup failed (output withheld)');
  setPhase('arm_install');
  metadata.kyro = installArm({ ...options, work, home: seedHome, tools, sandbox, fake });
  const isolatedNode = inWorkspace(work, seedHome, ['node', '--version'], { sandbox, tools });
  insist(isolatedNode.status === 0 && !isolatedNode.error, 'Isolated Node unavailable');
  metadata.node = isolatedNode.stdout.trim();
  setPhase('instrumentation');
  if (!fake) installWrappers(tools, ticket.fullSuite, metadata.kyro.version);
  return { seedHome, tools, trustedGit, prepared: preparedFiles(work, trustedGit) };
}

export async function prepareBenchmark(options) {
  insist(options.agent === 'claude' && options.claudeBin, 'Prepare requires --claude-bin');
  insist(options.oauthTokenFile === undefined, 'Prepare does not use an OAuth token file');
  insist(['none-rule', 'kyro-7.1', 'kyro-8'].includes(options.arm), 'Unknown arm');
  insist(hasBwrap(), 'Prepare requires Linux bubblewrap (bwrap)');
  const ticket = loadTicket(options.ticket, options);
  const metadata = initialMetadata(false);
  const root = workspaceRoot();
  const work = join(root, 'work');
  let phase = 'repository';
  try {
    const { seedHome, tools, trustedGit, prepared } = prepareWorkspace(options, ticket, root, work, {
      fake: false, sandbox: true, setPhase: value => { phase = value; }, metadata,
    });
    const home = join(root, 'probe-home');
    copyInstalledHome(seedHome, home);
    const metricsLog = join(root, 'log-probe');
    startMetrics(metricsLog);
    const probe = { tools, metricsLog, env: { PATH: sessionPath(metadata.kyro.version) } };
    let kyroVersion = null;
    if (metadata.kyro.version) {
      phase = 'kyro_version';
      const version = inWorkspace(work, home, ['kyro', '--version'], probe);
      kyroVersion = version.stdout.trim();
      insist(version.status === 0 && !version.error && kyroVersion === metadata.kyro.version, 'Isolated kyro --version mismatch');
      const direct = inWorkspace(work, home, ['node', projectedKyroCli, '--version'], probe);
      insist(direct.status === 0 && !direct.error && direct.stdout.trim() === kyroVersion, 'Projected Kyro CLI version mismatch');
      const skill = inWorkspace(work, home, ['/usr/bin/test', '-r', forgeSkill], probe);
      insist(skill.status === 0 && !skill.error, 'Forge skill is unreadable in a fresh stage home');
    }
    const checks = metadata.kyro.checks ?? null;
    let checksProbe = null;
    if (checks) {
      phase = 'declared_checks';
      checksProbe = proveChecks({ work, seedHome, root, tools, checks });
    }
    phase = 'public_suite';
    const suite = inWorkspace(work, home, ticket.fullSuite, { ...probe, timeoutMs: 120_000 });
    insist(suite.status === 0 && !suite.error, 'Public suite failed (output withheld)');
    const testCounts = Object.fromEntries([...suite.stdout.matchAll(/^(?:#|ℹ) (tests|pass|fail|skipped) (\d+)\s*$/gm)]
      .map(([, key, count]) => [key, Number(count)]));
    phase = 'scoring';
    const stage = ticket.stages[0];
    const saved = join(root, 'probe-stage');
    saveStage(work, root, saved, { sandbox: true, redact: redactor() });
    const tests = score(ticket, stage, work);
    insist(tests.every(test => test.verdict !== 'error'), 'Baseline evaluator error');
    phase = 'final_diff';
    const diff = finalDiff(work, trustedGit, join(root, 'probe-snapshot'), redactor(), prepared);
    const metrics = readMetrics(metricsLog);
    insist(metrics.fullSuiteRuns === 1 && metrics.kyroCliCalls === (kyroVersion ? 2 : 0), 'Wrapper measurements did not match the probes');
    phase = 'claude_session';
    const sessionHome = join(root, 'session-home');
    copyInstalledHome(seedHome, sessionHome);
    copyFileSync(join(repoRoot, 'bench/lib/prepare-session.mjs'), join(tools, 'prepare-session.mjs'));
    insist(!existsSync(join(work, probeFile)), 'Offline probe file already exists in the ticket');
    const budgetMicros = 1_000_000;
    const cmd = claudeSession({ work, home: sessionHome, tools, metricsLog: join(root, 'log-session'),
      kyroVersion, checks, model: 'claude-sonnet-5-5', budgetMicros, offline: true });
    const redact = redactor([probeToken]);
    const session = await runSession({ ...cmd, cwd: work, env: cleanEnv(sessionHome),
      secret: probeToken, requireBypass: true, input: stagePrompt('Execute the offline harness probe.', options.arm),
      timeoutMs: 30_000, budgetMicros, log: join(root, 'probe.stream.jsonl'), redact, fullSuite: ticket.fullSuite });
    insist(!session.failureMessage, session.failureMessage);
    const receiptPath = join(sessionHome, 'probe-receipt');
    const receipt = existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath, 'utf8')) : {};
    const expectedToolResults = (kyroVersion ? 5 : 4) + (checks ? 1 : 0);
    insist(session.status === 'completed' && session.completion.complete && receipt.toolResults === expectedToolResults,
      `Offline Claude probe failed (${session.status}; ${receipt.failedTool ?? `${receipt.toolResults ?? 0} tool results`})`);
    phase = 'claude_snapshot';
    const destination = join(root, 'session-stage');
    const savedSession = saveStage(work, root, destination, { sandbox: true, redact });
    insist(!savedSession.changed && readFileSync(join(destination, probeFile), 'utf8') === probeText,
      'Offline Claude probe snapshot does not contain the expected edit');
    phase = 'claude_diff';
    const probeDiff = finalDiff(work, trustedGit, join(root, 'session-diff'), redact, prepared);
    const changed = probeDiff.patch.match(/^diff --git .*$/gm);
    insist(changed?.length === 1 && changed[0] === `diff --git a/${probeFile} b/${probeFile}`
      && probeDiff.patch.includes(`\n+${probeText}`) && JSON.stringify(probeDiff.ignoredPaths) === JSON.stringify(diff.ignoredPaths),
      'Offline Claude probe product diff differs from the expected single edit');
    return { status: 'prepared', ticket: ticket.id, commit: ticket.commit, arm: options.arm,
      claudeVersion: metadata.agentVersion, claudeHelp: true, nodeVersion: metadata.node,
      kyroVersion, forgeSkill: kyroVersion ? forgeSkill : null, workspaceInitialized: kyroVersion !== null,
      kyroTarballSha256: metadata.kyro.tarballSha256, kyroSourceCommit: metadata.kyro.sourceCommit ?? null,
      declaredChecks: checks, checksProbe,
      publicSuite: { exitCode: suite.status, testCounts }, metrics,
      scoring: { stage: stage.id, passed: tests.filter(test => test.passed).length, total: tests.length },
      productDiffEmpty: diff.patch.length === 0, ignoredPaths: diff.ignoredPaths,
      claudeProbe: { permissionMode: session.permissionMode, toolResults: receipt.toolResults,
        credentialInBashEnvironment: false, snapshotSaved: true, productDiffVerified: true,
        gitCommonDirPresent: existsSync(join(work, '.git/commondir')) },
    };
  } catch (error) {
    return { status: 'harness_error', arm: options.arm, failurePhase: phase, failureMessage: safeError(error) };
  } finally { discardTree(root); }
}

export function privateStorage(location = defaultStorage()) {
  const storage = resolve(location);
  mkdirSync(storage, { recursive: true, mode: 0o700 });
  const resolvedStorage = realpathSync(storage);
  const rel = relative(repoRoot, resolvedStorage);
  insist(rel === '..' || rel.startsWith('../'), 'Raw benchmark artifacts must be outside this repository');
  const stat = statSync(resolvedStorage);
  insist((stat.mode & 0o077) === 0 && stat.uid === process.getuid(), 'Benchmark storage must be private and user-owned');
  return resolvedStorage;
}

function originalRun(summary, runId) {
  insist(typeof runId === 'string' && /^[a-z0-9+-]+(?:\.[a-z0-9+-]+)*$/.test(runId), 'Provide the original --run-id');
  return readFileSync(summary, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
    .find(record => record.runId === runId && (record.kind === 'run' || !record.kind));
}

export function invalidateBenchmark(options) {
  const reason = options.reason?.trim();
  insist(reason, 'Provide --reason for the harness fault');
  const summary = join(privateStorage(options.storage), 'summary-v1.jsonl');
  const original = originalRun(summary, options.runId);
  insist(original, 'Original run not found');
  return appendRecord(summary, {
    schemaVersion: 1, kind: 'invalidation', runId: randomUUID(), originalRunId: original.runId,
    status: 'invalid', reason, invalidatedAt: new Date().toISOString(),
  });
}

export function rescoreBenchmark(options) {
  const storage = privateStorage(options.storage);
  const ticket = loadTicket(options.ticket, options);
  const summary = join(storage, 'summary-v1.jsonl');
  const original = originalRun(summary, options.runId);
  insist(original && original.ticket === ticket.id && original.ticketCommit === ticket.commit, 'Original run and ticket pin must match');
  const sandbox = hasBwrap();
  insist(sandbox || original.versions?.agentCli === 'fake-offline-v1', 'Real rescoring requires bubblewrap');
  const sessions = original.sessions.map(session => {
    const stage = ticket.stages.find(candidate => candidate.id === session.stage);
    insist(stage, 'Corrected ticket is missing a stage from the original run');
    const work = join(storage, original.runId, `stage-${stage.id}`);
    const saved = session.snapshot && existsSync(work);
    const redaction = session.snapshotRedaction;
    const scored = stageScore(ticket, stage, saved && redaction?.changed === false ? work : null,
      session.completion, { sandbox });
    if (saved && redaction?.changed !== false) {
      scored.scoringErrorMessage = redaction?.changed
        ? 'Snapshot is not authoritative because credential-like bytes were replaced'
        : 'Snapshot redaction status is unknown';
    }
    return {
      stage: stage.id, completion: session.completion, snapshot: saved ? work : null,
      snapshotRedaction: redaction ?? null, ...scored,
    };
  });
  return appendRecord(summary, {
    schemaVersion: 1, kind: 'rescore', runId: randomUUID(), originalRunId: original.runId,
    ticket: ticket.id, ticketCommit: ticket.commit, rescoredAt: new Date().toISOString(),
    status: sessions.length && !sessions.some(session => session.scoringError) ? 'rescored' : 'unscored',
    falseCompletion: runFalseCompletion(sessions, ticket.stages.length), sessions,
  });
}

export async function runBenchmark(options) {
  const { fake, sandbox, budgetMicros } = preflight(options);
  const ticket = loadTicket(options.ticket, options);
  insist(!fake || ticket.id === 'tiny-counter', 'Fake agent only implements the tiny-counter fixture');
  const storage = privateStorage(options.storage);
  const token = fake ? null : credential(options.oauthTokenFile);
  const redact = redactor([token]);
  const id = `${ticket.id}-${options.arm}-r${options.repetition}-${randomUUID()}`;
  const artifacts = join(storage, id);
  const kyroRepositoryCommit = command('git', ['rev-parse', 'HEAD'], { cwd: repoRoot });
  const kyroRepositoryDirty = command('git', ['status', '--porcelain'], { cwd: repoRoot }).length > 0;
  const journal = join(artifacts, 'events.jsonl');
  const summary = join(storage, 'summary-v1.jsonl');
  const sessions = [];
  const cleanupWarnings = [];
  let root;
  let sessionInFlight = false;
  let failure = null;
  let phase = 'repository';
  const metadata = initialMetadata(fake);
  let failureMessage = null;
  let ignoredPaths = null;
  const started = new Date().toISOString();
  const start = performance.now();
  const runIdentity = { schemaVersion: 1, runId: id, ticket: ticket.id, ticketCommit: ticket.commit,
    arm: options.arm, modelId: options.model, repetition: options.repetition,
    campaign: options.campaign ?? null, budgetUsd: options.budgetUsd ?? null };
  if (options.campaign) await reserveCampaign(storage, options.campaign, id, budgetMicros);
  const cleanup = (path, target) => {
    const warning = discardTree(path);
    if (!warning) return;
    const record = { ...warning, target };
    cleanupWarnings.push(record);
    appendRecord(journal, { kind: 'cleanup_warning', runId: id, ...record }, redact);
  };
  try {
    mkdirSync(artifacts, { mode: 0o700 });
    appendRecord(journal, { ...runIdentity, kind: 'start', startedAt: started }, redact);
    root = fake ? mkdtempSync(join(tmpdir(), 'run-')) : workspaceRoot();
    const work = join(root, 'work');
    const { seedHome, tools, trustedGit, prepared } = prepareWorkspace(options, ticket, root, work, {
      fake, sandbox, setPhase: value => { phase = value; }, metadata,
    });
    let remaining = budgetMicros;
    for (const stage of ticket.stages) {
      phase = 'session';
      if (remaining <= 0) { failure = 'budget_exhausted'; break; }
      // Fresh HOME per stage, same project working tree. Only installed arm assets are copied.
      const home = join(root, `home-${stage.id}`);
      copyInstalledHome(seedHome, home);
      // A real user keeps the receipt ledger between sessions. Nothing else leaves a stage home.
      const ledger = join(root, 'receipts');
      const receiptsCarried = metadata.kyro.checks ? carryReceipts(ledger, home) : null;
      let cmd;
      const metricsLog = join(root, `log-${stage.id}`);
      if (fake) {
        const argv = ['node', '/tools/fake-agent.mjs', stage.id, options.fakeScenario ?? 'success'];
        cmd = sandbox ? sandboxCommand({ work, home, tools }, argv)
          : { bin: process.execPath, args: [join(tools, 'fake-agent.mjs'), stage.id, options.fakeScenario ?? 'success'] };
      } else {
        cmd = claudeSession({ work, home, tools, metricsLog, kyroVersion: metadata.kyro.version, checks: metadata.kyro.checks,
          model: options.model, budgetMicros: remaining });
      }
      const input = stagePrompt(readFileSync(join(ticket.root, stage.prompt), 'utf8'), options.arm);
      appendRecord(journal, { kind: 'session_start', runId: id, stage: stage.id, budgetUsd: dollars(remaining) }, redact);
      sessionInFlight = true;
      const session = await runSession({
        ...cmd, cwd: work, env: cleanEnv(home),
        secret: token, requireBypass: true,
        input,
        timeoutMs: options.timeoutMs, budgetMicros: remaining,
        log: join(artifacts, `${stage.id}.stream.jsonl`), redact, fullSuite: ticket.fullSuite,
      });
      session.stage = stage.id;
      session.budgetUsd = dollars(remaining);
      if (metadata.kyro.checks) {
        session.receiptsCarried = receiptsCarried;
        carryReceipts(home, ledger);
      }
      sessions.push(session);
      sessionInFlight = false;
      appendRecord(journal, { kind: 'session', runId: id, session }, redact);
      if (session.status === 'harness_error') insist(false, session.failureMessage);
      if (fake) {
        session.fullSuiteRuns = session.agentFullSuiteRuns = session.hasResult ? 1 : 0;
        session.kyroFullSuiteRuns = session.kyroCliCalls = 0;
      }
      else if (session.exitCode === 0 || session.hasResult || session.modelIds.length) Object.assign(session, readMetrics(metricsLog));
      const snapshot = join(artifacts, `stage-${stage.id}`);
      session.snapshot = null;
      session.snapshotRedaction = null;
      try {
        session.snapshotRedaction = saveStage(work, root, snapshot, { sandbox, redact });
        session.snapshot = snapshot;
      } catch (error) { session.snapshotErrorMessage = safeError(error, redact); }
      Object.assign(session, stageScore(ticket, stage, work, session.completion, { sandbox, redact }));
      if (metadata.kyro.checks) {
        session.checks = checksState({ work, home, seedHome, tools, sandbox, checks: metadata.kyro.checks });
      }
      appendRecord(journal, { kind: 'stage', runId: id, session }, redact);
      cleanup(home, `home-${stage.id}`);
      if (session.status !== 'completed') { failure = session.status; break; }
      if (session.costMicros === null) { failure = 'budget_unknown'; break; }
      remaining = Math.max(0, remaining - session.costMicros);
    }
    phase = 'final_diff';
    const diff = finalDiff(work, trustedGit, join(root, 'snapshot'), redact, prepared);
    ignoredPaths = diff.ignoredPaths;
    writePrivate(join(artifacts, 'final.diff'), redact(diff.patch));
  } catch (error) {
    failure = 'harness_error';
    failureMessage = safeError(error, redact);
  }
  const totalMicros = sessionInFlight ? null : sumKnown(sessions, session => session.costMicros);
  let campaignSpentUsd = null;
  let campaignSettlementWarning = null;
  if (options.campaign) {
    try {
      const ledger = await settleCampaign(storage, options.campaign, id, totalMicros);
      campaignSpentUsd = dollars(ledger.runs[id].spentMicros);
    } catch (error) { campaignSettlementWarning = safeError(error, redact); }
  }
  const result = {
    ...runIdentity, kind: 'run', size: ticket.size, heldOut: ticket.heldOut,
    startedAt: started, wallTimeMs: performance.now() - start,
    status: failure ?? 'completed', failurePhase: failure === 'harness_error' ? phase : null, failureMessage,
    complete: failure === null && sessions.length === ticket.stages.length && sessions.every(s => s.completion?.complete),
    campaignSpentUsd, campaignSettlementWarning, cleanupWarnings,
    costUsd: totalMicros === null ? null : dollars(totalMicros), turns: sumKnown(sessions, s => s.turns),
    ...Object.fromEntries(['tokens', 'totalTokens', 'subagentTokens'].map(field => [field,
      Object.fromEntries(['input', 'output', 'cacheRead', 'cacheCreation'].map(k => [k, sumKnown(sessions, s => s[field]?.[k])]))])),
    subagentsSpawned: sumKnown(sessions, s => s.subagents?.spawned),
    fullSuiteRuns: sumKnown(sessions, s => s.fullSuiteRuns),
    agentFullSuiteRuns: sumKnown(sessions, s => s.agentFullSuiteRuns),
    kyroFullSuiteRuns: sumKnown(sessions, s => s.kyroFullSuiteRuns),
    kyroCliCalls: sumKnown(sessions, s => s.kyroCliCalls),
    falseCompletion: runFalseCompletion(sessions, ticket.stages.length),
    versions: { agentCli: metadata.agentVersion, kyro: metadata.kyro.version, node: metadata.node, harnessNode: process.version },
    kyroRepositoryCommit, kyroRepositoryDirty,
    kyroTarballSha256: metadata.kyro.tarballSha256,
    kyroSourceCommit: metadata.kyro.sourceCommit ?? null,
    declaredChecks: metadata.kyro.checks ?? null,
    sandbox: sandbox ? 'bwrap' : 'offline-unsandboxed', sessions,
    artifacts, ignoredPaths, finalDiff: failure === 'harness_error' ? null : join(artifacts, 'final.diff'),
  };
  // No sessions means nothing was measured (in particular, no zero-cost success).
  if (!sessions.length) for (const key of ['costUsd', 'turns', 'tokens', 'totalTokens', 'subagentTokens', 'subagentsSpawned',
    'fullSuiteRuns', 'agentFullSuiteRuns', 'kyroFullSuiteRuns', 'kyroCliCalls']) result[key] = null;
  appendRecord(summary, result, redact);
  const priorWarnings = cleanupWarnings.length;
  if (root) cleanup(root, 'run-workspace');
  if (cleanupWarnings.length > priorWarnings) {
    appendRecord(summary, { schemaVersion: 1, kind: 'cleanup_warning', runId: id,
      ...cleanupWarnings.at(-1) }, redact);
  }
  return JSON.parse(redact(JSON.stringify(result)));
}
