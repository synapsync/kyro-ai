import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafely } from '../artifacts/json';
import { KYRO_PROJECT_ROOT, WORKSPACE_ROOT } from '../constants';
import type { CheckMap, ContextPackValidation, SprintValidation, SprintValidationFile, SprintValidationFileSource, Task, ValidationMap, ValidationTaskRule } from '../types';

export const VALIDATION_MAP_PATH = `${KYRO_PROJECT_ROOT}/validation.json`;

/** v2 lives in its own module, loaded only when a map declares it: startup paths import this file. */
const checkMaps = (): typeof import('./validation-checks') => require('./validation-checks') as typeof import('./validation-checks');
const isCheckMapVersion = (value: unknown): boolean => isRecord(value) && value.validationVersion === 2;

export interface LoadedValidationMap {
  map: ValidationMap | null;
  issues: string[];
}

/** Optional project-owned map. Absent → null without issues; invalid → null with issues (never throws). */
export function loadValidationMap(): LoadedValidationMap {
  const read = readJsonSafely(VALIDATION_MAP_PATH);
  if (!read.exists) return { map: null, issues: [] };
  if (read.error) return { map: null, issues: [`${VALIDATION_MAP_PATH}: invalid JSON (${read.error})`] };
  if (isCheckMapVersion(read.value)) {
    const { commandView, validateCheckMap } = checkMaps();
    const invalid = validateCheckMap(read.value).map((issue) => `${VALIDATION_MAP_PATH} ${issue}`);
    return invalid.length > 0 ? { map: null, issues: invalid } : { map: commandView(read.value as CheckMap), issues: [] };
  }
  const issues = validateValidationMap(read.value).map((issue) => `${VALIDATION_MAP_PATH} ${issue}`);
  if (issues.length > 0) return { map: null, issues };
  const value = read.value as Partial<ValidationMap>;
  return {
    map: {
      validationVersion: 1,
      task: (value.task ?? []).map((rule) => ({ id: rule.id, paths: [...rule.paths], commands: [...rule.commands] })),
      fallback: [...(value.fallback ?? [])],
      // All keys are required by validateValidationMap; [] / null are explicit declarations.
      close: [...(value.close ?? [])],
      integration: [...(value.integration ?? [])],
      integrationBoundary: value.integrationBoundary ?? null,
      escalate: [...(value.escalate ?? [])],
    },
    issues: [],
  };
}

export function validateValidationMap(value: unknown): string[] {
  if (isCheckMapVersion(value)) return checkMaps().validateCheckMap(value);
  const issues: string[] = [];
  if (!isRecord(value)) return ['<root>: must be an object'];
  if (value.validationVersion !== 1) issues.push('validationVersion: must be literal 1 or 2');
  for (const key of Object.keys(value)) {
    if (!MAP_KEYS.includes(key)) issues.push(`${key}: unknown field`);
  }
  if ('task' in value) {
    if (!Array.isArray(value.task)) {
      issues.push('task: must be an array');
    } else {
      const ids = new Set<string>();
      value.task.forEach((rule, index) => {
        const field = `task[${index}]`;
        if (!isRecord(rule)) { issues.push(`${field}: must be an object`); return; }
        if (typeof rule.id !== 'string' || !rule.id.trim()) issues.push(`${field}.id: must be a non-empty string`);
        else if (ids.has(rule.id)) issues.push(`${field}.id: duplicate rule id "${rule.id}"`);
        else ids.add(rule.id);
        if (!isNonEmptyStringArray(rule.paths)) issues.push(`${field}.paths: must be a non-empty array of strings`);
        if (!isNonEmptyStringArray(rule.commands)) issues.push(`${field}.commands: must be a non-empty array of strings`);
      });
    }
  }
  for (const key of MAP_KEYS.slice(1)) {
    if (!(key in value)) issues.push(`${key}: required (use ${key === 'integrationBoundary' ? 'null' : '[]'} for none)`);
  }
  for (const key of ['fallback', 'close', 'integration', 'escalate'] as const) {
    if (key in value && !isStringArray(value[key])) issues.push(`${key}: must be an array of strings`);
  }
  if ('integrationBoundary' in value && value.integrationBoundary !== null && (typeof value.integrationBoundary !== 'string' || !value.integrationBoundary.trim())) {
    issues.push('integrationBoundary: must be a non-empty string or null');
  }
  return issues;
}

const MAP_KEYS = ['validationVersion', 'task', 'fallback', 'close', 'integration', 'integrationBoundary', 'escalate'];

/**
 * Resolves both tiers for a pack. Task tier: commands of every rule matching any task file (declared rule
 * order), then `fallback` when any file matched no rule (or there are no files), de-duplicated globally.
 * `uncoveredFiles` lists files without a rule — "no rule", never "validated". Scope packs get only close.
 */
export function resolveValidation(taskFiles: string[] | null, loaded: LoadedValidationMap = loadValidationMap()): ContextPackValidation {
  const { map } = loaded;
  const issues = loaded.issues.map((issue) => `validation map ignored: ${issue}`);
  if (!map) return { source: 'none', policy: validationPolicy(taskFiles, []), task: [], matchedRules: [], uncoveredFiles: [], close: [], sprint: null, closeStamp: null, issues };
  if (taskFiles === null) return { source: 'validation.json', policy: validationPolicy(null, []), task: [], matchedRules: [], uncoveredFiles: [], close: [...map.close], sprint: null, closeStamp: null, issues };
  const files = taskFiles.map(normalizeTaskFile).filter(Boolean);
  const matched = map.task.filter((rule) => files.some((file) => ruleMatches(rule, file)));
  const uncoveredFiles = files.filter((file) => !map.task.some((rule) => ruleMatches(rule, file)));
  const needsFallback = files.length === 0 || uncoveredFiles.length > 0;
  const commands = [...matched.flatMap((rule) => rule.commands), ...(needsFallback ? map.fallback : [])];
  if (uncoveredFiles.length > 0 && map.fallback.length === 0) {
    issues.push(`validation: no rule or fallback covers ${uncoveredFiles.join(', ')} — choose focused checks for them`);
  }
  const task = [...new Set(commands)];
  return {
    source: 'validation.json',
    policy: validationPolicy(taskFiles, task),
    task,
    matchedRules: matched.map((rule) => rule.id),
    uncoveredFiles,
    close: [...map.close],
    sprint: null,
    closeStamp: null,
    issues,
  };
}

const SCOPE_POLICY = 'Close tier: run proportional/full validation once on the clean final state before close, and re-validate affected tests if any code or test file is edited afterward.';
const MAPPED_TASK_POLICY = 'Task tier: run only the focused validation.task commands (plus focused checks for any uncoveredFiles); never run the full test suite per task unless cross-cutting. Run full/close validation once on the clean final state before close.';

/** Hot-path rule carried by every pack. `mappedCommands` is non-empty only when a valid map selected them. */
function validationPolicy(taskFiles: string[] | null, mappedCommands: string[]): string {
  if (taskFiles === null) return SCOPE_POLICY;
  if (mappedCommands.length > 0) return MAPPED_TASK_POLICY;
  const { focusedHint } = inferWorkspaceValidation();
  const example = focusedHint ? ` (e.g. \`${focusedHint}\`)` : '';
  return `Task tier: run ONLY focused test files for the code you changed${example}; never run the full test suite per task unless cross-cutting. Run the full suite once on the clean final state before close.`;
}

export interface InferredWorkspaceValidation {
  aggregateCommands: string[];
  focusedHint: string | null;
}

const NPM_PLACEHOLDER_TEST = 'echo "Error: no test specified" && exit 1';
/** Package runners by precedence; the name is both the script word and the devDependency. */
const FOCUSED_RUNNER_HINTS: Array<[string, string]> = [
  ['vitest', 'npx vitest run <changed-test-file>'],
  ['jest', 'npx jest <changed-test-file>'],
  ['mocha', 'npx mocha <changed-test-file>'],
  ['ava', 'npx ava <changed-test-file>'],
];

/** Read-only guess from well-known project files; never spawns a process or writes. */
export function inferWorkspaceValidation(workspaceRoot: string = WORKSPACE_ROOT): InferredWorkspaceValidation {
  const has = (file: string): boolean => existsSync(join(workspaceRoot, file));
  const manifest = readJsonSafely(join(workspaceRoot, 'package.json'));
  if (manifest.exists && isRecord(manifest.value)) return inferPackageValidation(manifest.value);
  if (has('pyproject.toml') || has('pytest.ini')) return { aggregateCommands: ['pytest'], focusedHint: 'pytest <changed-test-file>' };
  if (has('Cargo.toml')) return { aggregateCommands: ['cargo test'], focusedHint: 'cargo test --test <target>' };
  if (has('go.mod')) return { aggregateCommands: ['go test ./...'], focusedHint: 'go test ./<changed-pkg>' };
  return { aggregateCommands: [], focusedHint: null };
}

function inferPackageValidation(manifest: Record<string, unknown>): InferredWorkspaceValidation {
  const scripts = isRecord(manifest.scripts) ? manifest.scripts : {};
  const test = typeof scripts.test === 'string' && scripts.test.trim() !== NPM_PLACEHOLDER_TEST ? scripts.test.trim() : '';
  const aggregateCommands = [...(test ? ['npm test'] : []), ...(typeof scripts.check === 'string' && scripts.check.trim() ? ['npm run check'] : [])];
  if (/\bnode\b[^&|;]*\s--test(?![\w-])/.test(test)) return { aggregateCommands, focusedHint: 'node --test <changed-test-file>' };
  const dependencies = isRecord(manifest.devDependencies) ? Object.keys(manifest.devDependencies) : [];
  const match = FOCUSED_RUNNER_HINTS.find(([name]) => new RegExp(`\\b${name}\\b`).test(test))
    ?? FOCUSED_RUNNER_HINTS.find(([name]) => dependencies.includes(name));
  return { aggregateCommands, focusedHint: match?.[1] ?? null };
}

export interface SprintValidationInput {
  /** Active-sprint tasks (phases + emergent). */
  tasks: Task[];
  /** Files added by git reconciliation (`--sprint-file`). */
  reconciled: string[];
}

/**
 * Proportional close validation. Files come from task intent, recorded evidence (disposed tasks keep
 * their `files_changed`: partial changes may remain), and git reconciliation. Commands: rule commands,
 * fallback for uncovered files (or an empty set), `close`, then `integration` when an `escalate`
 * pattern matched. Evidence lines are returned as candidates only — they are free text, not commands.
 */
export function resolveSprintValidation(input: SprintValidationInput, loaded: LoadedValidationMap = loadValidationMap()): { sprint: SprintValidation; issues: string[] } {
  const issues: string[] = [];
  const seen = new Set<string>();
  const files: SprintValidationFile[] = [];
  const addFile = (raw: string, source: SprintValidationFileSource): void => {
    const path = normalizeTaskFile(raw);
    if (!path || seen.has(path)) return;
    seen.add(path);
    files.push({ path, source });
  };
  for (const task of input.tasks) if (!task.disposition) (task.files_to_touch ?? []).forEach((file) => addFile(file, 'task'));
  for (const task of input.tasks) {
    const changed = asEvidenceFiles(task);
    changed.forEach((file) => addFile(file, task.disposition ? 'disposed-evidence' : 'evidence'));
  }
  input.reconciled.forEach((file) => addFile(file, 'reconciled'));
  const evidenceCandidates = input.tasks
    .map((task) => ({ taskId: task.id, entries: asValidationEntries(task) }))
    .filter((candidate) => candidate.entries.length > 0);

  const { map } = loaded;
  if (!map) {
    return {
      sprint: { files, commands: [], matchedRules: [], uncoveredFiles: [], evidenceCandidates, escalated: false, escalatedBy: [], escalationUnconfigured: false, integration: [], integrationBoundary: null },
      issues,
    };
  }
  const paths = files.map((file) => file.path);
  const matched = map.task.filter((rule) => paths.some((path) => ruleMatches(rule, path)));
  const uncoveredFiles = paths.filter((path) => !map.task.some((rule) => ruleMatches(rule, path)));
  const escalatedBy = paths.filter((path) => map.escalate.some((pattern) => pathMatches(normalizePath(pattern), path)));
  const escalated = escalatedBy.length > 0;
  const escalationUnconfigured = escalated && map.integration.length === 0;
  const needsFallback = paths.length === 0 || uncoveredFiles.length > 0;
  const commands = [
    ...matched.flatMap((rule) => rule.commands),
    ...(needsFallback ? map.fallback : []),
    ...map.close,
    ...(escalated ? map.integration : []),
  ];
  if (paths.length === 0) issues.push('validation: no sprint files recorded — reconcile with git and pass --sprint-file');
  if (escalationUnconfigured) issues.push(`validation: ${escalatedBy.join(', ')} matched escalate but no integration commands are configured — choose reasoned validation`);
  if (uncoveredFiles.length > 0 && map.fallback.length === 0) issues.push(`validation: no rule or fallback covers ${uncoveredFiles.join(', ')} — choose focused checks for them`);
  return {
    sprint: {
      files,
      commands: [...new Set(commands)],
      matchedRules: matched.map((rule) => rule.id),
      uncoveredFiles,
      evidenceCandidates,
      escalated,
      escalatedBy,
      escalationUnconfigured,
      integration: [...map.integration],
      integrationBoundary: map.integrationBoundary,
    },
    issues,
  };
}

export function asEvidenceFiles(task: Task): string[] {
  const evidence = task.evidence as { files_changed?: unknown } | null | undefined;
  return Array.isArray(evidence?.files_changed) ? evidence.files_changed.filter((file): file is string => typeof file === 'string') : [];
}

function asValidationEntries(task: Task): string[] {
  const evidence = task.evidence as { validation?: unknown } | null | undefined;
  const raw = evidence?.validation;
  const lines = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : [];
  return lines.filter((line): line is string => typeof line === 'string' && line.trim().length > 0);
}

const AGGREGATE_PHRASES = /\b(full|entire|whole|complete|aggregate)\s+(project\s+|repository\s+|repo\s+)?(test\s+|validation\s+|check\s+)?(suite|check)\b|\bsuite\s+complet[ao]\b/i;

/**
 * Integration (aggregate) commands, unscoped test-runner invocations or aggregate-suite phrases named in
 * a task criterion. Commands a task rule or the fallback also uses (e.g. `npm run build`) are focused and
 * never count. Membership in `close` does not suppress the warning: requiring the aggregate at close does
 * not justify it per task.
 */
export function aggregateValidationMentions(criterion: string, map: ValidationMap | null): string[] {
  const hits: string[] = [];
  const phrase = AGGREGATE_PHRASES.exec(criterion);
  if (phrase) hits.push(phrase[0]);
  const focused = new Set(map ? [...map.fallback, ...map.task.flatMap((rule) => rule.commands)] : []);
  for (const command of map?.integration ?? []) {
    if (focused.has(command) || unscopedRunnerMentions(command, new Set()).length > 0) continue;
    if (mentionsCommand(criterion, command)) hits.push(command);
  }
  hits.push(...unscopedRunnerMentions(criterion, focused));
  return [...new Set(hits)];
}

/** How one test runner's arguments narrow a run. */
interface TestRunner {
  /** Global regex matching the invocation itself, without its arguments. */
  invocation: RegExp;
  /** Flags that select a subset of the tests. */
  scopeFlags: string[];
  /** Flags whose next token is their value, not a test selection. */
  valueFlags: string[];
  /** Which token after `--` narrows the run: any, only a non-flag, or none (it is just a separator). */
  afterSeparator: 'any' | 'positional' | 'ignored';
  /** Whether a positional token narrows the run. */
  scopes: (token: string) => boolean;
  /** Module-wide target that must be present for the run to count as aggregate. */
  requiredTarget?: string;
}

// The lookbehind keeps `npm` out of `pnpm`; the lookahead rejects namespaced scripts and file names.
const runnerPattern = (body: string): RegExp => new RegExp(`(?<![\\w./-])(?:${body})(?![\\w/]|[-.]\\w|:\\S)`, 'g');
const isPathLike = (token: string): boolean => /[/\\*<]|::|\.(?:test|spec)\.|_test\.|^test_|\.(?:[cm]?js|jsx|tsx?|py|rs|go)$/.test(token);

const PACKAGE_RUNNER: Omit<TestRunner, 'invocation'> = {
  scopeFlags: ['-t', '-k', '--filter', '--test-name-pattern', '--testPathPattern', '--testPathPatterns', '--only', '--grep', '-w', '--workspace'],
  valueFlags: [],
  afterSeparator: 'any',
  scopes: isPathLike,
};

const TEST_RUNNERS: TestRunner[] = [
  { ...PACKAGE_RUNNER, invocation: runnerPattern('npm\\s+(?:test|t|run\\s+(?:test|check))') },
  { ...PACKAGE_RUNNER, invocation: runnerPattern('pnpm\\s+(?:test|run\\s+(?:test|check))') },
  { ...PACKAGE_RUNNER, invocation: runnerPattern('yarn\\s+(?:test|run\\s+test|check)') },
  { ...PACKAGE_RUNNER, invocation: runnerPattern('bun\\s+test'), scopeFlags: ['-t', '--test-name-pattern', '--filter'] },
  {
    invocation: runnerPattern('node(?:\\s+--?[\\w-]+(?:=\\S+)?)*?\\s+--test'),
    scopeFlags: ['--test-name-pattern'],
    valueFlags: ['--test-reporter', '--test-reporter-destination', '--test-concurrency', '--test-timeout', '--import', '--require', '--loader', '--env-file'],
    afterSeparator: 'ignored',
    scopes: isPathLike,
  },
  {
    invocation: runnerPattern('(?:python3?\\s+-m\\s+)?pytest'),
    scopeFlags: ['-k', '-m'],
    valueFlags: ['-n', '-c', '-o', '-p', '--maxfail', '--tb', '--rootdir'],
    afterSeparator: 'ignored',
    scopes: isPathLike,
  },
  {
    invocation: runnerPattern('cargo\\s+test'),
    scopeFlags: ['--test', '--bin', '--lib', '--example', '-p', '--package'],
    valueFlags: ['--features', '--manifest-path', '--target', '-j', '--jobs', '--profile'],
    afterSeparator: 'positional',
    // A bare word is indistinguishable from prose; Rust test filters carry `_` or `::`.
    scopes: (token) => isPathLike(token) || token.includes('_'),
  },
  {
    invocation: runnerPattern('go\\s+test'),
    scopeFlags: ['-run'],
    valueFlags: ['-count', '-timeout', '-tags', '-p', '-parallel', '-coverprofile'],
    afterSeparator: 'ignored',
    scopes: (token) => token !== './...' && isPathLike(token),
    requiredTarget: './...',
  },
];

/** Where an invocation's arguments end inside prose. A dot after `.` or `/` belongs to a path (`./...`). */
const COMMAND_BOUNDARY = /`|;|&&|\||\n|(?<![./\s])\.(?=\s|$)|,(?=\s|$)|\)|\]/;

function unscopedRunnerMentions(criterion: string, focused: Set<string>): string[] {
  const found: Array<{ at: number; command: string }> = [];
  for (const runner of TEST_RUNNERS) {
    for (const match of criterion.matchAll(runner.invocation)) {
      const rest = criterion.slice(match.index + match[0].length);
      // A quote glued to the invocation closes it (`"npm test" passes`).
      const tail = /^["']/.test(rest) ? '' : rest.split(COMMAND_BOUNDARY, 1)[0];
      if (!isUnscoped(tail, runner)) continue;
      const command = runner.requiredTarget ? `${match[0]} ${runner.requiredTarget}` : match[0];
      const configured = focused.has(command) || [...focused].some((entry) => entry.startsWith(match[0]) && criterion.startsWith(entry, match.index));
      if (!configured) found.push({ at: match.index, command });
    }
  }
  return found.sort((a, b) => a.at - b.at).map((hit) => hit.command);
}

/** Reads arguments left to right and stops at the first prose word, so later paths in prose never count. */
function isUnscoped(tail: string, runner: TestRunner): boolean {
  const tokens = tail.split(/\s+/).map((token) => token.replace(/^["']+|["']+$/g, '')).filter(Boolean);
  let targeted = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--') {
      const next = tokens[i + 1];
      if (next && (runner.afterSeparator === 'any' || (runner.afterSeparator === 'positional' && !next.startsWith('-')))) return false;
    } else if (token.startsWith('-')) {
      const [name] = token.split('=', 1);
      if (runner.scopeFlags.includes(name)) return false;
      if (runner.valueFlags.includes(token)) i += 1;
    } else if (runner.requiredTarget && (token === runner.requiredTarget || token === `${runner.requiredTarget}.`)) {
      targeted = true;
    } else if (runner.scopes(token)) {
      return false;
    } else break;
  }
  return runner.requiredTarget ? targeted : true;
}

/** Advisory plan-time warnings for pending task criteria that demand the aggregate suite. Never blocks. */
export function collectPlanValidationWarnings(
  tasks: Array<Pick<Task, 'id' | 'acceptance_criteria' | 'status' | 'disposition'>>,
  loaded: LoadedValidationMap = loadValidationMap(),
): string[] {
  return tasks.flatMap((task) => {
    if (task.status === 'done' || task.disposition) return [];
    const hits = [...new Set((task.acceptance_criteria ?? []).flatMap((criterion) => aggregateValidationMentions(criterion, loaded.map)))];
    if (hits.length === 0) return [];
    return [`[validation-tier] task ${task.id} acceptance_criteria require the aggregate suite (${hits.join(', ')}) — keep task criteria to focused file checks and move the full suite to definitionOfDone (runs once at close).`];
  });
}

function mentionsCommand(text: string, command: string): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(command, from);
    if (at < 0) return false;
    const next = text.charAt(at + command.length);
    if (!/[\w:-]/.test(next)) return true;
    from = at + 1;
  }
}

function ruleMatches(rule: ValidationTaskRule, file: string): boolean {
  return rule.paths.some((pattern) => pathMatches(normalizePath(pattern), file));
}

function pathMatches(pattern: string, file: string): boolean {
  if (!/[*?]/.test(pattern)) {
    const dir = pattern.replace(/\/+$/, '');
    return file === dir || file.startsWith(`${dir}/`);
  }
  return globToRegExp(pattern).test(file);
}

function globToRegExp(pattern: string): RegExp {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        i += 1;
        if (pattern[i + 1] === '/') { i += 1; out += '(?:.*/)?'; } else out += '.*';
      } else out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

const TASK_FILE_ANNOTATION = /\s+\((?:new|created|modified|deleted|removed|renamed)\)$/i;

/**
 * Task files may end with one recognized change marker ("src/a.ts (new)"); only that marker is removed.
 * Spaces and any other parenthesized text belong to the path. Configured patterns are never trimmed.
 */
export function normalizeTaskFile(value: string): string {
  return normalizePath(value.trim().replace(TASK_FILE_ANNOTATION, ''));
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.trim().length > 0);
}

function isNonEmptyStringArray(value: unknown): value is string[] {
  return isStringArray(value) && value.length > 0;
}
