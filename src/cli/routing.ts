import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from './constants';
import { resolveBudgetRouting } from './budget-manifest';
import type { ContextPackMode, NextAction } from './types';

export interface RouteDefinition {
  modes: string[];
}

export interface ResolvedRoute extends RouteDefinition {
  budgetClass: ReturnType<typeof resolveBudgetRouting>['budgetClass'];
  reasoningTier: ReturnType<typeof resolveBudgetRouting>['reasoningTier'];
  maxContextTokens: ReturnType<typeof resolveBudgetRouting>['maxContextTokens'];
  budgetGuidance: ReturnType<typeof resolveBudgetRouting>['budgetGuidance'];
}

export const ROUTING_TABLE = {
  init: { modes: ['INIT.md'] },
  clarify: { modes: ['SPRINT.md', 'clarify.md'] },
  plan_sprint: { modes: ['SPRINT.md', 'plan-sprint.md'] },
  /** Roadmap exhausted: explicit user choice is required before further work. */
  await_scope_completion: { modes: [] },
  execute_task: { modes: ['SPRINT.md', 'execute-task.md'] },
  review_task: { modes: ['SPRINT.md', 'review-task.md'] },
  qa_or_close: { modes: ['SPRINT.md', 'qa-or-close.md'] },
  close_sprint: { modes: ['SPRINT.md', 'close-sprint.md'] },
  /** Terminal: scope complete — no work mode to load. */
  done: { modes: [] },
} as const satisfies Record<NextAction, RouteDefinition>;

/** A process-2 sprint loads one mode for everything after planning. */
export const PROCESS_2_MODE = 'process-2.md';
/** A quick sprint loads one short mode: it never needs the process-2 text. */
export const QUICK_MODE = 'quick.md';
const PROCESS_2_ACTIONS: readonly NextAction[] = ['execute_task', 'review_task', 'qa_or_close', 'close_sprint'];

export function resolveRoute(nextAction: NextAction, packMode: ContextPackMode = 'scope', processV2 = false, quick = false): ResolvedRoute {
  return {
    modes: processV2 && PROCESS_2_ACTIONS.includes(nextAction) ? [quick ? QUICK_MODE : PROCESS_2_MODE] : [...ROUTING_TABLE[nextAction].modes],
    ...resolveBudgetRouting(packMode, nextAction),
  };
}

export function routeModePath(mode: string): string {
  const skillsRoot = existsSync(join(PACKAGE_ROOT, 'internal/skills')) ? 'internal/skills' : 'skills';
  return join(PACKAGE_ROOT, skillsRoot, 'sprint-forge/assets/modes', mode);
}

export function validateRoutingTableModes(): string[] {
  const missing: string[] = [PROCESS_2_MODE, QUICK_MODE].filter((mode) => !existsSync(routeModePath(mode)));
  for (const [nextAction, route] of Object.entries(ROUTING_TABLE)) {
    for (const mode of route.modes) {
      if (!existsSync(routeModePath(mode))) missing.push(`${nextAction}:${mode}`);
    }
  }
  return missing;
}
