import { KyroCoreError } from './errors';
import { isProcessV2, needsOwnReview } from './process';
import { captureContentTreeDigest } from './qa-state';
import { executionByTaskId, unverifiedDependencyIds } from './status';
import type { SprintFile, Task } from '../types';

/**
 * Process 2: what must hold before a task's work is recorded as done, by `record-evidence` or `verify`.
 * `explained` is the maker's own --notes. A 7.x sprint passes through: execution runs ahead of review.
 */
export function assertRecordable(scope: string, sprint: SprintFile, task: Task, explained: boolean): void {
  const active = sprint.activeSprint;
  if (!active || !isProcessV2(active)) return;
  const unmet = unverifiedDependencyIds(sprint, task);
  if (unmet.length > 0) {
    const states = executionByTaskId(sprint);
    throw new KyroCoreError(
      'DEPENDENCY_NOT_VERIFIED',
      `Cannot record ${task.id} as done: it depends on ${unmet.map((id) => `${id} (${states.get(id)?.state ?? 'missing'})`).join(', ')}.`,
      `Settle those first (kyro context-pack --kyro-scope ${scope} --json), or record a disposition for ${task.id}.`,
    );
  }
  // An ordinary task that failed is not repaired by saying so again about the same code.
  const verdict = task.verdict;
  if (needsOwnReview(active, task) || verdict?.result !== 'fail' || explained) return;
  const tree = captureContentTreeDigest();
  if (tree !== null && verdict.failedTreeDigest && tree !== verdict.failedTreeDigest) return;
  throw new KyroCoreError(
    'INVALID_INPUT',
    `Cannot record ${task.id}: it failed review and the code tree ${tree === null ? 'is unverifiable' : 'has not changed since'}.`,
    'Fix the code, or pass --notes "<why it now passes>"; the final review judges that explanation.',
  );
}

/** Process 2: finished work that stopped counting (its foundation broke) may still take a disposition. */
export function isStrandedWork(sprint: SprintFile, task: Task): boolean {
  if (!isProcessV2(sprint.activeSprint) || task.status !== 'done') return false;
  const state = executionByTaskId(sprint).get(task.id)?.state;
  return state === 'waiting_on_dependency' || state === 'blocked';
}
