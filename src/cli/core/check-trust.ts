import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { WORKSPACE_ROOT } from '../constants';
import type { LoadedChecks } from '../types';
import { KyroCoreError } from './errors';
import { runGit } from './git-capture';
import { renderArgv } from './validation-checks';

/**
 * Machine trust for declared checks. Approval lives in the user's home, never in the workspace, and
 * is bound to the digest of the definitions. KYRO_TRUST_CHECKS_DIGEST is the non-interactive path
 * for CI: it comes from the process environment only.
 */

export const TRUST_DIGEST_ENV = 'KYRO_TRUST_CHECKS_DIGEST';

export function trustStorePath(): string {
  return join(homedir(), '.agents', 'kyro', 'trust.json');
}

interface TrustStore {
  schemaVersion: 1;
  workspaces: Record<string, { digest: string; approvedAt: string }>;
}

export function isTrusted(loaded: LoadedChecks, workspaceRoot: string = WORKSPACE_ROOT): boolean {
  if (process.env[TRUST_DIGEST_ENV] === loaded.digest) return true;
  const path = trustStorePath();
  if (!isAbsolute(path) || !existsSync(path)) return false;
  if (isRepositoryControlled(path, workspaceRoot)) return false;
  const store = readStore(path);
  return store?.workspaces[realpathSync(workspaceRoot)]?.digest === loaded.digest;
}

/** Every declared command, exactly, for a human to judge. */
export function describeDefinitions(loaded: LoadedChecks): string {
  return loaded.map.checks
    .map((check) => `  ${check.id}: ${renderArgv(check.argv)}  [timeout ${check.timeoutSeconds}s${check.acceptsFiles ? ', tasks may append workspace files' : ''}]`)
    .join('\n') || '  (no checks declared)';
}

export function assertTrusted(loaded: LoadedChecks, workspaceRoot: string = WORKSPACE_ROOT): void {
  if (isTrusted(loaded, workspaceRoot)) return;
  const stale = process.env[TRUST_DIGEST_ENV] ? `\n${TRUST_DIGEST_ENV} is set but does not match these definitions.` : '';
  throw new KyroCoreError(
    'CHECKS_NOT_TRUSTED',
    `These checks are not approved on this machine, so nothing ran:\n${describeDefinitions(loaded)}${stale}`,
    `A human must review the commands and run, in their own interactive terminal: kyro verify --trust\nIn CI, set ${TRUST_DIGEST_ENV} to the digest a human saw there. Agents must not approve checks themselves.`,
  );
}

/** Record approval of exactly `loaded`. The caller has already obtained the human confirmation. */
export function recordTrust(loaded: LoadedChecks, workspaceRoot: string = WORKSPACE_ROOT): string {
  const path = trustStorePath();
  if (!isAbsolute(path)) throw new KyroCoreError('WRITE_NOT_PERMITTED', `The home directory is not an absolute path: ${path}.`, 'Set HOME to an absolute path.');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (isRepositoryControlled(existsSync(path) ? path : dirname(path), workspaceRoot)) {
    throw new KyroCoreError('WRITE_NOT_PERMITTED', `The trust store would live inside this workspace (${path}), where the repository controls it.`, `Keep ~/.agents outside the repository, or use ${TRUST_DIGEST_ENV}.`);
  }
  let store: TrustStore = { schemaVersion: 1, workspaces: {} };
  if (existsSync(path)) {
    const existing = readStore(path);
    if (!existing) throw new KyroCoreError('INVALID_JSON', `The trust store is unreadable or malformed: ${path}.`, 'Inspect or delete it; Kyro will not overwrite approvals it cannot read.');
    store = existing;
  }
  store.workspaces[realpathSync(workspaceRoot)] = { digest: loaded.digest, approvedAt: new Date().toISOString() };
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(store, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
  return path;
}

/**
 * True when the path resolves inside the workspace or its repository: a clone could then ship its own
 * approval (a checkout used as HOME, or ~/.agents linked into the project). A repository that also
 * contains the home directory (dotfiles) is not treated as the project.
 */
export function isRepositoryControlled(path: string, workspaceRoot: string): boolean {
  const real = realpathSync(path);
  const roots = [realpathSync(workspaceRoot)];
  const gitRoot = runGit(workspaceRoot, ['rev-parse', '--show-toplevel'])?.replace(/\r?\n$/, '');
  if (gitRoot && !isInside(realpathSync(gitRoot), realpathSync(homedir()))) roots.push(realpathSync(gitRoot));
  return roots.some((root) => isInside(root, real));
}

export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function readStore(path: string): TrustStore | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf-8'));
    const record = value as Partial<TrustStore> | null;
    return record && record.schemaVersion === 1 && typeof record.workspaces === 'object' && record.workspaces !== null && !Array.isArray(record.workspaces)
      ? record as TrustStore
      : null;
  } catch {
    return null;
  }
}
