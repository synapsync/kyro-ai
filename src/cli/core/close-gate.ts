import { inspectCloseValidationStamp, readExecutedVerification } from './close-validation';
import { KyroCoreError } from './errors';
import { assertSeparateReviewer, finalReviewCriteria } from './final-review';
import { guardedOperationLevel, makerCheckerPolicy } from './policy';
import { loadValidationMap } from './validation';
import type { ActiveSprint, CloseReportedVerification, SprintCloseInputs } from '../types';

/**
 * What a process-2 sprint needs to close (not asked of `abandoned`): a fresh final verification and a
 * fresh final review or a recorded waiver. Staleness and failing verdicts are refused by the gates
 * 7.x already has; this adds what must not be missing.
 */

/** Refuses a missing or insufficient final verification. Returns what to freeze when it is only reported. */
export function assertFinalVerification(scope: string, active: ActiveSprint): CloseReportedVerification | null {
  const refuse = (what: string, remedy: string): never => {
    throw new KyroCoreError('FINAL_VERIFICATION_REQUIRED', `Cannot close ${scope}: ${what}.`, remedy);
  };
  const loaded = loadValidationMap();
  if (loaded.issues.length > 0) refuse(`validation.json cannot be read, so the required final verification is unknown (${loaded.issues.join('; ')})`, 'Fix .agents/kyro/validation.json.');
  const map = loaded.map;
  const executable = map?.validationVersion === 2 && (map.close.length > 0 || map.integration.length > 0);
  const remedy = executable
    ? `Run kyro verify --final --kyro-scope ${scope}.`
    : `Run the close checks, then kyro close-validation --kyro-scope ${scope} --record --command "<cmd>" (shown as reported).`;

  const stamp = inspectCloseValidationStamp(scope, active);
  if (stamp.status === 'unavailable') refuse(`the final verification cannot be tied to a code tree (${stamp.reason})`, `A process-2 close needs a git repository with a commit. ${remedy}`);
  if (stamp.status !== 'valid') refuse('no final verification is recorded for this sprint', remedy);
  if (executable && stamp.proof !== 'executed') refuse('the close validation is only reported, and this project declares final checks Kyro can execute', remedy);
  if (executable && stamp.notRunHere) refuse('the final verification was not run on this machine', remedy);
  if (stamp.proof === 'executed' && readExecutedVerification(scope, active)) return null;
  return { recordedAt: stamp.recordedAt!, commands: stamp.commands };
}

/** Refuses when neither a review answering every criterion nor a waiver is recorded. */
export function assertFinalReview(scope: string, active: ActiveSprint): void {
  const refuse = (what: string): never => {
    throw new KyroCoreError('FINAL_REVIEW_REQUIRED', `Cannot close ${scope}: ${what}.`,
      `Review every criterion in kyro context-pack --kyro-scope ${scope} --json (finalReview) and record it with kyro record-qa. Only a human can waive it: kyro record-qa --kyro-scope ${scope} --waive --reason "..." --by <human> --yes.`);
  };
  const record = active.qa;
  const criteria = finalReviewCriteria(active);
  if (!record) refuse(`the final review is missing; unanswered criteria: ${criteria.map((item) => item.id).join(', ')}`);
  if (record!.verdict === 'waived') {
    if (guardedOperationLevel('waive_final_review') === 'blocked') throw new KyroCoreError('POLICY_BLOCKED', `Cannot close ${scope}: policy.json blocks waiving the final review.`, 'Record a review with kyro record-qa.');
    return;
  }
  const answered = new Set((record!.criteria ?? []).filter((item) => item.result !== 'not_met').map((item) => item.id));
  const missing = criteria.filter((item) => !answered.has(item.id));
  if (missing.length > 0) refuse(`the recorded review does not answer: ${missing.map((item) => `${item.id} (${item.criterion})`).join('; ')}`);
  if (!record!.reviewer) refuse('the recorded review does not say whether it was independent');
  if (makerCheckerPolicy().requireSeparateChecker) assertSeparateReviewer(active, record!.reviewer!, record!.by);
}

const oneLine = (value: string): string => value.replace(/[\r\n\u2028\u2029]+/g, ' ');

/** One line each for the verification and the review, from the checkpoint's frozen state alone. */
export function describeCloseProof(active: ActiveSprint, close: SprintCloseInputs): { verification: string; review: string } {
  const verification = close.verification
    ? `executed by kyro verify, per its recorded receipts (${close.verification.runs.map((run) => run.checkId).join(', ')})`
    : close.reportedVerification
      ? `reported, not executed by Kyro (${close.reportedVerification.commands.map(oneLine).join(' && ')})`
      : 'none recorded';
  const record = active.qa;
  const review = !record ? 'none recorded'
    : record.verdict === 'waived' ? `WAIVED, not reviewed — by ${oneLine(record.by)} on ${record.recordedAt}: ${oneLine(record.note ?? '')}`
      : `${record.verdict}${record.reviewer ? ` (${record.reviewer} review)` : ''} by ${oneLine(record.by)} on ${record.recordedAt}`;
  return { verification, review };
}

/** Narrative section of a process-2 close. Folds line breaks so recorded text cannot add headings. */
export function renderCloseProof(active: ActiveSprint, close: SprintCloseInputs): string[] {
  const proof = describeCloseProof(active, close);
  const lines = ['## Final verification and review', '', `- Final verification: ${proof.verification}`, `- Final review: ${proof.review}`];
  for (const item of active.qa?.criteria ?? []) lines.push(`  - [${item.result}] ${item.taskId}: ${oneLine(item.criterion)} — ${oneLine(item.reference)}`);
  lines.push('');
  return lines;
}
