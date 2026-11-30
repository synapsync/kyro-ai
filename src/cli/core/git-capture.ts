import { execFileSync } from 'node:child_process';
import { STATE_WRITER_LOCK } from '../pipeline/state-writer-lock';
import type { SprintGitEnd, SprintGitStart } from '../types';

/**
 * Read-only git capture for sprint traceability. Every function returns null instead of
 * throwing: outside a repository, without git, before the first commit, or on any git error.
 * Planning and closing must never fail because of git (R4).
 */

export interface GitHead {
  /** Current branch, or null when HEAD is detached. */
  branch: string | null;
  commit: string;
}

const KYRO_DIR = '.agents/kyro/';
const GIT_TIMEOUT_MS = 10_000;

/** Bounded, shell-free git call; null on any failure. `input` is written to stdin when given. */
export function runGit(cwd: string, args: string[], input?: string): string | null {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      ...(input === undefined ? {} : { input }),
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

/** HEAD commit and branch, or null when there is no repository, no commit, or git fails. */
export function readGitHead(cwd = process.cwd()): GitHead | null {
  const commit = runGit(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])?.trim();
  if (!commit || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) return null;
  // symbolic-ref exits 1 for a detached HEAD.
  const branch = runGit(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])?.trim() || null;
  return { branch, commit };
}

/**
 * Kyro-managed paths, relative to the repository root: the workspace's `.agents/kyro` and the
 * state-writer lock (its contents and `.reclaim-*` leftovers) at the workspace root.
 */
export function isKyroManagedPath(path: string, workspacePrefix: string): boolean {
  const kyroDir = `${workspacePrefix}${KYRO_DIR}`;
  return path === kyroDir.slice(0, -1) || path.startsWith(kyroDir) || path.startsWith(`${workspacePrefix}${STATE_WRITER_LOCK}`);
}

/**
 * Repository-relative paths of tracked or untracked non-ignored files outside Kyro-managed paths
 * that have uncommitted changes. Null when git cannot answer.
 */
export function listChangesOutsideKyro(cwd = process.cwd()): string[] | null {
  const prefix = runGit(cwd, ['rev-parse', '--show-prefix']);
  if (prefix === null) return null;
  // --no-optional-locks: status must not refresh .git/index, so capture stays read-only.
  const status = runGit(cwd, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (status === null) return null;
  // Entries are "XY <path>" separated by NUL; paths are relative to the repository root.
  return status
    .split('\0')
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3))
    .filter((path) => !isKyroManagedPath(path, prefix.trim()));
}

/** True when anything outside Kyro-managed paths is uncommitted. Null when git cannot answer. */
export function hasUncommittedChangesOutsideKyro(cwd = process.cwd()): boolean | null {
  const changes = listChangesOutsideKyro(cwd);
  return changes === null ? null : changes.length > 0;
}

/** Why capture returned null, in the same words for plan and close output. */
export function describeMissingGitCapture(cwd = process.cwd()): string {
  if (runGit(cwd, ['rev-parse', '--is-inside-work-tree'])?.trim() !== 'true') return 'not a git repository, or git is unavailable';
  if (!readGitHead(cwd)) return 'no commits yet';
  return 'git status failed or timed out';
}

/** Git position for `activeSprint.git`, or null when it cannot be captured. */
export function captureSprintGitStart(cwd = process.cwd()): SprintGitStart | null {
  const head = readGitHead(cwd);
  return head ? { branch: head.branch, startCommit: head.commit } : null;
}

/** Git position for the frozen `close.git` input, or null when it cannot be captured. */
export function captureSprintGitEnd(cwd = process.cwd()): SprintGitEnd | null {
  const head = readGitHead(cwd);
  if (!head) return null;
  const dirty = hasUncommittedChangesOutsideKyro(cwd);
  if (dirty === null) return null;
  return { branch: head.branch, endCommit: head.commit, dirty };
}
