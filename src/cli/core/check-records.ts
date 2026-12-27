import type { CheckRun, Task } from '../types';

/**
 * Shapes of the two optional records `kyro verify` adds to sprint state. Dependency-free: the schema
 * validator, which startup paths load, imports only this.
 */

const DIGEST = /^[a-f0-9]{64}$/;

export function isCheckRun(value: unknown): value is CheckRun {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const run = value as Record<string, unknown>;
  const tree = (entry: unknown): boolean => entry === null || (typeof entry === 'string' && DIGEST.test(entry));
  return run.schemaVersion === 1
    && typeof run.checkId === 'string' && run.checkId.length > 0
    && Array.isArray(run.argv) && run.argv.length > 0 && run.argv.every((arg) => typeof arg === 'string')
    && (run.exitCode === null || Number.isInteger(run.exitCode))
    && (run.signal === null || typeof run.signal === 'string')
    && typeof run.timedOut === 'boolean'
    && typeof run.startedAt === 'string' && !Number.isNaN(Date.parse(run.startedAt))
    && typeof run.durationMs === 'number' && run.durationMs >= 0
    && tree(run.treeBefore) && tree(run.treeAfter)
    && typeof run.outputSha256 === 'string' && DIGEST.test(run.outputSha256)
    && typeof run.definitionDigest === 'string' && DIGEST.test(run.definitionDigest)
    && (run.treeChanged === undefined || run.treeChanged === true);
}

export function passed(run: CheckRun): boolean {
  return run.exitCode === 0 && run.signal === null && !run.timedOut;
}

const KEYS = ['check', 'files', 'covers'];

/** Problems with a `task.checks` value, each prefixed with `prefix`. */
export function taskCheckIssues(value: unknown, prefix: string, criteria: number | null): Array<{ field: string; message: string }> {
  if (!Array.isArray(value)) return [{ field: prefix, message: 'must be an array of { check, files?, covers? }' }];
  const issues: Array<{ field: string; message: string }> = [];
  value.forEach((entry, index) => {
    const field = `${prefix}[${index}]`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) { issues.push({ field, message: 'must be an object { check, files?, covers? }' }); return; }
    const row = entry as Record<string, unknown>;
    for (const key of Object.keys(row)) if (!KEYS.includes(key)) issues.push({ field: `${field}.${key}`, message: 'unknown field' });
    if (typeof row.check !== 'string' || !row.check.trim()) issues.push({ field: `${field}.check`, message: 'must be a check id' });
    if ('files' in row && !(Array.isArray(row.files) && row.files.every((file) => typeof file === 'string' && file.length > 0))) {
      issues.push({ field: `${field}.files`, message: 'must be an array of workspace-relative paths' });
    }
    if ('covers' in row && !(Array.isArray(row.covers) && row.covers.every((position) => Number.isInteger(position) && position >= 1 && (criteria === null || position <= criteria)))) {
      issues.push({ field: `${field}.covers`, message: `must list acceptance-criteria positions (1 to ${criteria ?? 'n'})` });
    }
  });
  return issues;
}

export function evidenceRuns(task: Pick<Task, 'evidence'>): CheckRun[] {
  const runs = (task.evidence as { runs?: unknown } | null | undefined)?.runs;
  return Array.isArray(runs) ? runs.filter(isCheckRun) : [];
}
