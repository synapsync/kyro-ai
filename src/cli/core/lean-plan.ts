import { readFileSync } from 'node:fs';
import { KyroCoreError } from './errors';
import { parseTaskRisk } from './process';
import { parseLeanTaskChecks } from './task-checks';
import type { SpecRequirement, SpecScenario, SprintFile, TaskCheck } from '../types';

/** The lean plan file: its shapes and their parsers. Nothing here writes. */

export const KEBAB_CASE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SPEC_REQUIREMENT_PRIORITIES = ['must', 'should', 'could'] as const;

export interface LeanPlanInput {
  scope: string;
  title: string;
  objective: string;
  successCriteria: string[];
  spec: {
    requirements: SpecRequirement[];
    nonGoals: string[];
    openQuestions: string[];
  };
  roadmap: {
    plannedSprintCount: number;
    sizingRationale: string;
    sprints: Array<{ n: number; slug: string; title: string }>;
  };
}

export interface LeanSprintTaskInput {
  id: string;
  title: string;
  description: string;
  files_to_touch: string[];
  context: string;
  acceptance_criteria: string[];
  depends_on: string[];
  scenario_refs: string[];
  checks?: TaskCheck[];
  risk?: 'high';
}

export interface LeanSprintPhaseInput {
  id: string;
  title: string;
  objective: string;
  tasks: LeanSprintTaskInput[];
}

export interface LeanSprintInput {
  sprint: { n: number; slug: string; title: string; objective: string };
  phases: LeanSprintPhaseInput[];
  definitionOfDone: string[];
  scenarios: SpecScenario[];
}

export function readLeanPlanFile(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch (error) {
    throw new KyroCoreError('INVALID_INPUT', `Cannot read lean plan file: ${path} (${error instanceof Error ? error.message : String(error)}).`, 'Pass a valid --from <file> path.');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new KyroCoreError('INVALID_JSON', `Lean plan file is not valid JSON: ${path} (${error instanceof Error ? error.message : String(error)}).`, 'Fix the JSON syntax in the lean plan file.');
  }
}

/**
 * Shared by both modes: resolve the scope from --kyro-scope and/or the lean file's own "scope" field
 * (init mode only carries the latter — sprint-mode files have no "scope" field, so they rely on
 * --kyro-scope). Runs before mode detection, since we need a scope to look up sprint.json.
 */
export function resolvePlanScope(record: Record<string, unknown>, cliScope: string | null): string {
  const fileScope = record.scope;
  if (fileScope !== undefined && typeof fileScope !== 'string') {
    throw new KyroCoreError('INVALID_INPUT', 'Lean plan "scope" must be a string when present.', 'Set scope to a kebab-case identifier or omit it and pass --kyro-scope.');
  }
  if (cliScope && fileScope && cliScope !== fileScope) {
    throw new KyroCoreError('INVALID_INPUT', `--kyro-scope "${cliScope}" does not match lean plan "scope" "${fileScope}".`, 'Make --kyro-scope and the lean plan file scope agree, or pass only one of them.');
  }
  const scope = cliScope ?? (fileScope as string | undefined);
  if (!scope) {
    throw new KyroCoreError('INVALID_INPUT', 'No scope given: pass --kyro-scope <scope> or set "scope" in the lean plan file.', 'Add "scope" to the lean plan file or pass --kyro-scope.');
  }
  if (!KEBAB_CASE_RE.test(scope)) {
    throw new KyroCoreError('INVALID_INPUT', `Scope "${scope}" is not kebab-case.`, 'Use lowercase letters, digits, and hyphens only, e.g. "oauth-implementation".');
  }
  return scope;
}

export function parseLeanPlanInput(raw: unknown, cliScope: string | null): LeanPlanInput {
  const record = requireRecord(raw, '<root>', 'Lean plan file must contain a JSON object { scope?, title, objective, successCriteria, spec?, roadmap }.');
  const scope = resolvePlanScope(record, cliScope);

  const title = requireNonEmptyString(record.title, 'title');
  const objective = requireNonEmptyString(record.objective, 'objective');
  const successCriteria = requireNonEmptyStringArray(record.successCriteria, 'successCriteria');
  const spec = parseLeanSpec(record.spec);
  const roadmap = parseLeanRoadmap(record.roadmap);

  return { scope, title, objective, successCriteria, spec, roadmap };
}

export function parseLeanSpec(value: unknown): LeanPlanInput['spec'] {
  if (value === undefined) return { requirements: [], nonGoals: [], openQuestions: [] };
  const record = requireRecord(value, 'spec', 'Lean plan "spec" must be an object when present: { requirements?, nonGoals?, openQuestions? }.');
  return {
    requirements: parseLeanRequirements(record.requirements),
    nonGoals: parseOptionalStringArray(record.nonGoals, 'spec.nonGoals'),
    openQuestions: parseOptionalStringArray(record.openQuestions, 'spec.openQuestions'),
  };
}

export function parseLeanRequirements(value: unknown): SpecRequirement[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new KyroCoreError('INVALID_INPUT', 'Lean plan "spec.requirements" must be an array when present.', 'Use [{ id, statement, priority?, rationale? }, ...].');
  }
  const requirements = value.map((entry, index) => parseLeanRequirement(entry, index));
  const seen = new Set<string>();
  for (const requirement of requirements) {
    if (seen.has(requirement.id)) {
      throw new KyroCoreError('INVALID_INPUT', `Duplicate requirement id "${requirement.id}" in spec.requirements.`, 'Requirement ids must be unique.');
    }
    seen.add(requirement.id);
  }
  return requirements;
}

export function parseLeanRequirement(value: unknown, index: number): SpecRequirement {
  const record = requireRecord(value, `spec.requirements[${index}]`, `spec.requirements[${index}] must be an object { id, statement, priority?, rationale? }.`);
  const id = requireNonEmptyString(record.id, `spec.requirements[${index}].id`);
  const statement = requireNonEmptyString(record.statement, `spec.requirements[${index}].statement`);
  const requirement: SpecRequirement = { id, statement };
  if (record.priority !== undefined) {
    if (!SPEC_REQUIREMENT_PRIORITIES.includes(record.priority as (typeof SPEC_REQUIREMENT_PRIORITIES)[number])) {
      throw new KyroCoreError('INVALID_INPUT', `spec.requirements[${index}].priority must be one of: ${SPEC_REQUIREMENT_PRIORITIES.join(', ')}.`, 'Fix or remove the priority field.');
    }
    requirement.priority = record.priority as SpecRequirement['priority'];
  }
  if (record.rationale !== undefined) {
    if (typeof record.rationale !== 'string') {
      throw new KyroCoreError('INVALID_INPUT', `spec.requirements[${index}].rationale must be a string when present.`);
    }
    requirement.rationale = record.rationale;
  }
  return requirement;
}

export function parseLeanRoadmap(value: unknown): LeanPlanInput['roadmap'] {
  const record = requireRecord(value, 'roadmap', 'Lean plan "roadmap" must be an object { plannedSprintCount, sizingRationale?, sprints }.');
  if (!Array.isArray(record.sprints) || record.sprints.length === 0) {
    throw new KyroCoreError('INVALID_INPUT', 'Lean plan "roadmap.sprints" must be a non-empty array.', 'Provide at least one { n, slug, title } sprint entry.');
  }
  const sprints = record.sprints.map((entry, index) => parseLeanRoadmapSprint(entry, index));
  const seenN = new Set<number>();
  for (const sprint of sprints) {
    if (seenN.has(sprint.n)) {
      throw new KyroCoreError('INVALID_INPUT', `Duplicate roadmap.sprints[].n = ${sprint.n}.`, 'Sprint n values must be unique.');
    }
    seenN.add(sprint.n);
  }
  const plannedSprintCount = record.plannedSprintCount;
  if (typeof plannedSprintCount !== 'number' || !Number.isFinite(plannedSprintCount)) {
    throw new KyroCoreError('INVALID_INPUT', 'Lean plan "roadmap.plannedSprintCount" must be a number.', 'Set roadmap.plannedSprintCount.');
  }
  if (plannedSprintCount !== sprints.length) {
    throw new KyroCoreError('INVALID_INPUT', `roadmap.plannedSprintCount (${plannedSprintCount}) does not match roadmap.sprints.length (${sprints.length}).`, 'Make plannedSprintCount equal the number of sprints entries.');
  }
  if (record.sizingRationale !== undefined && typeof record.sizingRationale !== 'string') {
    throw new KyroCoreError('INVALID_INPUT', 'Lean plan "roadmap.sizingRationale" must be a string when present.');
  }
  const sizingRationale = typeof record.sizingRationale === 'string' ? record.sizingRationale : '';
  return { plannedSprintCount, sizingRationale, sprints };
}

export function parseLeanRoadmapSprint(value: unknown, index: number): { n: number; slug: string; title: string } {
  const record = requireRecord(value, `roadmap.sprints[${index}]`, `roadmap.sprints[${index}] must be an object { n, slug, title }.`);
  if (typeof record.n !== 'number' || !Number.isFinite(record.n)) {
    throw new KyroCoreError('INVALID_INPUT', `roadmap.sprints[${index}].n must be a number.`);
  }
  const slug = requireNonEmptyString(record.slug, `roadmap.sprints[${index}].slug`);
  const title = requireNonEmptyString(record.title, `roadmap.sprints[${index}].title`);
  return { n: record.n, slug, title };
}

export function parseLeanSprintInput(raw: unknown, current: SprintFile): LeanSprintInput {
  const record = requireRecord(raw, '<root>', 'Lean sprint file must contain a JSON object { sprint, phases, definitionOfDone, scenarios? }.');

  const sprint = parseLeanSprintHeader(record.sprint);

  const closedN = current.ledger.length === 0 ? 0 : Math.max(...current.ledger.map((entry) => entry.n));
  let expectedN = closedN + 1;
  // A cancelled planned identity is retained as roadmap history but must never be resurrected by
  // sprint materialization. Skip each cancelled slot while preserving every other sprint number.
  while (current.roadmap.sprints.some((entry) => entry.n === expectedN && entry.state === 'cancelled')) expectedN += 1;
  if (sprint.n !== expectedN) {
    throw new KyroCoreError(
      'INVALID_INPUT',
      `Lean sprint "sprint.n" (${sprint.n}) does not match the expected next sprint number (${expectedN}).`,
      `Set sprint.n to ${expectedN} (max sprint.ledger[].n + 1, or 1 if the ledger is empty).`,
    );
  }

  if (!Array.isArray(record.phases) || record.phases.length === 0) {
    throw new KyroCoreError('INVALID_INPUT', 'Lean sprint "phases" must be a non-empty array.', 'Provide at least one phase with at least one task.');
  }
  const phases = record.phases.map((entry, index) => parseLeanSprintPhase(entry, index));

  const seenPhaseIds = new Set<string>();
  for (const phase of phases) {
    if (seenPhaseIds.has(phase.id)) throw new KyroCoreError('INVALID_INPUT', `Duplicate phase id "${phase.id}" in phases.`, 'Phase ids must be unique.');
    seenPhaseIds.add(phase.id);
  }

  const allTasks = phases.flatMap((phase) => phase.tasks);
  const taskIds = new Set<string>();
  for (const task of allTasks) {
    if (taskIds.has(task.id)) throw new KyroCoreError('INVALID_INPUT', `Duplicate task id "${task.id}" across phases.`, 'Task ids must be unique across the whole sprint.');
    taskIds.add(task.id);
  }
  for (const task of allTasks) {
    for (const dep of task.depends_on) {
      if (!taskIds.has(dep)) throw new KyroCoreError('INVALID_INPUT', `Task "${task.id}" depends_on "${dep}" which does not exist in this sprint.`, 'Fix the depends_on reference or add the missing task.');
    }
  }

  const definitionOfDone = requireNonEmptyStringArray(record.definitionOfDone, 'definitionOfDone');
  const scenarios = parseLeanSprintScenarios(record.scenarios, current);

  const scenarioIds = new Set<string>([...(current.spec?.scenarios ?? []).map((scenario) => scenario.id), ...scenarios.map((scenario) => scenario.id)]);
  for (const task of allTasks) {
    for (const ref of task.scenario_refs) {
      if (!scenarioIds.has(ref)) {
        throw new KyroCoreError(
          'INVALID_INPUT',
          `Task "${task.id}" scenario_refs "${ref}" is not a known scenario id (checked existing spec.scenarios and this sprint's scenarios).`,
          'Fix the scenario_refs reference or add the missing scenario to "scenarios".',
        );
      }
    }
  }

  return { sprint, phases, definitionOfDone, scenarios };
}

export function parseLeanSprintHeader(value: unknown): LeanSprintInput['sprint'] {
  const record = requireRecord(value, 'sprint', 'Lean sprint "sprint" must be an object { n, slug, title, objective }.');
  if (typeof record.n !== 'number' || !Number.isFinite(record.n)) {
    throw new KyroCoreError('INVALID_INPUT', 'Lean sprint "sprint.n" must be a number.', 'Set sprint.n to the expected next sprint number.');
  }
  const slug = requireNonEmptyString(record.slug, 'sprint.slug');
  const title = requireNonEmptyString(record.title, 'sprint.title');
  const objective = requireNonEmptyString(record.objective, 'sprint.objective');
  return { n: record.n, slug, title, objective };
}

export function parseLeanSprintPhase(value: unknown, index: number): LeanSprintInput['phases'][number] {
  const record = requireRecord(value, `phases[${index}]`, `phases[${index}] must be an object { id, title, objective, tasks }.`);
  const id = requireNonEmptyString(record.id, `phases[${index}].id`);
  const title = requireNonEmptyString(record.title, `phases[${index}].title`);
  const objective = requireNonEmptyString(record.objective, `phases[${index}].objective`);
  if (!Array.isArray(record.tasks) || record.tasks.length === 0) {
    throw new KyroCoreError('INVALID_INPUT', `phases[${index}].tasks must be a non-empty array.`, 'Add at least one task to the phase.');
  }
  const tasks = record.tasks.map((entry, taskIndex) => parseLeanSprintTask(entry, index, taskIndex));
  return { id, title, objective, tasks };
}

export function parseLeanSprintTask(value: unknown, phaseIndex: number, taskIndex: number): LeanSprintInput['phases'][number]['tasks'][number] {
  const prefix = `phases[${phaseIndex}].tasks[${taskIndex}]`;
  const record = requireRecord(
    value,
    prefix,
    `${prefix} must be an object { id, title, description, files_to_touch, context, acceptance_criteria, depends_on?, scenario_refs?, checks?, risk? }.`,
  );
  const id = requireNonEmptyString(record.id, `${prefix}.id`);
  const title = requireNonEmptyString(record.title, `${prefix}.title`);
  const description = requireNonEmptyString(record.description, `${prefix}.description`);
  const context = requireNonEmptyString(record.context, `${prefix}.context`);
  const files_to_touch = parseOptionalStringArray(record.files_to_touch, `${prefix}.files_to_touch`);
  const acceptance_criteria = requireNonEmptyStringArray(record.acceptance_criteria, `${prefix}.acceptance_criteria`);
  const depends_on = parseOptionalStringArray(record.depends_on, `${prefix}.depends_on`);
  const scenario_refs = parseOptionalStringArray(record.scenario_refs, `${prefix}.scenario_refs`);
  const checks = parseLeanTaskChecks(record.checks, `${prefix}.checks`, acceptance_criteria.length);
  return { id, title, description, context, files_to_touch, acceptance_criteria, depends_on, scenario_refs, ...(checks ? { checks } : {}), ...(record.risk === undefined ? {} : { risk: parseTaskRisk(record.risk, `${prefix}.risk`) }) };
}

export function parseLeanSprintScenarios(value: unknown, current: SprintFile): SpecScenario[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new KyroCoreError('INVALID_INPUT', 'Lean sprint "scenarios" must be an array when present.', 'Use [{ id, requirement, given, when, then }, ...].');
  }
  const requirementIds = new Set((current.spec?.requirements ?? []).map((requirement) => requirement.id));
  const scenarios = value.map((entry, index) => parseLeanSprintScenario(entry, index, requirementIds));
  const seen = new Set<string>();
  for (const scenario of scenarios) {
    if (seen.has(scenario.id)) throw new KyroCoreError('INVALID_INPUT', `Duplicate scenario id "${scenario.id}" in scenarios.`, 'Scenario ids must be unique.');
    seen.add(scenario.id);
  }
  return scenarios;
}

export function parseLeanSprintScenario(value: unknown, index: number, requirementIds: Set<string>): SpecScenario {
  const prefix = `scenarios[${index}]`;
  const record = requireRecord(value, prefix, `${prefix} must be an object { id, requirement, given, when, then }.`);
  const id = requireNonEmptyString(record.id, `${prefix}.id`);
  const requirement = requireNonEmptyString(record.requirement, `${prefix}.requirement`);
  const given = requireNonEmptyString(record.given, `${prefix}.given`);
  const when = requireNonEmptyString(record.when, `${prefix}.when`);
  const then = requireNonEmptyString(record.then, `${prefix}.then`);
  if (!requirementIds.has(requirement)) {
    throw new KyroCoreError(
      'INVALID_INPUT',
      `${prefix}.requirement "${requirement}" does not reference an existing spec.requirements[].id.`,
      'Fix the requirement reference, or add it to spec.requirements first (spec requirements are not authored by sprint mode).',
    );
  }
  return { id, requirement, given, when, then };
}

export function requireRecord(value: unknown, field: string, message: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new KyroCoreError('INVALID_INPUT', message, `Fix "${field}" in the lean plan file.`);
  }
  return value as Record<string, unknown>;
}

export function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new KyroCoreError('INVALID_INPUT', `Lean plan "${field}" must be a non-empty string.`, `Add a non-empty "${field}" to the lean plan file.`);
  }
  return value;
}

export function requireNonEmptyStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === 'string' && item.trim() !== '')) {
    throw new KyroCoreError('INVALID_INPUT', `Lean plan "${field}" must be a non-empty array of non-empty strings.`, `Add at least one entry to "${field}".`);
  }
  return value as string[];
}

export function parseOptionalStringArray(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new KyroCoreError('INVALID_INPUT', `Lean plan "${field}" must be an array of strings when present.`, `Fix "${field}" in the lean plan file.`);
  }
  return value as string[];
}
