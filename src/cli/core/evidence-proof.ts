import type { CheckRun, EvidenceProof, Task } from '../types';
import { isCheckRun, passed } from './check-records';
import { canonicalJson } from './digest';

/**
 * L1: evidence is `executed` only when it carries receipts of checks Kyro ran and all of them passed.
 * Everything else — 7.x evidence included — is `reported`, never verified.
 */

export function evidenceRuns(task: Pick<Task, 'evidence'>): CheckRun[] {
  const runs = (task.evidence as { runs?: unknown } | null | undefined)?.runs;
  return Array.isArray(runs) ? runs.filter(isCheckRun) : [];
}

export function evidenceProof(task: Pick<Task, 'id' | 'evidence'>): EvidenceProof | null {
  if (!task.evidence) return null;
  const raw = (task.evidence as { runs?: unknown }).runs;
  const runs = evidenceRuns(task);
  if (!Array.isArray(raw) || runs.length === 0 || runs.length !== raw.length || !runs.every(passed)) return { taskId: task.id, proof: 'reported' };
  return {
    taskId: task.id,
    proof: 'executed',
    tree: runs.some((run) => run.treeBefore === null || run.treeAfter === null) ? 'unverifiable' : 'recorded',
    ...(runs.some((run) => run.treeChanged) ? { treeChanged: true as const } : {}),
  };
}

export function describeProof(proof: EvidenceProof): string {
  const notes = [proof.tree === 'unverifiable' ? 'tree unverifiable' : null, proof.treeChanged ? 'treeChanged' : null].filter(Boolean);
  return `${proof.taskId} ${proof.proof}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}

/**
 * A passing receipt for the same definition, arguments and verifiable tree, from a run that did not
 * edit that tree. A null tree never matches.
 */
export function findReusableRun(receipts: CheckRun[], wanted: { definitionDigest: string; argv: string[]; reusable: boolean }, tree: string | null): CheckRun | null {
  if (!wanted.reusable || tree === null) return null;
  const argv = canonicalJson(wanted.argv);
  return receipts.find((run) => passed(run) && !run.treeChanged && run.definitionDigest === wanted.definitionDigest
    && run.treeBefore === tree && run.treeAfter === tree && canonicalJson(run.argv) === argv) ?? null;
}
