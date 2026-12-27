import { loadScopeSprint } from '../artifacts/load-sprint';
import { readScopeSprint, listScopeFolders } from '../artifacts/scopes';
import { scopeRoot, sprintJsonPath } from '../artifacts/paths';
import { readSprintCloseCheckpoint } from '../checkpoints/sprint-close';
import { executeChecks } from '../core/check-execution';
import { assertTrusted } from '../core/check-trust';
import { setCliMachineResult } from '../core/cli-envelope';
import { readStampRuns } from '../core/close-validation';
import { describeCloseProof, proofFacts } from '../core/close-gate';
import { canonicalJson } from '../core/digest';
import { KyroCoreError, oneLine } from '../core/errors';
import { evidenceRuns } from '../core/evidence-proof';
import { listChangesOutsideKyro } from '../core/git-capture';
import { evaluateGuard } from '../core/policy';
import { isQuick } from '../core/process';
import { captureContentTreeDigest, evaluateSprintQa } from '../core/qa-state';
import { assertRecordable } from '../core/recordable';
import { reviewSheetTextIfReady } from '../core/review-sheet';
import { resolveScope } from '../core/scope-resolution';
import { collectSprintTasks, isPassingQaStatus } from '../core/status';
import { selectTaskChecks, type SelectedCheck } from '../core/task-checks';
import { loadChecks } from '../core/validation-checks';
import { withStateWriterLock } from '../pipeline/state-writer-lock';
import type { ActiveSprint, LoadedChecks, SprintCloseCheckpointV1, SprintFile, Task } from '../types';
import { executeConfirmedClose, finalizeClose, postCloseContext, type CloseSprintArgs, type PostCloseContext } from './close-sprint';
import { checkpointPath, interruptForTest, type QuickArgs } from './quick';
import { runRecordQaCommand } from './record-qa';
import { completeScope } from './scope';
import { readTask, recordRuns } from './verify';
import { runFinalChecks } from './verify-final';

/**
 * `kyro quick finish`: verify, record, close, complete. It only calls the ordinary steps, so what
 * may close is decided where it always is; repeating it continues wherever an attempt stopped.
 */
export async function runQuickFinish(args: QuickArgs): Promise<void> {
  if (args.objective || args.criteria.length || args.checks.length || args.files.length || args.risk !== null) {
    throw new KyroCoreError('INVALID_INPUT', 'The contract was fixed at kyro quick start.', 'Pass --kyro-scope, --yes, --notes, or the review of the printed target (record-qa flags).');
  }
  const scope = args.scope === null ? onlyUnfinished() : resolveScope(args.scope);
  let sprint = loadScopeSprint(scope, { strict: true, action: 'finish' });
  const active = sprint.activeSprint;
  if (active) {
    assertStillQuick(scope, active);
    confirm(scope, args);
    // A published checkpoint means the close already passed its gates; it only has to be resumed.
    // Writing anything under it, a review included, would leave that close unresumable.
    if (!readSprintCloseCheckpoint(checkpointPath(scope, active))) {
      // Recorded before anything runs, so its target is the state that was printed and reviewed.
      if (args.review.length > 0) recordReview(scope, args);
      await prove(scope, active, args);
    } else ignoredReview(args);
    close(scope);
    interruptForTest('close');
    sprint = loadScopeSprint(scope, { strict: true, action: 'finish' });
  }
  if (active === null) ignoredReview(args);
  complete(scope, sprint, args, active === null);
}

function ignoredReview(args: QuickArgs): void {
  if (args.review.length > 0) console.log('⚠ Review flags ignored: the close had already started, with what was recorded then.');
}

/** `kyro record-qa` itself: its target check, results, policy and confirmation. Stops on anything but a pass. */
function recordReview(scope: string, args: QuickArgs): void {
  // Only a waiver takes --yes there, and finish's own --yes is that confirmation.
  runRecordQaCommand([...args.review, '--kyro-scope', scope, ...(args.review.includes('--waive') ? ['--yes'] : [])]);
  const record = loadScopeSprint(scope).activeSprint!.qa!;
  if (!isPassingQaStatus(record.verdict)) {
    throw new KyroCoreError('QA_REMEDIATION_REQUIRED', `The review was recorded as ${record.verdict}; "${scope}" is not closed.`, `Fix the findings above, then run kyro quick finish --kyro-scope ${scope} --yes.`);
  }
  interruptForTest('review');
}

function assertStillQuick(scope: string, active: ActiveSprint): void {
  if (isQuick(active)) return;
  throw new KyroCoreError('INVALID_INPUT', `Scope "${scope}" is not a quick change, so quick finish does not apply.`,
    `Finish it as a standard sprint: kyro verify --final --kyro-scope ${scope}, record the final review with kyro record-qa, then kyro close-sprint --yes and kyro scope complete.`);
}

/** Asked before anything runs: finish closes and completes, and policy.json may forbid either. */
function confirm(scope: string, args: QuickArgs): void {
  for (const operation of ['close_sprint', 'scope_complete'] as const) {
    const guard = evaluateGuard(operation, { surface: 'cli', scope, confirmed: args.yes });
    if (guard.kind !== 'allow') throw new KyroCoreError(guard.code ?? 'POLICY_BLOCKED', guard.message, guard.remedy);
  }
  if (!args.yes) throw new KyroCoreError('CONFIRMATION_REQUIRED', `Finishing closes and completes "${scope}".`, `Run kyro quick finish --kyro-scope ${scope} --yes.`);
}

/** Every task's executed evidence and the close stamp, on the current tree. Recorded proof that still holds is kept. */
async function prove(scope: string, active: ActiveSprint, args: QuickArgs): Promise<void> {
  const loaded = loadChecks();
  assertTrusted(loaded);
  const tasks = collectSprintTasks(active).filter((task) => !task.disposition);
  let wrote = false;
  for (const task of tasks) wrote = await proveTask(scope, task, loaded, args) || wrote;
  if (wrote) interruptForTest('evidence');

  const current = loadScopeSprint(scope, { strict: true, action: 'finish' }).activeSprint!;
  const selected = finalSelection(collectSprintTasks(current).filter((task) => !task.disposition), loaded);
  await runFinalChecks(scope, current, loaded, selected);
  interruptForTest('stamp');
}

async function proveTask(scope: string, task: Task, loaded: LoadedChecks, args: QuickArgs): Promise<boolean> {
  const done = task.status === 'done' && task.evidence !== null;
  if (!task.checks?.length) {
    if (done) return false;
    throw new KyroCoreError('INVALID_INPUT', `${task.id} declares no checks and has no evidence.`, `Record it first: kyro verify ${task.id} or kyro record-evidence ${task.id} (--kyro-scope ${scope}).`);
  }
  if (done) {
    const facts = proofFacts();
    if (task.checks.every((check) => facts.proves(check, evidenceRuns(task)))) return false;
    // A recorded review of this very state stands; rewriting the evidence would only void it.
    const sprint = loadScopeSprint(scope);
    if (sprint.activeSprint?.qa && isPassingQaStatus(evaluateSprintQa(scope, sprint, captureContentTreeDigest()).status)) return false;
  }
  const before = readTask(scope, task.id);
  const notes = args.notes;
  assertRecordable(scope, before.sprint, before.task, Boolean(notes?.trim()));
  const { selected } = selectTaskChecks(before.task, loaded.map);
  const receipts = [...collectSprintTasks(before.sprint.activeSprint!).flatMap(evidenceRuns), ...readStampRuns(scope, before.sprint.activeSprint!)];
  const { runs } = await executeChecks(selected, receipts, (line) => console.log(line));
  const written = withStateWriterLock(() => recordRuns(scope, {
    taskId: task.id, summary: null, notes, files: listChangesOutsideKyro() ?? [], by: process.env.KYRO_ACTOR ?? 'maker',
  }, before, loaded.digest, runs));
  return written.changed;
}

/** The tasks' own checks plus the close and integration tiers, each command once. */
function finalSelection(tasks: Task[], loaded: LoadedChecks): SelectedCheck[] {
  const declared = tasks.filter((task) => task.checks?.length).flatMap((task) => selectTaskChecks(task, loaded.map).selected);
  const tiers = [...loaded.map.close, ...loaded.map.integration].map((id) => ({ check: loaded.map.checks.find((check) => check.id === id)!, files: [] as string[] }));
  return [...new Map([...declared, ...tiers].map((item) => [canonicalJson([item.check.id, item.files]), item])).values()];
}

const CLOSE_ARGS = (scope: string): CloseSprintArgs => ({ scope, outcome: 'shipped', outcomeExplicit: false, note: null, summary: null, recommendations: [], learnings: [], dryRun: false, yes: true, help: false });

function close(scope: string): void {
  try {
    const context = withStateWriterLock(() => executeConfirmedClose(scope, CLOSE_ARGS(scope), true));
    // Post-close git work runs after the lock is released, as in close-sprint.
    afterClose(context);
  } catch (error) {
    if (!(error instanceof KyroCoreError) || !['FINAL_REVIEW_REQUIRED', 'STALE_QA_VERDICT', 'QA_REMEDIATION_REQUIRED'].includes(error.code)) throw error;
    // Hand over everything the review needs, so it costs no extra read.
    const sheet = reviewSheetTextIfReady(scope);
    if (sheet) console.log(sheet);
    const finish = `kyro quick finish --kyro-scope ${scope} --yes`;
    throw new KyroCoreError(error.code, error.message,
      `Review the target above (a fresh reviewer is independent, the implementer is same_session), then in one call:\n`
      + `${finish} --verdict <verdict> --target <target> --reviewer independent|same_session --results <file> --by <actor>\n`
      + `or, only if a human decides so: ${finish} --waive --reason "<their reason>" --by <human>\n`
      + `To drop the work instead: kyro close-sprint --kyro-scope ${scope} --outcome abandoned --yes`);
  }
}

function afterClose(context: PostCloseContext): void {
  const { commit, warnings } = finalizeClose(context);
  for (const warning of warnings) console.log(`⚠ ${warning}`);
  if (commit && commit.status !== 'committed') console.log(`Close commit ${commit.status}: ${commit.reason}`);
}

/** Report from the checkpoint's frozen state, then complete through the ordinary completion path. */
function complete(scope: string, sprint: SprintFile, args: QuickArgs, resumedClose: boolean): void {
  const entry = sprint.ledger.at(-1);
  const path = entry?.checkpoint ? `${scopeRoot(scope)}/${entry.checkpoint}` : null;
  const checkpoint = path ? readSprintCloseCheckpoint(path) : null;
  const closed = checkpoint?.beforeClose.activeSprint;
  if (!checkpoint || !closed || !isQuick(closed)) {
    throw new KyroCoreError('INVALID_INPUT', `Scope "${scope}" has no closed quick change to finish.`, `Run kyro status --kyro-scope ${scope}.`);
  }
  const outcome = checkpoint.close.outcome;
  if (outcome !== 'shipped' && outcome !== 'completed') {
    throw new KyroCoreError('NOT_READY_TO_COMPLETE', `Scope "${scope}" was closed as ${oneLine(outcome)}: the work was not all delivered, so it is not completed.`, `Deliver the rest in a new change, or decide with kyro scope complete (--kyro-scope ${scope}).`);
  }
  const already = sprint.completion !== undefined;
  if (!already) {
    confirm(scope, args);
    if (resumedClose) afterClose(postCloseContext({ checkpoint, checkpointPath: path! } as Parameters<typeof postCloseContext>[0], true, sprint.handoff.nextAction));
    completeScope({ scope, summary: null }, args.yes);
  }
  report(scope, closed, checkpoint, already);
}

function report(scope: string, closed: ActiveSprint, checkpoint: SprintCloseCheckpointV1, already: boolean): void {
  const proof = describeCloseProof(closed, checkpoint.close);
  setCliMachineResult(already ? 'noop' : 'applied', {
    outcome: already ? 'noop' : 'applied', scope, completed: true, verification: proof.verification, review: proof.review,
    affectedFiles: already ? [] : [sprintJsonPath(scope)], requiresConfirmation: false, nextAction: 'done',
  });
  console.log(`Quick change ${scope} ${already ? 'was already complete' : 'complete'}.\nFinal verification: ${proof.verification}\nReview: ${proof.review}`);
}

/** Without --kyro-scope: the one quick change still open. The active scope is never assumed. */
function onlyUnfinished(): string {
  const open = listScopeFolders().filter((id) => {
    const read = readScopeSprint(id);
    if (read.kind !== 'valid' || read.sprint.retirement || read.sprint.completion) return false;
    if (isQuick(read.sprint.activeSprint)) return true;
    // Closed but not yet completed: only a delivered close is something finish can still complete.
    const last = read.sprint.ledger.at(-1);
    return read.sprint.activeSprint === null && last?.slug === 'quick' && (last.outcome === 'shipped' || last.outcome === 'completed');
  });
  if (open.length === 1) return open[0];
  throw new KyroCoreError('SCOPE_NOT_FOUND', open.length === 0 ? 'No quick change is open.' : `Several quick changes are open: ${open.sort().join(', ')}.`, 'Pass --kyro-scope <scope>.');
}
