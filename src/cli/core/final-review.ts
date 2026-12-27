import { readFileSync, statSync } from 'node:fs';
import { sha256 } from './digest';
import { KyroCoreError } from './errors';
import { evidenceProof } from './evidence-proof';
import { isFromQuick } from './process';
import { collectSprintTasks, isSettledState, isSprintClosable, taskExecutionInfo } from './status';
import { CRITERION_RESULTS, REVIEWER_INDEPENDENCE } from '../types';
import type { ActiveSprint, CriterionResult, FinalReviewResult, QaVerdict, ReviewerIndependence, SprintFile, Task } from '../types';

/**
 * The one final review of a process-2 sprint: one result for every acceptance criterion of every
 * task that was not disposed. Pure except for reading the results file.
 */

export interface FinalReviewCriterion {
  /** `<task>/<position>-<hash of the text>`: equal texts in two tasks, or an edited text, never collide. */
  id: string;
  taskId: string;
  criterion: string;
}

export function criterionId(taskId: string, index: number, text: string): string {
  return `${taskId}/${index + 1}-${sha256({ criterion: text }).slice(0, 8)}`;
}

/** Disposed tasks are not judged, except in a sprint that began as quick: there they are still owed. */
function reviewedTasks(active: ActiveSprint): Task[] {
  return collectSprintTasks(active).filter((task) => !task.disposition || isFromQuick(active));
}

/** Whether the one final review may be asked for now. */
export function isReadyForFinalReview(sprint: SprintFile): boolean {
  if (isSprintClosable(sprint)) return true;
  if (!isFromQuick(sprint.activeSprint)) return false;
  const execution = taskExecutionInfo(sprint);
  return execution.length > 0 && execution.every((info) => info.state === 'disposed' || isSettledState(info.state));
}

export function finalReviewCriteria(active: ActiveSprint): FinalReviewCriterion[] {
  return reviewedTasks(active).flatMap((task) => (task.acceptance_criteria ?? []).map((criterion, index) => ({
    id: criterionId(task.id, index, criterion), taskId: task.id, criterion,
  })));
}

/** What the reviewer needs from context-pack: every task to judge, with its criteria and evidence. */
export function finalReviewTasks(active: ActiveSprint): Array<Record<string, unknown>> {
  return reviewedTasks(active).map((task) => {
    const proof = evidenceProof(task);
    const evidence = task.evidence;
    return {
      taskId: task.id,
      title: task.title,
      files: [...new Set([...(task.files_to_touch ?? []), ...(evidence?.files_changed ?? [])])],
      proof: proof?.proof ?? null,
      evidence: evidence ? { summary: evidence.summary, validation: evidence.validation } : null,
      ...(task.verdict ? { ownReview: task.verdict.result } : {}),
      ...(task.disposition ? { disposed: task.disposition.kind } : {}),
      criteria: (task.acceptance_criteria ?? []).map((criterion, index) => ({ id: criterionId(task.id, index, criterion), criterion })),
    };
  });
}

export const RESULTS_SHAPE = '{ "results": [{ "id": "<criterion id>", "result": "met|not_met|not_verifiable", "reference": "<file:line, check or reason>" }] }';
const MAX_RESULTS_BYTES = 1024 * 1024;

const invalid = (message: string, remedy = `The results file is ${RESULTS_SHAPE}, with one entry per id in context-pack finalReview.`): KyroCoreError =>
  new KyroCoreError('INVALID_INPUT', message, remedy);

/** Reads the reviewer's file and requires exactly one well-formed result for every current criterion. */
export function readReviewResults(path: string, active: ActiveSprint): FinalReviewResult[] {
  let parsed: unknown;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_RESULTS_BYTES) throw new Error('not a regular file under 1 MiB');
    parsed = JSON.parse(readFileSync(path, 'utf-8'));
  } catch (error) {
    throw invalid(`Cannot read --results ${path}: ${error instanceof Error ? error.message : String(error)}.`);
  }
  const entries = (parsed as { results?: unknown } | null)?.results;
  if (!Array.isArray(entries)) throw invalid('--results must contain a "results" array.');

  const criteria = finalReviewCriteria(active);
  const expected = new Map(criteria.map((item) => [item.id, item]));
  const found = new Map<string, FinalReviewResult>();
  const problems: string[] = [];
  entries.forEach((entry, index) => {
    const row = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id : '';
    const criterion = expected.get(id);
    const result = CRITERION_RESULTS.find((value) => value === row.result);
    const reference = typeof row.reference === 'string' ? row.reference.trim() : '';
    if (!criterion) problems.push(`unknown criterion ${id ? JSON.stringify(id) : `(results[${index}] has no id)`}`);
    else if (found.has(id)) problems.push(`duplicate criterion ${id}`);
    else if (!result) problems.push(`${id}: result must be ${CRITERION_RESULTS.join(', ')}`);
    else if (!reference) problems.push(`${id}: reference is required`);
    else found.set(id, { ...criterion, result, reference });
  });
  for (const item of criteria) {
    if (!found.has(item.id) && !problems.some((problem) => problem.includes(item.id))) problems.push(`missing criterion ${item.id} (${JSON.stringify(item.criterion)})`);
  }
  if (problems.length > 0) throw invalid(`The review does not answer the current criteria: ${problems.join('; ')}.`);
  return criteria.map((item) => found.get(item.id)!);
}

const listed = (results: FinalReviewResult[], result: CriterionResult): FinalReviewResult[] => results.filter((item) => item.result === result);

/** `approved` needs everything met; a gap caps at `approved_with_notes`; `not_met` is never an approval. */
export function assertVerdictMatches(verdict: QaVerdict, results: FinalReviewResult[]): void {
  const notMet = listed(results, 'not_met').map((item) => item.id);
  const gaps = listed(results, 'not_verifiable').map((item) => item.id);
  if (notMet.length > 0 && (verdict === 'approved' || verdict === 'approved_with_notes')) {
    throw invalid(`--verdict ${verdict} is impossible: not_met on ${notMet.join(', ')}.`, 'Record changes_required or rejected.');
  }
  if (gaps.length > 0 && verdict === 'approved') {
    throw invalid(`--verdict approved is impossible: not_verifiable on ${gaps.join(', ')}.`, 'Record at most approved_with_notes, or verify the criterion.');
  }
}

/** The criteria the reviewer could not verify, for the lines that report a recorded review. */
export function reviewGaps(results: FinalReviewResult[]): FinalReviewResult[] {
  return listed(results, 'not_verifiable');
}

export function parseReviewer(value: string | null): ReviewerIndependence {
  const reviewer = REVIEWER_INDEPENDENCE.find((candidate) => candidate === value);
  if (!reviewer) throw invalid(`--reviewer must be ${REVIEWER_INDEPENDENCE.join(' or ')}.`, 'Say independent only for a reviewer that did not implement the sprint; otherwise same_session.');
  return reviewer;
}

/** `policy.json` requireSeparateChecker applies to the review that now replaces the per-task ones. */
export function assertSeparateReviewer(active: ActiveSprint, reviewer: ReviewerIndependence, by: string): void {
  const makers = reviewedTasks(active).filter((task) => task.evidence?.by === by).map((task) => task.id);
  if (reviewer === 'independent' && makers.length === 0) return;
  throw new KyroCoreError(
    'SELF_REVIEW_BLOCKED',
    `policy.json requires a separate checker: ${reviewer !== 'independent' ? `the review is ${reviewer}` : `${by} recorded the evidence of ${makers.join(', ')}`}.`,
    'Have a reviewer that did not implement the sprint record it with --reviewer independent and its own --by.',
  );
}
