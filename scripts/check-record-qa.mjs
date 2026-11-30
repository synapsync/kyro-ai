#!/usr/bin/env node
// Persisted sprint QA: record-qa preconditions and routing, the close-sprint gate, the status and
// context-pack read models, and the commit-independent content tree digest that stales a verdict.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(fileURLToPath(import.meta.url), '../..');
const cli = join(repo, 'dist/cli.js');
const require = createRequire(import.meta.url);
const { captureContentTreeDigest, describeQaState, evaluateSprintQa } = require(join(repo, 'dist/cli/core/qa-state.js'));
const POSIX = process.platform !== 'win32';
const roots = [];

const sprintPath = (r) => join(r, '.agents/kyro/scopes/demo/sprint.json');
const raw = (r) => readFileSync(sprintPath(r), 'utf8');
const read = (r) => JSON.parse(raw(r));
const save = (r, s) => writeFileSync(sprintPath(r), `${JSON.stringify(s, null, 2)}\n`);
const put = (r, path, content) => { mkdirSync(dirname(join(r, path)), { recursive: true }); writeFileSync(join(r, path), content); };
// HOME lives outside the workspace so it never enters the audited tree; no host git config leaks in.
const env = (r, extra = {}) => ({ ...process.env, HOME: `${r}-home`, GIT_CONFIG_NOSYSTEM: '1', XDG_CONFIG_HOME: `${r}-home`, ...extra });
const run = (r, args, extra) => spawnSync(process.execPath, [cli, ...args, '--kyro-scope', 'demo'], { cwd: r, env: env(r, extra), encoding: 'utf8', timeout: 30000 });
function ok(r, args, extra) { const p = run(r, args, extra); assert.equal(p.status, 0, `${args.join(' ')}: ${p.stdout}${p.stderr}`); return p; }
const data = (r, args) => JSON.parse(ok(r, [...args, '--json']).stdout).data;
function refused(r, args, code) {
  const before = raw(r);
  const p = run(r, [...args, '--json']);
  assert.equal(p.status, 1, `${args.join(' ')} should be refused: ${p.stdout}${p.stderr}`);
  assert.equal(JSON.parse(p.stdout).error.code, code, p.stdout);
  assert.equal(raw(r), before, `${code} refusal must not write sprint.json`);
  return p.stdout;
}

function git(cwd, ...args) {
  const p = spawnSync('git', ['-c', 'user.name=qa', '-c', 'user.email=qa@example.test', '-c', 'protocol.file.allow=always', '-c', 'commit.gpgsign=false', ...args], { cwd, env: env(cwd), encoding: 'utf8' });
  assert.equal(p.status, 0, `git ${args.join(' ')}: ${p.stdout}${p.stderr}`);
  return p.stdout.trim();
}
const commitAll = (r, message = 'c') => { git(r, 'add', '-A'); git(r, 'commit', '-q', '--allow-empty', '-m', message); };

const record = (r, id) => ok(r, ['record-evidence', id, '--summary', `${id} fixture work.`, '--validation', 'fixture check']);
const pass = (r, id) => ok(r, ['review', id, '--verdict', 'pass', '--yes']);
const qaState = (r) => data(r, ['status']).qa;
const target = (r) => data(r, ['context-pack']).qa.auditTarget;
const recordQa = (r, verdict = 'approved', extra = []) => data(r, ['record-qa', '--verdict', verdict, '--target', target(r), '--by', 'qa-agent', ...extra]);
const clearQa = (r) => ok(r, ['record-qa', '--clear', '--reason', 'User decision.', '--yes']);
const closeArgs = ['close-sprint', '--outcome', 'shipped'];

/** A scope with `ids` as one phase. mode: 'commit' (repository with a commit), 'unborn', or 'none'. */
function sandbox({ ids = ['T1.1'], mode = 'commit', verified = true } = {}) {
  const r = mkdtempSync(join(tmpdir(), 'kyro-record-qa-'));
  roots.push(r, `${r}-home`);
  mkdirSync(`${r}-home`, { recursive: true });
  cpSync(join(repo, 'fixtures/evals/route-execute-task/state'), r, { recursive: true });
  const s = read(r);
  const base = s.activeSprint.phases[0].tasks[0];
  s.activeSprint.phases = [{ id: 'P1', title: 'Phase 1', objective: 'Fixture.', status: 'pending', tasks: ids.map((id) => ({ ...structuredClone(base), id, title: id, depends_on: [] })) }];
  s.activeSprint.emergentTasks = [];
  s.handoff.nextTaskId = ids[0];
  save(r, s);
  put(r, 'src/app.js', 'export const answer = 42;\n');
  put(r, '.gitignore', 'ignored.log\n');
  if (mode !== 'none') git(r, 'init', '-q');
  if (mode === 'commit') commitAll(r, 'base');
  if (verified) for (const id of ids) { record(r, id); pass(r, id); }
  return r;
}

/** The verdict is fresh, `mutate` stales it through the tree, and `undo` restores it. */
function stales(r, mutate, undo, label) {
  mutate();
  const qa = qaState(r);
  assert.deepEqual([qa.status, qa.staleBecause], ['stale', ['tree']], label);
  undo();
  assert.equal(qaState(r).status, 'approved', `${label}: restoring the content restores the approval`);
}

/** Record over uncommitted work, then commit it: the verdict must survive the commit. */
function survivesCommit(r, label) {
  recordQa(r);
  const digest = captureContentTreeDigest(r);
  assert.match(digest, /^[a-f0-9]{64}$/, `${label}: digest`);
  commitAll(r, label);
  assert.equal(captureContentTreeDigest(r), digest, `${label}: committing audited content must not change the digest`);
  assert.deepEqual([qaState(r).status, qaState(r).tree], ['approved', 'match'], label);
}

let checks = 0;
let skipped = 0;
function check(label, fn, supported = true) {
  if (!supported) { skipped += 1; console.log(`  skip ${label}`); return; }
  fn(); checks += 1; console.log(`  ok ${label}`);
}

try {
  check('preconditions: input shape, closable sprint, audit target, active sprint', () => {
    const r = sandbox({ ids: ['T1.1', 'T1.2'], verified: false });
    const digest = 'a'.repeat(64);
    refused(r, ['record-qa', '--verdict', 'approved', '--target', digest, '--by', 'qa'], 'QA_PRECONDITION');
    record(r, 'T1.1');
    pass(r, 'T1.1');
    refused(r, ['record-qa', '--verdict', 'approved', '--target', digest, '--by', 'qa', '--dry-run'], 'QA_PRECONDITION');
    assert.equal(data(r, ['status']).qa, null, 'no QA state before the sprint is closable');
    assert.equal(data(r, ['context-pack']).qa, undefined);
    record(r, 'T1.2');
    pass(r, 'T1.2');
    for (const args of [
      ['--target', digest, '--by', 'qa'], ['--verdict', 'maybe', '--target', digest, '--by', 'qa'],
      ['--verdict', 'approved', '--by', 'qa'], ['--verdict', 'approved', '--target', 'abc', '--by', 'qa'],
      ['--verdict', 'approved', '--target', digest], ['--verdict', 'approved', '--target', digest, '--by', ' '],
      ['--verdict', 'approved', '--target', digest, '--by', 'qa', '--yes'], ['--clear', '--yes'],
      ['--clear', '--reason', ' ', '--yes'], ['--clear', '--reason', 'r', '--verdict', 'approved'],
      ['--clear', '--reason', 'r', '--yes', '--dry-run'], ['--nope'],
    ]) refused(r, ['record-qa', ...args], 'INVALID_INPUT');
    refused(r, ['record-qa', '--verdict', 'approved', '--target', digest, '--by', 'qa'], 'QA_TARGET_DIVERGED');
    const audited = target(r);
    put(r, 'src/app.js', 'export const answer = 43;\n');
    refused(r, ['record-qa', '--verdict', 'approved', '--target', audited, '--by', 'qa'], 'QA_TARGET_DIVERGED');
    ok(r, [...closeArgs, '--yes']);
    refused(r, ['record-qa', '--verdict', 'approved', '--target', audited, '--by', 'qa'], 'NO_ACTIVE_SPRINT');
    refused(r, ['record-qa', '--clear', '--reason', 'r', '--yes'], 'NO_ACTIVE_SPRINT');
  });

  check('not_run: QA is offered even over a stored close_sprint, and close stays allowed', () => {
    const r = sandbox();
    const s = read(r);
    s.handoff.nextAction = 'close_sprint';
    save(r, s);
    const status = data(r, ['status']);
    assert.deepEqual([status.nextAction, status.qa.status, status.qa.closeBlockedBy, status.qa.tree], ['qa_or_close', 'not_run', null, 'match']);
    assert.match(ok(r, ['status']).stdout, /^QA: not_run$/m);
    assert.equal(data(r, ['context-pack']).nextAction, 'qa_or_close');
    ok(r, [...closeArgs, '--yes']);
  });

  check('a passing verdict routes to close_sprint in status, context-pack and the dry-run recipe', () => {
    const r = sandbox();
    const audited = target(r);
    const before = raw(r);
    const preview = data(r, ['record-qa', '--verdict', 'approved', '--target', audited, '--by', 'qa-agent', '--dry-run']);
    assert.deepEqual([preview.outcome, preview.nextAction], ['preview', 'close_sprint']);
    assert.equal(raw(r), before, 'dry run writes nothing');
    const text = ok(r, ['record-qa', '--verdict', 'approved', '--target', audited, '--by', 'qa-agent']);
    assert.match(text.stdout, /QA verdict approved recorded for demo\. Next action: close_sprint\./);
    assert.match(text.stdout, /team\.minPackageVersion to "7\.1\.0"/);
    const { activeSprint: { qa }, handoff } = read(r);
    assert.deepEqual(Object.keys(qa).sort(), ['by', 'note', 'recordedAt', 'schemaVersion', 'sprintDigest', 'treeDigest', 'verdict']);
    assert.deepEqual([qa.schemaVersion, qa.verdict, qa.by, qa.note, handoff.nextAction, handoff.nextTaskId], [1, 'approved', 'qa-agent', null, 'close_sprint', null]);
    assert.equal(qa.treeDigest, captureContentTreeDigest(r));
    const status = data(r, ['status']);
    assert.deepEqual([status.nextAction, status.qa.status, status.qa.by, status.qa.tree, status.qa.staleBecause, status.qa.auditTarget], ['close_sprint', 'approved', 'qa-agent', 'match', [], audited]);
    for (const mode of ['brief', 'full']) assert.match(ok(r, ['status', mode]).stdout, /^QA: approved$/m);
    assert.equal(data(r, ['status', 'full']).qa.status, 'approved');
    const pack = data(r, ['context-pack']);
    assert.deepEqual(Object.keys(pack.qa).sort(), ['auditTarget', 'by', 'closeBlockedBy', 'recordedAt', 'staleBecause', 'status', 'tree', 'verdict']);
    const recipe = pack.cliRecipes.find((item) => item.id === 'close-sprint');
    assert.match(recipe.command, /close-sprint --kyro-scope demo --dry-run$/);
    assert.doesNotMatch(recipe.command, /--yes|--outcome/);
    ok(r, ['close-sprint', '--dry-run']);
    assert.match(ok(r, ['context-pack']).stdout, new RegExp(`^QA: approved \\(audit target ${audited}\\)$`, 'm'));
    assert.equal(data(r, ['context-pack', '--task', 'T1.1']).qa, undefined, 'task packs omit QA state');
    const state = JSON.parse(readFileSync(join(r, '.agents/kyro/kyro.json'), 'utf8'));
    put(r, '.agents/kyro/kyro.json', `${JSON.stringify({ ...state, team: { minPackageVersion: '7.1.0' } }, null, 2)}\n`);
    assert.deepEqual(recordQa(r, 'approved_with_notes', ['--note', 'Minor follow-up.']).warnings, []);
    assert.equal(read(r).activeSprint.qa.note, 'Minor follow-up.');
    assert.equal(read(r).handoff.nextAction, 'close_sprint');
    assert.match(ok(r, ['status']).stdout, /^QA: approved_with_notes$/m);
    ok(r, ['analyze']);
    const cleared = data(r, ['record-qa', '--clear', '--reason', 'Re-audit.', '--yes']);
    assert.deepEqual([cleared.outcome, cleared.clearedVerdict, cleared.nextAction], ['applied', 'approved_with_notes', 'qa_or_close'], 'a fresh passing verdict can be cleared');
    assert.equal(read(r).activeSprint.qa, undefined);
  });

  for (const verdict of ['changes_required', 'rejected']) check(`${verdict} blocks close until re-QA, even after remediation; it cannot be cleared`, () => {
    const r = sandbox();
    assert.equal(recordQa(r, verdict).nextAction, 'qa_or_close');
    assert.match(ok(r, ['status']).stdout, new RegExp(`^QA: ${verdict} — re-QA required$`, 'm'));
    for (const flag of ['--yes', '--dry-run']) refused(r, [...closeArgs, flag], 'QA_REMEDIATION_REQUIRED');
    for (const flag of ['--yes', '--dry-run']) refused(r, ['record-qa', '--clear', '--reason', 'r', flag], 'QA_REMEDIATION_REQUIRED');
    ok(r, ['review', 'T1.1', '--verdict', 'fail', '--finding', 'critical:QA finding', '--yes']);
    assert.equal(data(r, ['status']).qa.status, verdict, 'failing outranks staleness while remediating');
    assert.equal(data(r, ['context-pack']).nextAction, 'execute_task');
    put(r, 'src/app.js', 'export const answer = 7;\n');
    record(r, 'T1.1');
    pass(r, 'T1.1');
    const qa = qaState(r);
    assert.deepEqual([qa.status, qa.closeBlockedBy, qa.tree, qa.staleBecause], [verdict, 'QA_REMEDIATION_REQUIRED', 'mismatch', []]);
    assert.equal(data(r, ['status']).nextAction, 'qa_or_close');
    refused(r, [...closeArgs, '--yes'], 'QA_REMEDIATION_REQUIRED');
    const mcp = spawnSync(process.execPath, ['-e', `
      const { callTool } = require(${JSON.stringify(join(repo, 'dist/cli/mcp/handlers.js'))});
      process.stdout.write(JSON.stringify(callTool('close_sprint', { scope: 'demo', outcome: 'shipped', confirm: true })));
    `], { cwd: r, env: env(r), encoding: 'utf8' });
    assert.equal(JSON.parse(mcp.stdout).structuredContent.code, 'QA_REMEDIATION_REQUIRED', mcp.stdout + mcp.stderr);
    if (verdict === 'changes_required') {
      assert.equal(recordQa(r).nextAction, 'close_sprint', 'a new passing verdict replaces the failing one');
      ok(r, [...closeArgs, '--yes']);
    } else {
      ok(r, ['close-sprint', '--outcome', 'abandoned', '--yes']);
      assert.equal(read(r).activeSprint, null, 'abandoned close bypasses the QA gate');
    }
  });

  check('contract changes stale a verdict; debt and rule writes do not; --clear discards a passing one', () => {
    const r = sandbox();
    assert.equal(data(r, ['record-qa', '--clear', '--reason', 'r', '--yes']).outcome, 'noop');
    recordQa(r);
    ok(r, ['debt', 'add', '--title', 'Follow-up', '--priority', 'low']);
    ok(r, ['rule', 'add', '--rule', 'Fixture rule.', '--tag', 'process']);
    assert.equal(qaState(r).status, 'approved', 'close-mode debt and rule writes keep the approval');
    const s = read(r);
    s.activeSprint.definitionOfDone = [...s.activeSprint.definitionOfDone, 'Extra outcome.'];
    s.handoff.nextAction = 'close_sprint';
    save(r, s);
    const qa = qaState(r);
    assert.deepEqual([qa.status, qa.staleBecause, qa.closeBlockedBy, qa.tree], ['stale', ['sprint'], 'STALE_QA_VERDICT', 'match']);
    assert.equal(data(r, ['status']).nextAction, 'qa_or_close');
    assert.match(ok(r, ['status']).stdout, /^QA: stale \(code\/contract changed since approval\) — re-run QA$/m);
    assert.match(refused(r, [...closeArgs, '--yes'], 'STALE_QA_VERDICT'), /--clear --reason/);
    refused(r, ['record-qa', '--clear', '--reason', 'r'], 'CONFIRMATION_REQUIRED');
    const before = raw(r);
    assert.equal(data(r, ['record-qa', '--clear', '--reason', 'r', '--dry-run']).outcome, 'preview');
    assert.equal(raw(r), before);
    clearQa(r);
    assert.equal(read(r).activeSprint.qa, undefined);
    assert.equal(read(r).handoff.nextAction, 'qa_or_close');
    ok(r, [...closeArgs, '--yes']);
  });

  check('clear reroutes unfinished work to execution, and record preserves an open clarification', () => {
    const r = sandbox();
    recordQa(r);
    ok(r, ['add-emergent', '--title', 'Late', '--description', 'Late work.', '--acceptance', 'Done.']);
    assert.deepEqual([qaState(r).status, qaState(r).staleBecause], ['stale', ['sprint']]);
    clearQa(r);
    assert.deepEqual([read(r).handoff.nextAction, read(r).handoff.nextTaskId], ['execute_task', 'E1']);
    record(r, 'E1');
    pass(r, 'E1');
    const s = read(r);
    s.handoff.nextAction = 'clarify';
    save(r, s);
    assert.equal(recordQa(r).nextAction, 'clarify');
  });

  check('the checkpoint preserves activeSprint.qa, re-derives cleanly, and retries bypass the gate', () => {
    const r = sandbox();
    recordQa(r);
    const recorded = read(r).activeSprint.qa;
    const interrupted = run(r, [...closeArgs, '--yes'], { KYRO_TEST_CLOSE_FAIL_AFTER: 'checkpoint' });
    assert.equal(interrupted.status, 1, interrupted.stdout);
    put(r, 'src/app.js', 'export const answer = 1;\n');
    ok(r, [...closeArgs, '--yes']);
    const checkpoint = JSON.parse(readFileSync(join(r, '.agents/kyro/scopes/demo/archive/sprint-001-demo-sprint.checkpoint.json'), 'utf8'));
    assert.deepEqual(checkpoint.beforeClose.activeSprint.qa, recorded);
    const after = read(r);
    assert.equal(after.activeSprint, null);
    assert.equal(JSON.stringify([after.ledger, after.previousSprint, checkpoint.close]).includes('"qa"'), false, 'QA is not copied into derived close records');
    ok(r, [...closeArgs, '--yes']);
    const doctor = run(r, ['doctor', '--artifacts']);
    assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr);
    assert.match(doctor.stdout, /\[PASS\]/);
    assert.doesNotMatch(doctor.stdout, /\[FAIL\]/, doctor.stdout);
  });

  check('a malformed qa record is rejected by the schema', () => {
    const r = sandbox();
    recordQa(r);
    const s = read(r);
    s.activeSprint.qa = { ...s.activeSprint.qa, verdict: 'ok', treeDigest: 'abc' };
    save(r, s);
    const result = refused(r, [...closeArgs, '--yes'], 'INVALID_SPRINT_SHAPE');
    assert.match(result, /activeSprint\.qa\.verdict/);
    assert.match(result, /activeSprint\.qa\.treeDigest/);
  });

  check('tree: commits of Kyro state or audited files keep the approval; code edits stale it', () => {
    const r = sandbox();
    put(r, 'src/app.js', 'export const answer = 43;\n');
    put(r, 'src/new file.js', 'export {};\n');
    survivesCommit(r, 'dirty and untracked audited files');
    commitAll(r, 'empty');
    assert.equal(qaState(r).status, 'approved', 'a commit alone never stales');
    put(r, 'ignored.log', 'noise\n');
    put(r, '.agents/kyro/scopes/demo/notes.md', 'kyro\n');
    assert.equal(qaState(r).status, 'approved', 'ignored and Kyro-managed files are outside the tree');
    const original = readFileSync(join(r, 'src/app.js'), 'utf8');
    stales(r, () => put(r, 'src/app.js', 'edited\n'), () => put(r, 'src/app.js', original), 'edit');
    stales(r, () => put(r, 'extra.js', 'x\n'), () => unlinkSync(join(r, 'extra.js')), 'untracked add');
    stales(r, () => unlinkSync(join(r, 'src/app.js')), () => put(r, 'src/app.js', original), 'delete');
    stales(r, () => git(r, 'mv', 'src/app.js', 'src/renamed.js'), () => git(r, 'mv', 'src/renamed.js', 'src/app.js'), 'rename');
    put(r, 'src/app.js', 'edited\n');
    refused(r, [...closeArgs, '--yes'], 'STALE_QA_VERDICT');
    assert.deepEqual(data(r, ['context-pack']).qa.staleBecause, ['tree']);
    unlinkSync(join(r, 'src/app.js'));
    survivesCommit(r, 'audited deletion');
  });

  check('tree: CRLF files under text=auto hash as they would be committed', () => {
    const r = sandbox();
    put(r, '.gitattributes', '* text=auto\n');
    put(r, 'win.txt', 'one\r\ntwo\r\n');
    survivesCommit(r, 'untracked CRLF');
    put(r, 'win.txt', 'one\r\ntwo\r\nthree\r\n');
    survivesCommit(r, 'modified CRLF');
  });

  check('tree: paths needing C-quoting are hashed', () => {
    const r = sandbox();
    put(r, '"quoted', 'a\n');
    put(r, 'line\nbreak', 'b\n');
    put(r, 'back\\slash', 'c\n');
    survivesCommit(r, 'unusual names');
    stales(r, () => put(r, 'line\nbreak', 'z\n'), () => put(r, 'line\nbreak', 'b\n'), 'newline name');
  }, POSIX);

  check('tree: symlinks hash their link target, never the target file', () => {
    const r = sandbox();
    const outside = mkdtempSync(join(tmpdir(), 'kyro-record-qa-target-'));
    roots.push(outside);
    writeFileSync(join(outside, 'data'), 'v1\n');
    const link = join(r, 'link');
    symlinkSync(join(outside, 'data'), link);
    symlinkSync('missing', join(r, 'dangling'));
    survivesCommit(r, 'untracked symlinks');
    assert.match(git(r, 'ls-files', '-s', 'link'), /^120000 /);
    writeFileSync(join(outside, 'data'), 'v2\n');
    assert.equal(qaState(r).status, 'approved', 'the target file contents are not part of the link');
    const relink = (to) => { unlinkSync(link); symlinkSync(to, link); };
    stales(r, () => relink('src/app.js'), () => relink(join(outside, 'data')), 'retarget');
    relink('src/app.js');
    survivesCommit(r, 'retargeted symlink');
    // A directory replaced by a symlink no longer contains its tracked files.
    cpSync(join(r, 'src'), join(outside, 'src'), { recursive: true });
    rmSync(join(r, 'src'), { recursive: true });
    symlinkSync(join(outside, 'src'), join(r, 'src'));
    assert.equal(qaState(r).status, 'stale');
    survivesCommit(r, 'directory replaced by a symlink');
  }, POSIX);

  check('tree: core.symlinks=false keeps the 120000 mode of a link checked out as a file', () => {
    const r = sandbox();
    symlinkSync('src/app.js', join(r, 'link'));
    commitAll(r, 'link');
    git(r, 'config', 'core.symlinks', 'false');
    unlinkSync(join(r, 'link'));
    put(r, 'link', 'src/other.js');
    survivesCommit(r, 'link-as-file');
    assert.match(git(r, 'ls-files', '-s', 'link'), /^120000 /);
  }, POSIX);

  check('tree: the executable bit counts unless core.filemode=false', () => {
    const r = sandbox();
    const file = join(r, 'src/app.js');
    recordQa(r);
    stales(r, () => chmodSync(file, 0o755), () => chmodSync(file, 0o644), 'chmod');
    chmodSync(file, 0o755);
    put(r, 'run.sh', '#!/bin/sh\n');
    chmodSync(join(r, 'run.sh'), 0o755);
    survivesCommit(r, 'executable files');
    git(r, 'config', 'core.filemode', 'false');
    chmodSync(file, 0o644);
    assert.equal(qaState(r).status, 'approved', 'mode changes are invisible to git');
    put(r, 'src/app.js', 'edited with the index mode\n');
    put(r, 'untracked.sh', '#!/bin/sh\n');
    chmodSync(join(r, 'untracked.sh'), 0o755);
    survivesCommit(r, 'filemode=false');
  }, POSIX);

  check('tree: a skip-worktree file that is absent keeps its index entry', () => {
    const r = sandbox();
    recordQa(r);
    git(r, 'update-index', '--skip-worktree', 'src/app.js');
    unlinkSync(join(r, 'src/app.js'));
    assert.equal(qaState(r).status, 'approved');
    put(r, 'blob.tmp', 'staged elsewhere\n');
    const oid = git(r, 'hash-object', '-w', 'blob.tmp');
    unlinkSync(join(r, 'blob.tmp'));
    git(r, 'update-index', '--cacheinfo', `100644,${oid},src/app.js`);
    git(r, 'update-index', '--skip-worktree', 'src/app.js');
    assert.equal(qaState(r).status, 'stale', 'a staged change to an absent skip-worktree file counts');
    recordQa(r);
    git(r, 'commit', '-qm', 'sparse');
    assert.equal(qaState(r).status, 'approved');
  });

  check('tree: submodules — clean, dirty, moved, uninitialized, nested and unborn', () => {
    const library = mkdtempSync(join(tmpdir(), 'kyro-record-qa-lib-'));
    roots.push(library);
    git(library, 'init', '-q');
    put(library, 'lib.js', 'one\n');
    commitAll(library, 'lib');
    const r = sandbox();
    git(r, 'submodule', 'add', '-q', library, 'lib');
    survivesCommit(r, 'added submodule');
    const sub = join(r, 'lib');
    stales(r, () => put(sub, 'lib.js', 'dirty\n'), () => put(sub, 'lib.js', 'one\n'), 'dirty submodule');
    stales(r, () => put(sub, 'extra', 'x\n'), () => unlinkSync(join(sub, 'extra')), 'untracked file in submodule');
    put(sub, 'lib.js', 'dirty one\n');
    recordQa(r);
    put(sub, 'lib.js', 'dirty two\n');
    assert.equal(qaState(r).status, 'stale', 'later edits inside a dirty submodule are seen');
    commitAll(sub, 'advance');
    recordQa(r);
    commitAll(r, 'bump pointer');
    assert.equal(qaState(r).status, 'approved', 'committing an audited submodule pointer');
    const pinned = captureContentTreeDigest(r);
    git(r, 'submodule', 'deinit', '-q', '-f', 'lib');
    assert.equal(captureContentTreeDigest(r), pinned, 'an uninitialized submodule keeps its gitlink');
    const previous = git(r, 'ls-tree', 'HEAD~1', 'lib').split(/\s+/)[2];
    git(r, 'update-index', '--cacheinfo', `160000,${previous},lib`);
    assert.equal(qaState(r).status, 'stale', 'a staged gitlink counts while uninitialized');
    recordQa(r);
    git(r, 'commit', '-qm', 'repin');
    assert.equal(qaState(r).status, 'approved');
    const nested = join(r, 'vendor');
    mkdirSync(nested);
    git(nested, 'init', '-q');
    assert.equal(captureContentTreeDigest(r), null, 'an unborn nested repository is unverifiable');
    const blind = qaState(r);
    assert.deepEqual([blind.status, blind.tree, blind.staleBecause, blind.closeBlockedBy], ['stale', 'unverifiable', ['tree'], 'STALE_QA_VERDICT'], 'a verified approval fails closed');
    assert.equal(data(r, ['status']).nextAction, 'qa_or_close');
    assert.match(ok(r, ['status']).stdout, /^QA: stale \(code tree unverifiable\) — re-run QA$/m);
    assert.match(refused(r, [...closeArgs, '--yes'], 'STALE_QA_VERDICT'), /code tree can no longer be verified/);
    put(nested, 'v.js', 'v\n');
    commitAll(nested, 'v');
    recordQa(r);
    git(r, 'add', 'vendor');
    git(r, 'commit', '-qm', 'embed');
    assert.deepEqual([qaState(r).status, qaState(r).tree], ['approved', 'match'], 'embedded repository');
  });

  check('tree: a workspace below the repository root ignores only its own Kyro paths', () => {
    const outer = sandbox({ verified: false });
    rmSync(join(outer, '.git'), { recursive: true });
    const r = join(outer, 'packages/app');
    mkdirSync(`${r}-home`, { recursive: true });
    cpSync(join(outer, '.agents'), join(r, '.agents'), { recursive: true });
    rmSync(join(outer, '.agents'), { recursive: true });
    git(outer, 'init', '-q');
    commitAll(outer, 'mono');
    record(r, 'T1.1');
    pass(r, 'T1.1');
    recordQa(r);
    commitAll(outer, 'kyro state');
    assert.equal(qaState(r).status, 'approved');
    put(outer, 'src/app.js', 'sibling edit\n');
    assert.equal(qaState(r).status, 'stale');
  });

  check('evaluate: only a verdict recorded with a tree digest fails closed on an uncapturable tree', () => {
    const r = sandbox();
    recordQa(r);
    const sprint = read(r);
    const evaluate = (s, live) => {
      const qa = evaluateSprintQa('demo', s, live);
      return [qa.status, qa.tree, qa.staleBecause, qa.closeBlockedBy];
    };
    assert.deepEqual(evaluate(sprint, null), ['stale', 'unverifiable', ['tree'], 'STALE_QA_VERDICT']);
    const unbound = structuredClone(sprint);
    unbound.activeSprint.qa.treeDigest = null;
    for (const live of [null, sprint.activeSprint.qa.treeDigest]) assert.deepEqual(evaluate(unbound, live), ['approved', 'unverifiable', [], null]);
    for (const s of [sprint, unbound]) s.activeSprint.definitionOfDone.push('Extra outcome.');
    assert.deepEqual(evaluate(sprint, null), ['stale', 'unverifiable', ['sprint', 'tree'], 'STALE_QA_VERDICT']);
    assert.equal(describeQaState(evaluateSprintQa('demo', sprint, null)), 'stale (contract changed, code tree unverifiable) — re-run QA');
    assert.deepEqual(evaluate(unbound, null), ['stale', 'unverifiable', ['sprint'], 'STALE_QA_VERDICT']);
    sprint.activeSprint.qa.verdict = 'rejected';
    assert.deepEqual(evaluate(sprint, null), ['rejected', 'unverifiable', [], 'QA_REMEDIATION_REQUIRED']);
  });

  check('an uncapturable tree after approval: --clear and abandoned close stay available', () => {
    for (const escape of ['clear', 'abandoned']) {
      const r = sandbox();
      recordQa(r);
      mkdirSync(join(r, 'vendor'));
      git(join(r, 'vendor'), 'init', '-q');
      refused(r, [...closeArgs, '--yes'], 'STALE_QA_VERDICT');
      if (escape === 'clear') {
        clearQa(r);
        assert.equal(read(r).activeSprint.qa, undefined);
        ok(r, [...closeArgs, '--yes']);
      } else {
        ok(r, ['close-sprint', '--outcome', 'abandoned', '--yes']);
      }
      assert.equal(read(r).activeSprint, null, escape);
    }
  });

  for (const mode of ['unborn', 'none']) check(`tree: ${mode === 'unborn' ? 'an unborn HEAD' : 'no repository'} is unverifiable, never stale`, () => {
    const r = sandbox({ mode });
    assert.equal(captureContentTreeDigest(r), null);
    assert.equal(qaState(r).tree, 'unverifiable');
    recordQa(r);
    assert.equal(read(r).activeSprint.qa.treeDigest, null);
    put(r, 'src/app.js', 'changed\n');
    assert.deepEqual([qaState(r).status, qaState(r).tree, qaState(r).closeBlockedBy], ['approved', 'unverifiable', null]);
    assert.match(ok(r, ['status']).stdout, /^QA: approved \(code tree unverifiable\)$/m);
    if (mode === 'unborn') {
      commitAll(r, 'first');
      assert.deepEqual([qaState(r).status, qaState(r).tree], ['approved', 'unverifiable']);
    }
    ok(r, [...closeArgs, '--yes']);
  });
} finally {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}
console.log(`check:record-qa — ${checks} QA record, close gate, read-model and content-digest groups passed${skipped ? ` (${skipped} skipped on ${process.platform})` : ''}`);
