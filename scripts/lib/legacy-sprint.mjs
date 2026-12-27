/**
 * `kyro plan` creates process v2 sprints. Suites that pin 7.x behaviour (per-task review, a close
 * without a final review) turn the planned sprint back into one with no `activeSprint.process`,
 * which is what a sprint planned by 7.x looks like. v2 behaviour is covered by check-process-v2.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function asSevenX(root, scope) {
  const file = join(root, '.agents/kyro/scopes', scope, 'sprint.json');
  const sprint = JSON.parse(readFileSync(file, 'utf8'));
  if (!sprint.activeSprint?.process) throw new Error(`expected a planned v2 sprint in ${file}`);
  delete sprint.activeSprint.process;
  writeFileSync(file, `${JSON.stringify(sprint, null, 2)}\n`);
}
