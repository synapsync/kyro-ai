import { applyPlan, printPlan } from '../fs';
import { sprintJsonPath } from '../artifacts/paths';
import { loadScopeSprint, verifyWrittenSprint } from '../artifacts/load-sprint';
import { collectCheckerFindings, countClarificationMarkers, normalizeCriterion } from '../core/analysis';
import { deriveActiveSprintStatus, deriveLiveWorkHandoff, derivePhaseStatus, executedDownstreamTaskIds, executionByTaskId, unverifiedDependencyIds } from '../core/status';
import { foldDeep, KyroCoreError } from '../core/errors';
import { isProcessV2 } from '../core/process';
import { captureContentTreeDigest } from '../core/qa-state';
import { dryRunFlag, flag, helpFlag, option, parseFlags, takeNonEmptyUnlessDashed, type FlagSpec } from '../core/flags';
import { setCliMachineResult } from '../core/cli-envelope';
import { evaluateGuard, makerCheckerPolicy } from '../core/policy';
import { resolveScope } from '../core/scope-resolution';
import { emitBlockedReason, emitGateApproved, emitToolCommandRun } from '../core/trace';
import { readProjectState } from '../state';
import { sha256 } from '../core/digest';
import { reviewedMaterialDigest as materialDigest } from '../core/review-material';
import { loadValidationMap, resolveValidation } from '../core/validation';
import type { AnalysisFinding, OperationPlan, SprintFile, Task, TaskVerdict, TaskVerdictFinding, TaskVerdictFindingSeverity, TaskVerdictResult, WaivedCriterion } from '../types';

export interface ReviewArgs {
  taskId: string;
  scope: string | null;
  verdict: TaskVerdictResult;
  checkedCriteria: string[];
  waivedCriteria: WaivedCriterion[];
  findings: TaskVerdictFinding[];
  by: string;
  yes: boolean;
  dryRun: boolean;
  help: boolean;
  requestDigest: string | null;
}

interface LocatedTask {
  task: Task;
  kind: 'phase' | 'emergent';
  phaseIndex?: number;
  taskIndex: number;
}

export interface ReviewPreparation {
  sprint: SprintFile;
  plan: OperationPlan[];
  findings: AnalysisFinding[];
  requestDigest: string;
  reviewedMaterialDigest: string;
  noop: boolean;
}

/** What a solo agent needs to start the next task without another read. */
export interface NextTaskBrief {
  validation: { policy: string; task: string[]; uncoveredFiles: string[] };
  taskId: string;
  title: string;
  description: string;
  files: string[];
  context: string | null;
  acceptanceCriteria: string[];
  scenarios: Array<{ id: string; requirement: string; given: string; when: string; then: string }>;
  /** Process 2 only. */
  reviewFindings?: string[];
  record?: string;
}

export interface ReviewTransactionResult {
  phase: 'preview' | 'applied' | 'noop';
  scope: string;
  taskId: string;
  verdict: TaskVerdictResult;
  requestDigest: string;
  reviewedMaterialDigest: string;
  resumed: boolean;
  affectedFiles: string[];
  requiresConfirmation: boolean;
  nextAction: string;
  nextTaskId: string | null;
  /** Fail verdicts only: executed downstream tasks to re-check. Their records are not changed. */
  advisoryDownstreamTaskIds?: string[];
}

type ReviewTransaction = ReviewTransactionResult & { sprint: SprintFile };

interface ReviewExecutionOptions {
  surface: 'cli' | 'mcp';
  apply: boolean;
  confirmed: boolean;
  onPrepared?: (preparation: ReviewPreparation) => void;
}

export function runReviewCommand(rawArgs: string[]): void {
  const args = parseReviewArgs(rawArgs);
  if (args.help) {
    printReviewHelp();
    return;
  }
  if (!args.taskId) throw new KyroCoreError('INVALID_INPUT', 'Usage: kyro review <task> [--verdict pass|fail] [--yes]', 'Pass the task id to review.');
  if (args.dryRun && args.yes) throw new KyroCoreError('INVALID_INPUT', '--dry-run and --yes are mutually exclusive.', 'Use --dry-run to preview, or --yes to confirm the write — not both.');

  const scope = resolveScope(args.scope);
  const { sprint, ...result } = runReviewTransaction(scope, args, {
    surface: 'cli',
    apply: !args.dryRun,
    confirmed: args.yes,
    onPrepared: ({ plan }) => printPlan(`Review task ${args.taskId} (${args.verdict})`, plan),
  });
  const applied = result.phase === 'applied';
  const nextTask = applied ? buildNextTaskBrief(sprint) : null;
  const downstream = result.advisoryDownstreamTaskIds ?? [];
  setCliMachineResult(result.phase, {
    outcome: result.phase,
    scope,
    digest: result.requestDigest,
    operationId: result.requestDigest,
    resumed: result.resumed,
    affectedFiles: result.affectedFiles,
    requiresConfirmation: result.requiresConfirmation,
    nextAction: result.nextAction,
    nextTaskId: result.nextTaskId,
    reviewedMaterialDigest: result.reviewedMaterialDigest,
    ...(result.advisoryDownstreamTaskIds ? { advisoryDownstreamTaskIds: downstream } : {}),
    ...(applied ? { nextTask } : {}),
  });
  if (result.phase === 'preview') {
    console.log(`Review request digest: ${result.requestDigest}`);
    console.log('Dry run complete. No files changed.');
  } else if (result.phase === 'noop') {
    console.log(`Task ${args.taskId} review already applied (noop). Next action: ${result.nextAction}.`);
  } else {
    console.log(`Task ${args.taskId} reviewed as ${args.verdict}. Next action: ${result.nextAction}.`);
  }
  if (downstream.length > 0) {
    console.log(`Advisory: downstream task(s) ${downstream.join(', ')} build on ${args.taskId}. Their records are unchanged; re-check them after the fix.`);
  }
  printNextTaskBrief(nextTask);
}

export function executeReview(scope: string, args: ReviewArgs, options: ReviewExecutionOptions): ReviewTransactionResult {
  const { sprint: _sprint, ...result } = runReviewTransaction(scope, args, options);
  return result;
}

function runReviewTransaction(scope: string, args: ReviewArgs, options: ReviewExecutionOptions): ReviewTransaction {
  const prepared = buildReviewPlan(scope, args);
  options.onPrepared?.(prepared);
  if (args.verdict === 'pass') assertCheckerAllowsPass(scope, args.taskId, prepared, 'Resolve the checker findings, then re-run kyro review.');
  if (prepared.noop) return reviewResult('noop', scope, args, prepared, false);

  const guard = evaluateGuard('review_task', { surface: options.surface, scope, confirmed: options.confirmed });
  if (guard.kind === 'blocked') {
    emitBlockedReason(scope, guard.message, guard.code);
    throw new KyroCoreError(guard.code ?? 'POLICY_BLOCKED', guard.message, guard.remedy);
  }
  if (!options.apply) return reviewResult('preview', scope, args, prepared, guard.kind === 'confirmation_required');
  if (guard.kind === 'confirmation_required') {
    emitBlockedReason(scope, guard.message, guard.code);
    throw new KyroCoreError(guard.code ?? 'CONFIRMATION_REQUIRED', guard.message, guard.remedy);
  }

  emitToolCommandRun(scope, options.surface, 'review', { task: args.taskId, verdict: args.verdict, requestDigest: prepared.requestDigest });
  applyPlan(prepared.plan);
  assertReviewWrite(scope);
  if (args.verdict === 'pass') emitGateApproved(scope, 'checker', args.taskId);
  else emitBlockedReason(scope, `checker failed task ${args.taskId}`, 'CHECKER_FAILED');
  return reviewResult('applied', scope, args, prepared, false);
}

/** Throws the checker veto, if any, before anything is written. */
function assertCheckerAllowsPass(scope: string, taskId: string, prepared: ReviewPreparation, remedy: string): void {
  if (prepared.findings.length === 0) return;
  for (const finding of prepared.findings) console.error(`[${finding.severity}] ${finding.id}: ${finding.detail}`);
  const code = checkerErrorCode(prepared.findings);
  emitBlockedReason(scope, `checker refused pass for task ${taskId}`, code);
  throw new KyroCoreError(code, `Checker refused pass for task ${taskId}.`, remedy);
}

/** Why the one-call maker + checker path is unavailable under the current policy, or null. */
function soloReviewRefusal(scope: string, taskId: string): KyroCoreError | null {
  if (makerCheckerPolicy().requireSeparateChecker) {
    return new KyroCoreError(
      'SELF_REVIEW_BLOCKED',
      `Cannot self-review task ${taskId} with --review: policy.json requires a separate checker.`,
      `Run kyro record-evidence without --review, then have a separate checker run kyro review ${taskId} --by <checker-id>.`,
    );
  }
  const guard = evaluateGuard('review_task', { surface: 'cli', scope, confirmed: false });
  if (guard.kind === 'allow') return null;
  const remedy = guard.kind === 'blocked'
    ? guard.remedy
    : `Run kyro record-evidence without --review, then run kyro review ${taskId} --kyro-scope ${scope} --yes.`;
  return new KyroCoreError(
    guard.code ?? (guard.kind === 'blocked' ? 'POLICY_BLOCKED' : 'CONFIRMATION_REQUIRED'),
    guard.message,
    remedy,
  );
}

export function soloReviewAllowed(scope: string): boolean {
  return soloReviewRefusal(scope, '<task>') === null;
}

/**
 * The checker half of `record-evidence --review`: reviews the in-memory sprint that already carries
 * the new evidence, so one write holds both. Every refusal throws before anything is written.
 */
export function prepareSoloReview(scope: string, evidenceSprint: SprintFile, taskId: string): ReviewPreparation {
  const refusal = soloReviewRefusal(scope, taskId);
  if (refusal) {
    emitBlockedReason(scope, refusal.message, refusal.code);
    throw refusal;
  }
  const prepared = buildReviewPlanForSprint(scope, evidenceSprint, {
    taskId, scope, verdict: 'pass', checkedCriteria: [], waivedCriteria: [], findings: [], by: 'checker',
    yes: false, dryRun: false, help: false, requestDigest: null,
  });
  assertCheckerAllowsPass(scope, taskId, prepared, 'Resolve the checker findings, then re-run kyro record-evidence with --review.');
  return prepared;
}

/** The task an agent should execute next, or null when the handoff does not route to one. */
export function buildNextTaskBrief(sprint: SprintFile): NextTaskBrief | null {
  const { nextAction, nextTaskId } = sprint.handoff;
  if (nextAction !== 'execute_task' || !nextTaskId) return null;
  const task = locateTask(sprint, nextTaskId)?.task;
  if (!task) return null;
  const scenarioById = new Map((sprint.spec?.scenarios ?? []).map((scenario) => [scenario.id, scenario]));
  const files = task.files_to_touch ?? [];
  const validation = resolveValidation(files);
  const processV2 = isProcessV2(sprint.activeSprint);
  const failed = processV2 ? failedFindings(task) : [];
  // validation is first, here and in print order, so a truncated read never drops the test policy.
  return {
    validation: { policy: validation.policy, task: validation.task, uncoveredFiles: validation.uncoveredFiles },
    ...(failed.length > 0 ? { reviewFindings: failed } : {}),
    ...(processV2 ? { record: recordCommand(task.id, sprint.scope) } : {}),
    taskId: task.id,
    title: task.title,
    description: task.description,
    files,
    context: task.context || null,
    acceptanceCriteria: task.acceptance_criteria ?? [],
    scenarios: (task.scenario_refs ?? []).flatMap((id) => {
      const found = scenarioById.get(id);
      return found ? [{ id: found.id, requirement: found.requirement, given: found.given, when: found.when, then: found.then }] : [];
    }),
  };
}

/** Why a failed review reopened the task: criterion, result and the reviewer's reference. */
export function failedFindings(task: Pick<Task, 'verdict'>): string[] {
  return task.verdict?.result === 'fail' ? task.verdict.findings.map((finding) => `${finding.severity}: ${finding.detail}`) : [];
}

function recordCommand(taskId: string, scope: string): string {
  return loadValidationMap().map?.validationVersion === 2
    ? `kyro verify ${taskId} --kyro-scope ${scope}`
    : `kyro record-evidence ${taskId} --kyro-scope ${scope} --summary "..." --validation "<check>"`;
}

export function printNextTaskBrief(raw: NextTaskBrief | null): void {
  if (!raw) return;
  const brief = foldDeep(raw);
  console.log(`Next task (${brief.taskId}: ${brief.title}):`);
  console.log(`  Validation policy: ${brief.validation.policy}`);
  if (brief.validation.task.length) console.log(`  Task validation: ${brief.validation.task.join(' && ')}`);
  console.log(`  ${brief.description}`);
  console.log(`  Files: ${brief.files.join(', ') || '—'}`);
  if (brief.context) console.log(`  Context: ${brief.context}`);
  console.log(`  Acceptance: ${brief.acceptanceCriteria.join('; ')}`);
  if (brief.reviewFindings) console.log(`  Failed review: ${brief.reviewFindings.join(' | ')}`);
  if (brief.record) console.log(`  Record with: ${brief.record}`);
  if (brief.scenarios.length) console.log(`  Scenarios: ${brief.scenarios.map((s) => `${s.id}: Given ${s.given}; When ${s.when}; Then ${s.then}`).join(' | ')}`);
}

export function buildReviewPlan(scope: string, args: ReviewArgs): ReviewPreparation {
  const sprint = loadScopeSprint(scope, {
    strict: true,
    action: 'review',
  });
  return buildReviewPlanForSprint(scope, sprint, args);
}

export function buildReviewPlanForSprint(scope: string, sprint: SprintFile, args: ReviewArgs): ReviewPreparation {
  if (!sprint || !sprint.activeSprint) throw new KyroCoreError('NO_ACTIVE_SPRINT', `Scope "${scope}" has no active sprint to review.`);
  const located = locateTask(sprint, args.taskId);
  if (!located) throw new KyroCoreError('TASK_NOT_FOUND', `Task not found: ${args.taskId}`, 'Run kyro context-pack --json to inspect the active sprint tasks.');
  if (located.task.disposition) {
    throw new KyroCoreError(
      'DISPOSED_TASK_NOT_REVIEWABLE',
      `Task ${located.task.id} has a ${located.task.disposition.kind} disposition and cannot take a checker review.`,
      'A disposition is terminal for execution: record-evidence removed it from the executable routes and no implicit review path can reopen it. For replacement work in the active sprint, use kyro add-emergent; a true re-open requires a future explicit operation.',
    );
  }
  if (located.task.status === 'blocked') {
    throw new KyroCoreError('BLOCKED_TASK_NOT_REVIEWABLE', `Task ${located.task.id} is temporarily blocked and cannot take a checker review.`, 'Keep independent ready work moving. When this task is unblocked, record fresh completion evidence and then run kyro review.');
  }
  const clarificationMarkers = countClarificationMarkers(sprint);
  if (clarificationMarkers > 0) {
    throw new KyroCoreError(
      'CLARIFICATION_REQUIRED',
      `Cannot review: sprint.json has ${clarificationMarkers} unresolved [NEEDS CLARIFICATION] marker(s).`,
      'Resolve them in the clarify mode before reviewing — do not guess.',
    );
  }

  const acceptanceCriteria = located.task.acceptance_criteria ?? [];
  const acceptanceNormalized = new Set(acceptanceCriteria.map(normalizeCriterion));
  const assertKnownCriterion = (supplied: string): void => {
    if (acceptanceNormalized.has(normalizeCriterion(supplied))) return;
    throw new KyroCoreError('INVALID_INPUT',
      `--checked-criterion/--waive-criterion "${supplied}" matches no acceptance criterion for task ${located.task.id}.`,
      `Expected one of:\n${acceptanceCriteria.map((c) => `  - "${c}"`).join('\n')}`);
  };
  if (args.checkedCriteria.length > 0) args.checkedCriteria.forEach(assertKnownCriterion);
  if (args.waivedCriteria.length > 0) args.waivedCriteria.forEach((w) => assertKnownCriterion(w.criterion));

  const waivedSet = new Set(args.waivedCriteria.map((w) => normalizeCriterion(w.criterion)));
  const autoChecked = [...acceptanceCriteria].filter((c) => !waivedSet.has(normalizeCriterion(c)));
  const checkedCriteria = args.checkedCriteria.length > 0 ? args.checkedCriteria : args.verdict === 'pass' ? autoChecked : [];
  const reviewedMaterialDigest = materialDigest(scope, sprint.activeSprint, located.task);
  const requestDigest = buildReviewRequestDigest(scope, sprint, located.task, args, checkedCriteria, reviewedMaterialDigest);
  const currentVerdict = located.task.verdict;
  if (args.requestDigest && currentVerdict?.requestDigest === args.requestDigest
    && currentVerdict.reviewedMaterialDigest === reviewedMaterialDigest
    && args.requestDigest === requestDigest) {
    return {
      sprint,
      plan: [],
      findings: [],
      requestDigest: args.requestDigest,
      reviewedMaterialDigest: currentVerdict.reviewedMaterialDigest ?? reviewedMaterialDigest,
      noop: true,
    };
  }
  if (args.requestDigest && args.requestDigest !== requestDigest) {
    throw new KyroCoreError(
      'REVIEW_REQUEST_DIVERGED',
      `Review request ${args.requestDigest} no longer matches task ${located.task.id} (current ${requestDigest}).`,
      `Re-run kyro review ${located.task.id} --kyro-scope ${scope} --dry-run --json and apply the new digest.`,
    );
  }
  if (currentVerdict?.requestDigest === requestDigest) {
    return { sprint, plan: [], findings: [], requestDigest, reviewedMaterialDigest, noop: true };
  }
  if (args.verdict === 'pass') assertDependenciesVerified(scope, sprint, located.task);

  const reviewedAt = nextReviewedAt(currentVerdict?.reviewedAt);
  const verdict: TaskVerdict = {
    result: args.verdict,
    checked_criteria: checkedCriteria,
    ...(args.waivedCriteria.length > 0 ? { waived_criteria: args.waivedCriteria } : {}),
    findings: args.findings,
    by: args.by,
    reviewedAt,
    requestDigest,
    reviewedMaterialDigest,
    ...(args.verdict === 'fail' && isProcessV2(sprint.activeSprint) ? { failedTreeDigest: captureContentTreeDigest() } : {}),
  };
  const nextSprint = withReviewedTask(sprint, located, verdict, reviewedAt);
  const principles = readProjectState()?.principles ?? [];
  // The review GATE only blocks on the task under review. collectCheckerFindings is global (every
  // done task without a verdict, etc.); if we blocked a pass on all of them, accumulated review debt
  // could never be paid one task at a time — reviewing T1 would be blocked by unreviewed T2, T3, …
  // analyze keeps the global view (and close-sprint blocks on it); review is per-task recovery.
  const findings = scopeFindingsToTask(collectCheckerFindings(nextSprint, principles), args.taskId)
    .filter((finding) => finding.severity === 'CRITICAL' || finding.severity === 'HIGH');
  const plan = [{ action: 'write' as const, path: sprintJsonPath(scope), content: `${JSON.stringify(nextSprint, null, 2)}\n` }];
  return { sprint: nextSprint, plan, findings, requestDigest, reviewedMaterialDigest, noop: false };
}

/** A pass is only meaningful on verified prerequisites. A fail is always allowed. */
function assertDependenciesVerified(scope: string, sprint: SprintFile, task: Task): void {
  const unverified = unverifiedDependencyIds(sprint, task);
  if (unverified.length === 0) return;
  const states = executionByTaskId(sprint);
  // A disposed or unknown prerequisite can never be verified; the edge itself has to change.
  const dead = unverified.filter((id) => (states.get(id)?.state ?? 'disposed') === 'disposed');
  throw new KyroCoreError(
    'DEPENDENCY_NOT_VERIFIED',
    `Cannot pass task ${task.id}: depends_on task(s) not verified: ${unverified.map((id) => `${id} (${states.get(id)?.state ?? 'missing'})`).join(', ')}.`,
    dead.length > 0
      ? `Remove the dependency edge to ${dead.join(', ')} with kyro plan --update-active --kyro-scope ${scope} --from <file> --dry-run, or fail ${task.id} with kyro review and dispose it with kyro record-evidence --disposition.`
      : `Verify the prerequisite task(s) first, following the routed review_task order: ${unverified.join(', ')}. Then re-run kyro review ${task.id}.`,
  );
}

function nextReviewedAt(previous: string | undefined): string {
  const previousMillis = previous ? Date.parse(previous) : Number.NaN;
  const millis = Number.isFinite(previousMillis) ? Math.max(Date.now(), previousMillis + 1) : Date.now();
  return new Date(millis).toISOString();
}

function reviewResult(
  phase: ReviewTransactionResult['phase'],
  scope: string,
  args: ReviewArgs,
  prepared: ReviewPreparation,
  requiresConfirmation: boolean,
): ReviewTransaction {
  return {
    sprint: prepared.sprint,
    phase,
    scope,
    taskId: args.taskId,
    verdict: args.verdict,
    requestDigest: prepared.requestDigest,
    reviewedMaterialDigest: prepared.reviewedMaterialDigest,
    resumed: phase === 'noop',
    affectedFiles: phase === 'applied' ? [sprintJsonPath(scope)] : [],
    requiresConfirmation,
    nextAction: prepared.sprint.handoff.nextAction,
    nextTaskId: prepared.sprint.handoff.nextTaskId ?? null,
    ...(args.verdict === 'fail' ? { advisoryDownstreamTaskIds: executedDownstreamTaskIds(prepared.sprint, args.taskId) } : {}),
  };
}

function assertReviewWrite(scope: string): void {
  verifyWrittenSprint(scope, 'review');
}

function buildReviewRequestDigest(
  scope: string,
  sprint: SprintFile,
  task: Task,
  args: ReviewArgs,
  checkedCriteria: string[],
  reviewedMaterialDigest: string,
): string {
  const active = sprint.activeSprint!;
  return sha256({
    schemaVersion: 1,
    scope,
    sprint: { n: active.n, slug: active.slug },
    task: task.id,
    evidence: task.evidence,
    criteria: {
      acceptance: task.acceptance_criteria,
      checked: [...checkedCriteria].sort((left, right) => normalizeCriterion(left).localeCompare(normalizeCriterion(right))),
      waived: [...args.waivedCriteria].sort((left, right) => normalizeCriterion(left.criterion).localeCompare(normalizeCriterion(right.criterion))),
    },
    findings: [...args.findings].sort((left, right) => `${left.severity}:${left.detail}`.localeCompare(`${right.severity}:${right.detail}`)),
    actor: args.by,
    verdict: args.verdict,
    reviewedMaterialDigest,
  });
}

function withReviewedTask(sprint: SprintFile, located: LocatedTask, verdict: TaskVerdict, reviewedAt: string): SprintFile {
  const active = sprint.activeSprint!;
  const nextActive = JSON.parse(JSON.stringify(active)) as typeof active;
  const task = located.kind === 'phase'
    ? nextActive.phases[located.phaseIndex!].tasks[located.taskIndex]
    : nextActive.emergentTasks[located.taskIndex];
  task.verdict = verdict;
  if (verdict.result === 'fail') task.status = 'pending';

  const candidate = { ...sprint, activeSprint: nextActive };
  const execution = executionByTaskId(candidate);
  // Keep phase.status coherent at the gate that moves task state. Emergent tasks have no phase.
  for (const phase of nextActive.phases) phase.status = derivePhaseStatus(phase, execution);
  nextActive.status = deriveActiveSprintStatus(nextActive);

  return {
    ...candidate,
    handoff: {
      ...sprint.handoff,
      ...deriveLiveWorkHandoff(candidate, sprint.scope, true),
      note: verdict.result === 'pass' ? `Task ${task.id} passed checker review.` : `Task ${task.id} failed checker review and returned to execution.`,
      lastUpdated: reviewedAt,
    },
  };
}

function locateTask(sprint: SprintFile, taskId: string): LocatedTask | null {
  const active = sprint.activeSprint;
  if (!active) return null;
  for (const [phaseIndex, phase] of active.phases.entries()) {
    for (const [taskIndex, task] of phase.tasks.entries()) {
      if (task.id === taskId) return { task, kind: 'phase', phaseIndex, taskIndex };
    }
  }
  for (const [taskIndex, task] of active.emergentTasks.entries()) {
    if (task.id === taskId) return { task, kind: 'emergent', taskIndex };
  }
  return null;
}

const reviewValue = takeNonEmptyUnlessDashed((flagName) => new KyroCoreError('INVALID_INPUT', `${flagName} requires a value`));
const reviewOption = (name: string, apply: (args: ReviewArgs, value: string) => void): FlagSpec<ReviewArgs> => option([name], reviewValue, apply, true);

const REVIEW_FLAGS: readonly FlagSpec<ReviewArgs>[] = [
  helpFlag(),
  flag(['--yes', '-y', '--confirm'], (a: ReviewArgs) => { a.yes = true; }),
  dryRunFlag(),
  reviewOption('--digest', (a, v) => { a.requestDigest = parseRequestDigest(v); }),
  reviewOption('--kyro-scope', (a, v) => { a.scope = v; }),
  reviewOption('--verdict', (a, v) => { a.verdict = parseVerdict(v); }),
  reviewOption('--checked-criterion', (a, v) => { a.checkedCriteria.push(v); }),
  reviewOption('--waive-criterion', (a, v) => { a.waivedCriteria.push(parseWaiver(v)); }),
  reviewOption('--finding', (a, v) => { a.findings.push(parseFinding(v)); }),
  reviewOption('--by', (a, v) => { a.by = v; }),
];

function parseReviewArgs(rawArgs: string[]): ReviewArgs {
  const args: ReviewArgs = {
    taskId: '',
    scope: null,
    verdict: 'pass',
    checkedCriteria: [],
    waivedCriteria: [],
    findings: [],
    by: process.env.KYRO_ACTOR ?? 'checker',
    yes: false,
    dryRun: false,
    help: false,
    requestDigest: null,
  };
  return parseFlags(REVIEW_FLAGS, rawArgs, args, (arg, state) => {
    if (!arg.startsWith('--') && !state.taskId) state.taskId = arg;
    else throw new KyroCoreError('INVALID_INPUT', `Unknown review option: ${arg}`);
  });
}

function parseRequestDigest(value: string): string {
  if (/^[a-f0-9]{64}$/.test(value)) return value;
  throw new KyroCoreError('INVALID_INPUT', '--digest must be a lowercase sha256 digest');
}

export function parseWaiver(value: string): WaivedCriterion {
  const sep = value.indexOf('::');
  if (sep === -1) throw new KyroCoreError('INVALID_INPUT', '--waive-criterion must use "criterion::reason"');
  const criterion = value.slice(0, sep).trim();
  const reason = value.slice(sep + 2).trim();
  if (criterion === '' || reason === '') throw new KyroCoreError('INVALID_INPUT', '--waive-criterion must use "criterion::reason" with both non-empty');
  return { criterion, reason };
}

export function parseVerdict(value: string): TaskVerdictResult {
  if (value === 'pass' || value === 'fail') return value;
  throw new KyroCoreError('INVALID_INPUT', '--verdict must be pass or fail');
}

export function parseFinding(value: string): TaskVerdictFinding {
  const [severity, ...detailParts] = value.split(':');
  const detail = detailParts.join(':').trim();
  if (!isFindingSeverity(severity) || detail === '') throw new KyroCoreError('INVALID_INPUT', '--finding must use severity:detail, e.g. warning:Needs docs');
  return { severity, detail };
}

function isFindingSeverity(value: string): value is TaskVerdictFindingSeverity {
  return value === 'critical' || value === 'warning' || value === 'suggestion';
}

/**
 * Keep only checker findings that reference the task under review. Every collectCheckerFindings entry
 * is per-task and its `detail` starts with `task <id> ` (the trailing space prevents T1.1 matching
 * T1.10). This is what makes accumulated review debt recoverable one task at a time.
 */
export function scopeFindingsToTask(findings: AnalysisFinding[], taskId: string): AnalysisFinding[] {
  return findings.filter((finding) => finding.detail.includes(`task ${taskId} `));
}

export function checkerErrorCode(findings: AnalysisFinding[]): 'CHECKER_FAILED' | 'SELF_REVIEW_BLOCKED' {
  return findings.some((finding) => finding.detail.includes('self-reviewed')) ? 'SELF_REVIEW_BLOCKED' : 'CHECKER_FAILED';
}

function printReviewHelp(): void {
  console.log(`Usage: kyro review <task> [--kyro-scope <scope>] [--verdict pass|fail] [--checked-criterion <text>] [--waive-criterion "<criterion>::<reason>"] [--finding severity:detail] [--by <actor>] [--dry-run] [--yes|--confirm]

Checks deterministic maker/checker coherence, then writes the task verdict through the Kyro tool.
A pass requires every depends_on task to be verified (DEPENDENCY_NOT_VERIFIED); review in the routed
order. A fail is always allowed and lists executed downstream tasks as advisoryDownstreamTaskIds
without changing them.`);
}
