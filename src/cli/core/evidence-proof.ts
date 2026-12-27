import type { CheckRun, EvidenceProof, Task } from '../types';
import { isCheckRun, passed } from './check-records';
import { canonicalJson } from './digest';
import { isLocalReceipt } from './receipt-ledger';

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

/** The proof as this machine may present it: receipts it has no record of are called out. */
export function localEvidenceProof(task: Pick<Task, 'id' | 'evidence'>): EvidenceProof | null {
  const proof = evidenceProof(task);
  if (proof?.proof !== 'executed' || evidenceRuns(task).every((run) => isLocalReceipt(run))) return proof;
  return { ...proof, notRunHere: true };
}

export function describeProof(proof: EvidenceProof): string {
  const notes = [proof.notRunHere ? 'not run on this machine' : null, proof.tree === 'unverifiable' ? 'tree unverifiable' : null, proof.treeChanged ? 'treeChanged' : null].filter(Boolean);
  return `${proof.taskId} ${proof.proof}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}

/**
 * A passing receipt for the same definition, arguments and verifiable tree, from a run that did not
 * edit that tree. A null tree never matches, and `local` rejects receipts this machine did not produce.
 */
export function findReusableRun(receipts: CheckRun[], wanted: { definitionDigest: string; argv: string[]; reusable: boolean }, tree: string | null, local: (run: CheckRun) => boolean = isLocalReceipt): CheckRun | null {
  if (!wanted.reusable || tree === null) return null;
  const argv = canonicalJson(wanted.argv);
  return receipts.find((run) => passed(run) && !run.treeChanged && run.definitionDigest === wanted.definitionDigest
    && run.treeBefore === tree && run.treeAfter === tree && canonicalJson(run.argv) === argv && local(run)) ?? null;
}
