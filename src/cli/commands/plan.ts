import { buildNextTaskBrief, printNextTaskBrief } from './review';
import { applyPlan, printPlan } from '../fs';
import { parseLeanPlanInput, parseLeanSprintInput, readLeanPlanFile, requireNonEmptyString, requireRecord, resolvePlanScope } from '../core/lean-plan';
import { buildPlanInitPlan, buildPlanSprintPlan, registerScopeInProjectState } from '../core/plan-build';
import { readJsonSafely } from '../artifacts/json';
import { sprintJsonPath } from '../artifacts/paths';
import { asSprintFile, validateSprintFile } from '../artifacts/schema';
import { verifyWrittenSprint } from '../artifacts/load-sprint';
import { describeMissingGitCapture } from '../core/git-capture';
import { KyroCoreError } from '../core/errors';
import { dryRunFlag, flag, helpFlag, option, parseFlags, takeUnlessDashed, type FlagSpec } from '../core/flags';
import { allTasks, collectPlanAdvisories } from '../core/analysis';
import { collectPlanValidationWarnings, resolveValidation } from '../core/validation';
import { emitToolCommandRun } from '../core/trace';
import { readProjectState } from '../state';
import type { KyroProjectState, SprintFile } from '../types';
import { applyActivePlan, parseActivePlanInput, prepareActivePlan } from '../core/active-plan';
import type { ActivePlanChange, ActivePlanPreview } from '../core/active-plan';
import { canonicalJson, sha256 } from '../core/digest';
import { atomicReplace } from '../checkpoints/sprint-close';
import { assertSafePathSegment, withStateWriterLock } from '../pipeline/state-writer-lock';
import { setCliMachineResult } from '../core/cli-envelope';
import { processFloorAdvisory } from './doctor';

export interface PlanArgs {
  from: string;
  scope: string | null;
  dryRun: boolean;
  help: boolean;
  updateActive: boolean;
  roadmap: boolean;
  yes: boolean;
  digest: string | null;
}

/**
 * Mode is detected from scope state, not from the `--from` file shape: a scope with no sprint.json
 * yet is init mode; a scope with a valid sprint.json that has no active sprint and is ready
 * (handoff.nextAction is plan_sprint or await_scope_completion) is sprint mode. Both modes need a resolved scope first
 * (from --kyro-scope, or the lean file's own "scope" field for init mode), so that resolution
 * happens once, up front, before we know which mode we are in.
 */
export function runPlanCommand(rawArgs: string[]): void {
  const args = parsePlanArgs(rawArgs);
  if (args.help) {
    printPlanHelp();
    return;
  }
  if (!args.from) {
    throw new KyroCoreError('INVALID_INPUT', 'Usage: kyro plan --from <file> [--kyro-scope <scope>] [--dry-run]', 'Pass --from pointing at a lean plan JSON file (see docs/cli.md).');
  }

  const raw = readLeanPlanFile(args.from);
  const record = requireRecord(
    raw,
    '<root>',
    'Lean plan file must contain a JSON object (init mode: { scope?, title, objective, successCriteria, spec?, roadmap }; sprint mode: { sprint, phases, definitionOfDone, scenarios? }).',
  );
  const scope = resolvePlanScope(record, args.scope);
  if (args.updateActive && args.roadmap) throw new KyroCoreError('INVALID_INPUT', '--roadmap and --update-active cannot be combined.', 'Use the dedicated planned-roadmap writer separately from active-plan updates.');
  if (args.updateActive) {
    runActiveUpdate(raw, scope, args);
    return;
  }
  if (args.roadmap) {
    runRoadmapUpdate(raw, scope, args);
    return;
  }
  if (args.yes || args.digest) throw new KyroCoreError('INVALID_INPUT', '--yes and --digest are only valid with --update-active or --roadmap.');

  const state = readProjectState();
  if (!state) {
    throw new KyroCoreError(
      'INVALID_INPUT',
      'Kyro workspace not initialized (no project state).',
      'Run: kyro install --init-workspace',
    );
  }

  const existing = readJsonSafely(sprintJsonPath(scope));
  if (!existing.exists && record.phases !== undefined && record.roadmap === undefined) {
    runPlanStandardMode(record, scope, args, state);
    return;
  }
  if (!existing.exists) {
    runPlanInitMode(raw, scope, args, state);
    return;
  }
  if (existing.error) {
    throw new KyroCoreError('INVALID_JSON', `sprint.json for "${scope}" is invalid JSON (${existing.error}).`, 'Fix invalid JSON or restore from an archive snapshot.');
  }
  const shapeIssues = validateSprintFile(existing.value, `${scope}/sprint.json`);
  if (shapeIssues.length > 0) {
    const detail = shapeIssues.map((issue) => `${issue.field} ${issue.message}`).join('; ');
    throw new KyroCoreError('INVALID_SPRINT_SHAPE', `Cannot plan for "${scope}": sprint.json has shape drift — ${detail}.`, 'Fix sprint.json shape first (kyro repair may help).');
  }
  const currentSprint = asSprintFile(existing.value)!;
  const oneCall = record.phases !== undefined && record.roadmap === undefined && record.title !== undefined;
  if (oneCall && currentSprint.activeSprint !== null) {
    finishStandardActivation(record, scope, currentSprint, args);
    return;
  }
  if (currentSprint.activeSprint !== null) {
    throw new KyroCoreError(
      'SPRINT_ALREADY_ACTIVE',
      `Scope "${scope}" already has an active sprint (N ${currentSprint.activeSprint.n}).`,
      'Close it with kyro close-sprint before planning the next sprint.',
    );
  }
  if (currentSprint.handoff.nextAction !== 'plan_sprint' && currentSprint.handoff.nextAction !== 'await_scope_completion') {
    throw new KyroCoreError(
      'NOT_READY_TO_PLAN',
      `Scope "${scope}" is not ready to plan a sprint (nextAction=${currentSprint.handoff.nextAction}).`,
      planRemedy(currentSprint, scope),
    );
  }
  runPlanSprintMode(raw, scope, currentSprint, args, state);
}

function runActiveUpdate(raw: unknown, scope: string, args: PlanArgs): void {
  if (args.dryRun && (args.yes || args.digest)) throw new KyroCoreError('INVALID_INPUT', 'Preview with --dry-run, or apply with --digest and --yes; not both.');
  if (!args.dryRun && (!args.yes || !args.digest)) {
    throw new KyroCoreError('CONFIRMATION_REQUIRED', 'Active plan updates require a reviewed digest and --yes.', 'First run plan --update-active --from <file> --kyro-scope <scope> --dry-run --json.');
  }
  const input = parseActivePlanInput(raw);
  const preview = args.dryRun ? prepareActivePlan(scope, input) : applyActivePlan(scope, input, args.digest!);
  const phase = args.dryRun ? 'preview' : preview.changes.length ? 'applied' : 'noop';
  const { projected, ...details } = preview;
  const warnings = [...collectPlanValidationWarnings(allTasks(projected.activeSprint!)), ...collectPlanAdvisories(projected)];
  setCliMachineResult(phase, { ...details, outcome: phase, mode: 'update-active',
    requiresConfirmation: args.dryRun && preview.changes.length > 0,
    affectedFiles: phase === 'applied' ? [sprintJsonPath(scope)] : [], nextAction: projected.handoff.nextAction, warnings });
  printActivePlanImpact(preview, phase);
  for (const warning of warnings) console.log(`⚠ ${warning}`);
  if (args.dryRun) console.log('Dry run complete. No files changed.');
}

/** Reviewer-facing impact report: behavior first, then lost approvals and what must be revalidated. */
function printActivePlanImpact(preview: ActivePlanPreview, phase: string): void {
  const contract = new Set([...preview.changedRequirementIds, ...preview.changedScenarioIds]);
  const invalidated = new Set(preview.invalidatedTaskIds);
  const isDerived = (change: ActivePlanChange): boolean => change.target === 'activeSprint' || change.target === 'handoff'
    || change.target.startsWith('phase:') || (invalidated.has(change.target) && (change.field === 'verdict' || change.field === 'status'));
  const behavior = preview.changes.filter((change) => contract.has(change.target) && (change.field === 'requirement' || change.field === 'scenario'));
  const derived = preview.changes.filter(isDerived);
  const definitions = preview.changes.filter((change) => !behavior.includes(change) && !derived.includes(change));
  const section = (title: string, lines: string[]): void => {
    if (!lines.length) return;
    console.log(title);
    for (const line of lines) console.log(`  ${line}`);
  };
  console.log(`Active Sprint ${preview.sprint.n} update (${phase}): ${preview.changes.length} change(s). Reason: ${preview.reason}`);
  section('Behavior changes:', behavior.map((change) => {
    const label = `${change.target} ${change.field}`;
    if (change.before === null) return `${label} added: ${describeContract(change.after)}`;
    if (change.after === null) return `${label} removed: ${describeContract(change.before)}`;
    return `${label}: ${describeContract(change.before)} → ${describeContract(change.after)}`;
  }));
  section('Task definition changes:', definitions.map((change) => `${change.target}.${change.field}: ${JSON.stringify(change.before)} → ${JSON.stringify(change.after)}`));
  if (preview.invalidatedTaskIds.length) console.log(`Approvals invalidated (verdict cleared): ${preview.invalidatedTaskIds.join(', ')}`);
  section('Revalidate:', preview.taskImpact.map(({ taskId, cause, via }) => `${taskId} — ${
    cause === 'edited' ? `definition edited (${via.join(', ')})` : cause === 'scenario' ? `scenario changed (${via.join(', ')})` : `depends on ${via.join(', ')}`}`));
  if (!preview.taskImpact.length) console.log('Revalidate: none');
  if (preview.retainedEvidenceTaskIds.length) console.log(`Evidence kept for reference only (not renewed approval): ${preview.retainedEvidenceTaskIds.join(', ')}`);
  if (derived.length) console.log(`Derived state: ${derived.length} phase/sprint/handoff/task-status update(s)`);
  console.log(`Digest: ${preview.digest}`);
}

function describeContract(value: unknown): string {
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const row = value as Record<string, unknown>;
  if (typeof row.statement === 'string') return JSON.stringify(row.statement);
  if (typeof row.given === 'string') return `Given ${row.given}; When ${row.when}; Then ${row.then}`;
  return JSON.stringify(value);
}

/**
 * A completed scope is not a dead end: reopening it is the lawful, auditable route back to planning,
 * so the remedy names that route instead of leaving the user to a manual edit or a recovery flow.
 */
interface RoadmapPlanInput {
  scope?: string;
  reason: string;
  updates: Array<{ n: number; title: string }>;
  add: Array<{ slug: string; title: string }>;
  cancel: number[];
  order?: number[];
}

interface RoadmapPlanPreview { digest: string; changes: Array<{ target: string; field: string; before: unknown; after: unknown }>; projected: SprintFile }

function runRoadmapUpdate(raw: unknown, scope: string, args: PlanArgs): void {
  if (args.dryRun && (args.yes || args.digest)) throw new KyroCoreError('INVALID_INPUT', 'Preview with --dry-run, or apply with --digest and --yes; not both.');
  if (!args.dryRun && (!args.yes || !args.digest)) {
    throw new KyroCoreError('CONFIRMATION_REQUIRED', 'Roadmap updates require a reviewed digest and --yes.', 'First run plan --roadmap --from <file> --kyro-scope <scope> --dry-run --json.');
  }
  const input = parseRoadmapPlanInput(raw);
  const preview = args.dryRun ? prepareRoadmapPlan(scope, input) : applyRoadmapPlan(scope, input, args.digest!);
  const phase = args.dryRun ? 'preview' : preview.changes.length ? 'applied' : 'noop';
  setCliMachineResult(phase, { digest: preview.digest, changes: preview.changes, outcome: phase, mode: 'roadmap',
    requiresConfirmation: args.dryRun && preview.changes.length > 0, affectedFiles: phase === 'applied' ? [sprintJsonPath(scope)] : [] });
  console.log(`Roadmap update (${phase}): ${preview.changes.length} change(s). Digest: ${preview.digest}`);
  if (args.dryRun) console.log('Dry run complete. No files changed.');
}

function parseRoadmapPlanInput(raw: unknown): RoadmapPlanInput {
  const root = requireRecord(raw, '<root>', 'Roadmap input must be an object { scope?, reason, updates?, add?, cancel?, order? }.');
  for (const key of Object.keys(root)) if (!['scope', 'reason', 'updates', 'add', 'cancel', 'order'].includes(key)) throw new KyroCoreError('INVALID_INPUT', `Roadmap input field "${key}" is not editable.`);
  const scope = root.scope === undefined ? undefined : requireNonEmptyString(root.scope, 'scope');
  const reason = requireNonEmptyString(root.reason, 'reason');
  const positiveN = (value: unknown, field: string): number => {
    if (!Number.isSafeInteger(value) || (value as number) < 1) throw new KyroCoreError('INVALID_INPUT', `${field} must be a positive integer.`);
    return value as number;
  };
  const updates = root.updates === undefined ? [] : (() => {
    if (!Array.isArray(root.updates)) throw new KyroCoreError('INVALID_INPUT', 'updates must be an array.');
    return root.updates.map((value, index) => { const row = requireRecord(value, `updates[${index}]`, 'Each update must be { n, title }.');
      if (Object.keys(row).some((key) => !['n', 'title'].includes(key))) throw new KyroCoreError('INVALID_INPUT', `updates[${index}] may only contain n and title.`);
      return { n: positiveN(row.n, `updates[${index}].n`), title: requireNonEmptyString(row.title, `updates[${index}].title`) }; });
  })();
  const add = root.add === undefined ? [] : (() => {
    if (!Array.isArray(root.add)) throw new KyroCoreError('INVALID_INPUT', 'add must be an array.');
    return root.add.map((value, index) => { const row = requireRecord(value, `add[${index}]`, 'Each add must be { slug, title }.');
      if (Object.keys(row).some((key) => !['slug', 'title'].includes(key))) throw new KyroCoreError('INVALID_INPUT', `add[${index}] may only contain slug and title.`);
      const slug = requireNonEmptyString(row.slug, `add[${index}].slug`); assertSafePathSegment(slug, 'Roadmap slug');
      return { slug, title: requireNonEmptyString(row.title, `add[${index}].title`) }; });
  })();
  const list = (value: unknown, field: string): number[] => { if (!Array.isArray(value)) throw new KyroCoreError('INVALID_INPUT', `${field} must be an array of positive sprint numbers.`); return value.map((n, index) => positiveN(n, `${field}[${index}]`)); };
  const cancel = root.cancel === undefined ? [] : list(root.cancel, 'cancel');
  const order = root.order === undefined ? undefined : list(root.order, 'order');
  for (const [label, values] of [['updates', updates.map((entry) => entry.n)], ['cancel', cancel], ['order', order ?? []]] as const) {
    if (new Set(values).size !== values.length) throw new KyroCoreError('INVALID_INPUT', `${label} contains duplicate sprint numbers.`);
  }
  if (!updates.length && !add.length && !cancel.length && !order?.length) throw new KyroCoreError('INVALID_INPUT', 'Roadmap update must include updates, add, cancel, or order.');
  return { ...(scope === undefined ? {} : { scope }), reason, updates, add, cancel, ...(order === undefined ? {} : { order }) };
}

function prepareRoadmapPlan(scope: string, input: RoadmapPlanInput): RoadmapPlanPreview {
  assertSafePathSegment(scope, 'Scope');
  if (input.scope !== undefined && input.scope !== scope) throw new KyroCoreError('INVALID_INPUT', 'Roadmap input scope does not match --kyro-scope.');
  const path = sprintJsonPath(scope); const read = readJsonSafely(path);
  const issues = read.exists && !read.error ? validateSprintFile(read.value, path) : [];
  const current = read.exists && !read.error && issues.length === 0 ? asSprintFile(read.value) : null;
  if (!current) throw new KyroCoreError('INVALID_SPRINT_SHAPE', `Cannot update roadmap: ${read.error ?? (issues.map((issue) => `${issue.field} ${issue.message}`).join('; ') || 'missing sprint.json')}.`, 'Run doctor; do not edit managed state by hand.');
  if (current.retirement || current.completion || current.handoff.nextAction === 'done') throw new KyroCoreError('NOT_READY_TO_PLAN', `Scope ${scope} is closed or retired; its roadmap is immutable.`);
  const next = JSON.parse(JSON.stringify(current)) as SprintFile;
  const changes: RoadmapPlanPreview['changes'] = [];
  const change = (target: string, field: string, before: unknown, after: unknown): boolean => { if (canonicalJson(before) === canonicalJson(after)) return false; changes.push({ target, field, before, after }); return true; };
  const byN = new Map(next.roadmap.sprints.map((entry) => [entry.n, entry]));
  const planned = (n: number, action: string) => { const entry = byN.get(n); if (!entry) throw new KyroCoreError('INVALID_INPUT', `Roadmap sprint ${n} does not exist.`); if (entry.state !== 'planned') throw new KyroCoreError('INVALID_INPUT', `Roadmap sprint ${n} is ${entry.state}, so ${action} is allowed only for planned entries.`, 'Closed and active sprint identities are immutable.'); return entry; };
  for (const update of input.updates) { const entry = planned(update.n, 'retitle'); if (change(`roadmap.sprints[n=${entry.n}]`, 'title', entry.title, update.title)) entry.title = update.title; }
  for (const n of input.cancel) { const entry = planned(n, 'cancel'); if (change(`roadmap.sprints[n=${entry.n}]`, 'state', entry.state, 'cancelled')) entry.state = 'cancelled'; }
  let nextN = Math.max(0, ...next.roadmap.sprints.map((entry) => entry.n)) + 1;
  for (const item of input.add) { if (next.roadmap.sprints.some((entry) => entry.slug === item.slug)) throw new KyroCoreError('INVALID_INPUT', `Roadmap slug "${item.slug}" already exists.`); const entry = { n: nextN++, slug: item.slug, title: item.title, state: 'planned' }; next.roadmap.sprints.push(entry); byN.set(entry.n, entry); changes.push({ target: 'roadmap.sprints', field: 'add', before: null, after: entry }); }
  const remainingPlanned = next.roadmap.sprints.filter((entry) => entry.state === 'planned');
  if (input.order) { if (input.order.length !== remainingPlanned.length || input.order.some((n) => !remainingPlanned.some((entry) => entry.n === n))) throw new KyroCoreError('INVALID_INPUT', 'order must contain each remaining planned sprint exactly once.'); const ordered = input.order.map((n) => byN.get(n)!); const stable = next.roadmap.sprints.filter((entry) => entry.state !== 'planned'); const reordered = [...stable, ...ordered]; if (change('roadmap.sprints', 'presentationOrder', next.roadmap.sprints, reordered)) next.roadmap.sprints = reordered; }
  const count = next.roadmap.sprints.filter((entry) => entry.state !== 'cancelled').length;
  if (change('roadmap', 'plannedSprintCount', next.roadmap.plannedSprintCount, count)) next.roadmap.plannedSprintCount = count;
  const shapeIssues = validateSprintFile(next, path); if (shapeIssues.length) throw new KyroCoreError('BLOCKING_FINDINGS', shapeIssues.map((issue) => `${issue.field}: ${issue.message}`).join('; '), 'Correct the roadmap input; no state was written.');
  const project = readProjectState();
  return { digest: sha256({ kind: 'roadmap-plan-update', state: current, input, project: project?.scopes.find((entry) => entry.id === scope) ?? null }), changes, projected: next };
}

function applyRoadmapPlan(scope: string, input: RoadmapPlanInput, digest: string): RoadmapPlanPreview {
  return withStateWriterLock(() => { const preview = prepareRoadmapPlan(scope, input); if (preview.digest !== digest) throw new KyroCoreError('STATE_DIVERGED', 'Roadmap preview is stale or belongs to another input.', 'Re-run plan --roadmap --dry-run and approve the new digest.'); if (!preview.changes.length) return preview; preview.projected.handoff.lastUpdated = new Date().toISOString(); atomicReplace(sprintJsonPath(scope), `${JSON.stringify(preview.projected, null, 2)}\n`); const written = readJsonSafely(sprintJsonPath(scope)); if (!written.exists || written.error || sha256(written.value) !== sha256(preview.projected)) throw new KyroCoreError('STATE_DIVERGED', 'Roadmap update failed post-write verification.', 'Inspect the current state before retrying.'); emitToolCommandRun(scope, 'cli', 'plan', { mode: 'roadmap', digest, reason: input.reason }); return preview; });
}

function planRemedy(sprint: SprintFile, scope: string): string {
  if (sprint.retirement) return 'This scope is retired and terminal. Plan the follow-on work in a new scope.';
  if (sprint.completion) return `This scope is explicitly completed. Run kyro scope reopen --kyro-scope ${scope} --reason "<why>" --yes to return it to planning.`;
  return 'Resolve the current handoff first (e.g. clarify; done means the scope is complete).';
}

function runPlanInitMode(raw: unknown, scope: string, args: PlanArgs, state: KyroProjectState): void {
  const input = parseLeanPlanInput(raw, scope);
  const { sprint, plan } = buildPlanInitPlan(input.scope, input);
  printPlan(`Initialize scope "${input.scope}" (init mode)`, plan);
  const requirementCount = sprint.spec?.requirements.length ?? 0;

  if (args.dryRun) {
    setCliMachineResult('preview', { outcome: 'preview', mode: 'init', scope: input.scope, requirements: requirementCount, sprints: sprint.roadmap.sprints.length, affectedFiles: [], requiresConfirmation: false, nextAction: sprint.handoff.nextAction });
    console.log('Dry run complete. No files changed.');
    return;
  }

  emitToolCommandRun(input.scope, 'cli', 'plan', { mode: 'init' });
  applyPlan(plan);

  verifyWrittenSprint(input.scope, 'plan');

  registerScopeInProjectState(input.scope);

  setCliMachineResult('applied', { outcome: 'applied', mode: 'init', scope: input.scope, activeScope: input.scope, requirements: requirementCount, sprints: sprint.roadmap.sprints.length, affectedFiles: [sprintJsonPath(input.scope)], requiresConfirmation: false, nextAction: sprint.handoff.nextAction });
  console.log(`Scope "${input.scope}" initialized: ${requirementCount} requirement(s), ${sprint.roadmap.sprints.length} sprint(s) planned. Next action: ${sprint.handoff.nextAction}.`);
}

/**
 * A standard scope: one call creates it and plans its only sprint. The roadmap is derived, so the
 * scope reaches disk once, already planned. Open questions would be skipped by that shortcut.
 */
function parseStandardPlan(record: Record<string, unknown>, scope: string) {
  const title = record.title;
  const input = parseLeanPlanInput({
    ...record,
    successCriteria: record.successCriteria ?? record.definitionOfDone,
    roadmap: { plannedSprintCount: 1, sprints: [{ n: 1, slug: scope, title }] },
  }, scope);
  if (input.spec.openQuestions.length > 0) {
    throw new KyroCoreError('INVALID_INPUT', 'A one-call plan cannot carry open questions.', 'Answer them first, or create the scope with a roadmap and resolve them with kyro clarify.');
  }
  const sprintInput = {
    definitionOfDone: input.successCriteria,
    ...record,
    sprint: record.sprint ?? { n: 1, slug: scope, title: input.title, objective: input.objective },
  };
  return { input, sprintInput };
}

function runPlanStandardMode(record: Record<string, unknown>, scope: string, args: PlanArgs, state: KyroProjectState): void {
  const { input, sprintInput } = parseStandardPlan(record, scope);
  const { sprint: empty } = buildPlanInitPlan(scope, input);
  runPlanSprintMode(sprintInput, scope, empty, args, state);
  if (!args.dryRun) registerScopeInProjectState(scope);
}

/**
 * The same one-call plan again: an earlier run wrote the scope and stopped before activating it.
 * Only an untouched sprint holding exactly this plan qualifies; anything else is someone's work.
 */
function finishStandardActivation(record: Record<string, unknown>, scope: string, current: SprintFile, args: PlanArgs): void {
  const { input, sprintInput } = parseStandardPlan(record, scope);
  const empty: SprintFile = { ...current, activeSprint: null, ledger: [], roadmap: { ...current.roadmap, sprints: [] } };
  const planned = current.ledger.length === 0 ? buildPlanSprintPlan(scope, empty, parseLeanSprintInput(sprintInput, empty)).sprint.activeSprint! : null;
  const contract = (sprint: SprintFile['activeSprint'], rest: unknown) => canonicalJson([sprint!.n, sprint!.slug, sprint!.title, sprint!.objective, sprint!.phases, sprint!.definitionOfDone, rest]);
  if (!planned || contract(current.activeSprint, [current.title, current.objective, current.successCriteria]) !== contract(planned, [input.title, input.objective, input.successCriteria])) {
    throw new KyroCoreError('SPRINT_ALREADY_ACTIVE', `Scope "${scope}" already exists with a different or started sprint.`, `Work on it with --kyro-scope ${scope}, or give the new plan another "scope" name.`);
  }
  if (!args.dryRun) registerScopeInProjectState(scope);
  setCliMachineResult(args.dryRun ? 'preview' : 'noop', { outcome: args.dryRun ? 'preview' : 'noop', mode: 'sprint', scope, sprint: planned.n, nextAction: current.handoff.nextAction, affectedFiles: [] });
  console.log(`Scope "${scope}" already holds this plan${args.dryRun ? '' : ' and is now the active scope'}. Next action: ${current.handoff.nextAction}.`);
}

function runPlanSprintMode(raw: unknown, scope: string, currentSprint: SprintFile, args: PlanArgs, state: KyroProjectState): void {
  const input = parseLeanSprintInput(raw, currentSprint);
  const { sprint, plan } = buildPlanSprintPlan(scope, currentSprint, input);
  printPlan(`Plan Sprint ${input.sprint.n} for scope "${scope}" (sprint mode)`, plan);
  const gitStart = sprint.activeSprint?.git ?? null;
  const gitOutcome = gitStart
    ? { recorded: true as const, branch: gitStart.branch, startCommit: gitStart.startCommit }
    : { recorded: false as const, reason: describeMissingGitCapture() };
  console.log(gitOutcome.recorded
    ? `Git start: ${gitOutcome.branch ?? 'detached HEAD'} @ ${gitOutcome.startCommit.slice(0, 12)}`
    : `Git start: not recorded (${gitOutcome.reason}).`);
  // Printed at plan time: an agent may start Task 1 without ever reading a task pack.
  const validationPolicy = resolveValidation([]).policy;
  console.log(`Validation policy: ${validationPolicy}`);
  const warnings = [...collectPlanValidationWarnings(allTasks(sprint.activeSprint!)), ...collectPlanAdvisories(sprint)];
  // About the team's runtimes, not the plan, so it stays out of `warnings`.
  const floorAdvisory = processFloorAdvisory();
  const advisories = floorAdvisory ? [floorAdvisory] : [];
  for (const warning of [...warnings, ...advisories]) console.log(`⚠ ${warning}`);

  if (args.dryRun) {
    setCliMachineResult('preview', { outcome: 'preview', mode: 'sprint', scope, sprint: input.sprint.n, validationPolicy, git: gitOutcome, warnings, advisories });
    console.log('Dry run complete. No files changed.');
    return;
  }

  emitToolCommandRun(scope, 'cli', 'plan', { mode: 'sprint' });
  applyPlan(plan);

  verifyWrittenSprint(scope, 'plan');

  const active = sprint.activeSprint!;
  const phaseCount = active.phases.length;
  const taskCount = active.phases.reduce((sum, phase) => sum + phase.tasks.length, 0);
  const nextTask = buildNextTaskBrief(sprint);
  setCliMachineResult('applied', { nextTask, outcome: 'applied', mode: 'sprint', scope, sprint: active.n, validationPolicy, phases: phaseCount, tasks: taskCount, nextAction: sprint.handoff.nextAction, git: gitOutcome, warnings, advisories });
  console.log(`Sprint ${active.n} planned for "${scope}": ${phaseCount} phase(s), ${taskCount} task(s). Next action: ${sprint.handoff.nextAction}.`);
  printNextTaskBrief(nextTask);
}

const planValue = takeUnlessDashed((flagName) => new KyroCoreError('INVALID_INPUT', `${flagName} requires a value`));
const planOption = (name: string, apply: (args: PlanArgs, value: string) => void): FlagSpec<PlanArgs> => option([name], planValue, apply, true);

const PLAN_FLAGS: readonly FlagSpec<PlanArgs>[] = [
  helpFlag(),
  dryRunFlag(),
  planOption('--from', (a, v) => { a.from = v; }),
  planOption('--kyro-scope', (a, v) => { a.scope = v; }),
  flag(['--update-active'], (a: PlanArgs) => { a.updateActive = true; }),
  flag(['--roadmap'], (a: PlanArgs) => { a.roadmap = true; }),
  flag(['--yes', '--confirm'], (a: PlanArgs) => { a.yes = true; }),
  planOption('--digest', (a, v) => { a.digest = v; }),
];

function parsePlanArgs(rawArgs: string[]): PlanArgs {
  const args: PlanArgs = { from: '', scope: null, dryRun: false, help: false, updateActive: false, roadmap: false, yes: false, digest: null };
  parseFlags(PLAN_FLAGS, rawArgs, args, (arg) => {
    throw new KyroCoreError('INVALID_INPUT', `Unknown plan option: ${arg}`);
  });
  if (args.digest !== null && !/^[a-f0-9]{64}$/.test(args.digest)) throw new KyroCoreError('INVALID_INPUT', '--digest must be a lowercase SHA-256 digest.');
  return args;
}

function printPlanHelp(): void {
  console.log(`Usage: kyro plan --from <file> [--kyro-scope <scope>] [--dry-run]
  kyro plan --update-active --from <file> --kyro-scope <scope> --dry-run --json
  kyro plan --update-active --from <file> --kyro-scope <scope> --digest <sha256> --yes --json
  kyro plan --roadmap --from <file> --kyro-scope <scope> (--dry-run | --digest <sha256> --yes) --json

Explicit --update-active edits existing tasks in the current unclosed sprint of an open scope.
Preview first; apply requires the exact digest and --yes. Closed/archived tasks are immutable.
Input: { scope?, sprint: { n, slug }, reason, tasks?: [{ id, title?, description?, context?,
  acceptance_criteria?, files_to_touch?, depends_on?, scenario_refs?, checks? } | { id, action: "cancel", reason }],
  requirements?: [{ id, statement, priority?, rationale? } | { id, action: "remove" }],
  scenarios?: [{ id, requirement, given, when, then }] }
Removing a requirement automatically removes its live scenarios and requires the same request to cancel every live task consuming them. No task additions or lifecycle fields are accepted.
Changes invalidate affected task/dependent verdicts atomically; cancellations retain any prior evidence as history.
Revalidate, record new evidence and review; optional QA is not automatically introduced.
A retry after a successful update needs a new preview (no persistent update receipts).

--roadmap is a separate digest-protected writer for planned roadmap entries only. Input:
{ reason, updates?: [{ n, title }], add?: [{ slug, title }], cancel?: [n], order?: [n] }.
It never changes closed or active entries; additions receive the next unused n. The order field contains
exactly the remaining planned n values and controls only their presentation. Cancelled entries remain
as cancelled history and are excluded from plannedSprintCount and future materialization.

Two default modes, auto-detected from the resolved scope's state (not from the --from file shape):
  - init mode: no sprint.json yet for the scope. Materializes the scope's initial sprint.json
    (spec + roadmap, activeSprint: null). The sprint file defines the scope, and local.json sets
    activeScope to the initialized scope. When git user.name and/or a valid user.email is set, writes optional
    sprint.json.author { name?, email?, source: "git", capturedAt } with usable fields only
    (malformed email dropped). Omits author when nothing usable remains. Never blocks init —
    author is best-effort only. Not accepted from the lean file (machine identity at write time).
  - sprint mode: sprint.json exists, activeSprint is null, and handoff.nextAction is "plan_sprint"
    or "await_scope_completion" (invoking plan explicitly chooses scope expansion).
    Materializes the next activeSprint (phases/tasks all pending) from a lean sprint-plan file.
    Refuses with SPRINT_ALREADY_ACTIVE if a sprint is already active, or NOT_READY_TO_PLAN if the
    handoff isn't at plan_sprint or await_scope_completion. Writes only sprint.json (preserves existing author).
Both modes are tool-owned and validated, so the agent never hand-writes the full v4 document.

A standard scope (one sprint, no roadmap) is created and planned in one call: when the scope has no
sprint.json and the file has "phases" but no "roadmap", pass { scope, title, objective, phases,
definitionOfDone } (successCriteria, spec, sprint and scenarios are optional).

Init-mode lean plan file shape:
  {
    "scope": "kebab-case-scope",
    "title": "Human title",
    "objective": "One sentence.",
    "successCriteria": ["...", "..."],
    "spec": {
      "requirements": [{ "id": "R1", "statement": "...", "priority": "must", "rationale": "..." }],
      "nonGoals": ["..."],
      "openQuestions": ["..."]
    },
    "roadmap": {
      "plannedSprintCount": 2,
      "sizingRationale": "...",
      "sprints": [{ "n": 1, "slug": "...", "title": "..." }]
    }
  }

Sprint-mode lean plan file shape (--kyro-scope required; no "scope" field in the file):
  {
    "sprint": { "n": 1, "slug": "artifact-standard", "title": "Artifact standard", "objective": "One sentence." },
    "phases": [
      { "id": "P1", "title": "Phase title", "objective": "Phase objective",
        "tasks": [
          { "id": "T1.1", "title": "...", "description": "...", "files_to_touch": ["src/x.rs"],
            "context": "...", "acceptance_criteria": ["...", "..."], "depends_on": [], "scenario_refs": [] }
        ] }
    ],
    "definitionOfDone": ["...", "..."],
    "scenarios": [ { "id": "S1", "requirement": "R1", "given": "...", "when": "...", "then": "..." } ]
  }
sprint.n must equal (max sprint.ledger[].n) + 1, or 1 if the ledger is empty. scenarios[].requirement
must reference an existing spec.requirements[].id; task scenario_refs must reference an existing
scenario id (existing spec.scenarios or this file's scenarios).`);
}
