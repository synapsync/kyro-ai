import { applyPlan, printPlan } from '../fs';
import { sprintJsonPath } from '../artifacts/paths';
import { loadScopeSprint, verifyWrittenSprint } from '../artifacts/load-sprint';
import { setCliMachineResult } from '../core/cli-envelope';
import { KyroCoreError, oneLine } from '../core/errors';
import { dryRunFlag, flag, helpFlag, option, parseFlags, takeNonEmptyUnlessDashed, type FlagSpec } from '../core/flags';
import { auditTargetDigest, captureContentTreeDigest, sprintDigest } from '../core/qa-state';
import { resolveScope } from '../core/scope-resolution';
import { collectSprintTasks, deriveLiveWorkHandoff, executedDownstreamTaskIds, isPassingQaStatus, isSettledState, taskExecutionInfo } from '../core/status';
import { emitBlockedReason, emitToolCommandRun } from '../core/trace';
import { evaluateGuard, makerCheckerPolicy } from '../core/policy';
import { isProcessV2 } from '../core/process';
import { RESULTS_SHAPE, assertSeparateReviewer, assertVerdictMatches, isReadyForFinalReview, parseReviewer, readReviewResults, reviewGaps } from '../core/final-review';
import { buildNextTaskBrief, buildReviewPlanForSprint, printNextTaskBrief } from './review';
import { printCommandHelp } from '../help';
import { readProjectState } from '../state';
import { QA_VERDICTS } from '../types';
import type { ActiveSprintQaRecord, FinalReviewResult, OperationPlan, QaStatus, QaVerdict, SprintFile } from '../types';
import { compareSemverLike } from './doctor';

/** First release that gates close on `activeSprint.qa`; older runtimes ignore the field. */
export const QA_MIN_RUNTIME = '7.1.0';

interface RecordQaArgs {
  scope: string | null;
  verdict: string | null;
  target: string | null;
  by: string | null;
  note: string | null;
  clear: boolean;
  /** Process 2 only: absent unless the flag is passed. */
  waive?: true;
  results?: string;
  reviewer?: string;
  reason: string | null;
  yes: boolean;
  dryRun: boolean;
  help: boolean;
}

/**
 * `kyro record-qa` — the only writer of `activeSprint.qa`. Kyro records the verdict the caller says
 * QA reached, bound to the audit target that was audited; it never runs QA itself.
 */
export function runRecordQaCommand(rawArgs: string[]): void {
  const args = parseRecordQaArgs(rawArgs);
  if (args.help) {
    printCommandHelp('record-qa');
    return;
  }
  if (args.clear) runClear(args);
  else if (args.waive) runWaive(args);
  else runRecord(args);
}

function runRecord(args: RecordQaArgs): void {
  if (args.reason !== null || args.yes) throw invalidInput('--reason and --yes apply only to --clear and --waive.', 'Drop them, or add --clear to remove a passing verdict.');
  const verdict = parseQaVerdict(args.verdict);
  const target = args.target?.trim() ?? '';
  if (!/^[a-f0-9]{64}$/.test(target)) throw invalidInput('--target must be the lowercase sha256 audit target.', 'Pass qa.auditTarget from the kyro context-pack --json read before the audit.');
  const by = args.by?.trim() ?? '';
  if (!by) throw invalidInput('--by is required: name who performed QA.', 'Pass --by <actor>.');

  const scope = resolveScope(args.scope);
  const sprint = loadActiveSprint(scope);
  const active = sprint.activeSprint!;
  const finalReview = isProcessV2(active);
  if (!finalReview && (args.results !== undefined || args.reviewer !== undefined)) throw invalidInput('--results and --reviewer apply only to a process-2 sprint.', 'This sprint keeps 7.x rules; record the verdict without them.');
  const reviewer = finalReview ? parseReviewer(args.reviewer ?? null) : null;
  if (finalReview && args.results === undefined) throw invalidInput('--results <file> is required: the final review answers every acceptance criterion.', `The file is ${RESULTS_SHAPE}; the ids are in kyro context-pack --kyro-scope ${scope} --json (finalReview).`);
  assertReadyForReview(scope, sprint);
  const contract = sprintDigest(scope, sprint);
  const tree = captureContentTreeDigest();
  if (auditTargetDigest(contract, tree) !== target) {
    throw new KyroCoreError(
      'QA_TARGET_DIVERGED',
      `Cannot record QA for ${scope}: --target does not match the current audit target; the sprint contract or code changed since it was read.`,
      `Re-run QA on the current state and record it with the qa.auditTarget from kyro context-pack --kyro-scope ${scope} --json. Never record a verdict for a state that was not audited.`,
    );
  }
  const results = finalReview ? readReviewResults(args.results!, active) : null;
  if (results) assertVerdictMatches(verdict, results);
  if (reviewer && makerCheckerPolicy().requireSeparateChecker) assertSeparateReviewer(active, reviewer, by);
  const record: ActiveSprintQaRecord = {
    schemaVersion: 1,
    verdict,
    by,
    recordedAt: new Date().toISOString(),
    sprintDigest: contract,
    treeDigest: tree,
    note: args.note?.trim() || null,
    ...(results && reviewer ? { reviewer, criteria: results } : {}),
  };
  const reopened = reopenNotMet(scope, sprint, results ?? [], by);
  const next = withQa(scope, reopened.sprint, record, verdict, `Sprint QA recorded as ${verdict} by ${by}.`, record.recordedAt);
  const done = [`QA verdict ${verdict} recorded for ${scope}${reviewer ? ` (${reviewer} review)` : ''}. Next action: ${next.handoff.nextAction}.`];
  if (reopened.taskIds.length > 0) done.push(`Reopened (not_met): ${reopened.taskIds.join(', ')}. Fix and record them again; add no new task for these.${reopened.dependants.length > 0 ? ` Dependants, judged again by the next review: ${reopened.dependants.join(', ')}.` : ''}`);
  for (const item of (results ?? []).filter((entry) => entry.result === 'not_met')) done.push(`Not met: ${item.id} (${item.criterion}) — ${item.reference}`);
  if ((results ?? []).some((item) => item.result === 'not_met' && !reopened.taskIds.includes(item.taskId))) done.push('A disposed task is not reopened: deliver its work with kyro add-emergent and review again, or close as abandoned.');
  for (const gap of reviewGaps(results ?? [])) done.push(`Not verifiable: ${gap.id} (${gap.criterion}) — ${gap.reference}`);
  if (tree === null) done.push('Code tree unverifiable: no git content tree could be captured, so later code changes cannot stale this verdict.');
  const nextTask = finalReview ? buildNextTaskBrief(next) : null;
  writeQaTransition(scope, args.dryRun, next, {
    title: `Record ${verdict} QA verdict for scope ${scope}`,
    trace: { action: 'record', verdict, auditTarget: target },
    data: { ...record, auditTarget: target, ...(results ? { reopenedTaskIds: reopened.taskIds, dependantTaskIds: reopened.dependants } : {}) },
    done,
    nextTask,
    advise: !finalReview,
  });
}

/** Every task must be done with (reviewed, waiting for this review, or disposed) before it is judged. */
function assertReadyForReview(scope: string, sprint: SprintFile): void {
  if (isReadyForFinalReview(sprint)) return;
  const open = taskExecutionInfo(sprint).filter((info) => !isSettledState(info.state) && info.state !== 'disposed');
  throw new KyroCoreError(
    'QA_PRECONDITION',
    `Cannot record QA for ${scope}: every task must be verified or disposed, with at least one verified. ${open.length > 0 ? `Open: ${open.map((info) => `${info.taskId} (${info.state})`).join(', ')}.` : 'No task is verified.'}`,
    `Finish the routed work (kyro context-pack --kyro-scope ${scope} --json), then audit that state and record the verdict.`,
  );
}

/** A `not_met` criterion sends its task back through the same transition as a failed `kyro review`. */
function reopenNotMet(scope: string, sprint: SprintFile, results: FinalReviewResult[], by: string): { sprint: SprintFile; taskIds: string[]; dependants: string[] } {
  // A disposed task takes no review: the failing record itself keeps the sprint from closing.
  const disposed = new Set(collectSprintTasks(sprint.activeSprint!).filter((task) => task.disposition).map((task) => task.id));
  const taskIds = [...new Set(results.filter((item) => item.result === 'not_met' && !disposed.has(item.taskId)).map((item) => item.taskId))];
  let next = sprint;
  for (const taskId of taskIds) {
    const own = results.filter((item) => item.taskId === taskId);
    next = buildReviewPlanForSprint(scope, next, {
      taskId, scope, verdict: 'fail', by,
      checkedCriteria: own.filter((item) => item.result === 'met').map((item) => item.criterion), waivedCriteria: [],
      findings: own.filter((item) => item.result === 'not_met').map((item) => ({ severity: 'critical', detail: `final review not_met: ${item.criterion} — ${item.reference}` })),
      yes: false, dryRun: false, help: false, requestDigest: null,
    }).sprint;
  }
  const dependants = [...new Set(taskIds.flatMap((taskId) => executedDownstreamTaskIds(sprint, taskId)))].filter((id) => !taskIds.includes(id));
  return { sprint: next, taskIds, dependants };
}

/**
 * A human's decision to close without the final review. It is stored as `waived` with who, when and
 * why, bound to the contract and tree like a verdict, and no output shows it as approved.
 */
function runWaive(args: RecordQaArgs): void {
  if (args.verdict !== null || args.target !== null || args.note !== null || args.results !== undefined || args.reviewer !== undefined) {
    throw invalidInput('--waive cannot be combined with --verdict, --target, --note, --results, or --reviewer.', 'Use --waive --reason "..." --by <human> --yes on its own.');
  }
  const reason = args.reason?.trim() ?? '';
  if (!reason) throw invalidInput('--waive requires --reason <text>.', 'State the human\'s reason for closing without the final review.');
  const by = args.by?.trim() ?? '';
  if (!by) throw invalidInput('--waive requires --by: name who decided it.', 'Pass --by <human>.');
  if (args.dryRun && args.yes) throw invalidInput('--dry-run and --yes are mutually exclusive.', 'Use --dry-run to preview, or --yes to confirm the write — not both.');

  const scope = resolveScope(args.scope);
  const sprint = loadActiveSprint(scope);
  if (!isProcessV2(sprint.activeSprint)) throw invalidInput('--waive applies only to a process-2 sprint.', 'This sprint keeps 7.x rules: QA is optional, so close it without recording a verdict.');
  assertReadyForReview(scope, sprint);
  const current = sprint.activeSprint!.qa;
  if (current && !isPassingQaStatus(current.verdict)) {
    throw new KyroCoreError('QA_REMEDIATION_REQUIRED', `Cannot waive the review for ${scope}: the recorded verdict is ${current.verdict}.`, 'A failing verdict is only replaced by a new one: resolve the findings and record a new review.');
  }
  const guard = evaluateGuard('waive_final_review', { surface: 'cli', scope, confirmed: args.yes || args.dryRun });
  if (guard.kind !== 'allow') {
    emitBlockedReason(scope, guard.message, guard.code);
    throw new KyroCoreError(guard.code ?? 'POLICY_BLOCKED', guard.message, guard.kind === 'confirmation_required' ? 'Waiving is a human decision: ask the user, then re-run with --yes, or preview with --dry-run.' : guard.remedy);
  }
  const record: ActiveSprintQaRecord = {
    schemaVersion: 1, verdict: 'waived', by, recordedAt: new Date().toISOString(),
    sprintDigest: sprintDigest(scope, sprint), treeDigest: captureContentTreeDigest(), note: reason,
  };
  const next = withQa(scope, sprint, record, 'waived', `Final review waived by ${by}: ${reason}`, record.recordedAt);
  writeQaTransition(scope, args.dryRun, next, {
    title: `Waive the final review for scope ${scope}`,
    trace: { action: 'waive', verdict: 'waived', reason },
    data: { ...record },
    done: [`Final review waived for ${scope} by ${by} (not reviewed): ${reason}. Next action: ${next.handoff.nextAction}.`],
    advise: false,
  });
}

function runClear(args: RecordQaArgs): void {
  if (args.verdict !== null || args.target !== null || args.by !== null || args.note !== null || args.waive || args.results !== undefined || args.reviewer !== undefined) {
    throw invalidInput('--clear cannot be combined with --verdict, --target, --by, --note, --waive, --results, or --reviewer.', 'Use --clear --reason "..." --yes on its own.');
  }
  const reason = args.reason?.trim() ?? '';
  if (!reason) throw invalidInput('--clear requires --reason <text>.', 'State why the passing QA verdict is being discarded.');
  if (args.dryRun && args.yes) throw invalidInput('--dry-run and --yes are mutually exclusive.', 'Use --dry-run to preview, or --yes to confirm the write — not both.');

  const scope = resolveScope(args.scope);
  const sprint = loadActiveSprint(scope);
  const current = sprint.activeSprint?.qa;
  if (!current) {
    setCliMachineResult('noop', { outcome: 'noop', scope, action: 'clear', affectedFiles: [], requiresConfirmation: false });
    console.log(`No QA record for ${scope}. No files changed.`);
    return;
  }
  if (!isPassingQaStatus(current.verdict)) {
    throw new KyroCoreError(
      'QA_REMEDIATION_REQUIRED',
      `Cannot clear QA for ${scope}: the recorded verdict is ${current.verdict}.`,
      'A failing verdict is only replaced by a new one: resolve the findings, re-run QA, and record the result with kyro record-qa.',
    );
  }
  if (!args.dryRun && !args.yes) {
    throw new KyroCoreError('CONFIRMATION_REQUIRED', `Clearing the ${current.verdict} QA verdict for ${scope} requires confirmation.`, 'Ask the user, then re-run with --yes, or preview with --dry-run.');
  }
  const next = withQa(scope, sprint, null, 'not_run', `Sprint QA record cleared: ${reason}`, new Date().toISOString());
  writeQaTransition(scope, args.dryRun, next, {
    title: `Clear the ${current.verdict} QA verdict for scope ${scope}`,
    trace: { action: 'clear', verdict: current.verdict, reason },
    data: { clearedVerdict: current.verdict, reason },
    done: [`QA record cleared for ${scope}. Next action: ${next.handoff.nextAction}.`],
  });
}

function loadActiveSprint(scope: string): SprintFile {
  const sprint = loadScopeSprint(scope, { strict: true, action: 'record QA for' });
  if (!sprint.activeSprint) throw new KyroCoreError('NO_ACTIVE_SPRINT', `Scope "${scope}" has no active sprint.`, 'QA verdicts are recorded on an active sprint.');
  return sprint;
}

/** The sprint with the QA record set or removed and the handoff rerouted from the resulting state. */
function withQa(
  scope: string,
  sprint: SprintFile,
  record: ActiveSprintQaRecord | null,
  qaStatus: QaStatus,
  note: string,
  timestamp: string,
): SprintFile {
  const activeSprint = { ...sprint.activeSprint! };
  if (record) activeSprint.qa = record;
  else delete activeSprint.qa;
  const next = { ...sprint, activeSprint };
  return {
    ...next,
    handoff: { ...sprint.handoff, ...deriveLiveWorkHandoff(next, scope, true, qaStatus), note, lastUpdated: timestamp.slice(0, 10) },
  };
}

interface QaWrite {
  title: string;
  trace: { action: 'record' | 'clear' | 'waive' } & Record<string, string>;
  data: Record<string, unknown>;
  /** Lines printed once the write is verified. */
  done: string[];
  /** Process 2: the reopened task to work next, so no context-pack call is needed. */
  nextTask?: ReturnType<typeof buildNextTaskBrief>;
  /** 7.x sprints only: an older runtime cannot complete a process-2 sprint at all. */
  advise?: boolean;
}

function writeQaTransition(scope: string, dryRun: boolean, next: SprintFile, write: QaWrite): void {
  const path = sprintJsonPath(scope);
  const plan: OperationPlan[] = [{ action: 'write', path, content: `${JSON.stringify(next, null, 2)}\n` }];
  printPlan(write.title, plan);
  if (!dryRun) {
    emitToolCommandRun(scope, 'cli', 'record-qa', write.trace);
    applyPlan(plan);
    verifyWrittenSprint(scope, 'record-qa');
  }
  const outcome = dryRun ? 'preview' : 'applied';
  const advisory = dryRun || write.advise === false ? null : runtimeAdvisory();
  setCliMachineResult(outcome, {
    outcome,
    scope,
    action: write.trace.action,
    ...write.data,
    ...(write.nextTask ? { nextTask: write.nextTask } : {}),
    nextAction: next.handoff.nextAction,
    nextTaskId: next.handoff.nextTaskId,
    affectedFiles: dryRun ? [] : [path],
    requiresConfirmation: false,
    warnings: advisory ? [advisory] : [],
  });
  if (dryRun) console.log('Dry run complete. No files changed.');
  else {
    for (const line of write.done) console.log(oneLine(line));
    printNextTaskBrief(write.nextTask ?? null);
  }
  if (advisory) console.log(`⚠ ${advisory}`);
}

/** Recommend the team.minPackageVersion floor understood by doctor. Never edits project.json. */
function runtimeAdvisory(): string | null {
  const floor = readProjectState()?.team?.minPackageVersion;
  if (typeof floor === 'string' && (compareSemverLike(floor.trim(), QA_MIN_RUNTIME) ?? -1) >= 0) return null;
  return `Kyro runtimes older than ${QA_MIN_RUNTIME} ignore recorded QA verdicts and can close past them. `
    + `Set team.minPackageVersion to "${QA_MIN_RUNTIME}" or newer in .agents/kyro/project.json so older runtimes warn in kyro doctor.`;
}

function parseQaVerdict(value: string | null): QaVerdict {
  const verdict = QA_VERDICTS.find((candidate) => candidate === value);
  if (!verdict) throw invalidInput(`--verdict must be one of: ${QA_VERDICTS.join(', ')}.`, 'Run kyro record-qa --help.');
  return verdict;
}

function invalidInput(message: string, remedy: string): KyroCoreError {
  return new KyroCoreError('INVALID_INPUT', message, remedy);
}

const takeValue = takeNonEmptyUnlessDashed((flagName) => invalidInput(`${flagName} requires a value.`, `Pass ${flagName} <value>.`));
const valueOption = (name: string, apply: (args: RecordQaArgs, value: string) => void): FlagSpec<RecordQaArgs> => option([name], takeValue, apply, true);

const RECORD_QA_FLAGS: readonly FlagSpec<RecordQaArgs>[] = [
  helpFlag(),
  dryRunFlag(),
  flag(['--yes', '-y', '--confirm'], (a: RecordQaArgs) => { a.yes = true; }),
  flag(['--clear'], (a: RecordQaArgs) => { a.clear = true; }),
  flag(['--waive'], (a: RecordQaArgs) => { a.waive = true; }),
  valueOption('--results', (a, v) => { a.results = v; }),
  valueOption('--reviewer', (a, v) => { a.reviewer = v; }),
  // The JSON envelope is applied by the CLI entry point; accepted here for direct callers.
  flag(['--json'], () => {}),
  valueOption('--kyro-scope', (a, v) => { a.scope = v; }),
  valueOption('--verdict', (a, v) => { a.verdict = v; }),
  valueOption('--target', (a, v) => { a.target = v; }),
  valueOption('--by', (a, v) => { a.by = v; }),
  valueOption('--note', (a, v) => { a.note = v; }),
  valueOption('--reason', (a, v) => { a.reason = v; }),
];

function parseRecordQaArgs(rawArgs: string[]): RecordQaArgs {
  const args: RecordQaArgs = { scope: null, verdict: null, target: null, by: null, note: null, clear: false, reason: null, yes: false, dryRun: false, help: false };
  return parseFlags(RECORD_QA_FLAGS, rawArgs, args, (arg) => {
    throw invalidInput(`Unknown record-qa option: ${arg}`, 'Run kyro record-qa --help.');
  });
}
