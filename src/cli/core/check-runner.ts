import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { delimiter, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { KYRO_PROJECT_ROOT, WORKSPACE_ROOT } from '../constants';
import { assertSafeManagedPath, ensureDurableDirectory } from '../pipeline/state-writer-lock';
import type { CheckDefinition, CheckRun } from '../types';
import { isInside, TRUST_DIGEST_ENV } from './check-trust';
import { KyroCoreError } from './errors';
import { captureContentTreeDigest } from './qa-state';
import { definitionDigest, escapeInvisible } from './validation-checks';

/**
 * Executes one trusted check without a shell and returns its receipt. Callers establish trust first
 * and pass the definitions that were trusted; nothing here re-reads validation.json.
 */

export const RUNS_DIR = `${KYRO_PROJECT_ROOT}/runs`;
/** Stored output is the head up to this size plus the last TAIL_BYTES. */
export const MAX_LOG_BYTES = 5 * 1024 * 1024;
const TAIL_BYTES = 16 * 1024;
const TAIL_LINES = 40;
const DRAIN_GRACE_MS = 2_000;

export interface PreparedCheck {
  check: CheckDefinition;
  /** Declared argv plus the task's files: what runs and what the receipt records. */
  argv: string[];
  /** The file that argv[0] resolves to; the receipt keeps the declared name. */
  program: string;
  definitionDigest: string;
  /** False when a file argument is outside the content tree, so the tree cannot vouch for it. */
  reusable: boolean;
}

export interface CheckResult {
  run: CheckRun;
  outcome: 'passed' | 'failed' | 'timed_out' | 'signaled';
  tail: string;
  logPath: string;
  spawnError: string | null;
}

export function prepareCheck(check: CheckDefinition, files: string[] = [], workspaceRoot: string = WORKSPACE_ROOT): PreparedCheck {
  if (files.length > 0 && !check.acceptsFiles) throw new KyroCoreError('INVALID_INPUT', `Check "${check.id}" does not accept files (acceptsFiles is false).`, 'Remove files from the task check.');
  let reusable = true;
  for (const file of files) reusable = assertWorkspaceFile(file, workspaceRoot) && reusable;
  const argv = [...check.argv, ...files];
  const program = resolveProgram(argv[0], workspaceRoot);
  if (process.platform === 'win32') resolveWindowsSpawn([program, ...argv.slice(1)]);
  return { check, argv, program, definitionDigest: definitionDigest(check), reusable };
}

/** Refuses anything that is not a regular file inside the workspace, following symlinks. */
function assertWorkspaceFile(file: string, workspaceRoot: string): boolean {
  const refuse = (why: string): never => {
    throw new KyroCoreError('INVALID_INPUT', `Check file argument ${escapeInvisible(JSON.stringify(file))} ${why}.`, 'Pass the workspace-relative path of an existing file.');
  };
  if (!file || file.includes('\0')) refuse('is empty or contains NUL');
  if (file.startsWith('-')) refuse('starts with "-" and would be read as an option');
  if (isAbsolute(file) || /^[A-Za-z]:/.test(file)) refuse('is absolute');
  const root = realpathSync(workspaceRoot);
  const lexical = resolve(root, file);
  if (!isInside(root, lexical)) refuse('escapes the workspace');
  let real = '';
  try { real = realpathSync(lexical); }
  catch { refuse('does not exist'); }
  if (!isInside(root, real)) refuse('resolves outside the workspace through a symbolic link');
  if (!statSync(real).isFile()) refuse('is not a regular file');
  const inTree = relative(root, real).split(sep).join('/');
  // Git's own directory is neither code nor ignored: the tree digest never sees it change.
  if (inTree.split('/').some((segment) => segment.toLowerCase() === '.git')) refuse('is inside .git');
  if (inTree.startsWith(`${KYRO_PROJECT_ROOT}/`)) return false;
  // Exit status 1 means "not ignored"; anything else (ignored, submodule, no git) is unverifiable.
  return spawnSync('git', ['check-ignore', '-q', '--', inTree], { cwd: root, stdio: 'ignore', timeout: 10_000 }).status === 1;
}

export async function runCheck(prepared: PreparedCheck, workspaceRoot: string = WORKSPACE_ROOT): Promise<CheckResult> {
  const log = openRunLog(prepared.check.id);
  const startedAt = new Date().toISOString();
  writeSync(log.fd, `[kyro] check ${prepared.check.id} argv=${JSON.stringify(prepared.argv)} startedAt=${startedAt}\n`);
  const treeBefore = captureContentTreeDigest(workspaceRoot);
  const started = Date.now();
  const hash = createHash('sha256');
  let total = 0;
  let tail = Buffer.alloc(0);
  let logError: unknown = null;
  const collect = (chunk: Buffer): void => {
    hash.update(chunk);
    try { if (total < MAX_LOG_BYTES) writeAll(log.fd, chunk.subarray(0, MAX_LOG_BYTES - total)); }
    catch (error) { logError = error; }
    total += chunk.length;
    tail = Buffer.concat([tail, chunk.subarray(-TAIL_BYTES)]).subarray(-TAIL_BYTES);
  };

  const ended = await execute(prepared, workspaceRoot, collect);
  const durationMs = Date.now() - started;
  const treeAfter = captureContentTreeDigest(workspaceRoot);
  const outcome = ended.timedOut ? 'timed_out' : ended.signal ? 'signaled' : ended.exitCode === 0 && !ended.spawnError ? 'passed' : 'failed';
  try {
    if (total > MAX_LOG_BYTES) {
      const rest = tail.subarray(-Math.min(total - MAX_LOG_BYTES, tail.length));
      writeSync(log.fd, `\n[kyro] output truncated: ${total - MAX_LOG_BYTES - rest.length} bytes omitted\n`);
      writeAll(log.fd, rest);
    }
    writeSync(log.fd, `\n[kyro] status=${outcome} exitCode=${ended.exitCode} signal=${ended.signal} durationMs=${durationMs}${ended.spawnError ? ` error=${ended.spawnError}` : ''}\n`);
  } finally {
    closeSync(log.fd);
  }
  if (logError) throw new KyroCoreError('WRITE_NOT_PERMITTED', `Could not store the output of check "${prepared.check.id}": ${(logError as Error).message}`, `Make ${RUNS_DIR} writable and free disk space.`);

  const run: CheckRun = {
    schemaVersion: 1,
    checkId: prepared.check.id,
    argv: prepared.argv,
    exitCode: ended.exitCode,
    signal: ended.signal,
    timedOut: ended.timedOut,
    startedAt,
    durationMs,
    treeBefore,
    treeAfter,
    outputSha256: hash.digest('hex'),
    definitionDigest: prepared.definitionDigest,
    ...(treeBefore !== null && treeAfter !== null && treeBefore !== treeAfter ? { treeChanged: true as const } : {}),
  };
  return { run, outcome, tail: printableTail(tail), logPath: log.path, spawnError: ended.spawnError };
}

interface Ended { exitCode: number | null; signal: string | null; timedOut: boolean; spawnError: string | null }

function execute(prepared: PreparedCheck, cwd: string, collect: (chunk: Buffer) => void): Promise<Ended> {
  const env = { ...process.env };
  delete env[TRUST_DIGEST_ENV];
  const posix = process.platform !== 'win32';
  return new Promise((done) => {
    let child: ChildProcess;
    try {
      const target = posix ? { file: prepared.program, args: prepared.argv.slice(1), verbatim: false } : resolveWindowsSpawn([prepared.program, ...prepared.argv.slice(1)]);
      // Own process group on POSIX, so a timeout reaches every descendant.
      child = spawn(target.file, target.args, { ...(posix ? { argv0: prepared.argv[0] } : {}), cwd, env, shell: false, detached: posix, windowsHide: true, windowsVerbatimArguments: target.verbatim, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      done({ exitCode: null, signal: null, timedOut: false, spawnError: (error as Error).message });
      return;
    }
    let timedOut = false;
    let spawnError: string | null = null;
    let drain: NodeJS.Timeout | null = null;
    let settled = false;
    const interrupted = (signal: NodeJS.Signals): void => {
      killTree(child);
      process.exit(signal === 'SIGINT' ? 130 : signal === 'SIGQUIT' ? 131 : 143);
    };
    const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
    for (const signal of signals) process.once(signal, interrupted);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, prepared.check.timeoutSeconds * 1000);
    const finish = (exitCode: number | null, signal: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (drain) clearTimeout(drain);
      for (const name of signals) process.removeListener(name, interrupted);
      // Background processes must not outlive the check and edit the tree after its receipt.
      if (posix) killTree(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      done({ exitCode: spawnError ? null : exitCode, signal, timedOut, spawnError });
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', (error) => { spawnError = error.message; finish(null, null); });
    // A descendant holding the pipes open would delay 'close' forever.
    child.on('exit', (code, signal) => { drain = setTimeout(() => finish(code, signal), DRAIN_GRACE_MS); });
    child.on('close', (code, signal) => finish(code, signal));
  });
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    // taskkill /T walks from a living parent; once it has exited, find what it left behind.
    const exited = child.exitCode !== null || child.signalCode !== null;
    for (const pid of exited ? windowsDescendants(windowsProcessTable(), child.pid) : [child.pid]) {
      // Absolute path: CreateProcess would otherwise look in the workspace first.
      spawnSync(system32('taskkill.exe'), ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    }
    return;
  }
  try { process.kill(-child.pid, 'SIGKILL'); }
  catch { /* The group already ended. */ }
}

function system32(...parts: string[]): string {
  return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...parts);
}

/** `pid parentPid` per line; empty when it cannot be read. */
function windowsProcessTable(): string {
  const query = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }';
  return spawnSync(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf-8', windowsHide: true, timeout: 20_000 }).stdout ?? '';
}

export function windowsDescendants(table: string, root: number): number[] {
  const rows = table.split(/\r?\n/).map((line) => line.trim().split(/\s+/).map(Number)).filter(([pid, parent]) => Number.isInteger(pid) && pid > 0 && Number.isInteger(parent));
  const found: number[] = [];
  for (let parents = [root]; parents.length > 0;) {
    parents = rows.filter(([pid, parent]) => parents.includes(parent) && pid !== root && !found.includes(pid)).map(([pid]) => pid);
    found.push(...parents);
  }
  return found;
}

/**
 * A bare name is looked up in absolute PATH entries only and never resolves inside the workspace, so
 * a repository cannot shadow the program a human approved. A name with a path is what they saw.
 */
export function resolveProgram(name: string, workspaceRoot: string = WORKSPACE_ROOT): string {
  if (name.includes('/') || (process.platform === 'win32' && name.includes('\\'))) return resolve(workspaceRoot, name);
  const root = realpathSync(workspaceRoot);
  const outside = (candidate: string): boolean => {
    try {
      if (!statSync(candidate).isFile()) return false;
      if (process.platform !== 'win32') accessSync(candidate, constants.X_OK);
      return !isInside(root, resolve(candidate)) && !isInside(root, realpathSync(candidate));
    } catch {
      return false;
    }
  };
  const path = process.env.PATH ?? process.env.Path ?? '';
  const found = process.platform === 'win32'
    ? windowsCandidates(name, path, process.env.PATHEXT, ';').find(outside)
    : (path || '/usr/bin:/bin').split(delimiter).filter((entry) => isAbsolute(entry)).map((entry) => join(entry, name)).find(outside);
  if (!found) {
    throw new KyroCoreError('CHECK_FAILED', `Program not found: ${escapeInvisible(name)} is not in any absolute PATH entry outside the workspace.`, 'Install it, or name a workspace program by path in validation.json (for example ./node_modules/.bin/tool).');
  }
  return found;
}

/**
 * Where Windows may find a bare name: PATH entries (quotes removed), then PATHEXT order limited to
 * what CreateProcess or cmd.exe can start. A dot in the name is not an extension (python3.11).
 */
export function windowsCandidates(name: string, path: string, pathext: string | undefined, separator: string): string[] {
  const startable = ['.com', '.exe', '.bat', '.cmd'];
  const declared = (pathext ?? '').split(';').map((entry) => entry.trim().toLowerCase()).filter((entry) => startable.includes(entry));
  const extensions = startable.includes(extname(name).toLowerCase()) ? [''] : declared.length > 0 ? declared : startable;
  const entries = (path.match(new RegExp(`(?:"[^"]*"|[^"${separator}])+`, 'g')) ?? [])
    .map((entry) => entry.replace(/"/g, ''))
    .filter((entry) => isAbsolute(entry));
  return entries.flatMap((entry) => extensions.map((extension) => `${join(entry, name)}${extension}`));
}

/** `.cmd`/`.bat` shims go through cmd.exe. A program given by path may still omit its extension. */
function resolveWindowsSpawn(argv: string[]): { file: string; args: string[]; verbatim: boolean } {
  const [name, ...args] = argv;
  const found = [name, ...['.com', '.exe', '.bat', '.cmd'].map((extension) => `${name}${extension}`)].find((candidate) => extname(candidate) !== '' && existsSync(candidate) && statSync(candidate).isFile());
  if (!found) throw new KyroCoreError('CHECK_FAILED', `Program not found: ${escapeInvisible(name)}.`, 'Install it or fix argv[0] in validation.json.');
  if (!/\.(cmd|bat)$/i.test(found)) return { file: found, args, verbatim: false };
  return { file: process.env.ComSpec ?? system32('cmd.exe'), args: ['/d', '/s', '/c', windowsCommandLine(found, args)], verbatim: true };
}

/** Every argument double-quoted; anything cmd.exe or the CRT could reinterpret is refused. */
export function windowsCommandLine(program: string, args: string[]): string {
  for (const value of [program, ...args]) {
    if (/["%!\r\n\0]/.test(value) || value.endsWith('\\')) {
      throw new KyroCoreError('INVALID_INPUT', `Argument cannot be passed safely to a Windows .cmd/.bat program: ${escapeInvisible(JSON.stringify(value))}.`, 'Avoid " % ! newlines and a trailing backslash, or call the underlying executable instead of the shim.');
    }
  }
  return `"${[program, ...args].map((value) => `"${value}"`).join(' ')}"`;
}

/**
 * The gitignored, machine-local directory for raw output. It ignores itself too, so a workspace that
 * has not re-run sync since this release still cannot commit output.
 */
function openRunLog(checkId: string): { fd: number; path: string } {
  const directory = assertSafeManagedPath(RUNS_DIR);
  ensureDurableDirectory(directory);
  const ignore = assertSafeManagedPath(`${RUNS_DIR}/.gitignore`);
  if (!existsSync(ignore) || readFileSync(ignore, 'utf-8') !== '*\n') writeFileSync(ignore, '*\n');
  const path = `${RUNS_DIR}/${new Date().toISOString().replace(/[:.]/g, '-')}-${checkId}-${randomUUID().slice(0, 8)}.log`;
  return { fd: openSync(assertSafeManagedPath(path), 'wx', 0o600), path };
}

function writeAll(fd: number, buffer: Buffer): void {
  for (let offset = 0; offset < buffer.length;) offset += writeSync(fd, buffer, offset);
}

/** Bounded terminal view: last lines only, with escape sequences and control characters removed. */
function printableTail(buffer: Buffer): string {
  return buffer.toString('utf-8')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/\p{Cf}/gu, '')
    .trimEnd()
    .split('\n')
    .slice(-TAIL_LINES)
    .join('\n')
    .slice(-4_000);
}
