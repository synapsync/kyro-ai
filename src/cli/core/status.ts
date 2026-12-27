import type { ActiveSprint, Handoff, HandoffBlocker, Phase, QaStatus, SprintFile, Task, TaskBlockReason, TaskExecutionInfo, TaskExecutionState } from '../types';
import type { KyroScopeStatus } from '../artifacts/schema';
import { hasStaleReview } from './review-material';
import { brokenFoundationIds, isFromQuick, isProcessV2, isSatisfiedForFinalReview, isTaskComplete } from './process';

/**
 * Pure lifecycle-status derivation. These functions compute the *truth* of a phase/sprint/scope from
 * the authoritative leaf — `task.status` — so display and analyze never depend on an authored status
 * field that the instruction layer forgot to update. No I/O, no mutation.
 */

export type DerivedPhaseStatus = 'pending' | 'active' | 'blocked' | 'done';
export type DerivedSprintStatus = 'planned' | 'executing' | 'complete';
export type { TaskBlockReason, TaskExecutionInfo, TaskExecutionState } from '../types';

/** Done with, as far as routing goes: reviewed, or (process 2) waiting for the final review. */
export function isSettledState(state: TaskExecutionState | undefined): boolean {
  return state === 'verified' || state === 'satisfied';
}

/** Nothing left to execute or review on the task. */
function isClosedState(state: TaskExecutionState | undefined): boolean {
  return state === 'disposed' || isSettledState(state);
}

interface DependencyGate { blockedBy: Set<string>; terminal: boolean; waiting: boolean }

/** All active task records in deterministic phase/emergent order. */
export function collectSprintTasks(active: ActiveSprint): Task[] {
  const out: Task[] = [];
  for (const phase of active.phases ?? []) for (const task of phase.tasks ?? []) out.push(task);
  for (const task of active.emergentTasks ?? []) out.push(task);
  return out;
}

/** Verified completion: done + fresh pass, and never a disposition. */
export function isTaskVerifiedComplete(task: Task): boolean {
  return task.status === 'done' && task.verdict?.result === 'pass' && task.disposition === undefined;
}

function isFreshlyVerified(sprint: SprintFile, task: Task): boolean {
  return isTaskVerifiedComplete(task) && !hasStaleReview(sprint, task);
}

function hasRecordedEvidence(task: Task): boolean {
  const evidence: unknown = task.evidence;
  return typeof evidence === 'string' ? evidence.trim() !== '' : Boolean(evidence);
}

/**
 * Computes dependency readiness without changing task records. Blockage propagates only as a derived
 * read-model; siblings remain ready and a newly resolved prerequisite immediately unblocks descendants.
 *
 * Execution runs ahead of review: a dependency is satisfied when verified, or when it is executed and
 * awaiting review with its own dependencies satisfied the same way. A blocked or disposed ancestor
 * still blocks every descendant. Review order is stricter (see reviewableTaskIds).
 */
export function taskExecutionInfo(sprint: SprintFile): TaskExecutionInfo[] {
  const active = sprint.activeSprint;
  if (!active) return [];
  const tasks = collectSprintTasks(active);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const memo = new Map<string, TaskExecutionInfo>();
  const visiting = new Set<string>();
  const gates = new Map<string, DependencyGate>();
  const gating = new Set<string>();

  const dependencyGate = (task: Task): DependencyGate => {
    const cached = gates.get(task.id);
    if (cached) return cached;
    const gate: DependencyGate = { blockedBy: new Set<string>(), terminal: false, waiting: false };
    // Schema/analysis own cycle reporting. Treat a malformed cycle as waiting so routing never runs it.
    if (gating.has(task.id)) return { ...gate, waiting: true };
    gating.add(task.id);
    for (const dependencyId of task.depends_on ?? []) {
      const dependency = byId.get(dependencyId);
      if (!dependency) { gate.waiting = true; continue; }
      const dependencyInfo = classify(dependency);
      if (dependencyInfo.state === 'disposed') {
        gate.blockedBy.add(dependencyId);
        gate.terminal = true;
      } else if (dependencyInfo.state === 'blocked') {
        for (const id of dependencyInfo.blockedByTaskIds) gate.blockedBy.add(id);
      } else if (dependencyInfo.state === 'awaiting_review' && !isProcessV2(active) && hasRecordedEvidence(dependency)) {
        const inherited = dependencyGate(dependency);
        for (const id of inherited.blockedBy) gate.blockedBy.add(id);
        if (inherited.terminal) gate.terminal = true;
        if (inherited.waiting) gate.waiting = true;
      } else if (!isSettledState(dependencyInfo.state)) {
        gate.waiting = true;
      }
    }
    gating.delete(task.id);
    gates.set(task.id, gate);
    return gate;
  };

  const classify = (task: Task): TaskExecutionInfo => {
    const cached = memo.get(task.id);
    if (cached) return cached;
    if (visiting.has(task.id)) return { taskId: task.id, state: 'waiting_on_dependency', blockedByTaskIds: [], blockReason: null };
    visiting.add(task.id);
    let info: TaskExecutionInfo;
    if (task.disposition) {
      info = { taskId: task.id, state: 'disposed', blockedByTaskIds: [], blockReason: null };
    } else if (task.status === 'blocked') {
      info = { taskId: task.id, state: 'blocked', blockedByTaskIds: [task.id], blockReason: 'self_blocked' };
    } else if (task.status === 'done') {
      const state = isFreshlyVerified(sprint, task) ? 'verified'
        : isSatisfiedForFinalReview(active, task) ? 'satisfied' : 'awaiting_review';
      info = { taskId: task.id, state, blockedByTaskIds: [], blockReason: null };
      // Process 2: finished work on an unsettled dependency does not count until the dependency does.
      if (isProcessV2(active) && isSettledState(state)) {
        const gate = dependencyGate(task);
        if (gate.blockedBy.size > 0) info = { taskId: task.id, state: 'blocked', blockedByTaskIds: [...gate.blockedBy].sort(), blockReason: gate.terminal ? 'terminal_dependency' : 'blocked_dependency' };
        else if (gate.waiting) info = { taskId: task.id, state: 'waiting_on_dependency', blockedByTaskIds: [], blockReason: null };
      }
    } else {
      const gate = dependencyGate(task);
      if (gate.blockedBy.size > 0) {
        info = { taskId: task.id, state: 'blocked', blockedByTaskIds: [...gate.blockedBy].sort(), blockReason: gate.terminal ? 'terminal_dependency' : 'blocked_dependency' };
      } else if (gate.waiting) {
        info = { taskId: task.id, state: 'waiting_on_dependency', blockedByTaskIds: [], blockReason: null };
      } else {
        info = { taskId: task.id, state: 'ready', blockedByTaskIds: [], blockReason: null };
      }
    }
    visiting.delete(task.id);
    memo.set(task.id, info);
    return info;
  };

  return tasks.map(classify);
}

/** taskExecutionInfo keyed by task id. */
export function executionByTaskId(sprint: SprintFile): Map<string, TaskExecutionInfo> {
  return new Map(taskExecutionInfo(sprint).map((info) => [info.taskId, info]));
}

/** First dependency-satisfied task in stable phase/emergent order. */
export function nextExecutableTaskId(sprint: SprintFile, skipId?: string): string | null {
  const states = executionByTaskId(sprint);
  const next = sprint.activeSprint && collectSprintTasks(sprint.activeSprint).find((task) => (
    task.id !== skipId && states.get(task.id)?.state === 'ready'
  ));
  return next?.id ?? null;
}

/** Awaiting-review tasks whose dependencies are all verified, in stable phase/emergent order. */
export function reviewableTaskIds(sprint: SprintFile): string[] {
  if (!sprint.activeSprint) return [];
  const states = executionByTaskId(sprint);
  return collectSprintTasks(sprint.activeSprint)
    .filter((task) => states.get(task.id)?.state === 'awaiting_review'
      && (task.depends_on ?? []).every((id) => isSettledState(states.get(id)?.state)))
    .map((task) => task.id);
}

/** Direct dependencies that are not verified yet; a task cannot pass review while any remain. */
export function unverifiedDependencyIds(sprint: SprintFile, task: Task): string[] {
  const states = executionByTaskId(sprint);
  return [...new Set(task.depends_on ?? [])].filter((id) => !isSettledState(states.get(id)?.state));
}

/** Transitive consumers of a task that already carry executed work (verified or awaiting review). */
export function executedDownstreamTaskIds(sprint: SprintFile, taskId: string): string[] {
  if (!sprint.activeSprint) return [];
  const tasks = collectSprintTasks(sprint.activeSprint);
  const reached = new Set([taskId]);
  const queue = [taskId];
  for (let i = 0; i < queue.length; i += 1) {
    for (const task of tasks) {
      if (reached.has(task.id) || !(task.depends_on ?? []).includes(queue[i])) continue;
      reached.add(task.id);
      queue.push(task.id);
    }
  }
  const states = executionByTaskId(sprint);
  return tasks.filter((task) => task.id !== taskId && reached.has(task.id)
    && (states.get(task.id)?.state === 'awaiting_review' || (task.status === 'done' && !task.disposition)))
    .map((task) => task.id);
}

/** Every task verified or disposed, with at least one verified: the QA-or-close decision point. */
export function isSprintClosable(sprint: SprintFile): boolean {
  const execution = taskExecutionInfo(sprint);
  return execution.some((info) => isSettledState(info.state))
    && execution.every((info) => isClosedState(info.state));
}

/** A recorded verdict (or live status) that permits close. */
export function isPassingQaStatus(status: QaStatus): boolean {
  return status === 'approved' || status === 'approved_with_notes' || status === 'waived';
}

/** Stored routes that are claims about task state, so read models recompute them. */
const LIVE_ROUTES: ReadonlySet<Handoff['nextAction']> = new Set<Handoff['nextAction']>(['execute_task', 'review_task', 'qa_or_close', 'close_sprint']);

/**
 * One routing truth for writers and read models: execute every ready task, then review in dependency
 * order, then QA-or-close. Writers pass `recomputeExecutionRoute` because they changed task state.
 * Callers that evaluated live QA pass `qaStatus`: only a fresh passing verdict routes to close.
 */
export function deriveLiveWorkHandoff(
  sprint: SprintFile,
  scope: string,
  recomputeExecutionRoute = false,
  qaStatus?: QaStatus,
): Pick<Handoff, 'nextAction' | 'nextTaskId' | 'blockers'> {
  const { nextAction } = sprint.handoff;
  const stored = { nextAction, nextTaskId: sprint.handoff.nextTaskId ?? null, blockers: sprint.handoff.blockers ?? [] };
  // An open clarification is never routed around. Other lifecycle routes are authored state.
  if (!sprint.activeSprint || nextAction === 'clarify' || (!recomputeExecutionRoute && !LIVE_ROUTES.has(nextAction))) return stored;

  const ready = nextExecutableTaskId(sprint);
  if (ready) return { nextAction: 'execute_task', nextTaskId: ready, blockers: [] };
  const review = reviewableTaskIds(sprint)[0] ?? null;
  if (review) return { nextAction: 'review_task', nextTaskId: review, blockers: [] };

  // A sprint with only verified or disposed tasks is no longer live work. Its completion lifecycle
  // must route through QA or close rather than advertising dead execution.
  // Process 2 with every task disposed: nothing left to do but close. 7.x keeps its stop below.
  const execution = taskExecutionInfo(sprint);
  const dropped = isProcessV2(sprint.activeSprint) && execution.length > 0 && execution.every((info) => info.state === 'disposed');
  if (dropped || isSprintClosable(sprint)) {
    // Without a QA evaluation, close_sprint is the already-chosen half of qa_or_close and is kept.
    // A dropped sprint has nothing to review, unless it was promised as quick work.
    const close = (dropped && !isFromQuick(sprint.activeSprint))
      || (qaStatus === undefined ? nextAction === 'close_sprint' : isPassingQaStatus(qaStatus));
    return { nextAction: close ? 'close_sprint' : 'qa_or_close', nextTaskId: null, blockers: [] };
  }

  const stuck = taskExecutionInfo(sprint).filter((info) => !isClosedState(info.state));
  const detail = stuck.length > 0
    ? `Stuck: ${stuck.map((info) => `${info.taskId} (${info.state})`).join(', ')}.`
    : 'No task was verified.';
  const blocker: HandoffBlocker = {
    code: 'no_ready_work', object: 'active_sprint',
    reason: `No dependency-ready or reviewable task remains in the active sprint. ${detail}`,
    remedyCommand: `node dist/cli.js plan --update-active --kyro-scope ${scope} --from <approved-input.json> --dry-run --json`,
  };
  return { nextAction: 'await_scope_completion', nextTaskId: null, blockers: [blocker] };
}

/**
 * Stored phase status. Done only when every task is verified or disposed; blocked only when a task is
 * blocked and nothing in the phase can run or be reviewed; active once work started; else pending.
 */
export function derivePhaseStatus(phase: Phase, execution: ReadonlyMap<string, TaskExecutionInfo>): DerivedPhaseStatus {
  const tasks = phase.tasks ?? [];
  if (tasks.length === 0) return 'pending';
  const states = tasks.map((task) => execution.get(task.id)?.state);
  if (states.every(isClosedState)) return 'done';
  if (states.includes('blocked') && !states.some((state) => state === 'ready' || state === 'awaiting_review')) return 'blocked';
  return tasks.some((task) => task.status !== 'pending' || task.disposition) ? 'active' : 'pending';
}

/** From all tasks in the sprint (phases + emergent): none → planned; all done → complete; else executing. */
export function deriveActiveSprintStatus(active: ActiveSprint): DerivedSprintStatus {
  const tasks = collectSprintTasks(active);
  if (tasks.length === 0) return 'planned';
  if (tasks.every((t) => t.status === 'done')) return 'complete';
  if (tasks.some((t) => t.status === 'done' || t.status === 'in_progress' || t.status === 'blocked')) return 'executing';
  return 'planned';
}

/**
 * A scope is active whenever work can be executed or reviewed. It is blocked only when unfinished,
 * undisposed work remains but every route is blocked/waiting. Explicit handoff blockers remain a
 * human-authored scope-wide stop signal.
 */
export function deriveScopeStatus(sprint: SprintFile, hasActiveSprint: boolean): KyroScopeStatus {
  if (sprint.retirement) return 'retired';
  if (hasActiveSprint && sprint.activeSprint) {
    if ((sprint.handoff.blockers ?? []).length > 0) return 'blocked';
    const execution = taskExecutionInfo(sprint);
    if (execution.some((info) => info.state === 'ready' || info.state === 'awaiting_review')) return 'active';
    if (execution.some((info) => info.state === 'blocked' || info.state === 'waiting_on_dependency')) return 'blocked';
    return 'active';
  }
  if (sprint.completion || sprint.handoff?.nextAction === 'done') return 'completed';
  return 'planning';
}

/** Map stored status vocabulary onto the derived vocabulary for legacy coherence checks. */
export function normalizeStoredPhaseStatus(stored: string): DerivedPhaseStatus | string {
  switch (stored) {
    case 'executing':
    case 'in_progress': return 'active';
    case 'complete':
    case 'completed': return 'done';
    default: return stored;
  }
}

/** Unfinished tasks that still lack a typed disposition — close must refuse these. */
export function undisposedCloseTasks(active: ActiveSprint): Task[] {
  const broken = brokenFoundationIds(active);
  return collectSprintTasks(active).filter((task) => (broken.has(task.id) || !isTaskComplete(active, task)) && !task.disposition);
}

export function disposedCloseTasks(active: ActiveSprint): Task[] {
  return collectSprintTasks(active).filter((task) => Boolean(task.disposition));
}

/** Sprint-level close class. Callers still refuse undisposed tasks before persisting. */
export function deriveSprintCloseOutcomeClass(active: ActiveSprint): 'completed' | 'partial' {
  const tasks = collectSprintTasks(active);
  const broken = brokenFoundationIds(active);
  if (tasks.length === 0 || tasks.every((task) => !broken.has(task.id) && isTaskComplete(active, task))) return 'completed';
  return 'partial';
}
