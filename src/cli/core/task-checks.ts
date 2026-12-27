import type { CheckDefinition, CheckMap, Task, TaskCheck } from '../types';
import { taskCheckIssues } from './check-records';
import { KyroCoreError } from './errors';
import { commandView } from './validation-checks';
import { resolveValidation } from './validation';

/** `task.checks[]`: the optional per-task selection of declared checks. */

/** Plan input: absent is fine; anything present must be well formed. */
export function parseLeanTaskChecks(value: unknown, prefix: string, criteria: number): TaskCheck[] | undefined {
  if (value === undefined) return undefined;
  const issues = taskCheckIssues(value, prefix, criteria);
  if (issues.length > 0) throw new KyroCoreError('INVALID_INPUT', issues.map((issue) => `${issue.field} ${issue.message}`).join('; '), 'A task check is { "check": "<id>", "files"?: [...], "covers"?: [1] }.');
  return value as TaskCheck[];
}

export interface SelectedCheck { check: CheckDefinition; files: string[] }

/**
 * The checks `kyro verify <task>` runs: `task.checks[]` when declared, otherwise the task-tier rules
 * matching the task's files plus `fallback` for uncovered ones.
 */
export function selectTaskChecks(task: Task, map: CheckMap): { selected: SelectedCheck[]; warnings: string[] } {
  const byId = new Map(map.checks.map((check) => [check.id, check]));
  const warnings: string[] = [];
  let wanted: TaskCheck[];
  if (task.checks !== undefined) {
    const issues = taskCheckIssues(task.checks, 'checks', task.acceptance_criteria?.length ?? 0);
    if (issues.length > 0) throw new KyroCoreError('INVALID_INPUT', `Task ${task.id}: ${issues.map((issue) => `${issue.field} ${issue.message}`).join('; ')}.`, 'Fix the task checks; nothing was executed.');
    wanted = task.checks;
  } else {
    const resolved = resolveValidation(task.files_to_touch ?? [], { map: commandView(map), issues: [] });
    const needsFallback = !(task.files_to_touch ?? []).length || resolved.uncoveredFiles.length > 0;
    const ids = [
      ...map.task.filter((rule) => resolved.matchedRules.includes(rule.id)).flatMap((rule) => rule.checks),
      ...(needsFallback ? map.fallback : []),
    ];
    wanted = [...new Set(ids)].map((check) => ({ check }));
    if (resolved.uncoveredFiles.length > 0 && map.fallback.length === 0) warnings.push(`No rule or fallback covers ${resolved.uncoveredFiles.join(', ')}.`);
  }
  const selected = wanted.map(({ check, files }) => {
    const found = byId.get(check);
    if (!found) throw new KyroCoreError('INVALID_INPUT', `Task ${task.id} names the unknown check id "${check}".`, 'Use an id declared in validation.json checks[].');
    return { check: found, files: files ?? [] };
  });
  if (selected.length === 0) throw new KyroCoreError('INVALID_INPUT', `No check applies to task ${task.id}.`, 'Declare checks for its files (task/fallback in validation.json), or record it with kyro record-evidence (shown as reported).');
  return { selected, warnings };
}
