import { loadScopeSprint } from '../artifacts/load-sprint';
import { REVIEWER_INDEPENDENCE } from '../types';
import type { ActiveSprint } from '../types';
import { foldDeep } from './errors';
import { RESULTS_SHAPE, finalReviewTasks, isReadyForFinalReview } from './final-review';
import { isProcessV2 } from './process';
import { auditTargetDigest, captureContentTreeDigest, sprintDigest } from './qa-state';

/** Everything the one final review needs: the same object in context-pack and after the final verification. */
export function finalReviewSheet(active: ActiveSprint, target: string) {
  return {
    target,
    // Where the sprint started, so the reviewer can diff what it changed.
    startCommit: active.git?.startCommit ?? null,
    reviewer: [...REVIEWER_INDEPENDENCE],
    results: RESULTS_SHAPE,
    tasks: finalReviewTasks(active),
  };
}

/** Text the caller prints after `verify --final` / `close-validation --record`, so no further read is needed to review. */
export function reviewSheetTextIfReady(scope: string): string | null {
  const sprint = loadScopeSprint(scope);
  const active = sprint.activeSprint;
  if (!active || !isProcessV2(active) || !isReadyForFinalReview(sprint)) return null;
  const tree = captureContentTreeDigest();
  const sheet = foldDeep(finalReviewSheet(active, auditTargetDigest(sprintDigest(scope, sprint), tree)));
  const lines = [
    `\nFinal review target: ${sheet.target}${tree === null ? ' (code tree unverifiable)' : ''}`,
    sheet.startCommit ? `Sprint start commit: ${sheet.startCommit} (git diff ${sheet.startCommit.slice(0, 12)}, plus untracked files)` : 'Sprint start commit: not recorded',
  ];
  for (const task of sheet.tasks as Array<{ taskId: string; title: string; files: string[]; proof: string | null; evidence: { summary: string } | null; criteria: Array<{ id: string; criterion: string }>; disposed?: string }>) {
    lines.push(`Review ${task.taskId}: ${task.title}${task.disposed ? ` (${task.disposed}, not delivered)` : ''} | files: ${task.files.join(', ') || '—'} | ${task.proof ?? 'no'} proof: ${task.evidence?.summary ?? '—'}`);
    for (const item of task.criteria) lines.push(`  [${item.id}] ${item.criterion}`);
  }
  lines.push(`Results file: ${sheet.results}`);
  return lines.join('\n');
}
