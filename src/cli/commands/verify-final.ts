import { loadScopeSprint } from '../artifacts/load-sprint';
import { closeValidationPath } from '../artifacts/paths';
import { executeChecks, type ExecutedChecks } from '../core/check-execution';
import { assertTrusted } from '../core/check-trust';
import { setCliMachineResult } from '../core/cli-envelope';
import {
  captureWorktreeFingerprint,
  clearCloseValidationStamp,
  inspectCloseValidationStamp,
  readStampRuns,
  writeCloseValidationStamp,
} from '../core/close-validation';
import { KyroCoreError } from '../core/errors';
import { isProcessV2 } from '../core/process';
import { reviewSheetTextIfReady } from '../core/review-sheet';
import { evidenceRuns } from '../core/evidence-proof';
import { describeMissingGitCapture } from '../core/git-capture';
import { captureContentTreeDigest } from '../core/qa-state';
import { resolveScope } from '../core/scope-resolution';
import type { SelectedCheck } from '../core/task-checks';
import { collectSprintTasks } from '../core/status';
import { emitToolCommandRun } from '../core/trace';
import { loadChecks, renderArgv } from '../core/validation-checks';
import { withStateWriterLock } from '../pipeline/state-writer-lock';
import type { ActiveSprint, CheckRun, LoadedChecks } from '../types';

/**
 * `kyro verify --final`: run the close and integration tiers and write the close stamp from those
 * results only. Checks run without the state-writer lock.
 */
export async function runVerifyFinal(requestedScope: string | null, dryRun: boolean): Promise<void> {
  const scope = resolveScope(requestedScope);
  const active = readActive(scope);
  const loaded = loadChecks();
  const ids = [...new Set([...loaded.map.close, ...loaded.map.integration])];
  if (ids.length === 0) throw new KyroCoreError('INVALID_INPUT', 'validation.json declares no close or integration checks; there is nothing to verify.', 'Add check ids to close or integration.');
  const selected = ids.map((id) => ({ check: loaded.map.checks.find((check) => check.id === id)!, files: [] as string[] }));
  if (dryRun) {
    for (const { check } of selected) console.log(`Would run ${check.id}: ${renderArgv(check.argv)}`);
    setCliMachineResult('preview', { outcome: 'preview', scope, checks: selected.map(({ check }) => ({ id: check.id, argv: check.argv })) });
    console.log('Dry run complete. Nothing was executed and no files changed.');
    return;
  }
  assertTrusted(loaded);
  const { stamp, outcome } = await runFinalChecks(scope, active, loaded, selected);
  setCliMachineResult('applied', {
    outcome: 'applied', scope, sprintN: active.n, path: closeValidationPath(scope), proof: 'executed',
    treeDigest: stamp, reused: outcome.reused, runs: outcome.runs,
  });
  console.log(`Final verification passed (${outcome.runs.length} check(s), executed). Close stamp written for ${scope} sprint ${active.n}: ${stamp ? `tree ${stamp.slice(0, 12)}` : 'code tree unverifiable (no git repository or commit)'}.`);
  const sheet = reviewSheetTextIfReady(scope);
  if (sheet) console.log(sheet);
}

/** Run already-trusted final checks and write the close stamp from their results only. */
export async function runFinalChecks(scope: string, active: ActiveSprint, loaded: LoadedChecks, selected: SelectedCheck[]): Promise<{ stamp: string | null; outcome: ExecutedChecks }> {
  const receipts = [...collectSprintTasks(active).flatMap(evidenceRuns), ...readStampRuns(scope, active)];
  let outcome: ExecutedChecks;
  try {
    outcome = await executeChecks(selected, receipts, (line) => console.log(line));
    const edited = outcome.runs.filter((run) => run.treeChanged).map((run) => run.checkId);
    if (edited.length > 0) throw new KyroCoreError('CHECK_FAILED', `No close stamp written: ${edited.join(', ')} edited the code tree, so no result describes the final code.`, 'Commit or keep those edits, make the checks leave the tree unchanged, and run kyro verify --final again.');
  } catch (error) {
    // A stamp that still reads valid must not survive a failed final run. A stale one stays: it blocks close.
    withdrawValidStamp(scope, active);
    throw error;
  }
  return { stamp: withStateWriterLock(() => writeStamp(scope, active, loaded, outcome.runs)), outcome };
}

function readActive(scope: string): ActiveSprint {
  const active = loadScopeSprint(scope, { strict: true, action: 'verify' }).activeSprint;
  if (!active) throw new KyroCoreError('NO_ACTIVE_SPRINT', `Scope "${scope}" has no active sprint.`);
  return active;
}

function withdrawValidStamp(scope: string, active: ActiveSprint): void {
  withStateWriterLock(() => {
    if (inspectCloseValidationStamp(scope, active).status === 'valid') clearCloseValidationStamp(scope);
  });
}

function writeStamp(scope: string, before: ActiveSprint, loaded: LoadedChecks, runs: CheckRun[]): string | null {
  const active = readActive(scope);
  if (active.n !== before.n || active.slug !== before.slug) throw new KyroCoreError('STATE_DIVERGED', 'No close stamp written: the active sprint changed while the checks ran.', 'Run kyro verify --final again.');
  if (loadChecks().digest !== loaded.digest) throw new KyroCoreError('STATE_DIVERGED', 'No close stamp written: validation.json changed while the checks ran.', 'Run kyro verify --final again.');
  const fingerprint = captureWorktreeFingerprint();
  const tree = captureContentTreeDigest();
  const treeless = !fingerprint && isProcessV2(active);
  if ((!fingerprint || !tree) && !treeless) {
    throw new KyroCoreError('GIT_UNAVAILABLE', `The checks passed but no close stamp was written: the tree is unverifiable (${describeMissingGitCapture()}).`, 'A stamp needs a git repository with at least one commit; closing without one remains possible.');
  }
  if (!treeless && runs.some((run) => run.treeBefore !== tree || run.treeAfter !== tree)) {
    throw new KyroCoreError('STATE_DIVERGED', 'No close stamp written: the code tree changed while the checks ran.', 'Run kyro verify --final again on a settled tree.');
  }
  writeCloseValidationStamp({
    schemaVersion: 1,
    scope,
    sprintN: active.n,
    sprintSlug: active.slug,
    recordedAt: new Date().toISOString(),
    ...(treeless ? { headCommit: null as unknown as string, worktreeDigest: null as unknown as string, files: {}, treeless: true as const } : fingerprint!),
    commands: runs.map((run) => renderArgv(run.argv)),
    integrationStatus: loaded.map.integration.length > 0 ? 'ran' : 'not_configured',
    note: null,
    ...(treeless ? {} : { treeDigest: tree! }),
    runs,
    definitionsDigest: loaded.digest,
  });
  emitToolCommandRun(scope, 'cli', 'verify', { action: 'final', sprintN: active.n });
  return treeless ? null : tree;
}
