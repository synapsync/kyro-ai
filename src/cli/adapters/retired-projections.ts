import { lstatSync, readFileSync, readlinkSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { AGENT, AGENT_SKILLS_ROOT, RETIRED_COMMAND_NAMES } from '../constants';
import { resolveManagedPath } from '../fs';
import type { Agent, OperationPlan } from '../types';
import { CLAUDE_SKILLS_ROOT } from './claude';
import { normalizeEol, parseSkillRuntimeVersion } from './command-skills';
import { OPENCODE_COMMANDS_ROOT, OPENCODE_SKILLS_ROOT } from './opencode';

export interface RetiredProjectionTargets {
  agents: readonly Agent[];
  /** Also remove the shared canonical skill. Disabling a single adapter preserves it. */
  canonical: boolean;
}

/**
 * Removals for the on-disk projections of retired commands. Only Kyro-owned paths are planned;
 * anything foreign, user-edited, hardlinked, linked elsewhere or unreadable is left untouched
 * without failing the caller. Adapter projections precede the canonical skill they link to.
 */
export function buildRetiredProjectionRemovals(targets: RetiredProjectionTargets): OperationPlan[] {
  const paths: string[] = [];
  for (const command of RETIRED_COMMAND_NAMES) {
    const name = `kyro-${command}`;
    const canonical = `${AGENT_SKILLS_ROOT}/${name}`;
    const addIfOwned = (path: string, owns: (absolute: string) => boolean): void => {
      if (isOwned(path, owns)) paths.push(path);
    };
    const ownsAdapterSkill = (absolute: string): boolean => {
      if (lstatSync(absolute).isSymbolicLink()) {
        return resolve(dirname(absolute), readlinkSync(absolute)) === resolveManagedPath(canonical);
      }
      const skill = readSoleSkill(absolute, name);
      return skill?.links === 1 && /^\s*author: synapsync\s*$/m.test(skill.body);
    };

    if (targets.agents.includes(AGENT.CLAUDE)) addIfOwned(`${CLAUDE_SKILLS_ROOT}/${name}`, ownsAdapterSkill);
    if (targets.agents.includes(AGENT.OPENCODE)) {
      addIfOwned(`${OPENCODE_SKILLS_ROOT}/${name}`, ownsAdapterSkill);
      const router = `${OPENCODE_COMMANDS_ROOT}/kyro/${command}.md`;
      addIfOwned(router, (absolute) => {
        const stat = lstatSync(absolute);
        if (!stat.isFile() || stat.nlink !== 1) return false;
        const body = readFileSync(absolute, 'utf8');
        return body.includes(`${name}/SKILL.md`) && body.includes(`commands/${command}.md`);
      });
    }
    if (targets.canonical) addIfOwned(canonical, (absolute) => readSoleSkill(absolute, name)?.links === 1);
  }
  return paths.map((path) => ({ action: 'remove', path }));
}

/** Retired paths are pruned only through the ownership checks above, never from a manifest listing. */
export function isRetiredProjectionPath(path: string): boolean {
  return RETIRED_COMMAND_NAMES.some((command) => path === `${OPENCODE_COMMANDS_ROOT}/kyro/${command}.md`
    || [AGENT_SKILLS_ROOT, CLAUDE_SKILLS_ROOT, OPENCODE_SKILLS_ROOT]
      .some((root) => path === `${root}/kyro-${command}` || path === `${root}/kyro-${command}/SKILL.md`));
}

/** Run an ownership probe only when every ancestor below HOME is a real directory. */
function isOwned(path: string, owns: (absolute: string) => boolean): boolean {
  const absolute = resolveManagedPath(path);
  const home = resolve(homedir());
  try {
    for (let parent = dirname(absolute); parent !== home; parent = dirname(parent)) {
      if (parent === dirname(parent) || !lstatSync(parent).isDirectory()) return false;
    }
    return owns(absolute);
  } catch (error) {
    // Absent or unreadable leftovers stay: cleanup must never block install or sync.
    if (typeof (error as NodeJS.ErrnoException).code === 'string') return false;
    throw error;
  }
}

/** A real directory holding only a regular SKILL.md that carries this skill's name and runtime pin. */
function readSoleSkill(directory: string, name: string): { body: string; links: number } | null {
  if (!lstatSync(directory).isDirectory()) return null;
  const entries = readdirSync(directory);
  if (entries.length !== 1 || entries[0] !== 'SKILL.md') return null;
  const file = join(directory, 'SKILL.md');
  const stat = lstatSync(file);
  if (!stat.isFile()) return null;
  const body = normalizeEol(readFileSync(file, 'utf8'));
  if (!body.includes(`name: ${name}\n`) || !parseSkillRuntimeVersion(body)) return null;
  return { body, links: stat.nlink };
}
