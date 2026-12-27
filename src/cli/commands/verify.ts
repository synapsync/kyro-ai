import { applyPlan } from '../fs';
import { sprintJsonPath } from '../artifacts/paths';
import { loadScopeSprint, verifyWrittenSprint } from '../artifacts/load-sprint';
import { countClarificationMarkers } from '../core/analysis';
import { assertTrusted } from '../core/check-trust';
import { executeChecks } from '../core/check-execution';
import { setCliMachineResult } from '../core/cli-envelope';
import { canonicalJson } from '../core/digest';
import { KyroCoreError } from '../core/errors';
import { evidenceRuns, localEvidenceProof } from '../core/evidence-proof';
import { dryRunFlag, flag, helpFlag, option, parseFlags, takeUnlessDashed, type FlagSpec } from '../core/flags';
import { resolveScope } from '../core/scope-resolution';
import { collectSprintTasks } from '../core/status';
import { selectTaskChecks } from '../core/task-checks';
import { emitToolCommandRun } from '../core/trace';
import { escapeInvisible, loadChecks, printableBlock, renderArgv } from '../core/validation-checks';
import { printCommandHelp } from '../help';
import { withStateWriterLock } from '../pipeline/state-writer-lock';
import type { CheckRun, SprintFile, Task, TaskEvidence } from '../types';
import { withTaskEvidence } from './record-evidence';
import { assertRecordable } from '../core/recordable';
import { buildNextTaskBrief, printNextTaskBrief } from './review';
import { runVerifyFinal } from './verify-final';
import { runVerifyInit, runVerifyTrust } from './verify-setup';

export interface VerifyArgs {
  taskId: string;
  scope: string | null;
  summary: string | null;
  files: string[];
  notes: string | null;
  by: string;
  dryRun: boolean;
  help: boolean;
  init: boolean;
  trust: boolean;
  final: boolean;
}

export async function runVerifyCommand(rawArgs: string[]): Promise<void> {
  const args = parseVerifyArgs(rawArgs);
  if (args.help) {
    printCommandHelp('verify');
    return;
  }
  assertOneMode(args);
  await withPrintableOutput(() => dispatch(args));
}

/**
 * Much of what verify prints comes from the repository (ids, paths, argv, task briefs, parser
 * messages). Whatever a single site misses, no control sequence reaches the terminal.
 */
async function withPrintableOutput(run: () => Promise<void>): Promise<void> {
  const original = console.log;
  console.log = (...values: unknown[]) => original(...values.map((value) => typeof value === 'string' ? printableBlock(value) : value));
  try { await run(); }
  catch (error) {
    if (!(error instanceof KyroCoreError)) throw error;
    throw new KyroCoreError(error.code, printableBlock(error.message), error.remedy && printableBlock(error.remedy));
  } finally {
    console.log = original;
  }
}

async function dispatch(args: VerifyArgs): Promise<void> {
  if (args.init) runVerifyInit(args.dryRun);
  else if (args.trust) await runVerifyTrust();
  else if (args.final) await runVerifyFinal(args.scope, args.dryRun);
  else await verifyTask(args);
}

function assertOneMode(args: VerifyArgs): void {
  const usage = (message: string): never => { throw new KyroCoreError('INVALID_INPUT', message, 'Run kyro verify --help.'); };
  if ([Boolean(args.taskId), args.init, args.trust, args.final].filter(Boolean).length !== 1) usage('Use exactly one of: kyro verify <task>, --init, --trust or --final.');
  if (!args.taskId && (args.summary !== null || args.notes !== null || args.files.length > 0)) usage('--summary, --file and --notes apply only to kyro verify <task>.');
  if (args.trust && args.dryRun) usage('--trust has no dry run.');
}

/** Checks run without the state-writer lock; it is taken only to write, after re-reading state. */
async function verifyTask(args: VerifyArgs): Promise<void> {
  const scope = resolveScope(args.scope);
  const before = readTask(scope, args.taskId);
  assertRecordable(scope, before.sprint, before.task, Boolean(args.notes?.trim()));
  const loaded = loadChecks();
  const { selected, warnings } = selectTaskChecks(before.task, loaded.map);
  for (const warning of warnings) console.log(`! ${escapeInvisible(warning)}`);
  if (args.dryRun) {
    for (const { check, files } of selected) console.log(`Would run ${check.id}: ${renderArgv([...check.argv, ...files])}`);
    setCliMachineResult('preview', { outcome: 'preview', scope, taskId: args.taskId, checks: selected.map(({ check, files }) => ({ id: check.id, argv: [...check.argv, ...files] })) });
    console.log('Dry run complete. Nothing was executed and no files changed.');
    return;
  }
  assertTrusted(loaded);

  const receipts = collectSprintTasks(before.sprint.activeSprint!).flatMap(evidenceRuns);
  const { runs, reused } = await executeChecks(selected, receipts, (line) => console.log(line));

  const written = withStateWriterLock(() => recordRuns(scope, args, before, loaded.digest, runs));
  const task = findTask(written.sprint, args.taskId) as Task;
  const nextTask = buildNextTaskBrief(written.sprint);
  const proof = localEvidenceProof(task);
  setCliMachineResult(written.changed ? 'applied' : 'noop', {
    outcome: written.changed ? 'applied' : 'noop',
    scope,
    taskId: args.taskId,
    status: task.status,
    proof: proof?.proof,
    tree: proof?.tree,
    reused,
    runs,
    affectedFiles: written.changed ? [sprintJsonPath(scope)] : [],
    requiresConfirmation: false,
    nextAction: written.sprint.handoff.nextAction,
    nextTaskId: written.sprint.handoff.nextTaskId,
    nextTask,
  });
  console.log(written.changed
    ? `Task ${args.taskId} recorded as done with executed evidence. Next action: ${written.sprint.handoff.nextAction}.`
    : `Task ${args.taskId} already records these receipts; nothing to write. Next action: ${written.sprint.handoff.nextAction}.`);
  printNextTaskBrief(nextTask);
}

export interface ReadTask { sprint: SprintFile; task: Task }

export function readTask(scope: string, taskId: string): ReadTask {
  const sprint = loadScopeSprint(scope, { strict: true, action: 'verify a task in' });
  if (!sprint.activeSprint) throw new KyroCoreError('NO_ACTIVE_SPRINT', `Scope "${scope}" has no active sprint.`);
  const task = findTask(sprint, taskId);
  if (!task) throw new KyroCoreError('TASK_NOT_FOUND', `Task not found: ${taskId}`, 'Run kyro context-pack --json to inspect the active sprint tasks.');
  if (task.disposition) throw new KyroCoreError('INVALID_INPUT', `Task ${taskId} has a ${task.disposition.kind} disposition.`, 'Resume it with kyro record-evidence first; verify never clears a disposition.');
  if (countClarificationMarkers(sprint) > 0) throw new KyroCoreError('CLARIFICATION_REQUIRED', 'Cannot verify: sprint.json has unresolved [NEEDS CLARIFICATION] markers.', 'Resolve them in the clarify mode first.');
  return { sprint, task };
}

export function recordRuns(scope: string, args: Pick<VerifyArgs, 'taskId' | 'summary' | 'notes' | 'files' | 'by'>, before: ReadTask, definitions: string, runs: CheckRun[]): { sprint: SprintFile; changed: boolean } {
  const fresh = readTask(scope, args.taskId);
  const refuse = (what: string): never => {
    throw new KyroCoreError('STATE_DIVERGED', `Cannot record ${args.taskId}: ${what} while the checks ran. Nothing was recorded.`, 'Run kyro verify again; passing receipts are not stored from this attempt.');
  };
  const identity = (value: SprintFile): string => `${value.activeSprint!.n}/${value.activeSprint!.slug}`;
  if (identity(fresh.sprint) !== identity(before.sprint)) refuse('the active sprint changed');
  if (canonicalJson(fresh.task) !== canonicalJson(before.task)) refuse('the task changed');
  if (loadChecks().digest !== definitions) refuse('validation.json changed');

  const previous = fresh.task.evidence;
  const repeated = fresh.task.status === 'done' && !args.summary && !args.notes && args.files.length === 0
    && canonicalJson(previous?.runs ?? null) === canonicalJson(runs);
  if (repeated) return { sprint: fresh.sprint, changed: false };
  assertRecordable(scope, fresh.sprint, fresh.task, Boolean(args.notes?.trim()));

  const notes = args.notes?.trim();
  const evidence: TaskEvidence = {
    summary: args.summary?.trim() || `Kyro ran ${runs.length} check(s): ${runs.map((run) => run.checkId).join(', ')}; all passed.`,
    validation: runs.map((run) => `${renderArgv(run.argv)} → exit 0 (executed by kyro verify)`),
    files_changed: args.files.length ? args.files : previous?.files_changed ?? [],
    ...(notes ? { notes } : {}),
    by: args.by,
    recordedAt: new Date().toISOString(),
    runs,
  };
  const sprint = withTaskEvidence(fresh.sprint, args.taskId, evidence);
  emitToolCommandRun(scope, 'cli', 'verify', { task: args.taskId });
  applyPlan([{ action: 'write', path: sprintJsonPath(scope), content: `${JSON.stringify(sprint, null, 2)}\n` }]);
  verifyWrittenSprint(scope, 'verify');
  return { sprint, changed: true };
}

function findTask(sprint: SprintFile, taskId: string): Task | null {
  return sprint.activeSprint ? collectSprintTasks(sprint.activeSprint).find((task) => task.id === taskId) ?? null : null;
}

const takeValue = takeUnlessDashed((flagName) => new KyroCoreError('INVALID_INPUT', `${flagName} requires a value.`, `Pass ${flagName} <value>.`));
const valueOption = (name: string, apply: (args: VerifyArgs, value: string) => void): FlagSpec<VerifyArgs> => option([name], takeValue, apply, true);

const VERIFY_FLAGS: readonly FlagSpec<VerifyArgs>[] = [
  helpFlag(),
  dryRunFlag(),
  // The JSON envelope is applied by the CLI entry point; accepted here for direct callers.
  flag(['--json'], () => {}),
  flag(['--init'], (a: VerifyArgs) => { a.init = true; }),
  flag(['--trust'], (a: VerifyArgs) => { a.trust = true; }),
  flag(['--final'], (a: VerifyArgs) => { a.final = true; }),
  valueOption('--kyro-scope', (a, v) => { a.scope = v; }),
  valueOption('--summary', (a, v) => { a.summary = v; }),
  valueOption('--file', (a, v) => { a.files.push(v); }),
  valueOption('--notes', (a, v) => { a.notes = v; }),
  valueOption('--by', (a, v) => { a.by = v; }),
];

function parseVerifyArgs(rawArgs: string[]): VerifyArgs {
  const args: VerifyArgs = { taskId: '', scope: null, summary: null, files: [], notes: null, by: process.env.KYRO_ACTOR ?? 'maker', dryRun: false, help: false, init: false, trust: false, final: false };
  return parseFlags(VERIFY_FLAGS, rawArgs, args, (arg, state) => {
    if (!arg.startsWith('-') && !state.taskId) state.taskId = arg;
    else throw new KyroCoreError('INVALID_INPUT', `Unknown verify option: ${arg}`, 'Run kyro verify --help.');
  });
}
