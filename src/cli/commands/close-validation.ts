import { existsSync } from 'node:fs';
import { loadScopeSprint } from '../artifacts/load-sprint';
import { closeValidationPath, scopeRoot } from '../artifacts/paths';
import { setCliMachineResult } from '../core/cli-envelope';
import {
  captureWorktreeFingerprint,
  clearCloseValidationStamp,
  inspectCloseValidationStamp,
  summarizeCloseStamp,
  writeCloseValidationStamp,
  type CloseValidationStampRecord,
} from '../core/close-validation';
import { KyroCoreError } from '../core/errors';
import { dryRunFlag, flag, helpFlag, option, parseFlags, takeUnlessDashed, type FlagSpec } from '../core/flags';
import { describeMissingGitCapture } from '../core/git-capture';
import { resolveScope } from '../core/scope-resolution';
import { emitToolCommandRun } from '../core/trace';
import { reviewSheetTextIfReady } from '../core/review-sheet';
import { isProcessV2 } from '../core/process';
import { captureContentTreeDigest } from '../core/qa-state';
import { resolveManagedPath } from '../fs';
import { printCommandHelp } from '../help';
import { INTEGRATION_VALIDATION_STATUSES } from '../types';
import type { IntegrationValidationStatus } from '../types';

interface CloseValidationArgs {
  scope: string | null;
  record: boolean;
  clear: boolean;
  commands: string[];
  status: string | null;
  note: string | null;
  dryRun: boolean;
  help: boolean;
}

/**
 * `kyro close-validation` — read (default), `--record`, or `--clear` the active sprint's
 * close-validation stamp. Kyro records what the caller says it ran; it never runs commands.
 */
export function runCloseValidationCommand(rawArgs: string[]): void {
  const args = parseCloseValidationArgs(rawArgs);
  if (args.help) {
    printCommandHelp('close-validation');
    return;
  }
  assertCompatibleFlags(args);
  const scope = resolveScope(args.scope);
  if (args.record) runRecord(scope, args);
  else if (args.clear) runClear(scope, args.dryRun);
  else runCheck(scope);
}

function runCheck(scope: string): void {
  const view = inspectCloseValidationStamp(scope, loadScopeSprint(scope).activeSprint);
  setCliMachineResult('result', view);
  console.log(`Close validation stamp: ${summarizeCloseStamp(view)}`);
}

function runRecord(scope: string, args: CloseValidationArgs): void {
  const active = loadScopeSprint(scope, { strict: true, action: 'record close validation for' }).activeSprint;
  if (!active) throw new KyroCoreError('NO_ACTIVE_SPRINT', `Cannot record close validation for "${scope}": no active sprint.`, 'Record close validation while a sprint is active, after its checks pass.');
  const commands = args.commands.map((command) => command.trim()).filter(Boolean);
  if (commands.length === 0) throw new KyroCoreError('INVALID_INPUT', '--record requires at least one non-empty --command.', 'Pass --command "<cmd>" for each validation command that passed on this tree.');
  const status = resolveStatus(args.status);
  const fingerprint = captureWorktreeFingerprint();
  const treeless = !fingerprint && isProcessV2(active);
  if (!fingerprint && !treeless) {
    throw new KyroCoreError(
      'GIT_UNAVAILABLE',
      `Cannot record close validation for "${scope}": ${describeMissingGitCapture()}.`,
      'A close-validation stamp requires a git repository with at least one commit. Commit first and re-run; closing without a stamp remains possible.',
    );
  }
  const record: CloseValidationStampRecord = {
    schemaVersion: 1,
    scope,
    sprintN: active.n,
    sprintSlug: active.slug,
    recordedAt: new Date().toISOString(),
    // A process-2 close is allowed without a tree; the record says so wherever it is shown.
    ...(fingerprint ?? { headCommit: null as unknown as string, worktreeDigest: null as unknown as string, files: {}, treeless: true as const }),
    commands,
    integrationStatus: status,
    note: args.note,
    ...(isProcessV2(active) ? { contentTreeDigest: captureContentTreeDigest() ?? undefined } : {}),
  };
  if (!args.dryRun) {
    writeCloseValidationStamp(record);
    emitToolCommandRun(scope, 'cli', 'close-validation', { action: 'record', sprintN: active.n });
  }
  const outcome = args.dryRun ? 'preview' : 'applied';
  const { files, ...summary } = record;
  setCliMachineResult(outcome, { outcome, action: 'record', path: closeValidationPath(scope), proof: 'reported', ...summary, changedFileCount: Object.keys(files).length });
  console.log(`Close validation ${args.dryRun ? 'preview' : 'recorded'} for ${scope} sprint ${active.n}: ${record.treeless ? 'code tree unverifiable (no git repository or commit)' : `worktree ${record.worktreeDigest.slice(0, 12)}`}.`);
  const sheet = args.dryRun ? null : reviewSheetTextIfReady(scope);
  if (sheet) console.log(sheet);
  if (args.dryRun) console.log('Dry run complete. No files changed.');
}

function runClear(scope: string, dryRun: boolean): void {
  if (!existsSync(resolveManagedPath(scopeRoot(scope)))) throw new KyroCoreError('SCOPE_NOT_FOUND', `Scope not found: ${scope}.`, 'Run kyro scope list to see available scopes.');
  const present = clearCloseValidationStamp(scope, dryRun);
  if (present && !dryRun) emitToolCommandRun(scope, 'cli', 'close-validation', { action: 'clear' });
  const outcome = dryRun ? 'preview' : present ? 'applied' : 'noop';
  setCliMachineResult(outcome, { outcome, action: 'clear', scope, path: closeValidationPath(scope), present });
  if (!present) console.log(`No close validation stamp for ${scope}. No files changed.`);
  else console.log(dryRun ? 'Dry run complete. No files changed.' : `Close validation stamp removed for ${scope}.`);
}

function assertCompatibleFlags(args: CloseValidationArgs): void {
  if (args.record && args.clear) throw new KyroCoreError('INVALID_INPUT', '--record and --clear are mutually exclusive.', 'Choose one action.');
  if (!args.record && (args.commands.length > 0 || args.status !== null || args.note !== null)) {
    throw new KyroCoreError('INVALID_INPUT', '--command, --status, and --note require --record.', 'Add --record, or drop those flags to only check the stamp.');
  }
}

function resolveStatus(value: string | null): IntegrationValidationStatus {
  if (value === null) return 'ran';
  const status = INTEGRATION_VALIDATION_STATUSES.find((candidate) => candidate === value);
  if (!status) throw new KyroCoreError('INVALID_INPUT', `Unknown --status "${value}".`, `Use one of: ${INTEGRATION_VALIDATION_STATUSES.join(', ')}.`);
  return status;
}

const takeValue = takeUnlessDashed((flagName) => new KyroCoreError('INVALID_INPUT', `${flagName} requires a value.`, `Pass ${flagName} <value>.`));
const valueOption = (name: string, apply: (args: CloseValidationArgs, value: string) => void): FlagSpec<CloseValidationArgs> => option([name], takeValue, apply, true);

const CLOSE_VALIDATION_FLAGS: readonly FlagSpec<CloseValidationArgs>[] = [
  helpFlag(),
  dryRunFlag(),
  flag(['--record'], (a: CloseValidationArgs) => { a.record = true; }),
  flag(['--clear'], (a: CloseValidationArgs) => { a.clear = true; }),
  // The JSON envelope is applied by the CLI entry point; accepted here for direct callers.
  flag(['--json'], () => {}),
  valueOption('--kyro-scope', (a, v) => { a.scope = v; }),
  valueOption('--command', (a, v) => { a.commands.push(v); }),
  valueOption('--status', (a, v) => { a.status = v; }),
  valueOption('--note', (a, v) => { a.note = v; }),
];

function parseCloseValidationArgs(args: string[]): CloseValidationArgs {
  const parsed: CloseValidationArgs = { scope: null, record: false, clear: false, commands: [], status: null, note: null, dryRun: false, help: false };
  return parseFlags(CLOSE_VALIDATION_FLAGS, args, parsed, (arg) => {
    throw new KyroCoreError('INVALID_INPUT', `Unknown option for close-validation: ${arg}`, 'Run kyro close-validation --help.');
  });
}
