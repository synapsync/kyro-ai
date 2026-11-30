#!/usr/bin/env node
// Sprint-batch routing: execute every ready task, then review in dependency order, then QA-or-close.
// Covers the readiness predicate, the dependency-ordered review gate, the downstream advisory, and
// the read models that must agree with the writers.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(fileURLToPath(import.meta.url), '../..');
const cli = join(repo, 'dist/cli.js');
const roots = [];
const sprintPath = (r) => join(r, '.agents/kyro/scopes/demo/sprint.json');
const read = (r) => JSON.parse(readFileSync(sprintPath(r), 'utf8'));
const raw = (r) => readFileSync(sprintPath(r), 'utf8');
const save = (r, s) => writeFileSync(sprintPath(r), `${JSON.stringify(s, null, 2)}\n`);
const env = (r) => ({ ...process.env, HOME: join(r, '.home') });
const run = (r, args) => spawnSync(process.execPath, [cli, ...args, '--kyro-scope', 'demo'], { cwd: r, env: env(r), encoding: 'utf8', timeout: 20000 });
function ok(r, args) { const p = run(r, args); assert.equal(p.status, 0, `${args.join(' ')}: ${p.stdout}${p.stderr}`); return p; }
const data = (r, args) => JSON.parse(ok(r, [...args, '--json']).stdout).data;

const record = (r, id, extra = []) => ok(r, ['record-evidence', id, '--summary', `${id} fixture work.`, '--validation', 'fixture check', ...extra]);
const dispose = (r, id) => record(r, id, ['--disposition', 'cancelled', '--reason', 'Fixture decision.']);
const pass = (r, id) => ok(r, ['review', id, '--verdict', 'pass', '--yes']);
const fail = (r, id, extra = []) => ok(r, ['review', id, '--verdict', 'fail', '--finding', 'critical:Fixture failure', '--yes', ...extra]);

const route = (r) => { const { nextAction, nextTaskId } = read(r).handoff; return `${nextAction} ${nextTaskId}`; };
const allTasks = (r) => { const a = read(r).activeSprint; return [...a.phases.flatMap((p) => p.tasks), ...a.emergentTasks]; };
const task = (r, id) => allTasks(r).find((t) => t.id === id);
const phaseStatuses = (r) => read(r).activeSprint.phases.map((p) => p.status);
const states = (r) => {
  const { execution } = data(r, ['status']);
  return { ready: execution.readyTaskIds, review: execution.awaitingReviewTaskIds, waiting: execution.waitingOnDependencyTaskIds, blocked: execution.blockedTasks };
};

function refused(r, args, code) {
  const before = raw(r);
  const p = run(r, [...args, '--json']);
  assert.equal(p.status, 1, `${args.join(' ')} should be refused: ${p.stdout}${p.stderr}`);
  const envelope = JSON.parse(p.stdout);
  assert.equal(envelope.error.code, code, p.stdout);
  assert.equal(raw(r), before, `${code} refusal must not write sprint.json`);
  return `${p.stdout}${p.stderr}`;
}

/** phases: [[ [id, depends_on], ... ], ...]; emergent: [[id, depends_on], ...] */
function sandbox(phases = [[['T1.1', []], ['T1.2', ['T1.1']], ['T1.3', ['T1.2']]]], emergent = []) {
  const r = mkdtempSync(join(tmpdir(), 'kyro-batch-routing-'));
  roots.push(r);
  cpSync(join(repo, 'fixtures/evals/route-execute-task/state'), r, { recursive: true });
  mkdirSync(join(r, '.home'));
  const s = read(r);
  const base = s.activeSprint.phases[0].tasks[0];
  const make = ([id, dependsOn]) => ({ ...structuredClone(base), id, title: id, description: `${id} work.`, depends_on: dependsOn });
  s.activeSprint.phases = phases.map((rows, index) => ({ id: `P${index + 1}`, title: `Phase ${index + 1}`, objective: 'Fixture.', status: 'pending', tasks: rows.map(make) }));
  s.activeSprint.emergentTasks = emergent.map(make);
  s.handoff.nextTaskId = phases[0][0][0];
  save(r, s);
  return r;
}

let checks = 0;
function check(label, fn) { fn(); checks += 1; console.log(`  ok ${label}`); }

try {
  check('dependency chain executes fully, then reviews in order, then qa_or_close', () => {
    const r = sandbox();
    const first = record(r, 'T1.1');
    assert.equal(route(r), 'execute_task T1.2');
    assert.match(first.stdout, /Next task \(T1\.2: T1\.2\):/);
    assert.deepEqual(states(r), { ready: ['T1.2'], review: ['T1.1'], waiting: ['T1.3'], blocked: [] });
    const second = data(r, ['record-evidence', 'T1.2', '--summary', 's', '--validation', 'v']);
    assert.equal(`${second.nextAction} ${second.nextTaskId}`, 'execute_task T1.3');
    assert.equal(second.nextTask.taskId, 'T1.3');
    assert.equal(route(r), 'execute_task T1.3');
    record(r, 'T1.3');
    assert.equal(route(r), 'review_task T1.1');
    assert.deepEqual(phaseStatuses(r), ['active'], 'all done but unreviewed keeps the phase active');
    assert.equal(data(r, ['status', 'full']).phaseSummary[0].status, 'active');
    const reviewed = data(r, ['review', 'T1.1', '--verdict', 'pass', '--yes']);
    assert.equal(`${reviewed.nextAction} ${reviewed.nextTaskId}`, 'review_task T1.2');
    assert.equal(reviewed.nextTask, null);
    assert.equal(reviewed.advisoryDownstreamTaskIds, undefined, 'a pass carries no downstream advisory');
    pass(r, 'T1.2');
    assert.equal(route(r), 'review_task T1.3');
    pass(r, 'T1.3');
    assert.equal(route(r), 'qa_or_close null');
    assert.deepEqual(phaseStatuses(r), ['done']);
    ok(r, ['analyze']);
  });

  check('a pass needs verified dependencies on every review path; a no-op retry stays a no-op', () => {
    const r = sandbox();
    record(r, 'T1.1');
    const recipe = () => data(r, ['context-pack']).cliRecipes.find((item) => item.id === 'record-evidence').command;
    assert(!recipe().includes('--review'), `solo recipe must not suggest a refused --review: ${recipe()}`);
    refused(r, ['record-evidence', 'T1.2', '--summary', 's', '--validation', 'v', '--review'], 'DEPENDENCY_NOT_VERIFIED');
    record(r, 'T1.2');
    const text = refused(r, ['review', 'T1.2', '--verdict', 'pass', '--yes'], 'DEPENDENCY_NOT_VERIFIED');
    assert.match(text, /Verify the prerequisite task\(s\) first[^"]*T1\.1/);
    refused(r, ['review', 'T1.2', '--verdict', 'pass', '--dry-run'], 'DEPENDENCY_NOT_VERIFIED');
    const mcp = spawnSync(process.execPath, ['-e', `
      const { callTool } = require(${JSON.stringify(join(repo, 'dist/cli/mcp/handlers.js'))});
      process.stdout.write(JSON.stringify(callTool('review_task', { scope: 'demo', task_id: 'T1.2', verdict: 'pass', confirm: true })));
    `], { cwd: r, env: env(r), encoding: 'utf8' });
    assert.equal(JSON.parse(mcp.stdout).structuredContent.code, 'DEPENDENCY_NOT_VERIFIED', mcp.stdout + mcp.stderr);
    pass(r, 'T1.1');
    pass(r, 'T1.2');
    fail(r, 'T1.1');
    const noop = ok(r, ['review', 'T1.2', '--verdict', 'pass', '--yes']);
    assert.match(noop.stdout, /already applied \(noop\)/);
  });

  check('a disposed prerequisite blocks descendants and asks to drop the dependency edge', () => {
    const r = sandbox();
    record(r, 'T1.1');
    record(r, 'T1.2');
    fail(r, 'T1.1');
    dispose(r, 'T1.1');
    const text = refused(r, ['review', 'T1.2', '--verdict', 'pass', '--yes'], 'DEPENDENCY_NOT_VERIFIED');
    assert.match(text, /Remove the dependency edge to T1\.1 with kyro plan --update-active/);
    assert.match(text, /fail T1\.2/);
    const current = states(r);
    assert.deepEqual(current.ready, []);
    assert.deepEqual(current.blocked, [{ taskId: 'T1.3', state: 'blocked', blockedByTaskIds: ['T1.1'], blockReason: 'terminal_dependency' }], 'a disposed ancestor blocks terminally through awaiting-review work');
    const { handoff } = read(r);
    assert.equal(handoff.nextAction, 'await_scope_completion');
    assert.equal(handoff.blockers[0].code, 'no_ready_work');
    assert.match(handoff.blockers[0].reason, /T1\.2 \(awaiting_review\), T1\.3 \(blocked\)/);
  });

  check('a blocked ancestor still blocks descendants of awaiting-review work', () => {
    const r = sandbox();
    record(r, 'T1.1');
    record(r, 'T1.2');
    record(r, 'T1.1', ['--status', 'blocked']);
    const current = states(r);
    assert.deepEqual(current.ready, []);
    assert.deepEqual(current.blocked.map((item) => [item.taskId, item.blockedByTaskIds]), [['T1.1', ['T1.1']], ['T1.3', ['T1.1']]]);
    assert.equal(read(r).handoff.nextAction, 'await_scope_completion');
  });

  check('review order follows dependencies, not declaration order', () => {
    const r = sandbox([[['T2.1', ['E1']]]], [['E1', []]]);
    record(r, 'E1');
    assert.equal(route(r), 'execute_task T2.1');
    record(r, 'T2.1');
    assert.equal(route(r), 'review_task E1', 'E1 must be reviewed before its phase-task consumer');
    refused(r, ['review', 'T2.1', '--verdict', 'pass', '--yes'], 'DEPENDENCY_NOT_VERIFIED');
    pass(r, 'E1');
    assert.equal(route(r), 'review_task T2.1');
  });

  check('re-executed work satisfies dependencies despite its older fail verdict', () => {
    const r = sandbox();
    record(r, 'T1.1');
    const failed = fail(r, 'T1.1');
    assert.equal(route(r), 'execute_task T1.1');
    assert.match(failed.stdout, /Next task \(T1\.1: T1\.1\):/);
    assert.doesNotMatch(failed.stdout, /Advisory:/);
    assert.deepEqual(states(r).waiting, ['T1.2', 'T1.3']);
    record(r, 'T1.1');
    assert.equal(task(r, 'T1.1').verdict.result, 'fail');
    assert.equal(route(r), 'execute_task T1.2');
  });

  for (const verified of [false, true]) check(`failing a prerequisite advises on ${verified ? 'verified' : 'awaiting-review'} downstream work without touching it`, () => {
    const r = sandbox();
    for (const id of ['T1.1', 'T1.2', 'T1.3']) record(r, id);
    if (verified) { pass(r, 'T1.1'); pass(r, 'T1.2'); }
    const before = ['T1.2', 'T1.3'].map((id) => task(r, id));
    const preview = data(r, ['review', 'T1.1', '--verdict', 'fail', '--dry-run']);
    assert.deepEqual(preview.advisoryDownstreamTaskIds, ['T1.2', 'T1.3']);
    const result = data(r, ['review', 'T1.1', '--verdict', 'fail', '--yes']);
    assert.deepEqual(result.advisoryDownstreamTaskIds, ['T1.2', 'T1.3']);
    assert.equal(`${result.nextAction} ${result.nextTaskId}`, 'execute_task T1.1');
    assert.equal(result.nextTask.taskId, 'T1.1');
    assert.deepEqual(['T1.2', 'T1.3'].map((id) => task(r, id)), before, 'advisory must not invalidate downstream records');
    record(r, 'T1.1');
    assert.equal(route(r), 'review_task T1.1');
    const text = fail(r, 'T1.1');
    assert.match(text.stdout, /Advisory: downstream task\(s\) T1\.2, T1\.3 build on T1\.1/);
    assert.match(text.stdout, /Next task \(T1\.1: T1\.1\):/);
    record(r, 'T1.1');
    pass(r, 'T1.1');
    assert.equal(route(r), verified ? 'review_task T1.3' : 'review_task T1.2');
  });

  check('mid-sprint plan --update-active tolerates unreviewed work, which still blocks close', () => {
    const r = sandbox();
    record(r, 'T1.1');
    record(r, 'T1.2');
    const update = (context) => {
      const file = join(r, 'update.json');
      writeFileSync(file, JSON.stringify({ sprint: { n: 1, slug: 'demo-sprint' }, reason: 'Fixture correction', tasks: [{ id: 'T1.3', context }] }));
      const preview = data(r, ['plan', '--update-active', '--from', file, '--dry-run']);
      return data(r, ['plan', '--update-active', '--from', file, '--digest', preview.digest, '--yes']);
    };
    assert.equal(update('Corrected context').outcome, 'applied');
    assert.equal(route(r), 'execute_task T1.3');
    assert.equal(task(r, 'T1.1').status, 'done');
    const analyzed = run(r, ['analyze']);
    assert.equal(analyzed.status, 1, 'unreviewed done tasks still block analyze');
    assert.match(analyzed.stdout, /T1\.1 is done but has missing or malformed verdict/);
    record(r, 'T1.3');
    refused(r, ['close-sprint', '--yes'], 'BLOCKING_FINDINGS');
    for (const id of ['T1.1', 'T1.2', 'T1.3']) pass(r, id);
    for (const [index, stored] of ['qa_or_close', 'close_sprint'].entries()) {
      const s = read(r);
      s.handoff = { ...s.handoff, nextAction: stored, nextTaskId: null };
      save(r, s);
      assert.equal(data(r, ['status']).nextAction, 'qa_or_close', `${stored} without a QA record reads as qa_or_close`);
      if (stored === 'close_sprint') {
        ok(r, ['record-qa', '--verdict', 'approved', '--target', data(r, ['context-pack']).qa.auditTarget, '--by', 'qa']);
        assert.equal(data(r, ['status']).nextAction, stored, 'a fresh approval holds close_sprint');
      }
      update(`Invalidating context ${index}`);
      assert.equal(route(r), 'execute_task T1.3', `${stored} must not survive invalidation`);
      record(r, 'T1.3');
      pass(r, 'T1.3');
    }
  });

  check('read models recompute stale task routes and preserve clarify; --task follows the live route', () => {
    const r = sandbox();
    record(r, 'T1.1');
    for (const stored of ['execute_task', 'review_task', 'qa_or_close', 'close_sprint']) {
      const s = read(r);
      s.handoff = { ...s.handoff, nextAction: stored, nextTaskId: 'T1.1' };
      save(r, s);
      const status = data(r, ['status']);
      assert.equal(`${status.nextAction} ${status.nextTask.id}`, 'execute_task T1.2', stored);
      const pack = data(r, ['context-pack', '--task']);
      assert.equal(pack.taskId, 'T1.2', `--task without an id must use the live route (${stored})`);
      assert.equal(pack.nextTaskId, 'T1.2');
    }
    for (const stored of ['clarify', 'await_scope_completion']) {
      const s = read(r);
      s.handoff = { ...s.handoff, nextAction: stored, nextTaskId: null };
      save(r, s);
      assert.equal(data(r, ['status']).nextAction, stored);
    }
    const s = read(r);
    s.handoff = { ...s.handoff, nextAction: 'clarify', nextTaskId: null };
    save(r, s);
    record(r, 'T1.2');
    assert.equal(read(r).handoff.nextAction, 'clarify', 'a writer must not route around an open clarification');
  });

  check('verified + disposed work reaches qa_or_close; nothing verified does not', () => {
    const partial = sandbox([[['T1.1', []], ['T1.2', []]]]);
    dispose(partial, 'T1.2');
    record(partial, 'T1.1');
    pass(partial, 'T1.1');
    assert.equal(route(partial), 'qa_or_close null');
    assert.deepEqual(phaseStatuses(partial), ['done']);
    assert.equal(data(partial, ['status']).nextAction, 'qa_or_close');
    const disposedLast = sandbox([[['T1.1', []], ['T1.2', []]]]);
    record(disposedLast, 'T1.1');
    pass(disposedLast, 'T1.1');
    dispose(disposedLast, 'T1.2');
    assert.equal(route(disposedLast), 'qa_or_close null');
    const nothing = sandbox([[['T1.1', []]]]);
    dispose(nothing, 'T1.1');
    assert.equal(route(nothing), 'await_scope_completion null');
    assert.match(read(nothing).handoff.blockers[0].reason, /No task was verified/);
  });

  check('writers, analyze and repair agree on every phase status', () => {
    const r = sandbox([[['T1.1', []]], [['T2.1', ['T1.1']]]]);
    const coherent = (expected) => {
      assert.deepEqual(phaseStatuses(r), expected);
      assert.doesNotMatch(run(r, ['analyze']).stdout, /phase \S+ status|activeSprint status/);
      ok(r, ['repair', '--yes']);
      assert.deepEqual(phaseStatuses(r), expected, 'repair must agree with the writer');
    };
    const stale = read(r);
    stale.activeSprint.phases[1].status = 'done';
    save(r, stale);
    record(r, 'T1.1');
    coherent(['active', 'pending']);
    record(r, 'T2.1');
    coherent(['active', 'active']);
    pass(r, 'T1.1');
    coherent(['done', 'active']);
    fail(r, 'T2.1');
    record(r, 'T2.1', ['--status', 'blocked']);
    coherent(['done', 'blocked']);
    ok(r, ['add-emergent', '--title', 'Follow-up', '--description', 'Follow-up work.', '--acceptance', 'Done.', '--depends-on', 'T1.1']);
    assert.equal(route(r), 'execute_task E1');
    coherent(['done', 'blocked']);
  });
} finally {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}
console.log(`check:batch-routing — ${checks} batch routing, review gate and read-model groups passed`);
