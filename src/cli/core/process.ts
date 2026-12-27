import { asTaskEvidence } from '../artifacts/schema';
import { KyroCoreError } from './errors';
import { evidenceRuns, passed } from './check-records';
import { isProcessV2, processKind } from '../types/sprint-model';
import type { ActiveSprint, Task } from '../types';

export { isProcessV2, newSprintProcess, processKind } from '../types/sprint-model';
type Sprint = Pick<ActiveSprint, 'process'> | null | undefined;

/**
 * The one place that says when a task is done with, per the sprint's process.
 *
 * - No `activeSprint.process` (7.x): a task is complete only with a passing verdict.
 * - Process 2: an ordinary task is also *satisfied* by its recorded evidence; the final review judges
 *   it. A `risk: "high"` task still needs its own `kyro review`. Satisfied is never "approved".
 * - Anything else: written by a newer runtime. Nothing is complete (the schema also refuses it).
 */
/** Whether this task cannot be complete without its own `kyro review`. */
export function needsOwnReview(active: Sprint, task: Pick<Task, 'risk'>): boolean {
  return !isProcessV2(active) || task.risk !== undefined;
}

/**
 * Recorded evidence a final review can judge: a complete structured record. Receipts, when present,
 * must all have passed and cover every check the task declares. Freshness is the final
 * verification's job, not the task's.
 */
function hasJudgeableEvidence(task: Pick<Task, 'evidence' | 'checks'>): boolean {
  const evidence = asTaskEvidence(task.evidence);
  if (!evidence) return false;
  if (evidence.runs === undefined) return true;
  const runs = evidenceRuns(task);
  if (!Array.isArray(evidence.runs) || runs.length === 0 || runs.length !== evidence.runs.length || !runs.every(passed)) return false;
  return (task.checks ?? []).every(({ check }) => runs.some((run) => run.checkId === check));
}

/** A fail verdict answered by newer evidence; the recorded final review still stands until replaced. */
function failureAnswered(task: Pick<Task, 'evidence' | 'verdict'>): boolean {
  const verdict = task.verdict;
  if (!verdict) return true;
  if (verdict.result !== 'fail') return false;
  return Date.parse(asTaskEvidence(task.evidence)?.recordedAt ?? '') > Date.parse(verdict.reviewedAt);
}

/** Process 2 only: an ordinary task that lets work continue but still has to be judged. */
export function isSatisfiedForFinalReview(active: Sprint, task: Task): boolean {
  return !needsOwnReview(active, task) && task.status === 'done' && task.disposition === undefined
    && failureAnswered(task) && hasJudgeableEvidence(task);
}

/** Complete for close purposes: a passing verdict, or satisfied under process 2. */
export function isTaskComplete(active: Sprint, task: Task): boolean {
  if (processKind(active) === 'unknown') return false;
  if (task.status === 'done' && task.disposition === undefined && task.verdict?.result === 'pass') return true;
  return isSatisfiedForFinalReview(active, task);
}

/** Plan input: `risk` is "high" or absent. */
export function parseTaskRisk(value: unknown, field: string): 'high' | undefined {
  if (value === undefined) return undefined;
  if (value === 'high') return 'high';
  throw new KyroCoreError('INVALID_INPUT', `Lean plan "${field}" must be "high" or absent.`, 'Set "risk": "high" only for a task that needs its own review; otherwise remove the field.');
}

/**
 * Process 2: tasks with a dependency that is not complete, however far back (an unreviewed or failed
 * high-risk ancestor, or one reopened). Their own work does not count until it is. 7.x runs ahead.
 */
export function brokenFoundationIds(active: ActiveSprint): Set<string> {
  const broken = new Set<string>();
  if (!isProcessV2(active)) return broken;
  const tasks = allTasks(active);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  for (let changed = true; changed;) {
    changed = false;
    for (const task of tasks) {
      if (broken.has(task.id)) continue;
      const unmet = (task.depends_on ?? []).some((id) => {
        const dependency = byId.get(id);
        return !dependency || broken.has(id) || !isTaskComplete(active, dependency);
      });
      if (unmet) { broken.add(task.id); changed = true; }
    }
  }
  return broken;
}

function allTasks(active: ActiveSprint): Task[] {
  return [...(active.phases ?? []).flatMap((phase) => phase.tasks ?? []), ...(active.emergentTasks ?? [])];
}
