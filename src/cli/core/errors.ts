export type KyroErrorCode =
  | 'SCOPE_NOT_FOUND'
  | 'INVALID_JSON'
  | 'INVALID_SPRINT_SHAPE'
  | 'INVALID_PROJECT_STATE'
  | 'SNAPSHOT_EXISTS'
  | 'CHECKPOINT_CORRUPT'
  | 'CHECKPOINT_UNSUPPORTED_VERSION'
  | 'CHECKPOINT_CONFLICT'
  | 'STATE_DIVERGED'
  | 'DIVERGED'
  | 'CONFIRMATION_REQUIRED'
  | 'HUMAN_APPROVAL_REQUIRED'
  | 'POLICY_BLOCKED'
  | 'CHECKER_FAILED'
  | 'SELF_REVIEW_BLOCKED'
  | 'CLARIFICATION_REQUIRED'
  | 'BLOCKING_FINDINGS'
  | 'INVALID_INPUT'
  | 'UNKNOWN_COMMAND'
  | 'UNKNOWN_SUBCOMMAND'
  | 'UNKNOWN_TOOL'
  | 'NO_ACTIVE_SPRINT'
  | 'TASK_NOT_FOUND'
  | 'DEBT_NOT_FOUND'
  | 'SCOPE_ALREADY_INITIALIZED'
  | 'SCOPE_RETIRED'
  | 'SCOPE_COMPLETED'
  | 'SPRINT_ALREADY_ACTIVE'
  | 'NOT_READY_TO_PLAN'
  | 'NOT_READY_TO_CLARIFY'
  | 'CLARIFICATION_NOT_FOUND'
  | 'WRITE_NOT_PERMITTED'
  /** Completion refused because the scope still has active work, open debt, review debt, or a live sprint. */
  | 'NOT_READY_TO_COMPLETE'
  /** Completion refused because the scope already carries completion or retirement metadata. */
  | 'COMPLETION_CONFLICT'
  /** Reopen refused because the scope is not completed — there is no completion to supersede. */
  | 'SCOPE_ALREADY_OPEN'
  /** Reopen refused because the live records disagree about which completion is being reopened. */
  | 'REOPEN_CONFLICT'
  /** The reviewed task/evidence or requested verdict changed after a digest-bound preview. */
  | 'REVIEW_REQUEST_DIVERGED'
  /** A task with a disposition is terminal for execution; no checker review path may reopen it. */
  | 'DISPOSED_TASK_NOT_REVIEWABLE'
  /** A pass verdict needs every depends_on task verified first. */
  | 'DEPENDENCY_NOT_VERIFIED'
  /** A temporary blocked task must resume through fresh evidence, not a checker verdict. */
  | 'BLOCKED_TASK_NOT_REVIEWABLE'
  /** New terminal blocked dispositions are forbidden; legacy records remain readable. */
  | 'BLOCKED_DISPOSITION_DEPRECATED'
  /** Close refused because an unfinished task has no typed disposition. */
  | 'UNDISPOSED_TASKS'
  /** Close refused because files changed after close validation was stamped. */
  | 'STALE_CLOSE_VALIDATION'
  /** A process-2 close has no sufficient final verification. */
  | 'FINAL_VERIFICATION_REQUIRED'
  /** A process-2 close has neither a review answering every criterion nor a waiver. */
  | 'FINAL_REVIEW_REQUIRED'
  /** A QA verdict can only be recorded once every task is verified or disposed (at least one verified). */
  | 'QA_PRECONDITION'
  /** The contract or code tree no longer matches the audit target the verdict was formed on. */
  | 'QA_TARGET_DIVERGED'
  /** Close refused because the contract or code changed after the passing QA verdict. */
  | 'STALE_QA_VERDICT'
  /** A failing QA verdict blocks close and cannot be cleared; only a new passing verdict replaces it. */
  | 'QA_REMEDIATION_REQUIRED'
  /** An operation that needs a git repository with at least one commit could not capture it. */
  | 'GIT_UNAVAILABLE'
  /** A defined, parseable operation this runtime can prepare or preview but deliberately not apply. */
  | 'UNSUPPORTED_OPERATION'
  /** Declared checks are not approved on this machine for their current content. Nothing ran. */
  | 'CHECKS_NOT_TRUSTED'
  /** A check exited non-zero, was signaled, or could not start. */
  | 'CHECK_FAILED'
  | 'CHECK_TIMEOUT'
  | 'INTERNAL';

export class KyroCoreError extends Error {
  constructor(
    public readonly code: KyroErrorCode,
    message: string,
    public readonly remedy?: string,
  ) {
    super(message);
    this.name = 'KyroCoreError';
  }
}

export function toErrorEnvelope(error: unknown): { code: KyroErrorCode; message: string; remedy?: string } {
  if (error instanceof KyroCoreError) {
    return { code: error.code, message: error.message, ...(error.remedy ? { remedy: error.remedy } : {}) };
  }
  return { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) };
}

/**
 * Recognize durable-write failures caused by the environment (read-only filesystem, permission
 * denied, disk full) and translate them into an actionable KyroCoreError. Returns null for any
 * other error so callers can fall back to their existing generic handling.
 */
export function describeWriteFailure(error: unknown): KyroCoreError | null {
  const errno = error as NodeJS.ErrnoException | undefined;
  const code = errno?.code;
  if (code !== 'EROFS' && code !== 'EACCES' && code !== 'ENOSPC') return null;
  const path = errno?.path ? ` (${errno.path})` : '';
  const message = `Kyro could not write${path}: ${code}.`;
  const remedy =
    code === 'ENOSPC'
      ? 'The filesystem is out of space. Free space and re-run the command.'
      : "Kyro needs write access under .agents/kyro but the path is read-only for this process (EROFS/EACCES). On sandboxed agents (Codex/OpenCode) re-run the command with write access to the project's .agents/kyro directory.";
  return new KyroCoreError('WRITE_NOT_PERMITTED', message, remedy);
}

/** Line breaks in stored free text are folded before a human reads it, so it cannot pose as Kyro's own output. */
export function oneLine(value: string): string {
  return value.replace(/[\r\n\u2028\u2029]+/g, ' ');
}

/** `value` with every string folded; for text renderers, never for stored or JSON output. */
export function foldDeep<T>(value: T): T {
  if (typeof value === 'string') return oneLine(value) as T;
  if (Array.isArray(value)) return value.map(foldDeep) as T;
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, foldDeep(item)])) as T;
}
