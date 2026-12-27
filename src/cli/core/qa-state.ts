import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './digest';
import { KyroCoreError } from './errors';
import { isKyroManagedPath, readGitHead, runGit } from './git-capture';
import { reviewedMaterialDigest } from './review-material';
import { collectSprintTasks, isPassingQaStatus, isSprintClosable } from './status';
import type { QaEvaluation, SprintFile } from '../types';

/**
 * Sprint QA freshness: a recorded verdict is bound to the audited contract (sprint digest) and to the
 * audited code (content tree digest). Neither depends on commits or on Kyro-managed files, so
 * committing audited work or Kyro state never stales a verdict.
 */

/**
 * Contract and task outcomes a QA verdict certifies. Excludes `activeSprint.qa`, handoff, debt and
 * conventions, so close-mode writes after QA do not stale it.
 */
export function sprintDigest(scope: string, sprint: Pick<SprintFile, 'activeSprint' | 'spec'>): string {
  const active = sprint.activeSprint;
  if (!active) throw new KyroCoreError('NO_ACTIVE_SPRINT', `Scope "${scope}" has no active sprint.`);
  return sha256({
    schemaVersion: 1,
    scope,
    sprint: { n: active.n, slug: active.slug, objective: active.objective, definitionOfDone: active.definitionOfDone },
    // Added only for process-2 sprints, so digests recorded under 7.x rules stay comparable.
    ...(active.process ? { process: active.process, risks: collectSprintTasks(active).map((task) => task.risk ?? null) } : {}),
    spec: sprint.spec ?? null,
    tasks: collectSprintTasks(active).map((task) => ({
      reviewedMaterialDigest: reviewedMaterialDigest(scope, active, task),
      verdictResult: task.verdict?.result ?? null,
      waivedCriteria: (task.verdict?.waived_criteria ?? [])
        .map(({ criterion, reason }) => ({ criterion, reason }))
        .sort((left, right) => compareText(`${left.criterion}\0${left.reason}`, `${right.criterion}\0${right.reason}`)),
    })),
  });
}

interface TreeEntry { mode: string; oid: string }
interface IndexEntry extends TreeEntry { skipWorktree: boolean }
interface RepositoryContent { digest: string; dirty: boolean }

const GITLINK_MODE = '160000';
const SYMLINK_MODE = '120000';
const HASH_BATCH = 500;

/**
 * Digest of every file's content outside Kyro-managed paths as it would be committed: HEAD's tree
 * overlaid with uncommitted worktree entries. Independent of the HEAD commit itself. Null (never
 * throws) without git, before the first commit, or when any changed path cannot be read.
 */
export function captureContentTreeDigest(cwd = process.cwd()): string | null {
  if (!readGitHead(cwd)) return null;
  const root = runGit(cwd, ['rev-parse', '--show-toplevel'])?.replace(/\r?\n$/, '');
  const prefix = runGit(cwd, ['rev-parse', '--show-prefix'])?.replace(/\r?\n$/, '');
  if (!root || prefix === undefined) return null;
  try {
    return repositoryContent(root, prefix)?.digest ?? null;
  } catch {
    return null;
  }
}

function repositoryContent(root: string, workspacePrefix: string): RepositoryContent | null {
  const head = readGitHead(root);
  const tree = runGit(root, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD']);
  // --no-optional-locks: status must not refresh .git/index, so capture stays read-only.
  const status = runGit(root, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none', '--no-renames']);
  if (!head || tree === null || status === null) return null;
  const entries = new Map<string, TreeEntry>();
  // "<mode> <type> <oid>\t<path>"
  for (const [meta, path] of splitRecords(tree)) {
    if (isKyroManagedPath(path, workspacePrefix)) continue;
    const [mode, , oid] = meta.split(' ');
    entries.set(path, { mode, oid });
  }
  // "XY <path>"; an untracked nested repository carries a trailing slash.
  const changed = [...new Set(status.split('\0').filter((entry) => entry.length > 3).map((entry) => entry.slice(3).replace(/\/$/, '')))]
    .filter((path) => !isKyroManagedPath(path, workspacePrefix));
  const algorithm = head.commit.length === 64 ? 'sha256' : 'sha1';
  if (changed.length > 0 && !overlayWorktree(root, entries, changed, algorithm)) return null;
  const sorted = [...entries].sort(([left], [right]) => compareText(left, right)).map(([path, entry]) => [path, entry.mode, entry.oid]);
  return { digest: sha256({ v: 1, entries: sorted }), dirty: changed.length > 0 };
}

/** Replace each changed path with its worktree state. False when any path cannot be hashed. */
function overlayWorktree(root: string, entries: Map<string, TreeEntry>, changed: string[], algorithm: string): boolean {
  const index = readIndex(root);
  if (!index) return false;
  const trustFileMode = gitFlag(root, 'core.filemode');
  const trustSymlinks = gitFlag(root, 'core.symlinks');
  const regular: Array<{ path: string; mode: string }> = [];
  for (const path of changed) {
    // A name that is not valid UTF-8 cannot be addressed reliably.
    if (path.includes('�')) return false;
    const absolute = join(root, path);
    const staged = index.get(path);
    const stat = lstatInTree(root, path);
    if (!stat) {
      // A skip-worktree file is absent by design and keeps its index entry.
      if (staged?.skipWorktree) entries.set(path, { mode: staged.mode, oid: staged.oid });
      else entries.delete(path);
    } else if (stat.isSymbolicLink()) {
      // Never hand a link to hash-object: it would hash the target file's contents.
      const target = readlinkSync(absolute, { encoding: 'buffer' });
      const portable = process.platform === 'win32' ? Buffer.from(target.toString('utf8').replace(/\\/g, '/')) : target;
      entries.set(path, { mode: SYMLINK_MODE, oid: blobOid(portable, algorithm) });
    } else if (stat.isFile()) {
      if (!trustSymlinks && staged?.mode === SYMLINK_MODE) {
        entries.set(path, { mode: SYMLINK_MODE, oid: blobOid(readFileSync(absolute), algorithm) });
      } else {
        const indexMode = staged?.mode === '100755' ? '100755' : '100644';
        regular.push({ path, mode: trustFileMode ? (stat.mode & 0o100 ? '100755' : '100644') : indexMode });
      }
    } else if (stat.isDirectory()) {
      // The .git guard keeps git from resolving back to this repository and recursing forever.
      if (existsSync(join(absolute, '.git'))) {
        const oid = nestedRepositoryOid(absolute);
        if (!oid) return false;
        entries.set(path, { mode: GITLINK_MODE, oid });
      } else {
        // An uninitialized submodule keeps its recorded gitlink; any other directory replaced a file.
        const recorded = [staged, entries.get(path)].find((entry) => entry?.mode === GITLINK_MODE);
        if (recorded) entries.set(path, { mode: GITLINK_MODE, oid: recorded.oid });
        else entries.delete(path);
      }
    } else {
      return false;
    }
  }
  for (let start = 0; start < regular.length; start += HASH_BATCH) {
    const batch = regular.slice(start, start + HASH_BATCH);
    // No -w: nothing is written. Filters stay on, so each oid matches what committing would store.
    const output = runGit(root, ['hash-object', '--stdin-paths'], batch.map(({ path }) => `${quoteStdinPath(path)}\n`).join(''));
    const oids = output?.split('\n').filter(Boolean);
    if (!oids || oids.length !== batch.length) return false;
    batch.forEach(({ path, mode }, position) => entries.set(path, { mode, oid: oids[position] }));
  }
  return true;
}

/** A clean submodule is its commit; a dirty one also folds in its own content. Null when unreadable. */
function nestedRepositoryOid(path: string): string | null {
  // A non-empty prefix means git skipped an invalid .git and resolved an enclosing repository.
  if (runGit(path, ['rev-parse', '--show-prefix'])?.trim() !== '') return null;
  const head = readGitHead(path);
  const content = head ? repositoryContent(path, '') : null;
  if (!head || !content) return null;
  return content.dirty ? `${head.commit}:${content.digest}` : head.commit;
}

function readIndex(root: string): Map<string, IndexEntry> | null {
  const output = runGit(root, ['ls-files', '-z', '-s', '-v']);
  if (output === null) return null;
  const index = new Map<string, IndexEntry>();
  // "<tag> <mode> <oid> <stage>\t<path>"; tag S (s with assume-unchanged) marks skip-worktree.
  for (const [meta, path] of splitRecords(output)) {
    const [tag, mode, oid, stage] = meta.split(' ');
    // During a conflict prefer "ours" (stage 2) over the first stage listed.
    if (!index.has(path) || stage === '2') index.set(path, { mode, oid, skipWorktree: tag.toUpperCase() === 'S' });
  }
  return index;
}

/** NUL-separated "<meta>\t<path>" records. */
function splitRecords(output: string): Array<[string, string]> {
  return output.split('\0').filter(Boolean).map((record) => {
    const tab = record.indexOf('\t');
    return [record.slice(0, tab), record.slice(tab + 1)];
  });
}

/** lstat that never follows a symlinked parent: null when the path no longer exists in the tree. */
function lstatInTree(root: string, path: string): Stats | null {
  const segments = path.split('/');
  let current = root;
  for (let depth = 0; ; depth += 1) {
    current = join(current, segments[depth]);
    let stat: Stats;
    try {
      stat = lstatSync(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw error;
    }
    if (depth === segments.length - 1) return stat;
    if (!stat.isDirectory()) return null;
  }
}

/** A git boolean that defaults to true when unset. */
function gitFlag(root: string, key: string): boolean {
  return runGit(root, ['config', '--bool', key])?.trim() !== 'false';
}

function blobOid(content: Buffer, algorithm: string): string {
  return createHash(algorithm).update(`blob ${content.length}\0`).update(content).digest('hex');
}

/** `hash-object --stdin-paths` reads one path per line and C-unquotes lines starting with a quote. */
function quoteStdinPath(path: string): string {
  if (!/[\n\r]/.test(path) && !path.startsWith('"')) return path;
  return `"${path.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** What an auditor certifies: the contract plus the code tree. `record-qa --target` must match it. */
export function auditTargetDigest(contractDigest: string, treeDigest: string | null): string {
  return sha256({ schemaVersion: 1, sprintDigest: contractDigest, treeDigest });
}

/** Live QA state of the active sprint against an already captured tree digest. */
export function evaluateSprintQa(
  scope: string,
  sprint: Pick<SprintFile, 'activeSprint' | 'spec'>,
  liveTreeDigest: string | null,
): QaEvaluation {
  const liveSprintDigest = sprintDigest(scope, sprint);
  const auditTarget = auditTargetDigest(liveSprintDigest, liveTreeDigest);
  const record = sprint.activeSprint?.qa;
  if (!record) {
    return {
      status: 'not_run', verdict: null, by: null, recordedAt: null, staleBecause: [],
      tree: liveTreeDigest === null ? 'unverifiable' : 'match', closeBlockedBy: null, auditTarget,
    };
  }
  const tree = record.treeDigest === null || liveTreeDigest === null
    ? 'unverifiable'
    : record.treeDigest === liveTreeDigest ? 'match' : 'mismatch';
  const base = {
    verdict: record.verdict, by: record.by, recordedAt: record.recordedAt, tree, auditTarget,
    ...(record.reviewer ? { reviewer: record.reviewer } : {}),
    ...(record.verdict === 'waived' ? { waivedReason: record.note ?? '' } : {}),
  } as const;
  // A failing verdict outranks staleness: remediation edits must not turn it into a clearable stale one.
  if (!isPassingQaStatus(record.verdict)) {
    return { ...base, status: record.verdict, staleBecause: [], closeBlockedBy: 'QA_REMEDIATION_REQUIRED' };
  }
  const staleBecause: QaEvaluation['staleBecause'] = [];
  if (record.sprintDigest !== liveSprintDigest) staleBecause.push('sprint');
  // Fail closed: a verdict bound to a verified tree cannot vouch for one that can no longer be captured.
  if (record.treeDigest !== null && record.treeDigest !== liveTreeDigest) staleBecause.push('tree');
  if (staleBecause.length > 0) return { ...base, status: 'stale', staleBecause, closeBlockedBy: 'STALE_QA_VERDICT' };
  return { ...base, status: record.verdict, staleBecause, closeBlockedBy: null };
}

/** Live QA state for read models, or null (without reading git) when not closable and never recorded. */
export function inspectSprintQa(scope: string, sprint: SprintFile, cwd = process.cwd()): QaEvaluation | null {
  if (!sprint.activeSprint || (!sprint.activeSprint.qa && !isSprintClosable(sprint))) return null;
  return evaluateSprintQa(scope, sprint, captureContentTreeDigest(cwd));
}

/** The one-line QA state shown by status and context-pack text output. */
export function describeQaState(qa: QaEvaluation): string {
  if (qa.status === 'waived') return `waived by ${qa.by} (not reviewed): ${qa.waivedReason}${qa.tree === 'unverifiable' ? ' (code tree unverifiable)' : ''}`;
  if (qa.reviewer && (qa.status === 'approved' || qa.status === 'approved_with_notes')) {
    return `${qa.status} (${qa.reviewer} review)${qa.tree === 'unverifiable' ? ' (code tree unverifiable)' : ''}`;
  }
  if (qa.status === 'stale') {
    if (qa.tree !== 'unverifiable' || !qa.staleBecause.includes('tree')) return 'stale (code/contract changed since approval) — re-run QA';
    return `stale (${qa.staleBecause.includes('sprint') ? 'contract changed, ' : ''}code tree unverifiable) — re-run QA`;
  }
  if (qa.status === 'changes_required' || qa.status === 'rejected') return `${qa.status} — re-QA required`;
  return qa.status !== 'not_run' && qa.tree === 'unverifiable' ? `${qa.status} (code tree unverifiable)` : qa.status;
}
