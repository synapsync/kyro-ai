#!/usr/bin/env node
// Process 2: one final review per sprint. An ordinary task lets work continue on its evidence and is
// judged once at the end; "satisfied" is never "approved". A sprint without the marker is 7.x, and a
// process this runtime does not know fails closed.
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { sandboxes, failures, assert, same, check, write, workspace, SCOPE, def, mapOf, node } from './lib/verify-harness.mjs';

const SPRINT = '.agents/kyro/scopes/demo/sprint.json';
const PASS = node('process.exit(0)');
const MAP = mapOf([def('unit', PASS), def('close', PASS)], { close: ['close'] });

const planTask = (id, extra = {}) => ({ id, title: `Task ${id}`, description: `Do ${id}.`, context: 'Fixture.', files_to_touch: ['src/app.js'], acceptance_criteria: [`${id} works.`], ...extra });

/** A demo scope; `plan(tasks)` plans a fresh process-2 sprint through the CLI. */
function scope({ map = MAP, planned = null, git = true } = {}) {
  const ws = workspace({ map, git, fixture: 'route-execute-task' });
  const path = join(ws.root, SPRINT);
  const sprint = () => JSON.parse(readFileSync(path, 'utf8'));
  const bytes = () => readFileSync(path, 'utf8');
  const edit = (mutate) => { const value = sprint(); mutate(value); write(ws.root, SPRINT, `${JSON.stringify(value, null, 2)}\n`); };
  let calls = 0;
  const run = (args, env) => { calls += 1; return ws.run(args, env); };
  const ok = (args, env) => { const out = run(args, env); assert(out.status === 0, `${args.join(' ')}: ${out.stdout}${out.stderr}`); return out.stdout; };
  const data = (args, env) => JSON.parse(ok([...args, '--json'], env)).data ?? JSON.parse(ok([...args, '--json'], env));
  const refused = (args, code) => {
    const before = bytes();
    const out = run([...args, '--json']);
    assert(out.status !== 0, `${args.join(' ')} should be refused: ${out.stdout}`);
    const error = JSON.parse(out.stdout).error;
    if (code) same(error.code, code, `${args.join(' ')}: ${error.message}`);
    same(bytes(), before, `${args.join(' ')} must not write sprint.json`);
    return error;
  };
  const tasks = () => { const active = sprint().activeSprint; return active.phases.flatMap((phase) => phase.tasks).concat(active.emergentTasks); };
  const task = (id) => tasks().find((item) => item.id === id);
  const planArgs = (list, name = 'plan.json') => {
    write(ws.sandbox.root, name, JSON.stringify({ sprint: { n: 1, slug: 'demo-sprint', title: 'Demo Sprint', objective: 'Ship it.' }, phases: [{ id: 'P1', title: 'Phase', objective: 'Work.', tasks: list }], definitionOfDone: ['Done.'], scenarios: [] }));
    return ['plan', '--from', join(ws.sandbox.root, name), ...SCOPE];
  };
  const reset = () => edit((value) => {
    value.activeSprint = null;
    value.roadmap.sprints[0].state = 'planned';
    value.handoff = { ...value.handoff, nextAction: 'plan_sprint', nextTaskId: null };
  });
  const plan = (list) => { reset(); ok(planArgs(list)); };
  if (planned) plan(planned);
  const evidence = (id, extra = []) => ok(['record-evidence', id, ...SCOPE, '--summary', `${id} done.`, '--validation', 'fixture check', ...extra]);
  const pack = (id) => JSON.parse(ok(['context-pack', ...SCOPE, ...(id ? ['--task', id] : []), '--json'])).data;
  const status = (mode = 'brief') => JSON.parse(ok(['status', mode, ...SCOPE, '--json'])).data;
  const review = (id, verdict = 'pass') => ok(['review', id, ...SCOPE, '--verdict', verdict, ...(verdict === 'fail' ? ['--finding', 'critical:broken'] : []), '--yes']);
  return { ...ws, sprint, bytes, edit, run, ok, data, refused, tasks, task, plan, planArgs, reset, evidence, pack, status, review, calls: () => calls };
}

// ---------------------------------------------------------------- T3.1 completion and routing

await check('plan marks a new sprint as process 2 and accepts only risk "high"', () => {
  const s = scope();
  s.plan([planTask('T1', { risk: 'high' }), planTask('T2')]);
  same(s.sprint().activeSprint.process, { version: 2, level: 'standard' }, 'marker');
  same([s.task('T1').risk, 'risk' in s.task('T2')], ['high', false], 'risk');
  for (const risk of ['low', 'HIGH', true, null]) {
    s.reset();
    s.refused(s.planArgs([planTask('T1', { risk })]), 'INVALID_INPUT');
  }
});

await check('a process this runtime does not know fails closed on every read and write', () => {
  for (const marker of [{ version: 3, level: 'standard' }, { version: 2, level: 'roadmap' }, { version: '2', level: 'standard' }, null, 2]) {
    const s = scope({ planned: [planTask('T1')] });
    s.evidence('T1');
    s.edit((value) => { value.activeSprint.process = marker; });
    for (const args of [['status', ...SCOPE], ['context-pack', ...SCOPE], ['analyze', ...SCOPE], ['record-evidence', 'T1', ...SCOPE, '--summary', 's', '--validation', 'v'],
      ['review', 'T1', ...SCOPE, '--verdict', 'pass', '--yes'], ['verify', 'T1', ...SCOPE], ['close-sprint', ...SCOPE, '--outcome', 'shipped', '--yes']]) {
      const error = s.refused(args);
      assert(/upgrade Kyro|shape drift|blocking/i.test(error.message), `${JSON.stringify(marker)} ${args[0]}: ${error.message}`);
    }
  }
});

await check('a sprint without the marker keeps 7.x rules', () => {
  const s = scope();
  assert(!('process' in s.sprint().activeSprint), 'fixture is 7.x');
  s.evidence('T1.1');
  same([s.sprint().handoff.nextAction, s.pack().reviewPending, s.status().execution.awaitingReviewTaskIds], ['review_task', ['T1.1'], ['T1.1']], 'evidence alone is not done');
  assert(!('forFinalReview' in s.status('full').taskSummary), '7.x summary is unchanged');
});

await check('process 2: ordinary tasks continue on evidence, with no review, to qa_or_close', () => {
  const s = scope({ planned: [planTask('T1'), planTask('T2', { depends_on: ['T1'] })] });
  s.evidence('T1');
  same([s.sprint().handoff.nextAction, s.sprint().handoff.nextTaskId], ['execute_task', 'T2'], 'dependant is ready');
  const recipe = s.pack().cliRecipes.find((item) => item.id === 'record-evidence');
  assert(!recipe.command.includes('--review'), `solo recipe must not ask for a per-task review: ${recipe.command}`);
  s.evidence('T2');
  same([s.sprint().handoff.nextAction, s.sprint().handoff.nextTaskId, s.task('T1').verdict], ['qa_or_close', null, null], 'route');
  same(s.sprint().activeSprint.phases[0].status, 'done', 'phase');
});

await check('nothing calls an evidenced ordinary task approved, verified or pending review', () => {
  const s = scope({ planned: [planTask('T1')] });
  s.evidence('T1');
  const pack = s.pack();
  same([pack.reviewPending, pack.execution.awaitingReviewTaskIds, s.pack('T1').taskExecution.state, s.pack('T1').nextTaskReview.hasPassVerdict], [[], [], 'satisfied', false], 'context-pack');
  same(s.pack('T1').nextTaskReview.checkerFindings, [], 'no checker finding');
  const full = s.status('full');
  same([full.taskSummary.verified, full.taskSummary.forFinalReview, full.pendingReviewCount, full.reviewDebt], [0, 1, 0, []], 'status');
  const analysis = s.ok(['analyze', ...SCOPE]);
  for (const out of [analysis, s.ok(['status', 'full', ...SCOPE]), s.ok(['context-pack', ...SCOPE, '--task', 'T1'])]) {
    assert(!/approved|Awaiting review|awaiting checker|verified=[1-9]|missing or malformed verdict/i.test(out), out);
  }
});

await check('a high-risk task needs kyro review and its dependants wait for it', () => {
  const s = scope({ planned: [planTask('T1', { risk: 'high' }), planTask('T2', { depends_on: ['T1'] }), planTask('T3')] });
  s.evidence('T1');
  same([s.sprint().handoff.nextTaskId, s.pack().execution.waitingOnDependencyTaskIds], ['T3', ['T2']], 'dependant waits');
  s.evidence('T3');
  same([s.sprint().handoff.nextAction, s.sprint().handoff.nextTaskId, s.pack().reviewPending], ['review_task', 'T1', ['T1']], 'routes to review');
  s.review('T1', 'fail');
  same([s.task('T1').status, s.sprint().handoff.nextTaskId], ['pending', 'T1'], 'reopened');
  s.evidence('T1');
  same(s.sprint().handoff.nextAction, 'review_task', 'new evidence does not answer a high-risk fail');
  s.review('T1');
  same([s.sprint().handoff.nextAction, s.sprint().handoff.nextTaskId], ['execute_task', 'T2'], 'unblocked');
  same(s.pack('T1').taskExecution.state, 'verified', 'reviewed');
});

await check('a failed ordinary task reopens and counts again only with newer evidence', () => {
  const s = scope({ planned: [planTask('T1'), planTask('T2', { depends_on: ['T1'] })] });
  s.evidence('T1');
  s.review('T1', 'fail');
  same([s.task('T1').status, s.sprint().handoff.nextTaskId, s.pack().execution.waitingOnDependencyTaskIds], ['pending', 'T1', ['T2']], 'reopened');
  s.edit((value) => { value.activeSprint.phases[0].tasks[0].status = 'done'; });
  same(s.pack('T1').taskExecution.state, 'awaiting_review', 'the old evidence does not answer the failure');
  s.refused(['record-evidence', 'T1', ...SCOPE, '--summary', 'again', '--validation', 'same code'], 'INVALID_INPUT');
  write(s.root, 'src/app.js', 'module.exports = 2;\n');
  s.evidence('T1');
  same(s.pack('T1').taskExecution.state, 'satisfied', 'newer evidence');
});

await check('incomplete evidence never satisfies a task', () => {
  const cases = [
    ['no summary', (task) => { task.evidence.summary = ''; }],
    ['bare string', (task) => { task.evidence = 'done'; }],
    ['empty receipts', (task) => { task.evidence.runs = []; }],
    ['receipt that is not one', (task) => { task.evidence.runs = [{ ok: true }]; }],
    ['receipts missing a declared check', (task) => { task.checks = [{ check: 'close' }]; }],
    ['failed receipt', (task) => { task.evidence.runs[0].exitCode = 1; }],
  ];
  for (const [label, mutate] of cases) {
    const s = scope({ planned: [planTask('T1', { checks: [{ check: 'unit' }] })] });
    s.driver({ op: 'digest', approve: true });
    s.ok(['verify', 'T1', ...SCOPE]);
    same(s.pack('T1').taskExecution.state, 'satisfied', `${label}: executed receipts satisfy`);
    s.edit((value) => mutate(value.activeSprint.phases[0].tasks[0]));
    same([s.pack('T1').taskExecution.state, s.status().nextAction], ['awaiting_review', 'review_task'], label);
  }
});

// ---------------------------------------------------------------- T3.2 final review

/** The reviewer's side: the criteria and target from context-pack, a results file, one record-qa. */
function finalReview(s, { verdict = 'approved', reviewer = 'independent', by = 'qa-agent', change = (rows) => rows, extra = [], call = 'ok' } = {}) {
  const { finalReview: pack } = s.pack();
  const rows = change(pack.tasks.flatMap((task) => task.criteria.map((item) => ({ id: item.id, result: 'met', reference: 'src/app.js:1' }))));
  write(s.sandbox.root, 'results.json', JSON.stringify({ results: rows }));
  const args = ['record-qa', ...SCOPE, '--verdict', verdict, '--target', pack.target, '--reviewer', reviewer, '--results', join(s.sandbox.root, 'results.json'), '--by', by, ...extra];
  return call === 'ok' ? s.ok(args) : s.refused(args, call);
}

/** The review sheet `verify --final` prints: target and criterion ids, with no further read. */
const sheetOf = (out) => ({ target: /Final review target: ([a-f0-9]{64})/.exec(out)[1], ids: [...out.matchAll(/^ {2}\[([^\]]+)\] /gm)].map((match) => match[1]) });

const reviewable = () => {
  const s = scope({ planned: [planTask('T1', { acceptance_criteria: ['It works.', 'It is documented.'] }), planTask('T2', { acceptance_criteria: ['It works.'], depends_on: ['T1'] })] });
  s.evidence('T1');
  s.evidence('T2');
  return s;
};

await check('context-pack gives the reviewer every criterion with an unambiguous id and the target', () => {
  const s = reviewable();
  const pack = s.pack();
  const ids = pack.finalReview.tasks.flatMap((task) => task.criteria.map((item) => item.id));
  same(ids.length, 3, 'three criteria');
  same(new Set(ids).size, 3, 'equal texts in two tasks have different ids');
  same([pack.finalReview.target, pack.finalReview.tasks[0].proof, pack.finalReview.tasks[0].files], [pack.qa.auditTarget, 'reported', ['src/app.js']], 'target, proof and files');
  assert(pack.cliRecipes.some((item) => item.id === 'record-qa' && item.command.includes('--results')), 'recipe');
  const text = s.ok(['context-pack', ...SCOPE]);
  assert(ids.every((id) => text.includes(id)), text);
  // Emergent tasks are reviewed too.
  s.ok(['add-emergent', ...SCOPE, '--title', 'Extra', '--description', 'Extra.', '--acceptance', 'Extra works.']);
  s.evidence('E1');
  same(s.pack().finalReview.tasks.map((task) => task.taskId), ['T1', 'T2', 'E1'], 'emergent included');
});

await check('record-qa refuses a missing, duplicate or unknown criterion and names it', () => {
  const s = reviewable();
  const [first] = s.pack().finalReview.tasks[0].criteria;
  const refusal = (change, pattern) => {
    const error = finalReview(s, { change, call: 'INVALID_INPUT' });
    assert(pattern.test(error.message), error.message);
  };
  refusal((rows) => rows.slice(1), new RegExp(`missing criterion ${first.id}.*It works`));
  refusal((rows) => [...rows, rows[0]], new RegExp(`duplicate criterion ${first.id}`));
  refusal((rows) => [...rows, { id: 'T9/1-00000000', result: 'met', reference: 'x' }], /unknown criterion "T9\/1-00000000"/);
  refusal((rows) => [{ ...rows[0], id: first.id.replace(/.$/, (last) => (last === '0' ? '1' : '0')) }, ...rows.slice(1)], /unknown criterion/);
  refusal((rows) => [{ ...rows[0], result: 'yes' }, ...rows.slice(1)], /result must be met/);
  refusal((rows) => [{ ...rows[0], reference: ' ' }, ...rows.slice(1)], /reference is required/);
  refusal(() => [], /missing criterion/);
  const target = s.pack().qa.auditTarget;
  const base = ['record-qa', ...SCOPE, '--verdict', 'approved', '--target', target, '--by', 'qa'];
  s.refused(base, 'INVALID_INPUT');
  s.refused([...base, '--reviewer', 'independent'], 'INVALID_INPUT');
  s.refused([...base, '--reviewer', 'friend', '--results', 'x'], 'INVALID_INPUT');
  s.refused([...base, '--reviewer', 'independent', '--results', join(s.sandbox.root, 'absent.json')], 'INVALID_INPUT');
  write(s.sandbox.root, 'bad.json', 'not json');
  s.refused([...base, '--reviewer', 'independent', '--results', join(s.sandbox.root, 'bad.json')], 'INVALID_INPUT');
});

await check('a criterion edited after the pack was read cannot be answered with its old id', () => {
  const s = reviewable();
  const rows = s.pack().finalReview.tasks.flatMap((task) => task.criteria.map((item) => ({ id: item.id, result: 'met', reference: 'r' })));
  s.edit((value) => { value.activeSprint.phases[0].tasks[0].acceptance_criteria[0] = 'It works faster.'; });
  write(s.sandbox.root, 'old.json', JSON.stringify({ results: rows }));
  const error = s.refused(['record-qa', ...SCOPE, '--verdict', 'approved', '--target', s.pack().qa.auditTarget, '--reviewer', 'independent', '--by', 'qa', '--results', join(s.sandbox.root, 'old.json')], 'INVALID_INPUT');
  assert(/unknown criterion.*missing criterion .*It works faster/.test(error.message), error.message);
});

await check('the verdict cannot exceed the results', () => {
  const s = reviewable();
  const gap = (rows) => [{ ...rows[0], result: 'not_verifiable', reference: 'needs a device' }, ...rows.slice(1)];
  const broken = (rows) => [{ ...rows[0], result: 'not_met', reference: 'src/app.js:1 returns 1' }, ...rows.slice(1)];
  finalReview(s, { change: gap, call: 'INVALID_INPUT' });
  for (const verdict of ['approved', 'approved_with_notes']) finalReview(s, { verdict, change: broken, call: 'INVALID_INPUT' });
  const out = finalReview(s, { verdict: 'approved_with_notes', change: gap });
  assert(/Not verifiable: T1\/1-.*needs a device/.test(out), out);
  same([s.sprint().handoff.nextAction, s.sprint().activeSprint.qa.criteria.map((item) => item.result)], ['close_sprint', ['not_verifiable', 'met', 'met']], 'stored');
});

await check('a not_met criterion reopens its task, lists dependants and needs newer evidence', () => {
  const s = reviewable();
  const out = finalReview(s, { verdict: 'changes_required', change: (rows) => [{ ...rows[0], result: 'not_met', reference: 'src/app.js:1' }, ...rows.slice(1)] });
  assert(/Reopened \(not_met\): T1\..*Dependants, judged again by the next review: T2\./.test(out), out);
  assert(/Not met: T1\/1-[a-f0-9]{8} \(It works\.\) — src\/app\.js:1/.test(out) && /Next task \(T1[\s\S]*Failed review: critical: final review not_met/.test(out), out);
  same([s.pack().execution.waitingOnDependencyTaskIds, s.pack('T1').nextTaskReview.reviewFindings.length], [['T2'], 1], 'dependant stops counting; the reason is in the pack');
  same([s.task('T1').status, s.task('T1').verdict.result, s.task('T2').status, s.sprint().handoff.nextAction, s.sprint().handoff.nextTaskId], ['pending', 'fail', 'done', 'execute_task', 'T1'], 'reopened');
  assert(/not_met: It works/.test(s.task('T1').verdict.findings[0].detail), 'finding');
  write(s.root, 'src/app.js', 'module.exports = 2;\n');
  s.evidence('T1');
  same([s.sprint().handoff.nextAction, s.status().qa.status], ['qa_or_close', 'changes_required'], 'the failing review stands until replaced');
  finalReview(s);
  same([s.sprint().handoff.nextAction, s.status().qa.status], ['close_sprint', 'approved'], 're-review');
});

await check('status and context-pack show who reviewed independently; policy can require it', () => {
  for (const reviewer of ['independent', 'same_session']) {
    const s = reviewable();
    finalReview(s, { reviewer });
    same([s.status().qa.reviewer, s.pack().qa.reviewer], [reviewer, reviewer], 'stored');
    assert(s.ok(['status', ...SCOPE]).includes(`QA: approved (${reviewer} review)`), 'status text');
    assert(s.ok(['context-pack', ...SCOPE]).includes(`QA: approved (${reviewer} review)`), 'pack text');
  }
  const s = reviewable();
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1, maker_checker: { requireSeparateChecker: true } }));
  finalReview(s, { reviewer: 'same_session', call: 'SELF_REVIEW_BLOCKED' });
  finalReview(s, { by: s.task('T1').evidence.by, call: 'SELF_REVIEW_BLOCKED' });
  finalReview(s);
});

await check('the review goes stale when the contract or the code changes, not on a commit', () => {
  for (const [label, change, expected] of [
    ['code', (s) => write(s.root, 'src/app.js', 'module.exports = 2;\n'), 'stale'],
    ['criterion', (s) => s.edit((v) => { v.activeSprint.phases[0].tasks[0].acceptance_criteria[0] = 'Other.'; }), 'stale'],
    ['risk', (s) => s.edit((v) => { v.activeSprint.phases[0].tasks[0].risk = 'high'; }), null],
    ['commit', (s) => s.commitAll('work'), 'approved'],
  ]) {
    const s = reviewable();
    write(s.root, 'src/app.js', 'module.exports = 3;\n');
    finalReview(s);
    change(s);
    // Raising the risk reopens the task's own review, so the sprint is not even closable.
    const qa = s.status().qa;
    if (expected) same(qa.status, expected, label);
    else same([qa.status, s.status().nextAction], ['stale', 'review_task'], label);
  }
});

// ---------------------------------------------------------------- T3.3 close gate, waiver, budget

const CLOSE = ['close-sprint', ...SCOPE, '--outcome', 'shipped', '--yes'];
const archive = (s, suffix) => {
  const dir = join(s.root, '.agents/kyro/scopes/demo/archive');
  return readFileSync(join(dir, readdirSync(dir).find((name) => name.endsWith(suffix))), 'utf8');
};
const checkpointOf = (s) => JSON.parse(archive(s, '.checkpoint.json'));
const verifyFinal = (s) => { s.driver({ op: 'digest', approve: true }); s.ok(['verify', '--final', ...SCOPE]); };
const waive = (s, reason = 'Release is urgent.') => s.ok(['record-qa', ...SCOPE, '--waive', '--reason', reason, '--by', 'Ana', '--yes']);
const reported = (s) => s.ok(['close-validation', ...SCOPE, '--record', '--command', 'manual smoke test']);

await check('a v2 close refuses without final verification and review, naming what is missing', () => {
  const s = reviewable();
  let error = s.refused(CLOSE, 'FINAL_VERIFICATION_REQUIRED');
  assert(/verify --final/.test(error.remedy), error.remedy);
  reported(s);
  error = s.refused(CLOSE, 'FINAL_VERIFICATION_REQUIRED');
  assert(/only reported/.test(error.message), error.message);
  verifyFinal(s);
  error = s.refused(CLOSE, 'FINAL_REVIEW_REQUIRED');
  for (const task of s.pack().finalReview.tasks) for (const item of task.criteria) assert(error.message.includes(item.id), `${item.id}: ${error.message}`);
  assert(error.remedy.includes('record-qa'), error.remedy);
  finalReview(s);
  s.ok(CLOSE);
  same([s.sprint().activeSprint, s.sprint().ledger[0].outcome], [null, 'shipped'], 'closed');
  s.ok(['doctor', '--artifacts', ...SCOPE]);
  const text = archive(s, '.md');
  assert(/Final verification: executed by kyro verify/.test(text) && /Final review: approved \(independent review\)/.test(text) && /\[met\] T1: It works\./.test(text), text);
  assert(text.includes('_No per-task review._') && !/passing verdict|Not reviewed/.test(text), text);
});

await check('a hand-made record that skips a criterion does not close', () => {
  const s = reviewable();
  verifyFinal(s);
  finalReview(s);
  s.edit((value) => { value.activeSprint.qa.criteria.pop(); });
  const error = s.refused(CLOSE, 'FINAL_REVIEW_REQUIRED');
  assert(/does not answer: T2\/1-/.test(error.message), error.message);
});

await check('without declared checks a reported close validation is accepted and labelled', () => {
  const s = scope({ map: null, planned: [planTask('T1')] });
  s.evidence('T1');
  finalReview(s);
  s.refused(CLOSE, 'FINAL_VERIFICATION_REQUIRED');
  reported(s);
  finalReview(s);
  s.commitAll('work');
  const out = s.ok(CLOSE);
  assert(/Final verification: reported, not executed by Kyro \(manual smoke test\)/.test(out), out);
  same(checkpointOf(s).close.reportedVerification.commands, ['manual smoke test'], 'frozen');
  assert(/reported, not executed by Kyro/.test(archive(s, '.md')), 'narrative');
  s.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('a broken validation.json or a tree without git blocks the close', () => {
  const broken = reviewable();
  verifyFinal(broken);
  finalReview(broken);
  broken.setMap({ validationVersion: 2, checks: 'nope' });
  broken.refused(CLOSE);
  const bare = workspace({ git: false, fixture: 'route-execute-task' });
  const path = join(bare.root, SPRINT);
  const value = JSON.parse(readFileSync(path, 'utf8'));
  value.activeSprint.process = { version: 2, level: 'standard' };
  write(bare.root, SPRINT, JSON.stringify(value));
  assert(bare.run(['record-evidence', 'T1.1', ...SCOPE, '--summary', 's', '--validation', 'v']).status === 0, 'evidence');
  const out = bare.run([...CLOSE, '--json']);
  assert(out.status !== 0 && JSON.parse(out.stdout).error.code === 'FINAL_VERIFICATION_REQUIRED', out.stdout);
});

await check('a source change after the review makes the close stale; a commit alone does not', () => {
  for (const executed of [true, false]) {
    const s = scope({ map: executed ? MAP : null, planned: [planTask('T1')] });
    write(s.root, 'src/app.js', 'module.exports = 2;\n');
    s.evidence('T1');
    if (executed) verifyFinal(s); else reported(s);
    finalReview(s);
    write(s.root, 'src/app.js', 'module.exports = 3;\n');
    s.refused(CLOSE, 'STALE_QA_VERDICT');
    if (executed) verifyFinal(s); else reported(s);
    s.refused(CLOSE, 'STALE_QA_VERDICT');
    write(s.root, 'src/app.js', 'module.exports = 2;\n');
    if (executed) verifyFinal(s); else reported(s);
    s.commitAll('work');
    same(s.pack().validation.closeStamp.status, 'valid', `${executed}: stamp after commit`);
    s.ok(CLOSE);
  }
});

await check('a fresh review does not excuse a stale final verification', () => {
  const s = scope({ planned: [planTask('T1')] });
  s.evidence('T1');
  verifyFinal(s);
  write(s.root, 'src/app.js', 'module.exports = 9;\n');
  finalReview(s);
  s.refused(CLOSE, 'STALE_CLOSE_VALIDATION');
});

await check('a waiver needs a human reason and confirmation, is stored as waived and never shown as approved', () => {
  const s = reviewable();
  const base = ['record-qa', ...SCOPE, '--waive'];
  s.refused([...base, '--by', 'Ana', '--yes'], 'INVALID_INPUT');
  s.refused([...base, '--reason', ' ', '--by', 'Ana', '--yes'], 'INVALID_INPUT');
  s.refused([...base, '--reason', 'r', '--yes'], 'INVALID_INPUT');
  s.refused([...base, '--reason', 'r', '--by', 'Ana'], 'CONFIRMATION_REQUIRED');
  s.refused([...base, '--reason', 'r', '--by', 'Ana', '--yes', '--verdict', 'approved'], 'INVALID_INPUT');
  s.refused(['record-qa', ...SCOPE, '--verdict', 'waived', '--target', 'a'.repeat(64), '--by', 'Ana', '--reviewer', 'independent', '--results', 'x'], 'INVALID_INPUT');
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1, operations: { waive_final_review: { level: 'blocked' } } }));
  s.refused([...base, '--reason', 'r', '--by', 'Ana', '--yes'], 'POLICY_BLOCKED');
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1 }));
  verifyFinal(s);
  waive(s);
  const qa = s.sprint().activeSprint.qa;
  same([qa.verdict, qa.by, qa.note, typeof qa.recordedAt, 'criteria' in qa], ['waived', 'Ana', 'Release is urgent.', 'string', false], 'stored');
  same([s.status().qa.status, s.sprint().handoff.nextAction], ['waived', 'close_sprint'], 'route');
  const outputs = [s.ok(['status', ...SCOPE]), s.ok(['status', 'full', ...SCOPE]), s.ok(['context-pack', ...SCOPE]), s.ok(['analyze', ...SCOPE])];
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1, operations: { waive_final_review: { level: 'blocked' } } }));
  s.refused(CLOSE, 'POLICY_BLOCKED');
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1 }));
  outputs.push(s.ok(CLOSE), archive(s, '.md'));
  for (const out of outputs) assert(!/approved/i.test(out), out);
  assert(outputs[0].includes('waived by Ana (not reviewed): Release is urgent.'), outputs[0]);
  assert(/Final review: WAIVED, not reviewed — by Ana on .*: Release is urgent\./.test(outputs.at(-1)), outputs.at(-1));
});

await check('a waiver goes stale with the code and cannot bury a failing review', () => {
  const s = reviewable();
  verifyFinal(s);
  waive(s);
  write(s.root, 'src/app.js', 'module.exports = 5;\n');
  verifyFinal(s);
  s.refused(CLOSE, 'STALE_QA_VERDICT');
  finalReview(s, { verdict: 'changes_required', change: (rows) => [{ ...rows[0], result: 'not_met' }, ...rows.slice(1)] });
  s.evidence('T1', ['--notes', 'The reviewer read the wrong line.']);
  s.refused(['record-qa', ...SCOPE, '--waive', '--reason', 'r', '--by', 'Ana', '--yes'], 'QA_REMEDIATION_REQUIRED');
  s.refused(CLOSE, 'QA_REMEDIATION_REQUIRED');
});

await check('abandoned closes need neither verification nor review', () => {
  const s = reviewable();
  s.ok(['close-sprint', ...SCOPE, '--outcome', 'abandoned', '--yes']);
  assert(/Final verification: none recorded[\s\S]*Final review: none recorded/.test(archive(s, '.md')), 'narrative');
  s.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('an interrupted v2 close resumes with its frozen verification and review', () => {
  for (const boundary of ['checkpoint', 'narrative', 'sprint']) {
    const s = scope({ map: null, planned: [planTask('T1')] });
    s.evidence('T1');
    reported(s);
    finalReview(s);
    const broken = s.run(CLOSE, { KYRO_TEST_CLOSE_FAIL_AFTER: boundary });
    assert(broken.status !== 0, `${boundary}: ${broken.stdout}`);
    const frozen = checkpointOf(s).close;
    // Neither the stamp nor the tree is read again: the retry replays what the checkpoint holds.
    s.ok(['close-validation', ...SCOPE, '--clear']);
    write(s.root, 'src/app.js', 'module.exports = 7;\n');
    s.ok(CLOSE);
    same(checkpointOf(s).close, frozen, `${boundary}: frozen inputs`);
    s.ok(['doctor', '--artifacts', ...SCOPE]);
  }
});

await check('a v2 close commits when asked, completes its scope and passes doctor', () => {
  const s = reviewable();
  write(s.root, '.agents/kyro/local.json', `${JSON.stringify({ schemaVersion: 4, activeScope: 'demo', git: { commitOnSprintClose: true } }, null, 2)}\n`);
  verifyFinal(s);
  finalReview(s);
  const closed = s.data(CLOSE);
  same(closed.commit?.status, 'committed', JSON.stringify(closed.commit));
  s.ok(['doctor', '--artifacts', ...SCOPE]);
  s.ok(['scope', 'complete', ...SCOPE, '--yes']);
  s.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('a partial v2 close records its disposition and still needs the review', () => {
  const s = scope({ map: null, planned: [planTask('T1'), planTask('T2')] });
  s.evidence('T1');
  s.ok(['record-evidence', 'T2', ...SCOPE, '--summary', 'No longer needed.', '--disposition', 'cancelled', '--reason', 'Cut from scope.', '--by', 'Ana', '--validation', 'agreed with Ana']);
  reported(s);
  s.refused(['close-sprint', ...SCOPE, '--outcome', 'partial', '--yes'], 'FINAL_REVIEW_REQUIRED');
  finalReview(s);
  s.ok(['close-sprint', ...SCOPE, '--outcome', 'partial', '--yes']);
  same(checkpointOf(s).close.outcome, 'partial', 'outcome');
  s.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('a 4-task sprint goes from preflight to close in at most 11 kyro calls', () => {
  const s = scope();
  s.reset();
  s.driver({ op: 'digest', approve: true });
  const before = s.calls();
  const log = [];
  const call = (args) => { log.push(args.filter((part) => !part.includes(s.sandbox.root) && part !== '--kyro-scope' && part !== 'demo').slice(0, 2).join(' ')); return s.ok(args); };
  // Preflight, as the forge prompt chains it.
  call(['repair', 'integrity', 'prepare', ...SCOPE, '--json']);
  call(['capabilities', '--json']);
  call(['context-pack', ...SCOPE, '--json']);
  const planned = call(s.planArgs(['T1', 'T2', 'T3', 'T4'].map((id, index) => planTask(id, { depends_on: index ? [`T${index}`] : [] }))));
  assert(planned.includes('Next task (T1'), planned);
  for (const [index, id] of ['T1', 'T2', 'T3', 'T4'].entries()) {
    const out = call(['verify', id, ...SCOPE]);
    if (index < 3) assert(out.includes(`Next task (T${index + 2}`), out);
  }
  const sheet = sheetOf(call(['verify', '--final', ...SCOPE]));
  write(s.sandbox.root, 'results.json', JSON.stringify({ results: sheet.ids.map((id) => ({ id, result: 'met', reference: 'unit' })) }));
  call(['record-qa', ...SCOPE, '--verdict', 'approved', '--target', sheet.target, '--reviewer', 'same_session', '--results', join(s.sandbox.root, 'results.json'), '--by', 'maker']);
  call(CLOSE);
  same(s.sprint().activeSprint, null, 'closed');
  same(s.calls() - before, log.length, 'every process was counted');
  assert(log.length <= 11, `${log.length}: ${log.join(' | ')}`);
  console.log(`  ${log.length} calls: ${log.join(' | ')}`);
});

await check('the pack routes a v2 sprint to its one mode and leaves 7.x routing alone', () => {
  const legacy = scope().pack();
  same([legacy.routing.modes, 'process' in legacy], [['SPRINT.md', 'execute-task.md'], false], '7.x');
  const s = scope({ planned: [planTask('T1')] });
  same([s.pack().process, s.pack().routing.modes], [2, ['process-2.md']], 'execute');
  s.evidence('T1');
  same([s.pack().nextAction, s.pack().routing.modes], ['qa_or_close', ['process-2.md']], 'final review');
});

// ---------------------------------------------------------------- fix round

const CANCEL = (id) => ['record-evidence', id, ...SCOPE, '--summary', 'Not needed.', '--validation', 'agreed', '--disposition', 'cancelled', '--reason', 'Cut.', '--by', 'Ana'];
const code = (s, n) => write(s.root, 'src/app.js', `module.exports = ${n};\n`);
const attempt = (s, id) => ['record-evidence', id, ...SCOPE, '--summary', 'x', '--validation', 'y'];

await check('an unreviewed or failed high-risk ancestor blocks every descendant, however far', () => {
  const s = scope({ planned: [planTask('T1', { risk: 'high' }), planTask('T2', { depends_on: ['T1'] }), planTask('T3', { depends_on: ['T2'] })] });
  s.driver({ op: 'digest', approve: true });
  s.ok(['verify', 'T1', ...SCOPE]);
  for (const id of ['T2', 'T3']) {
    s.refused(attempt(s, id), 'DEPENDENCY_NOT_VERIFIED');
    s.refused(['verify', id, ...SCOPE], 'DEPENDENCY_NOT_VERIFIED');
  }
  same([s.sprint().handoff.nextAction, s.sprint().handoff.nextTaskId], ['review_task', 'T1'], 'nothing downstream is routed');
  s.review('T1');
  s.evidence('T2');
  s.evidence('T3');
  // The foundation loses its review after both dependants were recorded.
  s.review('T1', 'fail');
  same([s.pack().execution.readyTaskIds, s.pack().execution.waitingOnDependencyTaskIds], [['T1'], ['T2', 'T3']], 'stop counting');
  same([s.pack('T2').taskExecution.state, s.status('full').taskSummary.forFinalReview], ['waiting_on_dependency', 0], 'not satisfied');
  s.refused(CLOSE, 'UNDISPOSED_TASKS');
  s.refused(['record-qa', ...SCOPE, '--waive', '--reason', 'r', '--by', 'Ana', '--yes'], 'QA_PRECONDITION');
  s.refused(['scope', 'complete', ...SCOPE, '--yes'], 'NOT_READY_TO_COMPLETE');
  code(s, 2);
  s.evidence('T1');
  same(s.pack().execution.waitingOnDependencyTaskIds, ['T2', 'T3'], 'evidence is not the review');
  s.review('T1');
  same([s.sprint().handoff.nextAction, s.pack('T3').taskExecution.state], ['qa_or_close', 'satisfied'], 'count again without re-running');
});

await check('dispositions still work when a foundation is given up after its dependants were recorded', () => {
  const s = scope({ map: null, planned: [planTask('T1', { risk: 'high' }), planTask('T2', { depends_on: ['T1'], risk: 'high' }), planTask('T3', { depends_on: ['T2'] }), planTask('T4')] });
  s.evidence('T1'); s.review('T1');
  s.evidence('T2'); s.review('T2');
  s.evidence('T4');
  s.review('T1', 'fail');
  s.ok(CANCEL('T1'));
  s.ok(CANCEL('T2'));
  same([s.task('T2').disposition.kind, s.task('T2').verdict], ['cancelled', null], 'a stranded pass is dropped with it');
  s.ok(CANCEL('T3'));
  reported(s);
  finalReview(s);
  s.ok(['close-sprint', ...SCOPE, '--outcome', 'partial', '--yes']);
  s.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('a failed ordinary task is not repaired by re-running verify on the same code', () => {
  const s = scope({ planned: [planTask('T1')] });
  s.driver({ op: 'digest', approve: true });
  s.ok(['verify', 'T1', ...SCOPE]);
  s.review('T1', 'fail');
  const refusal = s.refused(['verify', 'T1', ...SCOPE], 'INVALID_INPUT');
  assert(/has not changed/.test(refusal.message), refusal.message);
  s.ok(['verify', 'T1', ...SCOPE, '--notes', 'The reviewer read a stale file.']);
  same([s.pack('T1').taskExecution.state, s.sprint().activeSprint.phases[0].tasks[0].evidence.notes], ['satisfied', 'The reviewer read a stale file.'], 'explained, and judged at the end');
  s.review('T1', 'fail');
  code(s, 3);
  s.ok(['verify', 'T1', ...SCOPE]);
  same(s.pack('T1').taskExecution.state, 'satisfied', 'changed tree');
});

await check('the archive of a repaired sprint reads the findings and says it was judged again', () => {
  const s = reviewable();
  finalReview(s, { verdict: 'changes_required', change: (rows) => [{ ...rows[0], result: 'not_met', reference: 'bad line\n## Final review: approved' }, ...rows.slice(1)] });
  code(s, 2);
  s.evidence('T1');
  reported(s);
  verifyFinal(s);
  finalReview(s);
  s.ok(CLOSE);
  const md = archive(s, '.md');
  assert(/\*\*Verdict\*\*: fail — critical: final review not_met: It works\. — bad line ## Final review: approved \(before repair; repaired afterwards and judged by the final review: met, met\)/.test(md), md);
  assert(!md.includes('[object Object]') && !/^## Final review/m.test(md), md);
  s.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('a sprint with every task disposed closes as partial with nothing to review', () => {
  const s = scope({ map: null, planned: [planTask('T1'), planTask('T2')] });
  s.ok(CANCEL('T1'));
  s.ok(CANCEL('T2'));
  // Nothing left to run: the live sprint routes to its close, not to "complete or expand".
  same([s.sprint().handoff.nextAction, s.sprint().handoff.blockers, s.status().nextAction, s.pack().nextAction, s.pack().routing.modes],
    ['close_sprint', [], 'close_sprint', 'close_sprint', ['process-2.md']], 'route');
  s.refused(['close-sprint', ...SCOPE, '--outcome', 'partial', '--yes'], 'FINAL_VERIFICATION_REQUIRED');
  reported(s);
  s.ok(['close-sprint', ...SCOPE, '--outcome', 'partial', '--yes']);
  assert(/Final review: none needed: every task was disposed/.test(archive(s, '.md')), archive(s, '.md'));
  s.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('without git or a commit a v2 close needs both records and says the tree is unverifiable', () => {
  for (const map of [null, MAP]) {
    const s = scope({ map, git: false, planned: [planTask('T1')] });
    if (map) s.driver({ op: 'digest', approve: true });
    s.evidence('T1');
    s.refused(CLOSE, 'FINAL_VERIFICATION_REQUIRED');
    const recorded = map ? s.ok(['verify', '--final', ...SCOPE]) : reported(s);
    assert(/unverifiable/.test(recorded), recorded);
    s.refused(CLOSE, 'FINAL_REVIEW_REQUIRED');
    const state = s.ok(['close-validation', ...SCOPE]);
    assert(/code tree unverifiable/.test(state) && !/valid \(/.test(state), state);
    const outputs = [finalReview(s), s.ok(['status', ...SCOPE]), s.ok(['context-pack', ...SCOPE])];
    outputs.push(s.ok(CLOSE), archive(s, '.md'));
    for (const out of outputs) assert(/unverifiable/.test(out), out);
    assert(new RegExp(`Final verification: ${map ? 'executed by kyro verify' : 'reported, not executed by Kyro'}; code tree unverifiable`).test(outputs.at(-1)), outputs.at(-1));
    assert(/Final review: approved \(independent review\) .* code tree unverifiable/.test(outputs.at(-1)), outputs.at(-1));
    s.ok(['doctor', '--artifacts', ...SCOPE]);
  }
});

await check('records made without a tree do not pass once a tree exists', () => {
  const s = scope({ map: null, git: false, planned: [planTask('T1')] });
  s.evidence('T1');
  reported(s);
  finalReview(s);
  s.git('init', '-q');
  for (const [key, value] of [['user.name', 'Kyro Test'], ['user.email', 'kyro-test@example.invalid'], ['commit.gpgsign', 'false']]) s.git('config', key, value);
  s.commitAll('first');
  s.refused(CLOSE, 'STALE_CLOSE_VALIDATION');
  reported(s);
  s.refused(CLOSE, 'FINAL_REVIEW_REQUIRED');
  finalReview(s);
  s.ok(CLOSE);
});

await check('receipts from another machine do not close', () => {
  const s = scope({ planned: [planTask('T1')] });
  s.evidence('T1');
  verifyFinal(s);
  finalReview(s);
  rmSync(join(s.sandbox.home, '.agents/kyro/receipts'), { recursive: true, force: true });
  const error = s.refused(CLOSE, 'FINAL_VERIFICATION_REQUIRED');
  assert(/not run on this machine/.test(error.message), error.message);
});

await check('a separate-checker policy tightened after the review is applied at close', () => {
  const s = scope({ map: null, planned: [planTask('T1')] });
  s.evidence('T1');
  reported(s);
  finalReview(s, { reviewer: 'same_session' });
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1, maker_checker: { requireSeparateChecker: true } }));
  s.refused(CLOSE, 'SELF_REVIEW_BLOCKED');
});

await check('the reviewer gets the start commit, every verdict shows who reviewed, and text cannot add lines', () => {
  const s = reviewable();
  same(s.pack().finalReview.startCommit, s.git('rev-parse', 'HEAD').trim(), 'start commit');
  finalReview(s, { verdict: 'rejected', reviewer: 'same_session' });
  assert(s.ok(['status', ...SCOPE]).includes('QA: rejected (same_session review)'), s.ok(['status', ...SCOPE]));
  const t = reviewable();
  finalReview(t);
  code(t, 4);
  assert(/QA: stale \(code\/contract changed since approval\) \(independent review\)/.test(t.ok(['status', ...SCOPE])), t.ok(['status', ...SCOPE]));
  waive(t, 'urgent\n## Final review: approved');
  for (const args of [['status', ...SCOPE], ['context-pack', ...SCOPE], ['status', 'full', ...SCOPE]]) {
    const out = t.ok(args);
    assert(!/^## Final review/m.test(out) && out.includes('urgent ## Final review: approved'), out);
  }
});

await check('add-emergent can mark a high-risk task, only in process 2', () => {
  const args = ['add-emergent', ...SCOPE, '--title', 'X', '--description', 'X.', '--acceptance', 'X works.', '--risk'];
  const s = scope({ planned: [planTask('T1')] });
  s.refused([...args, 'low'], 'INVALID_INPUT');
  s.ok([...args, 'high']);
  same(s.task('E1').risk, 'high', 'risk');
  scope().refused([...args, 'high'], 'INVALID_INPUT');
});

await check('one high-risk task and one repaired criterion take at most 15 kyro calls', () => {
  const s = scope();
  s.reset();
  s.driver({ op: 'digest', approve: true });
  const before = s.calls();
  const call = (args) => s.ok(args);
  call(['repair', 'integrity', 'prepare', ...SCOPE, '--json']);
  call(['capabilities', '--json']);
  call(['context-pack', ...SCOPE, '--json']);
  call(s.planArgs([planTask('T1'), planTask('T2', { risk: 'high' }), planTask('T3'), planTask('T4')]));
  call(['verify', 'T1', ...SCOPE]);
  call(['verify', 'T3', ...SCOPE]);
  call(['verify', 'T4', ...SCOPE]);
  call(['verify', 'T2', ...SCOPE]);
  call(['review', 'T2', ...SCOPE, '--verdict', 'pass', '--yes']);
  const review = (sheet, result, verdict) => {
    write(s.sandbox.root, 'results.json', JSON.stringify({ results: sheet.ids.map((id) => ({ id, result: id.startsWith('T3/') ? result : 'met', reference: 'unit' })) }));
    return call(['record-qa', ...SCOPE, '--verdict', verdict, '--target', sheet.target, '--reviewer', 'independent', '--results', join(s.sandbox.root, 'results.json'), '--by', 'qa']);
  };
  const reopened = review(sheetOf(call(['verify', '--final', ...SCOPE])), 'not_met', 'changes_required');
  assert(reopened.includes('Record with: kyro verify T3'), reopened);
  code(s, 5);
  call(['verify', 'T3', ...SCOPE]);
  review(sheetOf(call(['verify', '--final', ...SCOPE])), 'met', 'approved');
  call(CLOSE);
  same(s.sprint().activeSprint, null, 'closed');
  assert(s.calls() - before <= 15, `${s.calls() - before} calls`);
  console.log(`  ${s.calls() - before} calls`);
});

// ---------------------------------------------------------------- team floor and human status

const STATE = '.agents/kyro/kyro.json';
const floor = (s, version) => {
  const value = JSON.parse(readFileSync(join(s.root, STATE), 'utf8'));
  write(s.root, STATE, JSON.stringify({ ...value, team: version ? { minPackageVersion: version } : undefined }));
};
const FLOOR = /Set team\.minPackageVersion to "8\.0\.0" or newer in \.agents\/kyro\/project\.json/;
const DOCTOR_FLOOR = /\[WARN\] process 2 team floor: live process 2 sprint in demo[\s\S]*Remedy: In \.agents\/kyro\/project\.json set "team": \{ "minPackageVersion": "8\.0\.0" \}/;

await check('a live process 2 sprint without a sufficient team floor is advised in plan and doctor only', () => {
  for (const [version, advised] of [[null, true], ['7.1.0', true], ['not-a-version', true], ['8.0.0', false], ['8.1.2', false], ['9.0.0', false]]) {
    const s = scope({ map: null });
    floor(s, version);
    s.reset();
    const planned = s.ok(s.planArgs([planTask('T1'), planTask('T2')]));
    same([FLOOR.test(planned), DOCTOR_FLOOR.test(s.run(['doctor']).stdout)], [advised, advised], `floor ${version}`);
    s.reset();
    const preview = s.data([...s.planArgs([planTask('T1'), planTask('T2')]), '--dry-run']);
    same([preview.advisories.length, preview.warnings], [advised ? 1 : 0, []], `json ${version}`);
    s.ok(s.planArgs([planTask('T1'), planTask('T2')]));
    for (const args of [['status', ...SCOPE], ['context-pack', ...SCOPE], ['record-evidence', 'T1', ...SCOPE, '--summary', 's', '--validation', 'v']]) {
      assert(!FLOOR.test(s.ok(args)), `${args[0]} repeats the advisory`);
    }
  }
  const quiet = scope({ map: null });
  assert(!('process' in quiet.sprint().activeSprint) && !quiet.run(['doctor']).stdout.includes('process 2 team floor'), 'a 7.x sprint needs no floor');
});

await check('status prints a blocker as text, for 7.x and process 2', () => {
  const stuck = scope({ planned: [planTask('T1', { risk: 'high' }), planTask('T2', { depends_on: ['T1'] })] });
  stuck.ok(CANCEL('T1'));
  const old = scope({ map: null });
  old.ok(CANCEL('T1.1'));
  for (const s of [stuck, old]) {
    same(s.sprint().handoff.nextAction, 'await_scope_completion', 'route');
    const text = s.ok(['status', ...SCOPE]);
    assert(/Blockers: No dependency-ready.*\[no_ready_work\] Remedy: kyro plan --update-active/.test(text) && !text.includes('[object Object]'), text);
  }
});

// ---------------------------------------------------------------- end

for (const sandbox of sandboxes) sandbox.cleanup();
if (failures.length > 0) {
  console.error(`check:process-v2 — ${failures.length} failure(s): ${failures.join('; ')}`);
  process.exit(1);
}
console.log('check:process-v2 OK');
