#!/usr/bin/env node
// Close-validation stamp: records the validated git tree outside .agents/kyro/, reports it as
// valid/stale/missing/unavailable, gates close-sprint on staleness, and never touches sprint schemas.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createSandbox, repoRoot, runCli } from './lib/sandbox.mjs';

const require = createRequire(import.meta.url);
const { buildKyroProjectGitignore } = require(resolve(repoRoot, 'dist/cli/install-plan.js'));
const sandboxes = [];
const failures = [];
const COMMAND = 'node --test test/orders.test.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function same(actual, expected, label) {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function write(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Isolated workspace (optionally nested inside its repository) holding the `demo` scope. */
function workspace({ fixture = 'close-sprint-happy', git = true, commit = true, nested = '' } = {}) {
  const sandbox = createSandbox('kyro-close-stamp');
  sandboxes.push(sandbox);
  const repo = join(sandbox.root, 'repo');
  const root = join(repo, nested);
  mkdirSync(root, { recursive: true });
  cpSync(resolve(repoRoot, `fixtures/evals/${fixture}/state`), root, { recursive: true });
  write(root, '.agents/kyro/.gitignore', buildKyroProjectGitignore(null));
  write(root, 'src/orders.mjs', 'export const total = 1;\n');
  write(root, 'test/orders.test.mjs', '// orders\n');
  const gitConfig = join(sandbox.root, 'empty-gitconfig');
  writeFileSync(gitConfig, '');
  const env = sandbox.env({ GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: sandbox.root });
  const gitIn = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf-8' });
  const init = (cwd) => {
    gitIn(cwd, 'init', '-q');
    for (const [key, value] of [['user.name', 'Kyro Test'], ['user.email', 'kyro-test@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', join(sandbox.root, 'no-hooks')]]) gitIn(cwd, 'config', key, value);
  };
  const commitAll = (cwd, message) => { gitIn(cwd, 'add', '-A'); gitIn(cwd, 'commit', '-qm', message); };
  if (git) {
    init(repo);
    if (commit) commitAll(repo, 'baseline');
  }
  const run = (args) => runCli(args, { cwd: root, env });
  const envelope = (args) => {
    const result = run([...args, '--json']);
    let parsed;
    try { parsed = JSON.parse(result.stdout); } catch { throw new Error(`${args.join(' ')} returned no JSON: ${result.stdout}${result.stderr}`); }
    return { status: result.status, ...parsed };
  };
  const data = (args) => {
    const result = envelope(args);
    assert(result.status === 0, `${args.join(' ')} failed: ${JSON.stringify(result.error)}`);
    return result.data;
  };
  const ok = (args) => {
    const result = run(args);
    assert(result.status === 0, `${args.join(' ')} failed: ${result.stdout}${result.stderr}`);
    return result.stdout;
  };
  return {
    repo, root, env, run, envelope, data, ok, init, commitAll,
    git: (...args) => gitIn(repo, ...args),
    stampPath: join(root, '.agents/kyro/scopes/demo/close-validation.json'),
    archive: join(root, '.agents/kyro/scopes/demo/archive'),
    status: () => data(['close-validation', '--kyro-scope', 'demo']),
    packStamp: () => data(['context-pack', '--kyro-scope', 'demo']).validation.closeStamp,
    record: (...extra) => data(['close-validation', '--kyro-scope', 'demo', '--record', '--command', COMMAND, ...extra]),
    close: (outcome) => envelope(['close-sprint', '--kyro-scope', 'demo', '--outcome', outcome, '--yes']),
  };
}

/** A real record produced in a git workspace, for planting in workspaces that cannot record one. */
function recordedStamp() {
  const ws = workspace();
  ws.record();
  return readFileSync(ws.stampPath, 'utf-8');
}

function archiveFiles(ws) {
  return existsSync(ws.archive) ? readdirSync(ws.archive) : [];
}

function expectStale(ws, files, label) {
  for (const [source, view] of [['status', ws.status()], ['pack', ws.packStamp()]]) {
    same(view.status, 'stale', `${label} ${source} status`);
    same(view.changedFilesSinceStamp, files, `${label} ${source} files`);
  }
}

check('missing → record → valid, gitignored, and sprint state untouched', () => {
  const ws = workspace();
  same(ws.status().status, 'missing', 'status before record');
  same(ws.packStamp().status, 'missing', 'pack before record');
  const sprintBefore = readFileSync(join(ws.root, '.agents/kyro/scopes/demo/sprint.json'), 'utf-8');
  const preview = ws.record('--dry-run');
  same(preview.outcome, 'preview', 'dry run outcome');
  assert(!existsSync(ws.stampPath), 'dry run must not write the stamp');
  const gitStatus = () => ws.git('status', '--porcelain', '--untracked-files=all');
  const recorded = ws.record();
  same(recorded.outcome, 'applied', 'record outcome');
  const stamp = JSON.parse(readFileSync(ws.stampPath, 'utf-8'));
  same(Object.keys(stamp).sort(), ['commands', 'files', 'headCommit', 'integrationStatus', 'note', 'recordedAt', 'schemaVersion', 'scope', 'sprintN', 'sprintSlug', 'worktreeDigest'], 'record keys');
  same([stamp.schemaVersion, stamp.sprintN, stamp.sprintSlug, stamp.integrationStatus, stamp.note, stamp.files], [1, 1, 'demo-sprint', 'ran', null, {}], 'record content');
  assert(!gitStatus().includes('close-validation.json'), `stamp must be gitignored: ${gitStatus()}`);
  for (const view of [ws.status(), ws.packStamp()]) {
    same([view.status, view.changedFilesSinceStamp, view.commands, view.integrationStatus], ['valid', [], [COMMAND], 'ran'], 'valid view');
  }
  assert(ws.ok(['close-validation', '--kyro-scope', 'demo']).startsWith('Close validation stamp: valid'), 'human summary');
  assert(ws.ok(['context-pack', '--kyro-scope', 'demo']).includes(`Close stamp: valid (head ${stamp.headCommit.slice(0, 12)}, commands: ${COMMAND})`), 'pack text');
  same(ws.data(['context-pack', '--kyro-scope', 'demo', '--task', 'T1.1']).validation.closeStamp, null, 'task pack has no stamp');
  same(readFileSync(join(ws.root, '.agents/kyro/scopes/demo/sprint.json'), 'utf-8'), sprintBefore, 'sprint.json unchanged');
});

check('Kyro state changes keep the stamp valid', () => {
  const ws = workspace();
  ws.record('--status', 'deferred', '--note', 'CI runs the aggregate');
  ws.ok(['debt', 'add', '--kyro-scope', 'demo', '--title', 'Follow up', '--priority', 'low']);
  ws.ok(['rule', 'add', '--kyro-scope', 'demo', '--rule', 'Run focused tests', '--tag', 'testing']);
  const view = ws.packStamp();
  same([view.status, view.integrationStatus, view.note], ['valid', 'deferred', 'CI runs the aggregate'], 'valid after Kyro writes');
});

check('tracked edit, untracked file, deletion, symlink and HEAD moves are stale and named', () => {
  const ws = workspace();
  ws.record();
  write(ws.root, 'src/orders.mjs', 'export const total = 2;\n');
  expectStale(ws, ['src/orders.mjs'], 'tracked edit');
  write(ws.root, 'src/orders.mjs', 'export const total = 1;\n');
  same(ws.status().status, 'valid', 'reverting restores the validated tree');
  write(ws.root, 'test/new.test.mjs', '// new\n');
  expectStale(ws, ['test/new.test.mjs'], 'untracked file');
  ws.record();
  write(ws.root, 'test/new.test.mjs', '// edited after record\n');
  expectStale(ws, ['test/new.test.mjs'], 'already-untracked file edited');
  ws.git('add', 'test/new.test.mjs');
  ws.record();
  rmSync(join(ws.root, 'src/orders.mjs'));
  symlinkSync('missing-target', join(ws.root, 'link'));
  expectStale(ws, ['link', 'src/orders.mjs'], 'deletion and symlink');
  ws.record();
  same(ws.status().status, 'valid', 'dirty tree can be stamped');
  ws.commitAll(ws.repo, 'commit validated tree');
  expectStale(ws, ['link', 'src/orders.mjs', 'test/new.test.mjs'], 'commit after record');
  ws.record();
  write(ws.root, '.agents/kyro/scopes/demo/note.md', 'kyro only\n');
  ws.commitAll(ws.repo, 'kyro only');
  const moved = ws.status();
  same([moved.status, moved.changedFilesSinceStamp], ['valid', []], 'Kyro-only commit keeps tree outside .agents/kyro valid');
});

check('nested workspace and nested repository edits are seen', () => {
  const ws = workspace({ nested: 'packages/app' });
  const inner = join(ws.root, 'vendor/lib');
  write(inner, 'lib.mjs', 'one\n');
  ws.init(inner);
  ws.commitAll(inner, 'inner');
  ws.record();
  ws.ok(['debt', 'add', '--kyro-scope', 'demo', '--title', 'Follow up', '--priority', 'low']);
  same(ws.status().status, 'valid', 'nested .agents/kyro excluded');
  write(inner, 'lib.mjs', 'two\n');
  expectStale(ws, ['packages/app/vendor/lib/'], 'nested repository edit');
  ws.record();
  write(inner, 'lib.mjs', 'three\n');
  expectStale(ws, ['packages/app/vendor/lib/'], 'second nested repository edit');
  write(ws.repo, 'outside.txt', 'sibling\n');
  assert(ws.status().changedFilesSinceStamp.includes('outside.txt'), 'files outside the workspace count');
});

check('stale stamp blocks shipped close with zero writes; re-record closes and removes it', () => {
  const ws = workspace();
  ws.record();
  write(ws.root, 'src/orders.mjs', 'export const total = 3;\n');
  const sprintPath = join(ws.root, '.agents/kyro/scopes/demo/sprint.json');
  const before = readFileSync(sprintPath, 'utf-8');
  for (const args of [['--yes'], ['--dry-run']]) {
    const blocked = ws.envelope(['close-sprint', '--kyro-scope', 'demo', '--outcome', 'shipped', ...args]);
    same([blocked.status, blocked.error?.code], [1, 'STALE_CLOSE_VALIDATION'], `blocked ${args}`);
    assert(blocked.error.message.includes('src/orders.mjs') && blocked.error.remedy.includes('close-validation --kyro-scope demo --record'), JSON.stringify(blocked.error));
  }
  same(archiveFiles(ws), [], 'no archive files');
  same(readFileSync(sprintPath, 'utf-8'), before, 'sprint.json unchanged');
  ws.record();
  same(ws.status().status, 'valid', 're-recorded');
  const closed = ws.close('shipped');
  same(closed.status, 0, `close: ${JSON.stringify(closed.error)}`);
  assert(!existsSync(ws.stampPath), 'close removes the stamp');
  assert(archiveFiles(ws).some((name) => name.endsWith('.checkpoint.json')), 'checkpoint written');
  assert(!archiveFiles(ws).some((name) => readFileSync(join(ws.archive, name), 'utf-8').includes('worktreeDigest')), 'stamp never enters archives');
  same(ws.status().status, 'missing', 'no active sprint');
  same(ws.data(['context-pack', '--kyro-scope', 'demo']).validation.closeStamp, null, 'pack without active sprint');
  same(ws.envelope(['close-validation', '--kyro-scope', 'demo', '--record', '--command', COMMAND]).error?.code, 'NO_ACTIVE_SPRINT', 'record without sprint');
  write(ws.root, '.agents/kyro/scopes/demo/close-validation.json', '{}');
  const retry = ws.close('shipped');
  same(retry.status, 0, `matching retry is not gated: ${JSON.stringify(retry.error)}`);
  assert(!existsSync(ws.stampPath), 'retry removes a leftover stamp');
});

check('abandoned/aborted close ignores a stale stamp; a missing stamp never blocks', () => {
  for (const outcome of ['abandoned', 'aborted']) {
    const stale = workspace();
    stale.record();
    write(stale.root, 'src/orders.mjs', 'export const total = 4;\n');
    const closedAbandoned = stale.close(outcome);
    same(closedAbandoned.status, 0, `${outcome}: ${JSON.stringify(closedAbandoned.error)}`);
    assert(!existsSync(stale.stampPath), `${outcome} close removes the stamp`);
  }
  const none = workspace();
  const closed = none.close('shipped');
  same(closed.status, 0, `missing stamp: ${JSON.stringify(closed.error)}`);
});

check('leftover stamps are missing, malformed or symlinked stamps are stale', () => {
  const ws = workspace();
  ws.record();
  const stamp = JSON.parse(readFileSync(ws.stampPath, 'utf-8'));
  writeFileSync(ws.stampPath, JSON.stringify({ ...stamp, sprintN: 7 }));
  same(ws.status().status, 'missing', 'other sprint number');
  writeFileSync(ws.stampPath, JSON.stringify({ ...stamp, sprintSlug: 'older' }));
  same(ws.packStamp().status, 'missing', 'other sprint slug');
  for (const content of ['{ not json', JSON.stringify({ ...stamp, schemaVersion: 2 }), JSON.stringify({ ...stamp, files: { a: { state: 'bogus' } } })]) {
    writeFileSync(ws.stampPath, content);
    const view = ws.status();
    same([view.status, view.reason], ['stale', 'invalid close-validation.json'], content);
  }
  same(ws.close('shipped').error?.code, 'STALE_CLOSE_VALIDATION', 'invalid stamp fails closed');
  const outside = join(ws.repo, '..', 'outside.json');
  writeFileSync(outside, JSON.stringify(stamp));
  rmSync(ws.stampPath);
  symlinkSync(outside, ws.stampPath);
  same(ws.status().status, 'stale', 'symlinked stamp is not trusted');
  for (const action of [['--record', '--command', COMMAND], ['--clear']]) {
    same(ws.envelope(['close-validation', '--kyro-scope', 'demo', ...action]).error?.code, 'INVALID_INPUT', `symlink refused ${action[0]}`);
  }
  same(readFileSync(outside, 'utf-8'), JSON.stringify(stamp), 'symlink target untouched');
});

check('clear, input validation and git requirements', () => {
  const ws = workspace();
  const base = ['close-validation', '--kyro-scope', 'demo'];
  for (const args of [['--record'], ['--record', '--command', '  '], ['--record', '--command', 'x', '--status', 'nope'], ['--record', '--clear'], ['--command', 'x'], ['--bogus']]) {
    same(ws.envelope([...base, ...args]).error?.code, 'INVALID_INPUT', args.join(' '));
  }
  assert(!existsSync(ws.stampPath), 'refusals write nothing');
  ws.record();
  same(ws.data([...base, '--clear', '--dry-run']).outcome, 'preview', 'clear preview');
  assert(existsSync(ws.stampPath), 'clear preview keeps the stamp');
  same(ws.data([...base, '--clear']).outcome, 'applied', 'clear');
  assert(!existsSync(ws.stampPath), 'clear removes the stamp');
  same(ws.data([...base, '--clear']).outcome, 'noop', 'clear again');
  for (const options of [{ git: false }, { commit: false }]) {
    const bare = workspace(options);
    const refused = bare.envelope([...base, '--record', '--command', COMMAND]);
    same(refused.error?.code, 'GIT_UNAVAILABLE', JSON.stringify(options));
    same(bare.status().status, 'missing', 'no stamp without git');
    writeFileSync(bare.stampPath, recordedStamp());
    const view = bare.status();
    same(view.status, 'unavailable', 'stamp without git');
    assert(view.reason, 'unavailable carries a reason');
    const closed = bare.close('shipped');
    same(closed.status, 0, `unavailable never blocks: ${JSON.stringify(closed.error)}`);
  }
});

check('status checks are lock-free; writes take the writer lock', () => {
  const ws = workspace();
  const lock = resolve(repoRoot, 'dist/cli/pipeline/state-writer-lock.js');
  const cli = resolve(repoRoot, 'dist/cli.js');
  const probe = `
    const { spawnSync } = require('node:child_process');
    require(${JSON.stringify(lock)}).withStateWriterLock(() => {
      const go = (args, timeout) => spawnSync(process.execPath, [${JSON.stringify(cli)}, 'close-validation', '--kyro-scope', 'demo', ...args], { encoding: 'utf-8', timeout });
      // The writer would wait out the full lock timeout; a short bound proves it is blocked.
      const read = go([], 60000); const write = go(['--record', '--command', 'x'], 2000);
      process.stdout.write(JSON.stringify({ read: read.status, write: write.status }));
    });`;
  const result = spawnSync(process.execPath, ['-e', probe], { cwd: ws.root, env: ws.env, encoding: 'utf-8', timeout: 90000 });
  assert(result.status === 0, `probe failed: ${result.stderr}`);
  const outcome = JSON.parse(result.stdout);
  same(outcome.read, 0, 'read under a held lock');
  assert(outcome.write !== 0 && !existsSync(ws.stampPath), `write must not bypass the lock: ${result.stdout}`);
});

check('qa_or_close advertises the record recipe without naming a qa verb', () => {
  const ws = workspace({ fixture: 'route-execute-task' });
  ws.ok(['record-evidence', 'T1.1', '--kyro-scope', 'demo', '--summary', 'Done.', '--validation', COMMAND]);
  ws.ok(['review', 'T1.1', '--kyro-scope', 'demo', '--verdict', 'pass']);
  const pack = ws.data(['context-pack', '--kyro-scope', 'demo']);
  same(pack.nextAction, 'qa_or_close', 'route');
  const recipe = pack.cliRecipes.find((item) => item.id === 'close-validation-record');
  assert(recipe?.command.includes('close-validation --kyro-scope demo --record --command "<cmd>"'), JSON.stringify(pack.cliRecipes));
  assert(pack.cliRecipes.some((item) => item.id === 'analyze'), 'analyze stays');
});

for (const sandbox of sandboxes) sandbox.cleanup();
if (failures.length) {
  console.error(`\n${failures.length} close-validation stamp check(s) failed`);
  process.exit(1);
}
console.log('\ncheck:close-validation-stamp — stamp lifecycle and close gate verified');
