import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync, unlinkSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { join } from 'node:path';
import { closeValidationPath } from '../artifacts/paths';
import { atomicReplace } from '../checkpoints/sprint-close';
import { resolveManagedPath } from '../fs';
import { assertSafeManagedPath, assertSafePathSegment } from '../pipeline/state-writer-lock';
import { INTEGRATION_VALIDATION_STATUSES } from '../types';
import type { ActiveSprint, CheckRun, CloseValidationStampView, CloseVerification, IntegrationValidationStatus } from '../types';
import { isCheckRun, passed } from './check-records';
import { sha256 } from './digest';
import { captureContentTreeDigest } from './qa-state';
import { isLocalReceipt } from './receipt-ledger';
import { loadChecks } from './validation-checks';
import { describeMissingGitCapture, isKyroManagedPath, listChangesOutsideKyro, readGitHead, runGit } from './git-capture';

/**
 * Close-validation stamp: records which git tree (HEAD plus uncommitted contents outside
 * `.agents/kyro/`) close validation ran against, so QA and close can reuse that result while the
 * tree is unchanged and detect when it is not. It lives beside sprint.json, never inside it.
 */

/** State of one path that differs from HEAD. `other` is a directory, e.g. a submodule or nested repository. */
export type CloseValidationFileState =
  | { state: 'file'; sha256: string }
  | { state: 'symlink'; target: string }
  | { state: 'deleted' }
  | { state: 'other'; digest: string | null };

export interface WorktreeFingerprint {
  headCommit: string;
  worktreeDigest: string;
  /** Keyed by repository-relative path, only for paths git reports as changed. Empty on a clean tree. */
  files: Record<string, CloseValidationFileState>;
}

export interface CloseValidationStampRecord extends WorktreeFingerprint {
  schemaVersion: 1;
  scope: string;
  sprintN: number;
  sprintSlug: string;
  recordedAt: string;
  commands: string[];
  integrationStatus: IntegrationValidationStatus;
  note: string | null;
  /** Written only by `kyro verify --final`: the content tree the receipts ran on. */
  treeDigest?: string;
  runs?: CheckRun[];
  /** Process 2, reported stamps: the content tree at record time, so a commit alone does not stale it. */
  contentTreeDigest?: string;
  /** Process 2 without git or a commit: nothing ties this record to a code tree; the commit fields are null. */
  treeless?: true;
  /** The whole check map the final verification ran; a changed map stales the stamp. */
  definitionsDigest?: string;
}

/** The executed part of a stamp; null for a reported one (`close-validation --record`). */
function executedProof(record: CloseValidationStampRecord): { treeDigest: string; definitionsDigest: string; runs: CheckRun[] } | null {
  const { treeDigest, runs, definitionsDigest } = record;
  if (record.treeless) return null;
  if (typeof treeDigest !== 'string' || !DIGEST.test(treeDigest) || !Array.isArray(runs) || runs.length === 0) return null;
  if (typeof definitionsDigest !== 'string' || !DIGEST.test(definitionsDigest)) return null;
  return runs.every((run) => isCheckRun(run) && passed(run) && !run.treeChanged && run.treeBefore === treeDigest && run.treeAfter === treeDigest) ? { treeDigest, definitionsDigest, runs } : null;
}

/** Receipts stored in the active sprint's stamp, as reuse candidates; the caller checks their tree. */
export function readStampRuns(scope: string, activeSprint: Pick<ActiveSprint, 'n' | 'slug'>): CheckRun[] {
  const path = closeValidationPath(scope);
  if (!entryExists(resolveManagedPath(path))) return [];
  const record = readStamp(scope, path);
  return record && record.sprintN === activeSprint.n && record.sprintSlug === activeSprint.slug ? executedProof(record)?.runs ?? [] : [];
}

/** What a close freezes into its checkpoint: the executed final verification, when still valid. */
export function readExecutedVerification(scope: string, activeSprint: Pick<ActiveSprint, 'n' | 'slug'>): CloseVerification | null {
  const view = inspectCloseValidationStamp(scope, activeSprint);
  if (view.status !== 'valid' || view.proof !== 'executed') return null;
  const record = readStamp(scope, closeValidationPath(scope));
  const proof = record ? executedProof(record) : null;
  return record && proof ? { schemaVersion: 1, recordedAt: record.recordedAt, ...proof } : null;
}

const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const DIGEST = /^[a-f0-9]{64}$/;
const INVALID_STAMP = 'invalid close-validation.json';

/** Current tree state, or null (never throws) without git, a first commit, or readable files. */
export function captureWorktreeFingerprint(cwd = process.cwd()): WorktreeFingerprint | null {
  const head = readGitHead(cwd);
  if (!head) return null;
  const repoRoot = runGit(cwd, ['rev-parse', '--show-toplevel'])?.replace(/\r?\n$/, '');
  const changes = listChangesOutsideKyro(cwd);
  if (!repoRoot || !changes) return null;
  try {
    const files = Object.fromEntries(changes.sort().map((path) => [path, fileState(join(repoRoot, path))]));
    return { headCommit: head.commit, worktreeDigest: sha256({ v: 1, headCommit: head.commit, files }), files };
  } catch {
    return null;
  }
}

function fileState(path: string): CloseValidationFileState {
  let stat: Stats;
  try {
    stat = lstatSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { state: 'deleted' };
    throw error;
  }
  if (stat.isSymbolicLink()) return { state: 'symlink', target: readlinkSync(path) };
  if (stat.isFile()) return { state: 'file', sha256: createHash('sha256').update(readFileSync(path)).digest('hex') };
  // A submodule or nested repository folds in its own fingerprint, so later edits inside it are seen.
  // The .git guard keeps git from resolving back to this repository and recursing forever.
  const nested = stat.isDirectory() && existsSync(join(path, '.git')) ? captureWorktreeFingerprint(path) : null;
  return { state: 'other', digest: nested?.worktreeDigest ?? null };
}

export function writeCloseValidationStamp(record: CloseValidationStampRecord): void {
  assertSafePathSegment(record.scope, 'Scope');
  const path = closeValidationPath(record.scope);
  assertSafeManagedPath(path);
  atomicReplace(path, `${JSON.stringify(record, null, 2)}\n`);
}

/** Removes the stamp when present. Returns whether there was one; refuses symlinked paths. */
export function clearCloseValidationStamp(scope: string, dryRun = false): boolean {
  assertSafePathSegment(scope, 'Scope');
  const path = closeValidationPath(scope);
  if (!entryExists(resolveManagedPath(path))) return false;
  const target = assertSafeManagedPath(path);
  if (!dryRun) unlinkSync(target);
  return true;
}

/** Post-close cleanup. The sprint is already closed, and a leftover stamp never matches a later sprint. */
export function discardCloseValidationStamp(scope: string): void {
  try {
    clearCloseValidationStamp(scope);
  } catch {
    // Best effort only.
  }
}

/** Read-only: compares the recorded stamp for the active sprint with the live tree. */
export function inspectCloseValidationStamp(
  scope: string,
  activeSprint: Pick<ActiveSprint, 'n' | 'slug'> | null,
  cwd = process.cwd(),
): CloseValidationStampView {
  if (!activeSprint) return emptyView('missing', null, 'no active sprint');
  const path = closeValidationPath(scope);
  if (!entryExists(resolveManagedPath(path))) return emptyView('missing', activeSprint.n, null);
  const record = readStamp(scope, path);
  if (!record) return emptyView('stale', activeSprint.n, INVALID_STAMP);
  if (record.sprintN !== activeSprint.n || record.sprintSlug !== activeSprint.slug) {
    return emptyView('missing', activeSprint.n, `stamp belongs to sprint ${record.sprintN} (${record.sprintSlug})`);
  }

  const treelessRuns = record.treeless && Array.isArray(record.runs) && record.runs.length > 0 && record.runs.every((run) => isCheckRun(run) && passed(run)) ? record.runs : [];
  const view: CloseValidationStampView = {
    ...emptyView('stale', record.sprintN, null),
    recordedAt: record.recordedAt,
    headCommit: record.headCommit,
    worktreeDigest: record.worktreeDigest,
    commands: record.commands,
    integrationStatus: record.integrationStatus,
    note: record.note,
    proof: executedProof(record) || treelessRuns.length > 0 ? 'executed' : 'reported',
    ...((executedProof(record)?.runs ?? treelessRuns).some((run) => !isLocalReceipt(run, cwd)) ? { notRunHere: true as const } : {}),
  };
  if (record.treeless) {
    if (record.definitionsDigest && currentDefinitions(cwd) !== record.definitionsDigest) return { ...view, reason: 'validation.json changed since the final verification' };
    // Once a tree exists the record is out of date; until then it is never `valid`, only unverifiable.
    if (captureWorktreeFingerprint(cwd)) return { ...view, reason: 'recorded without a verifiable code tree; record it again' };
    return { ...view, headCommit: null, worktreeDigest: null, status: 'unavailable', treeless: true, reason: `code tree unverifiable: ${describeMissingGitCapture(cwd)}` };
  }
  const verified = executedProof(record);
  if (verified && currentDefinitions(cwd) !== verified.definitionsDigest) return { ...view, reason: 'validation.json changed since the final verification' };
  const current = captureWorktreeFingerprint(cwd);
  if (!current) return { ...view, status: 'unavailable', reason: describeMissingGitCapture(cwd) };
  const live = { ...view, currentHeadCommit: current.headCommit, currentWorktreeDigest: current.worktreeDigest };
  // An executed stamp belongs to a content tree, so committing the verified work keeps it valid.
  const executed = executedProof(record);
  if (executed && captureContentTreeDigest(cwd) === executed.treeDigest) return { ...live, status: 'valid' };
  if (!executed && current.headCommit === record.headCommit && current.worktreeDigest === record.worktreeDigest) return { ...live, status: 'valid' };

  if (!executed && record.contentTreeDigest && captureContentTreeDigest(cwd) === record.contentTreeDigest) return { ...live, status: 'valid' };

  const delta = diffSince(record, current, cwd);
  if (!executed && delta.equivalentOutsideKyro) return { ...live, status: 'valid' };
  const changedFilesSinceStamp = delta.changedFiles;
  const reason = changedFilesSinceStamp.length > 0
    ? null
    : current.headCommit !== record.headCommit
      ? `HEAD moved from ${record.headCommit.slice(0, 12)} to ${current.headCommit.slice(0, 12)}`
      : executed ? 'code tree changed' : 'worktree diverged';
  return { ...live, changedFilesSinceStamp, reason };
}

function currentDefinitions(cwd: string): string | null {
  try { return loadChecks(cwd).digest; }
  catch { return null; }
}

/** One-line state shared by `close-validation` and `context-pack` text output. */
export function summarizeCloseStamp(view: CloseValidationStampView): string {
  return `${describeStamp(view)}${view.proof ? ` [${view.proof}${view.notRunHere ? ', not run on this machine' : ''}]` : ''}`;
}

function describeStamp(view: CloseValidationStampView): string {
  if (view.status === 'valid') return `valid (head ${view.headCommit?.slice(0, 12)}, commands: ${view.commands.join(' && ')})`;
  if (view.status === 'stale') {
    return view.changedFilesSinceStamp.length > 0
      ? `stale — changed since validation: ${view.changedFilesSinceStamp.join(', ')}`
      : `stale — ${view.reason ?? 'worktree diverged'}`;
  }
  if (view.treeless) return `recorded, code tree unverifiable (commands: ${view.commands.join(' && ')})`;
  return view.status === 'unavailable' ? `unavailable (${view.reason})` : 'missing';
}

function diffSince(
  record: CloseValidationStampRecord,
  current: WorktreeFingerprint,
  cwd: string,
): { changedFiles: string[]; equivalentOutsideKyro: boolean } {
  const paths = new Set([...Object.keys(record.files), ...Object.keys(current.files)]);
  const worktreeChanged = [...paths].filter((path) => canonical(record.files[path]) !== canonical(current.files[path]));
  if (current.headCommit === record.headCommit) {
    return { changedFiles: worktreeChanged.sort(), equivalentOutsideKyro: false };
  }
  const prefix = runGit(cwd, ['rev-parse', '--show-prefix'])?.trim() ?? '';
  // Null when the stamped commit no longer resolves (e.g. rebase/gc); never treat an unverified range as equivalent.
  const diff = runGit(cwd, ['-c', 'diff.relative=false', 'diff', '--name-only', '--no-renames', '-z', record.headCommit, current.headCommit, '--']);
  if (diff === null) return { changedFiles: worktreeChanged.sort(), equivalentOutsideKyro: false };
  const committedOutsideKyro = diff.split('\0').filter((path) => path && !isKyroManagedPath(path, prefix));
  if (worktreeChanged.length === 0 && committedOutsideKyro.length === 0) {
    return { changedFiles: [], equivalentOutsideKyro: true };
  }
  return { changedFiles: [...new Set([...worktreeChanged, ...committedOutsideKyro])].sort(), equivalentOutsideKyro: false };
}

function canonical(state: CloseValidationFileState | undefined): string {
  return JSON.stringify(state ?? null, ['state', 'sha256', 'target', 'digest']);
}

function emptyView(status: CloseValidationStampView['status'], sprintN: number | null, reason: string | null): CloseValidationStampView {
  return {
    status,
    sprintN,
    recordedAt: null,
    headCommit: null,
    currentHeadCommit: null,
    worktreeDigest: null,
    currentWorktreeDigest: null,
    commands: [],
    integrationStatus: null,
    note: null,
    changedFilesSinceStamp: [],
    reason,
  };
}

function entryExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

/** Null for anything untrustworthy: unsafe or symlinked path, unreadable, bad JSON, or wrong shape. */
function readStamp(scope: string, path: string): CloseValidationStampRecord | null {
  try {
    assertSafePathSegment(scope, 'Scope');
    const value: unknown = JSON.parse(readFileSync(assertSafeManagedPath(path), 'utf-8'));
    return isStampRecord(value) && value.scope === scope ? value : null;
  } catch {
    return null;
  }
}

function isStampRecord(value: unknown): value is CloseValidationStampRecord {
  if (!isObject(value) || value.schemaVersion !== 1) return false;
  return typeof value.scope === 'string'
    && Number.isInteger(value.sprintN)
    && typeof value.sprintSlug === 'string'
    && typeof value.recordedAt === 'string'
    && (value.treeless === true
      || (typeof value.headCommit === 'string' && COMMIT.test(value.headCommit)
        && typeof value.worktreeDigest === 'string' && DIGEST.test(value.worktreeDigest)))
    && isObject(value.files) && Object.values(value.files).every(isFileState)
    && Array.isArray(value.commands) && value.commands.length > 0 && value.commands.every((command) => typeof command === 'string')
    && (INTEGRATION_VALIDATION_STATUSES as readonly unknown[]).includes(value.integrationStatus)
    && (value.note === null || typeof value.note === 'string');
}

function isFileState(value: unknown): value is CloseValidationFileState {
  if (!isObject(value)) return false;
  if (value.state === 'file') return typeof value.sha256 === 'string';
  if (value.state === 'symlink') return typeof value.target === 'string';
  if (value.state === 'other') return value.digest === null || typeof value.digest === 'string';
  return value.state === 'deleted';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
