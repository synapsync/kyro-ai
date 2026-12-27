import { readJsonSafely } from '../artifacts/json';
import { sprintJsonPath } from '../artifacts/paths';
import { validateLocalProjectStateShape, validateSharedProjectStateShape, validateSprintFile } from '../artifacts/schema';
import type { ValidationIssue } from '../artifacts/schema';
import { LOCAL_STATE_PATH, PROJECT_STATE_PATH } from '../constants';
import { updateProjectStateLayers } from '../state';
import { resolveScopeAuthorFromGit } from './actor';
import { countClarificationMarkers } from './analysis';
import { KyroCoreError } from './errors';
import { captureSprintGitStart } from './git-capture';
import type { LeanPlanInput, LeanSprintInput } from './lean-plan';
import { newSprintProcess } from './process';
import { scopeEntryFromDisk } from './scope-entries';
import { deriveActiveSprintStatus, derivePhaseStatus, executionByTaskId, nextExecutableTaskId } from './status';
import type { ActiveSprint, NextAction, OperationPlan, Phase, Roadmap, ScopeAuthor, Spec, SpecScenario, SprintFile, Task } from '../types';

/** Lean input to v4 sprint state, shared by `kyro plan` and `kyro quick start`. */

export function buildPlanInitPlan(scope: string, input: LeanPlanInput): { sprint: SprintFile; plan: OperationPlan[] } {
  const existing = readJsonSafely(sprintJsonPath(scope));
  if (existing.exists) {
    throw new KyroCoreError(
      'SCOPE_ALREADY_INITIALIZED',
      `Scope "${scope}" already has a sprint.json.`,
      'Per-sprint planning via kyro plan is not yet available; use the plan-sprint workflow. To re-bootstrap, remove the scope first.',
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  const spec: Spec = {
    requirements: input.spec.requirements,
    scenarios: [],
    nonGoals: input.spec.nonGoals,
    openQuestions: input.spec.openQuestions,
  };
  const roadmap: Roadmap = {
    plannedSprintCount: input.roadmap.plannedSprintCount,
    sizingRationale: input.roadmap.sizingRationale,
    sprints: input.roadmap.sprints.map((sprint) => ({ ...sprint, state: 'planned' })),
  };

  // Best-effort scope creator from git. Optional enrichment only — never blocks init.
  // resolveScopeAuthorFromGit never throws; still strip author if a draft would fail schema
  // solely because of it (belt-and-suspenders so this feature cannot break plan).
  const author = resolveScopeAuthorFromGit();

  // Compute markers on a draft with an empty handoff.note so the note text itself can never be
  // mistaken for a marker payload.
  const baseSprint: SprintFile = {
    schemaVersion: 4,
    scope,
    title: input.title,
    status: 'planning',
    objective: input.objective,
    successCriteria: input.successCriteria,
    spec,
    clarifications: [],
    conventions: [],
    adrs: [],
    roadmap,
    ledger: [],
    previousSprint: null,
    activeSprint: null,
    debt: [],
    handoff: { nextAction: 'plan_sprint', nextTaskId: null, blockers: [], note: '', lastUpdated: today },
  };
  const draftSprint = attachAuthorIfValid(baseSprint, author);

  const markers = countClarificationMarkers(draftSprint);
  const openQuestionCount = draftSprint.spec?.openQuestions?.length ?? 0;
  // Markers are hard clarity gaps; non-empty openQuestions are also init-time clarify work
  // (docs: clarify drains openQuestions before the spec is treated as stable for planning).
  const nextAction: NextAction = markers > 0 || openQuestionCount > 0 ? 'clarify' : 'plan_sprint';
  const note = markers > 0
    ? `Scope initialized with ${markers} unresolved [NEEDS CLARIFICATION] marker(s); resolve them before planning.`
    : openQuestionCount > 0
      ? `Scope initialized with ${openQuestionCount} open question(s); resolve them via clarify before planning Sprint 1.`
      : 'Scope initialized (spec + roadmap); ready to plan Sprint 1.';

  const sprint: SprintFile = {
    ...draftSprint,
    handoff: { nextAction, nextTaskId: null, blockers: [], note, lastUpdated: today },
  };

  const plan: OperationPlan[] = [{ action: 'write', path: sprintJsonPath(scope), content: `${JSON.stringify(sprint, null, 2)}\n` }];
  return { sprint, plan };
}

/**
 * Attach optional author only when the resulting document still validates.
 * If author is the sole cause of shape failure, drop it — this feature must never break plan init.
 */
export function attachAuthorIfValid(base: SprintFile, author: ScopeAuthor | null): SprintFile {
  if (!author) return base;
  try {
    const candidate: SprintFile = { ...base, author };
    const issues = validateSprintFile(candidate, 'plan-init-draft');
    if (issues.length === 0) return candidate;
    const onlyAuthor = issues.every((issue) => issue.field === 'author' || issue.field.startsWith('author.'));
    if (onlyAuthor) return base;
    // Non-author issues on a draft we just built should be impossible for author attach;
    // still prefer writing without author rather than inventing a failure path here.
    return base;
  } catch {
    return base;
  }
}

/**
 * Sprint mode: materialize the next `activeSprint` from a lean sprint-plan file, mutating a deep
 * clone of the current sprint.json (mirrors record-evidence's clone approach). Writes only
 * sprint.json — kyro.json is untouched (the scope is already registered from init mode).
 */
export function buildPlanSprintPlan(scope: string, current: SprintFile, input: LeanSprintInput): { sprint: SprintFile; plan: OperationPlan[] } {
  const today = new Date().toISOString().slice(0, 10);
  const next = JSON.parse(JSON.stringify(current)) as SprintFile;

  const phases: Phase[] = input.phases.map((phaseInput) => {
    const tasks: Task[] = phaseInput.tasks.map((taskInput) => ({
      id: taskInput.id,
      title: taskInput.title,
      description: taskInput.description,
      files_to_touch: taskInput.files_to_touch,
      context: taskInput.context,
      acceptance_criteria: taskInput.acceptance_criteria,
      depends_on: taskInput.depends_on,
      scenario_refs: taskInput.scenario_refs,
      ...(taskInput.checks ? { checks: taskInput.checks } : {}),
      ...(taskInput.risk ? { risk: taskInput.risk } : {}),
      status: 'pending',
      evidence: null,
      verdict: null,
    }));
    return { id: phaseInput.id, title: phaseInput.title, objective: phaseInput.objective, status: 'pending', tasks };
  });

  const activeSprint: ActiveSprint = {
    n: input.sprint.n,
    slug: input.sprint.slug,
    title: input.sprint.title,
    objective: input.sprint.objective,
    status: 'planned',
    phases,
    emergentTasks: [],
    definitionOfDone: input.definitionOfDone,
    process: newSprintProcess(),
  };
  // Derived, never hardcoded: an all-pending sprint derives to "planned", not "executing" — hardcoding
  // "executing" here would make `kyro analyze`'s coherence check flag it immediately (known finding).
  activeSprint.status = deriveActiveSprintStatus(activeSprint);
  // Start of the sprint's git range. Omitted outside a repository or before the first commit;
  // planning never fails because of git.
  const gitStart = captureSprintGitStart();
  if (gitStart) activeSprint.git = gitStart;
  next.activeSprint = activeSprint;
  // Phase status needs the whole sprint: dependencies cross phases.
  const execution = executionByTaskId(next);
  for (const phase of activeSprint.phases) phase.status = derivePhaseStatus(phase, execution);

  // Merge scenarios into spec.scenarios by id: add new, replace existing. requirements/nonGoals/
  // openQuestions are preserved untouched (only scenarios changes in sprint mode).
  const scenarioMap = new Map<string, SpecScenario>((next.spec?.scenarios ?? []).map((scenario) => [scenario.id, scenario]));
  for (const scenario of input.scenarios) scenarioMap.set(scenario.id, scenario);
  next.spec = {
    requirements: next.spec?.requirements ?? [],
    scenarios: [...scenarioMap.values()],
    nonGoals: next.spec?.nonGoals ?? [],
    openQuestions: next.spec?.openQuestions ?? [],
  };

  const roadmapEntry = next.roadmap.sprints.find((entry) => entry.n === input.sprint.n);
  if (roadmapEntry) {
    roadmapEntry.state = 'active';
  } else {
    next.roadmap.sprints.push({
      n: input.sprint.n,
      slug: input.sprint.slug,
      title: input.sprint.title,
      state: 'active',
    });
    next.roadmap.plannedSprintCount = next.roadmap.sprints.filter((entry) => entry.state !== 'cancelled').length;
  }
  // Deliberate scope cut for this increment: sprint mode does not auto-transition debt[] items (e.g.
  // marking due debt "in_progress" the way the plan-sprint workflow does by hand). Debt is left as-is;
  // the agent/checker can transition it explicitly. Never dropped or reset either way.

  const markers = countClarificationMarkers(next);
  const nextAction: NextAction = markers > 0 ? 'clarify' : 'execute_task';
  const nextTaskId = markers > 0 ? null : nextExecutableTaskId(next);
  const note = markers > 0
    ? `Sprint ${input.sprint.n} planned with ${markers} unresolved [NEEDS CLARIFICATION] marker(s); resolve them before executing.`
    : `Sprint ${input.sprint.n} planned; ready to execute.`;
  next.handoff = { nextAction, nextTaskId, blockers: [], note, lastUpdated: today };

  const plan: OperationPlan[] = [{ action: 'write', path: sprintJsonPath(scope), content: `${JSON.stringify(next, null, 2)}\n` }];
  return { sprint: next, plan };
}

/**
 * Register the scope in the layered project state, then prove the state on disk is valid.
 *
 * The early return below used to skip the write entirely when the scope was already registered —
 * and with it, the normalization that `updateProjectStateLayers` performs. A workspace whose
 * project.json had been hand-authored (no `schemaVersion`, `principle` instead of `rule`, ...) but
 * already listed the scope therefore survived `plan` untouched, and the command still printed
 * "Scope initialized". `kyro doctor` failed on that same state a second later. Agents read the
 * success line, concluded Kyro had not written the files, and hand-patched them — which is exactly
 * the failure this command exists to prevent.
 *
 * Now the shape is verified on every run, whether or not a scope was added, and a bad state fails
 * the command instead of riding along under a success message.
 */
export function registerScopeInProjectState(scope: string): void {
  if (!scopeEntryFromDisk(scope)) {
    throw new KyroCoreError('INVALID_SPRINT_SHAPE', `The new scope "${scope}" has no valid matching sprint.json.`);
  }
  updateProjectStateLayers({ activeScope: scope });
  assertProjectStateIsValid();
}

/**
 * Fail closed when the project state on disk does not validate. Never report a successful plan on
 * top of state that `doctor` rejects — a green message over a red workspace is what sends agents
 * hand-editing.
 */
export function assertProjectStateIsValid(): void {
  const layers: { path: string; issues: ValidationIssue[] }[] = [];
  const shared = readJsonSafely(PROJECT_STATE_PATH);
  if (shared.exists && !shared.error) {
    layers.push({ path: PROJECT_STATE_PATH, issues: validateSharedProjectStateShape(shared.value, PROJECT_STATE_PATH) });
  }
  const local = readJsonSafely(LOCAL_STATE_PATH);
  if (local.exists && !local.error) {
    layers.push({ path: LOCAL_STATE_PATH, issues: validateLocalProjectStateShape(local.value, LOCAL_STATE_PATH) });
  }

  const broken = layers.filter((layer) => layer.issues.length > 0);
  if (broken.length === 0) return;

  const detail = broken
    .map((layer) => `${layer.path}: ${layer.issues.map((issue) => `${issue.field} ${issue.message}`).join('; ')}`)
    .join(' | ');
  throw new KyroCoreError(
    'INVALID_PROJECT_STATE',
    `sprint.json was written, but project state failed validation — ${detail}.`,
    'Run: npm install -g kyro-ai; from the project root run kyro install --scope workspace --init-workspace --yes to rewrite the managed fields. Do NOT hand-edit project.json or local.json — Kyro owns their shape.',
  );
}
