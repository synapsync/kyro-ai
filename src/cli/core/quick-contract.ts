import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readScopeSprint, listScopeFolders } from '../artifacts/scopes';
import { scopeRoot } from '../artifacts/paths';
import { resolveManagedPath } from '../fs';
import { readProjectState } from '../state';
import { canonicalJson } from './digest';
import { KyroCoreError } from './errors';
import { KEBAB_CASE_RE } from './lean-plan';
import { isQuick } from './process';
import { loadChecks } from './validation-checks';
import type { LoadedChecks, SprintFile, TaskCheck } from '../types';

/** What `kyro quick start` turns into one scope, one sprint and one task, and where it goes. */

export interface QuickContract {
  objective: string;
  criteria: string[];
  checks: TaskCheck[];
  files: string[];
}

const invalid = (message: string, remedy: string): KyroCoreError => new KyroCoreError('INVALID_INPUT', message, remedy);
export const CHECK_SPEC = '--check <id>:<criterion numbers>[@file,...], e.g. --check unit:1,2';

export function readContract(objective: string, criteria: string[], specs: string[], files: string[]): { contract: QuickContract; loaded: LoadedChecks } {
  const goal = objective.trim();
  const wanted = criteria.map((item) => item.trim());
  if (!goal) throw invalid('--objective is required.', 'State the change in one sentence.');
  if (wanted.length === 0 || wanted.some((item) => !item)) throw invalid('At least one non-empty --criterion is required.', 'Repeat --criterion, one observable result each.');
  if (new Set(wanted).size !== wanted.length) throw invalid('Each --criterion must be different.', 'Remove the repeated criterion.');
  if ([goal, ...wanted].some((text) => text.includes('[NEEDS CLARIFICATION'))) throw invalid('A quick change cannot carry open questions.', 'Settle them first, or use kyro plan.');
  if (specs.length === 0) throw invalid('A quick change needs at least one --check.', `${CHECK_SPEC}. Without executable checks, use kyro plan or work without Kyro.`);
  const loaded = loadChecks();
  return { loaded, contract: { objective: goal, criteria: wanted, files, checks: specs.map((spec) => parseCheck(spec, wanted.length, loaded)) } };
}

function parseCheck(spec: string, criteria: number, loaded: LoadedChecks): TaskCheck {
  const match = /^([^:@]+)(?::([0-9]+(?:,[0-9]+)*))?(?:@(.+))?$/.exec(spec);
  if (!match) throw invalid(`Cannot read --check ${JSON.stringify(spec)}.`, `Use ${CHECK_SPEC}.`);
  const [, id, positions, fileList] = match;
  const check = loaded.map.checks.find((candidate) => candidate.id === id);
  if (!check) throw invalid(`Unknown check id ${JSON.stringify(id)}.`, `Declared in validation.json: ${loaded.map.checks.map((item) => item.id).join(', ') || 'none'}.`);
  const covers = positions?.split(',').map(Number);
  if (covers?.some((position) => position < 1 || position > criteria)) throw invalid(`--check ${spec}: there are ${criteria} criteria.`, `Use numbers from 1 to ${criteria}.`);
  const files = fileList?.split(',').filter(Boolean);
  if (files && !check.acceptsFiles) throw invalid(`Check ${id} does not accept files.`, 'Drop the @ part.');
  return { check: id, ...(files ? { files } : {}), ...(covers ? { covers } : {}) };
}

/** An unfinished quick change with exactly this contract: repeating `start` resumes it. */
function isSameChange(sprint: SprintFile, contract: QuickContract): boolean {
  const active = sprint.activeSprint;
  const task = active?.phases[0]?.tasks[0];
  return isQuick(active) && task !== undefined && canonicalJson(contract) === canonicalJson({
    objective: active!.objective, criteria: task.acceptance_criteria, files: task.files_to_touch, checks: task.checks,
  });
}

/** The scope to create, or the identical one already there. A name taken by anything else is never reused. */
export function chooseScope(requested: string | null, contract: QuickContract): { scope: string; existing: SprintFile | null } {
  if (requested !== null && !KEBAB_CASE_RE.test(requested)) throw invalid(`Scope "${requested}" is not kebab-case.`, 'Use lowercase letters, digits and hyphens.');
  const registered = new Set([...(readProjectState()?.scopes ?? []).map((entry) => entry.id), ...listScopeFolders()]);
  const base = requested ?? slugOf(contract.objective);
  for (let n = 1; ; n += 1) {
    const scope = n === 1 ? base : `${base}-${n}`;
    const read = readScopeSprint(scope);
    if (read.kind === 'valid' && isSameChange(read.sprint, contract)) return { scope, existing: read.sprint };
    if (!registered.has(scope) && !existsSync(resolveManagedPath(scopeRoot(scope)))) return { scope, existing: null };
    if (isAbortedStart(scope)) return { scope, existing: null };
    if (requested !== null) throw new KyroCoreError('SCOPE_ALREADY_INITIALIZED', `Scope "${scope}" already exists with other content.`, 'Omit --kyro-scope, or choose another name.');
  }
}

/** What a `start` killed before its atomic write leaves, removed: a folder with no content of anyone's. */
function isAbortedStart(scope: string): boolean {
  const root = resolveManagedPath(scopeRoot(scope));
  try {
    const names = readdirSync(root);
    if (!names.every((name) => name.startsWith('sprint.json.tmp-') || (name === 'sprint.json' && statSync(join(root, name)).size === 0))) return false;
    for (const name of names) rmSync(join(root, name));
    return true;
  } catch { return false; }
}

function slugOf(text: string): string {
  const words = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.join('-').slice(0, 40).replace(/-+$/, '') || 'quick-change';
}

/**
 * The scope that keeps resolving after a quick one appears: the chosen active scope, or the only
 * open one there was. A quick change never takes its place.
 */
export function scopeToKeepActive(created: string): string | null {
  const state = readProjectState();
  if (state?.activeScope) return state.activeScope;
  const others = [...new Set([...(state?.scopes ?? []).map((entry) => entry.id), ...listScopeFolders()])].filter((id) => id !== created);
  if (others.length !== 1) return null;
  const read = readScopeSprint(others[0]);
  return read.kind === 'valid' && !read.sprint.completion && !read.sprint.retirement ? others[0] : null;
}
