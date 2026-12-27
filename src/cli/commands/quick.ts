import { applyPlan } from '../fs';
import { scopeRoot, sprintJsonPath } from '../artifacts/paths';
import { readSprintCloseCheckpoint } from '../checkpoints/sprint-close';
import { loadScopeSprint, verifyWrittenSprint } from '../artifacts/load-sprint';
import { isTrusted, describeDefinitions } from '../core/check-trust';
import { setCliMachineResult } from '../core/cli-envelope';
import { KyroCoreError, oneLine } from '../core/errors';
import { flag, helpFlag, option, parseFlags, takeNonEmptyUnlessDashed, type FlagSpec } from '../core/flags';
import { buildPlanInitPlan, buildPlanSprintPlan, assertProjectStateIsValid } from '../core/plan-build';
import { isProcessV2, isQuick, newSprintProcess } from '../core/process';
import { CHECK_SPEC, chooseScope, readContract, scopeToKeepActive, type QuickContract } from '../core/quick-contract';
import { resolveScope } from '../core/scope-resolution';
import { emitToolCommandRun } from '../core/trace';
import { collectPlanValidationWarnings } from '../core/validation';
import { escapeInvisible, printableBlock } from '../core/validation-checks';
import { printCommandHelp } from '../help';
import { withStateWriterLock } from '../pipeline/state-writer-lock';
import { readProjectState, updateProjectStateLayers } from '../state';
import type { ActiveSprint, LoadedChecks, SprintFile } from '../types';

/** `kyro quick`: a small change as one scope, one sprint and one task, in the ordinary format. */

export interface QuickArgs {
  action: string;
  scope: string | null;
  objective: string;
  criteria: string[];
  checks: string[];
  files: string[];
  notes: string | null;
  yes: boolean;
  help: boolean;
}

export async function runQuickCommand(rawArgs: string[]): Promise<void> {
  const args = parseQuickArgs(rawArgs);
  if (args.help || !args.action) {
    printCommandHelp('quick');
    return;
  }
  // Much of what these print comes from the repository; no control sequence reaches the terminal.
  const original = console.log;
  console.log = (...values: unknown[]) => original(...values.map((value) => typeof value === 'string' ? printableBlock(value) : value));
  try {
    if (args.action === 'start') withStateWriterLock(() => start(args));
    else if (args.action === 'grow') withStateWriterLock(() => grow(args));
    else if (args.action === 'finish') await (require('./quick-finish') as typeof import('./quick-finish')).runQuickFinish(args);
    else throw new KyroCoreError('UNKNOWN_SUBCOMMAND', `Unknown quick subcommand: ${args.action}.`, 'Use start, finish or grow.');
  } catch (error) {
    if (!(error instanceof KyroCoreError)) throw error;
    throw new KyroCoreError(error.code, printableBlock(error.message), error.remedy && printableBlock(error.remedy));
  } finally {
    console.log = original;
  }
}

function start(args: QuickArgs): void {
  if (args.yes || args.notes !== null) throw new KyroCoreError('INVALID_INPUT', '--yes and --notes apply only to kyro quick finish.');
  if (!readProjectState()) throw new KyroCoreError('INVALID_INPUT', 'Kyro workspace not initialized (no project state).', 'Run: kyro install --init-workspace');
  const { contract, loaded } = readContract(args.objective, args.criteria, args.checks, args.files);
  const { scope, existing } = chooseScope(args.scope, contract);
  const keep = scopeToKeepActive(scope);
  let sprint = existing;
  if (!sprint) {
    sprint = buildQuickSprint(scope, contract);
    emitToolCommandRun(scope, 'cli', 'quick start', {});
    applyPlan([{ action: 'write', path: sprintJsonPath(scope), content: `${JSON.stringify(sprint, null, 2)}\n` }]);
    verifyWrittenSprint(scope, 'quick start');
    interruptForTest('scope');
  }
  updateProjectStateLayers({ activeScope: keep });
  assertProjectStateIsValid();
  report(scope, sprint, contract, loaded, existing !== null);
}

function buildQuickSprint(scope: string, contract: QuickContract): SprintFile {
  const title = contract.objective.length > 72 ? `${contract.objective.slice(0, 69)}...` : contract.objective;
  const done = ['Every acceptance criterion is met.'];
  const { sprint: empty } = buildPlanInitPlan(scope, {
    scope, title, objective: contract.objective, successCriteria: contract.criteria,
    spec: { requirements: [], nonGoals: [], openQuestions: [] },
    roadmap: { plannedSprintCount: 1, sizingRationale: 'Quick change.', sprints: [{ n: 1, slug: 'quick', title }] },
  });
  const { sprint } = buildPlanSprintPlan(scope, empty, {
    sprint: { n: 1, slug: 'quick', title, objective: contract.objective },
    phases: [{ id: 'P1', title: 'Change', objective: contract.objective, tasks: [{
      id: 'T1', title, description: contract.objective, context: 'Quick change.', files_to_touch: contract.files,
      acceptance_criteria: contract.criteria, depends_on: [], scenario_refs: [], checks: contract.checks,
    }] }],
    definitionOfDone: done,
    scenarios: [],
  });
  sprint.activeSprint!.process = newSprintProcess('quick');
  return sprint;
}

function report(scope: string, sprint: SprintFile, contract: QuickContract, loaded: LoadedChecks, resumed: boolean): void {
  const covered = new Set(contract.checks.flatMap((check) => check.covers ?? []));
  const uncovered = contract.criteria.map((_, index) => index + 1).filter((position) => !covered.has(position));
  const trusted = isTrusted(loaded);
  const next = `kyro quick finish --kyro-scope ${scope} --yes`;
  const warnings = collectPlanValidationWarnings(sprint.activeSprint!.phases.flatMap((phase) => phase.tasks));
  setCliMachineResult(resumed ? 'noop' : 'applied', {
    outcome: resumed ? 'noop' : 'applied', scope, taskId: 'T1', level: 'quick', uncoveredCriteria: uncovered,
    checksTrusted: trusted, affectedFiles: resumed ? [] : [sprintJsonPath(scope)], requiresConfirmation: false, nextCommand: next, warnings,
  });
  console.log(`Quick change ${scope}${resumed ? ' (already started)' : ''}: 1 task, ${contract.criteria.length} criteria, checks ${contract.checks.map((check) => check.check).join(', ')}.`);
  for (const warning of warnings) console.log(`⚠ ${warning}`);
  if (uncovered.length > 0) console.log(`No check covers criterion ${uncovered.join(', ')}: finish will ask for a review or a human's waiver.`);
  if (!trusted) console.log(`Checks are not approved on this machine; nothing ran. Ask a human to review them and run \`kyro verify --trust\` before finish:\n${describeDefinitions(loaded)}`);
  console.log(`Make the change, then: ${next}`);
}

/** A quick change that turned out bigger: same task, criteria and receipts; the final review is now required. */
function grow(args: QuickArgs): void {
  if (args.yes || args.notes !== null || args.objective || args.criteria.length || args.checks.length || args.files.length) {
    throw new KyroCoreError('INVALID_INPUT', 'kyro quick grow takes only --kyro-scope.', 'Add work afterwards with kyro add-emergent.');
  }
  const scope = resolveScope(args.scope);
  const sprint = loadScopeSprint(scope, { strict: true, action: 'grow' });
  const active = sprint.activeSprint;
  if (!active) throw new KyroCoreError('NO_ACTIVE_SPRINT', `Scope "${scope}" has no active sprint to grow.`);
  const grown = !isQuick(active);
  if (grown && !(active.slug === 'quick' && isProcessV2(active))) throw new KyroCoreError('INVALID_INPUT', `Scope "${scope}" is not a quick change.`);
  if (!grown) {
    // Changing the sprint under a published checkpoint would leave that close unresumable.
    if (readSprintCloseCheckpoint(checkpointPath(scope, active))) throw new KyroCoreError('STATE_DIVERGED', `The close of "${scope}" has already started.`, `Finish it: kyro quick finish --kyro-scope ${scope} --yes`);
    const next: SprintFile = { ...sprint, activeSprint: { ...active, process: newSprintProcess('standard') } };
    next.handoff = { ...sprint.handoff, note: 'Quick change grown into a standard sprint; the final review is required.', lastUpdated: new Date().toISOString().slice(0, 10) };
    emitToolCommandRun(scope, 'cli', 'quick grow', {});
    applyPlan([{ action: 'write', path: sprintJsonPath(scope), content: `${JSON.stringify(next, null, 2)}\n` }]);
    verifyWrittenSprint(scope, 'quick grow');
  }
  setCliMachineResult(grown ? 'noop' : 'applied', { outcome: grown ? 'noop' : 'applied', scope, level: 'standard', affectedFiles: grown ? [] : [sprintJsonPath(scope)], requiresConfirmation: false, nextAction: sprint.handoff.nextAction });
  console.log(oneLine(`${escapeInvisible(scope)} is now a standard sprint; task, criteria and evidence are kept and the final review is required.`));
  console.log(`Add work: kyro add-emergent. Finish: kyro verify --final, kyro record-qa, kyro close-sprint --yes, kyro scope complete (--kyro-scope ${scope}).`);
}

export function checkpointPath(scope: string, active: ActiveSprint): string {
  return `${scopeRoot(scope)}/archive/sprint-${String(active.n).padStart(3, '0')}-${active.slug}.checkpoint.json`;
}

/** Test hook: die, as a killed process does, right after a write boundary. */
export function interruptForTest(boundary: 'scope' | 'evidence' | 'stamp' | 'close'): void {
  if (process.env.KYRO_TEST_QUICK_KILL_AFTER === boundary) process.kill(process.pid, 'SIGKILL');
}

const takeValue = takeNonEmptyUnlessDashed((name) => new KyroCoreError('INVALID_INPUT', `${name} requires a value.`, `Pass ${name} <value>.`));
const valueOption = (name: string, apply: (args: QuickArgs, value: string) => void): FlagSpec<QuickArgs> => option([name], takeValue, apply, true);

const QUICK_FLAGS: readonly FlagSpec<QuickArgs>[] = [
  helpFlag(),
  // The JSON envelope is applied by the CLI entry point; accepted here for direct callers.
  flag(['--json'], () => {}),
  flag(['--yes', '-y', '--confirm'], (a: QuickArgs) => { a.yes = true; }),
  valueOption('--kyro-scope', (a, v) => { a.scope = v; }),
  valueOption('--objective', (a, v) => { a.objective = v; }),
  valueOption('--criterion', (a, v) => { a.criteria.push(v); }),
  valueOption('--check', (a, v) => { a.checks.push(v); }),
  valueOption('--file', (a, v) => { a.files.push(v); }),
  valueOption('--notes', (a, v) => { a.notes = v; }),
];

export function parseQuickArgs(rawArgs: string[]): QuickArgs {
  const args: QuickArgs = { action: '', scope: null, objective: '', criteria: [], checks: [], files: [], notes: null, yes: false, help: false };
  return parseFlags(QUICK_FLAGS, rawArgs, args, (arg, state) => {
    if (!arg.startsWith('-') && !state.action) state.action = arg;
    else throw new KyroCoreError('INVALID_INPUT', `Unknown quick option: ${arg}`, `Run kyro quick --help. Checks are ${CHECK_SPEC}.`);
  });
}
