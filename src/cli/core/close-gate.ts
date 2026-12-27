import { prepareCheck } from './check-runner';
import { isTrusted } from './check-trust';
import { inspectCloseValidationStamp, readExecutedVerification } from './close-validation';
import { KyroCoreError, oneLine } from './errors';
import { findReusableRun } from './evidence-proof';
import { isFromQuick, isQuick, reviewerStillNeeded, type ProofFacts } from './process';
import { captureContentTreeDigest } from './qa-state';
import { loadChecks } from './validation-checks';
import { collectSprintTasks } from './status';
import { assertSeparateReviewer, finalReviewCriteria } from './final-review';
import { guardedOperationLevel, makerCheckerPolicy } from './policy';
import { loadValidationMap } from './validation';
import type { ActiveSprint, CloseReportedVerification, LoadedChecks, SprintCloseInputs } from '../types';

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
  // Without git or a commit the close is allowed on a recorded verification, shown as unverifiable.
  const treeless = stamp.status === 'unavailable' && stamp.treeless === true;
  if (!treeless && stamp.status !== 'valid') refuse(stamp.reason ? `no usable final verification is recorded (${stamp.reason})` : 'no final verification is recorded for this sprint', remedy);
  if (executable && stamp.proof !== 'executed') refuse('the close validation is only reported, and this project declares final checks Kyro can execute', remedy);
  if (executable && stamp.notRunHere) refuse('the final verification was not run on this machine', remedy);
  if (!treeless && stamp.proof === 'executed' && readExecutedVerification(scope, active)) return null;
  return { recordedAt: stamp.recordedAt!, commands: stamp.commands, ...(treeless ? { tree: 'unverifiable' as const, ...(stamp.proof === 'executed' ? { executed: true as const } : {}) } : {}) };
}

/** Observes what the reviewer-skipping rule judges. Untrusted or unreadable definitions prove nothing. */
export function proofFacts(): ProofFacts {
  let loaded: LoadedChecks | null = null;
  try {
    const current = loadChecks();
    if (isTrusted(current)) loaded = current;
  } catch { /* No checks: nothing is proven. */ }
  const tree = captureContentTreeDigest();
  return {
    tree,
    separateCheckerRequired: makerCheckerPolicy().requireSeparateChecker,
    proves: (entry, runs) => {
      const check = loaded?.map.checks.find((candidate) => candidate.id === entry.check);
      if (!check) return false;
      try { return findReusableRun(runs, prepareCheck(check, entry.files ?? []), tree) !== null; }
      catch { return false; }
    },
  };
}

/** Refuses when neither a review answering every criterion nor a waiver is recorded. */
export function assertFinalReview(scope: string, active: ActiveSprint): void {
  // Every task disposed: there is nothing to judge, unless the sprint promised a quick change.
  const fromQuick = isFromQuick(active);
  if (!fromQuick && collectSprintTasks(active).every((task) => task.disposition)) return;
  const abandon = fromQuick ? ` To drop the work instead: kyro close-sprint --kyro-scope ${scope} --outcome abandoned --yes.` : '';
  const refuse = (what: string): never => {
    throw new KyroCoreError('FINAL_REVIEW_REQUIRED', `Cannot close ${scope}: ${what}.`,
      `Review every criterion in kyro context-pack --kyro-scope ${scope} --json (finalReview) and record it with kyro record-qa. Only a human can waive it: kyro record-qa --kyro-scope ${scope} --waive --reason "..." --by <human> --yes.${abandon}`);
  };
  const record = active.qa;
  const criteria = finalReviewCriteria(active);
  if (!record && isQuick(active)) {
    const why = reviewerStillNeeded(active, proofFacts());
    if (why.length === 0) return;
    refuse(why.join('; '));
  }
  if (!record) refuse(`the final review is missing; unanswered criteria: ${criteria.map((item) => item.id).join(', ')}`);
  if (record!.treeDigest === null && captureContentTreeDigest() !== null) refuse('the recorded review was made without a verifiable code tree; record it again');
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

/** One line each for the verification and the review, from the checkpoint's frozen state alone. */
export function describeCloseProof(active: ActiveSprint, close: SprintCloseInputs): { verification: string; review: string } {
  const verification = close.verification
    ? `executed by kyro verify, per its recorded receipts (${close.verification.runs.map((run) => run.checkId).join(', ')})`
    : close.reportedVerification
      ? `${close.reportedVerification.executed ? 'executed by kyro verify' : 'reported, not executed by Kyro'}${close.reportedVerification.tree ? '; code tree unverifiable' : ''} (${close.reportedVerification.commands.map(oneLine).join(' && ')})`
      : 'none recorded';
  const record = active.qa;
  const unverifiable = record?.treeDigest === null ? ' — code tree unverifiable' : '';
  const review = !record
    ? (!isFromQuick(active) && collectSprintTasks(active).every((task) => task.disposition) ? 'none needed: every task was disposed, so there was nothing to judge'
      // The gate let a quick close through without a record only on full executed coverage.
      : isQuick(active) && close.outcome !== 'abandoned' && close.outcome !== 'aborted' ? 'not reviewed: executed checks covered every criterion and nobody reviewed it' : 'none recorded')
    : record.verdict === 'waived' ? `WAIVED, not reviewed — by ${oneLine(record.by)} on ${record.recordedAt}: ${oneLine(record.note ?? '')}`
      : `${record.verdict}${record.reviewer ? ` (${record.reviewer} review)` : ''} by ${oneLine(record.by)} on ${record.recordedAt}`;
  return { verification, review: record ? `${review}${unverifiable}` : review };
}


/** Narrative section of a process-2 close. Folds line breaks so recorded text cannot add headings. */
export function renderCloseProof(active: ActiveSprint, close: SprintCloseInputs): string[] {
  const proof = describeCloseProof(active, close);
  const lines = ['## Final verification and review', '', `- Final verification: ${proof.verification}`, `- Final review: ${proof.review}`];
  for (const item of active.qa?.criteria ?? []) lines.push(`  - [${item.result}] ${item.taskId}: ${oneLine(item.criterion)} — ${oneLine(item.reference)}`);
  lines.push('');
  return lines;
}
