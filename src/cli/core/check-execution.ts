import type { CheckRun } from '../types';
import { prepareCheck, runCheck, type CheckResult, type PreparedCheck } from './check-runner';
import { KyroCoreError } from './errors';
import { findReusableRun } from './evidence-proof';
import { captureContentTreeDigest } from './qa-state';
import { recordReceipt } from './receipt-ledger';
import type { SelectedCheck } from './task-checks';
import { escapeInvisible, renderArgv } from './validation-checks';

export interface ExecutedChecks {
  runs: CheckRun[];
  reused: string[];
}

/**
 * Run already-trusted checks in order, reusing valid receipts, and stop at the first one that does
 * not pass. Every command is prepared before any runs, so a refused argument executes nothing.
 */
export async function executeChecks(selected: SelectedCheck[], receipts: CheckRun[], log: (line: string) => void): Promise<ExecutedChecks> {
  const prepared: PreparedCheck[] = selected.map(({ check, files }) => prepareCheck(check, files));
  const runs: CheckRun[] = [];
  const reused: string[] = [];
  let tree = captureContentTreeDigest();
  for (const item of prepared) {
    const receipt = findReusableRun(receipts, item, tree);
    if (receipt) {
      log(`Check ${item.check.id}: reusing the passing receipt of ${escapeInvisible(receipt.startedAt)} (same definition, arguments and tree).`);
      runs.push(receipt);
      reused.push(item.check.id);
      continue;
    }
    log(`Check ${item.check.id}: running ${renderArgv(item.argv)}`);
    const result = await runCheck(item);
    if (result.outcome !== 'passed') throw failure(result);
    if (!recordReceipt(result.run)) log(`Check ${item.check.id}: could not record the receipt on this machine; it will run again next time.`);
    log(`Check ${item.check.id}: passed in ${(result.run.durationMs / 1000).toFixed(1)}s (output: ${result.logPath}).`);
    if (result.run.treeChanged) log(`Check ${item.check.id}: treeChanged — it edited the code tree, so this receipt cannot support a final verification.`);
    if (result.run.treeAfter === null) log(`Check ${item.check.id}: tree unverifiable (no git, no commit, or an unreadable path); this receipt is never reused.`);
    runs.push(result.run);
    tree = result.run.treeAfter;
  }
  return { runs, reused };
}

function failure(result: CheckResult): KyroCoreError {
  const { run, outcome } = result;
  const how = outcome === 'timed_out' ? 'timed out'
    : outcome === 'signaled' ? `was killed by ${run.signal}`
      : result.spawnError ? `could not start (${result.spawnError})` : `exited with code ${run.exitCode}`;
  return new KyroCoreError(
    outcome === 'timed_out' ? 'CHECK_TIMEOUT' : 'CHECK_FAILED',
    `Check ${run.checkId} ${how}. Nothing was recorded.\nOutput tail:\n${result.tail || '(no output)'}`,
    `Full output: ${result.logPath}. Fix the cause and run kyro verify again.`,
  );
}
