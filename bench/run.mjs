#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { insist, safeError } from './lib/common.mjs';
import { loadTicket } from './lib/ticket.mjs';
import { validateTicket } from './lib/scoring.mjs';
import { invalidateBenchmark, prepareBenchmark, privateStorage, rescoreBenchmark, runBenchmark } from './lib/runner.mjs';
import { createCampaign } from './lib/campaign.mjs';

export function parseArgs(argv) {
  const [action, ...args] = argv;
  insist(['run', 'validate', 'prepare', 'campaign', 'rescore', 'invalidate'].includes(action),
    'Usage: node bench/run.mjs <run|validate|prepare|campaign|rescore|invalidate> [options]');
  const options = { agent: 'claude', timeoutMs: 1_800_000 };
  const names = { ticket: 'ticket', arm: 'arm', model: 'model', repetition: 'repetition', agent: 'agent',
    'budget-usd': 'budgetUsd', 'timeout-ms': 'timeoutMs', 'claude-bin': 'claudeBin', 'oauth-token-file': 'oauthTokenFile',
    'kyro-tarball': 'tarball', 'fake-scenario': 'fakeScenario', campaign: 'campaign',
    'total-usd': 'totalUsd', 'run-id': 'runId', reason: 'reason' };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    insist(!seen.has(flag), 'Duplicate option'); seen.add(flag);
    if (flag === '--release-candidate') { options.releaseCandidate = true; continue; }
    const key = names[flag.slice(2)];
    insist(flag.startsWith('--') && key && i + 1 < args.length, 'Unknown/missing option');
    options[key] = args[++i];
  }
  if (!['campaign', 'invalidate'].includes(action)) insist(options.ticket, '--ticket is required');
  for (const key of ['repetition', 'timeoutMs', 'budgetUsd', 'totalUsd']) if (options[key] !== undefined) options[key] = Number(options[key]);
  if (options.fakeScenario) insist(['success', 'crash', 'timeout', 'over-budget', 'false-completion', 'costed',
    'decimal-budget', 'cleanup', 'redacted-snapshot', 'wrong-permissions'].includes(options.fakeScenario), 'Unknown fake scenario');
  return { action, options };
}

export async function main(argv) {
  const { action, options } = parseArgs(argv);
  if (action === 'campaign') {
    const ledger = await createCampaign(privateStorage(), options.campaign, options.totalUsd);
    console.log(JSON.stringify(ledger));
  } else if (action === 'invalidate') {
    console.log(JSON.stringify(invalidateBenchmark(options)));
  } else if (action === 'rescore') {
    const result = rescoreBenchmark(options);
    console.log(JSON.stringify(result));
    if (result.status !== 'rescored') process.exitCode = 1;
  } else if (action === 'validate') {
    const report = validateTicket(loadTicket(options.ticket, options));
    console.log(JSON.stringify({ schemaVersion: 1, status: 'validated', stages: report }));
  } else if (action === 'prepare') {
    const result = await prepareBenchmark(options);
    console.log(JSON.stringify(result));
    if (result.status !== 'prepared') process.exitCode = 1;
  } else {
    const result = await runBenchmark(options);
    console.log(JSON.stringify(result));
    if (result.status !== 'completed' || !result.complete) process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(safeError(error));
    process.exitCode = 1;
  });
}
