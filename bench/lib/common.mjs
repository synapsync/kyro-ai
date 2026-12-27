import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync, mkdirSync, writeFileSync, rmSync, chmodSync, mkdtempSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname, delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';

export class BenchError extends Error {}

// Paths, host names and identities visible inside the sandbox must not name the experiment.
export const sandboxHome = '/home/dev';
const experimentNames = /kyro|bench/i;

// The sandbox mount table shows where its workspace lives on the host.
export function workspaceRoot() {
  const root = mkdtempSync(join(tmpdir(), 'run-'));
  if (experimentNames.test(realpathSync(root))) {
    rmSync(root, { recursive: true, force: true });
    throw new BenchError('TMPDIR would expose the experiment inside the sandbox; choose a neutral directory');
  }
  return root;
}

// Waits for every task before failing, so clean-up never races running work.
export async function settleAll(promises) {
  const results = await Promise.allSettled(promises);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return results.map(result => result.value);
}

export function insist(value, message) {
  if (!value) throw new BenchError(message);
}

export function safeError(error, redact = redactor()) {
  // Only harness-authored messages are safe. Spawn/FS/parser errors may embed
  // argv, file contents, paths or command output.
  const message = error instanceof BenchError ? error.message
    : typeof error?.code === 'string' && /^[A-Z_0-9]{2,32}$/.test(error.code)
      ? `System error (${error.code})` : 'Unexpected benchmark error';
  return redact(message).replace(/[\r\n]+/g, ' ').slice(0, 240);
}

export function discardTree(root) {
  try { rmSync(root, { recursive: true, force: true }); return null; }
  catch (error) {
    const warning = safeError(error);
    // Recover after recording the original failure. chmod only real directories
    // in the disposable tree, never symlink targets or hardlinked files.
    function openDirectories(path) {
      const stat = lstatSync(path);
      if (!stat.isDirectory()) return;
      chmodSync(path, stat.mode | 0o700);
      for (const name of readdirSync(path)) openDirectories(resolve(path, name));
    }
    try { openDirectories(root); rmSync(root, { recursive: true, force: true }); }
    catch { return { warning, removed: false }; }
    return { warning, removed: true };
  }
}

export function inside(root, path) {
  const full = resolve(root, path);
  const rel = relative(resolve(root), full);
  insist(rel && !rel.startsWith('..') && !isAbsolute(rel), 'Path must be below its root');
  return full;
}

export function checkedFile(root, path) {
  const full = inside(root, path);
  inside(realpathSync(root), relative(realpathSync(root), realpathSync(full)));
  insist(lstatSync(full).isFile(), 'Expected a regular file');
  return full;
}

export function noLinks(root, base = root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isSymbolicLink()) {
      // npm .bin links are normal. Only relative links confined to the tree are allowed.
      const target = readlinkSync(path);
      insist(!isAbsolute(target), 'Symlinks must be relative and confined to the workspace');
      inside(realpathSync(base), relative(realpathSync(base), realpathSync(path)));
      continue;
    }
    insist(entry.isFile() || entry.isDirectory(), 'Special files are not supported');
    if (entry.isDirectory()) noLinks(path, base);
  }
}

export function cleanEnv(home) {
  return {
    PATH: process.platform === 'win32' ? process.env.PATH : [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter),
    ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
    HOME: home, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Dev User', GIT_AUTHOR_EMAIL: 'dev@example.invalid',
    GIT_COMMITTER_NAME: 'Dev User', GIT_COMMITTER_EMAIL: 'dev@example.invalid',
    GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
  };
}

export function command(bin, args, options = {}) {
  const result = spawnSync(bin, args, {
    encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024,
    env: cleanEnv('/nonexistent'), ...options,
  });
  insist(!result.error && result.status === 0, `${bin} failed (${result.status ?? 'spawn'}); output withheld`);
  return result.stdout.trimEnd();
}

export const digest = value => createHash('sha256').update(value).digest('hex');
export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
export function writePrivate(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, value, { mode: 0o600 });
}

// Applied before writing any process output, summary or diff. No host credentials are read.
export function redactor(secrets = []) {
  const forms = secrets.filter(Boolean).flatMap(s => [s, encodeURIComponent(s), Buffer.from(s).toString('base64')]);
  return value => {
    let text = String(value);
    for (const secret of forms) text = text.split(secret).join('[REDACTED]');
    return text.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[REDACTED]');
  };
}
