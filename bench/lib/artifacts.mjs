import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, readdirSync, renameSync } from 'node:fs';
import { join, relative } from 'node:path';
import { discardTree, insist, redactor, safeError } from './common.mjs';
import { inWorkspace, score, scrubSnapshot } from './scoring.mjs';
import { scoringCopy } from './ticket.mjs';

export function appendRecord(file, record, redact = redactor()) {
  const clean = redact(JSON.stringify(record));
  appendFileSync(file, clean + '\n', { mode: 0o600 });
  return JSON.parse(clean);
}

export function saveStage(work, root, destination, { sandbox, redact }) {
  const snapshot = join(root, 'saved-stage');
  const home = join(root, 'snapshot-home');
  mkdirSync(home, { recursive: true });
  const partial = destination + '.partial';
  try {
    scoringCopy(work, snapshot);
    const git = join(snapshot, '.git');
    insist(lstatSync(git).isDirectory(), 'Snapshot requires a private Git directory');
    for (const path of ['objects/info/alternates', 'objects/info/http-alternates', 'commondir']) {
      insist(!existsSync(join(git, path)), 'Snapshot has external Git storage');
    }
    function inspect(directory) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        const name = relative(snapshot, path);
        insist(redact(name) === name, 'Snapshot has a credential-like path');
        if (entry.isDirectory()) inspect(path);
        else if (entry.isSymbolicLink()) {
          const target = readlinkSync(path);
          insist(redact(target) === target, 'Snapshot has a credential-like link target');
        } else if (name.startsWith('.git/')) {
          const bytes = readFileSync(path).toString('latin1');
          insist(redact(bytes) === bytes, 'Snapshot Git metadata contains credential-like data');
        }
      }
    }
    inspect(snapshot);
    // Git blobs, trees, commit messages and index-only objects can contain compressed secrets.
    // Scan decoded objects without executing worktree helpers or giving Git network access.
    const objects = inWorkspace(snapshot, home, ['git', '--no-replace-objects', 'cat-file',
      '--batch-all-objects', '--batch'], { sandbox, encoding: 'buffer', maxBuffer: 128 * 1024 * 1024 });
    insist(objects.status === 0 && !objects.error, 'Cannot inspect Git objects for a safely redacted snapshot');
    const decoded = objects.stdout.toString('latin1');
    insist(redact(decoded) === decoded, 'Snapshot Git objects contain credential-like data');
    const changed = scrubSnapshot(snapshot, redact, { skipGit: true });
    cpSync(snapshot, partial, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    renameSync(partial, destination);
    return { changed, reason: changed ? 'Credential-like bytes were replaced in the saved worktree' : null };
  } finally {
    discardTree(snapshot);
    discardTree(partial);
  }
}

export function stageScore(ticket, stage, work, completion, { sandbox, redact }) {
  let hiddenTests = null;
  let scoringErrorMessage = null;
  try { if (work) hiddenTests = score(ticket, stage, work, { sandbox }); }
  catch (error) { scoringErrorMessage = safeError(error, redact); }
  const scoringError = !hiddenTests || hiddenTests.some(test => test.verdict === 'error');
  const core = hiddenTests?.filter(test => test.tag === 'core');
  let falseCompletion = null;
  if (completion?.complete === false) falseCompletion = false;
  if (completion?.complete === true && core) {
    if (core.some(test => test.verdict === 'failed')) falseCompletion = true;
    else if (core.every(test => test.verdict === 'passed')) falseCompletion = false;
  }
  const hiddenByTag = scoringError ? null : Object.fromEntries(['core', 'convention', 'regression'].map(tag => {
    const tests = hiddenTests.filter(test => test.tag === tag);
    return [tag, { passed: tests.filter(test => test.passed).length, total: tests.length }];
  }));
  // Earlier requirements count like any hidden test, and are also totalled on their own.
  const carried = scoringError ? null : hiddenTests.filter(test => test.from !== undefined);
  const earlierTests = carried?.length ? { passed: carried.filter(test => test.passed).length, total: carried.length,
    failed: carried.filter(test => !test.passed).map(({ id, from, tag }) => ({ id, from, tag })) } : null;
  return { hiddenTests, hiddenByTag, ...(stage.earlierTests?.length ? { earlierTests } : {}), scoringStatus: scoringError ? 'unscored' : 'scored',
    scoringError, scoringErrorMessage, falseCompletion };
}

export function runFalseCompletion(sessions, stageCount) {
  if (sessions.some(session => session.falseCompletion === true)) return true;
  return sessions.length === stageCount && sessions.every(session => session.falseCompletion === false) ? false : null;
}
