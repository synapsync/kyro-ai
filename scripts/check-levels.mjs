#!/usr/bin/env node
// Process by size. `quick` is one call to start and one to finish on the ordinary scope, sprint,
// close and completion code; it skips the reviewer only when executed checks cover every criterion.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { sandboxes, failures, assert, same, check, write, workspace, def, mapOf, node, dist } from './lib/verify-harness.mjs';
import { repoRoot, runCli, createSandbox } from './lib/sandbox.mjs';

const PASS = node('process.exit(0)');
/** Fails when src/app.js contains BROKEN; counts its runs outside the repository. */
const UNIT = node("require('fs').appendFileSync(require('path').join(require('os').homedir(),'unit.count'),'x');process.exit(require('fs').readFileSync('src/app.js','utf8').includes('BROKEN')?1:0)");
const MAP = mapOf([def('unit', UNIT), def('close', PASS), def('file', node('process.exit(0)'), { acceptsFiles: true })], { close: ['close'] });
const START = ['quick', 'start', '--objective', 'Export two', '--criterion', 'app exports 2', '--criterion', 'nothing else changes', '--check', 'unit:1,2', '--file', 'src/app.js'];

/** A workspace with Kyro initialized, no scope, and a trusted map. */
function quick({ map = MAP, trust = true, git = true, layered = true } = {}) {
  const ws = workspace({ map, git });
  if (layered) {
    write(ws.root, '.agents/kyro/project.json', JSON.stringify({ schemaVersion: 4, artifactRoot: '.agents/kyro/scopes', scopes: [] }));
    write(ws.root, '.agents/kyro/local.json', JSON.stringify({ schemaVersion: 4, activeScope: null, installedAdapters: [] }));
  } else {
    write(ws.root, '.agents/kyro/kyro.json', JSON.stringify({ schemaVersion: 4, artifactRoot: '.agents/kyro/scopes', scopes: [], activeScope: null, installedAdapters: [] }));
  }
  if (git) { ws.git('add', '-A'); ws.git('commit', '-qm', 'kyro', '--allow-empty'); }
  if (trust) ws.driver({ op: 'digest', approve: true });
  let calls = 0;
  const run = (args, env) => { calls += 1; return ws.run(args, env); };
  const ok = (args, env) => { const out = run(args, env); assert(out.status === 0, `${args.join(' ')}: ${out.stdout}${out.stderr}`); return out.stdout; };
  const json = (args, env) => { const out = run([...args, '--json'], env); try { return { status: out.status, ...JSON.parse(out.stdout) }; } catch { throw new Error(`${args.join(' ')}: ${out.stdout}${out.stderr}`); } };
  const fails = (args, code, env) => { const out = json(args, env); assert(out.status !== 0, `${args.join(' ')} should fail: ${JSON.stringify(out)}`); if (code) same(out.error.code, code, `${args.join(' ')}: ${out.error.message}`); return out.error; };
  const path = (scope, file = 'sprint.json') => join(ws.root, '.agents/kyro/scopes', scope, file);
  const sprint = (scope = 'export-two') => JSON.parse(readFileSync(path(scope), 'utf8'));
  const edit = (mutate, scope = 'export-two') => { const value = sprint(scope); mutate(value); write(ws.root, `.agents/kyro/scopes/${scope}/sprint.json`, `${JSON.stringify(value, null, 2)}\n`); };
  const change = (text = 'module.exports = 2;\n') => write(ws.root, 'src/app.js', text);
  const finish = (scope = 'export-two', extra = [], env) => run(['quick', 'finish', '--kyro-scope', scope, '--yes', ...extra], env);
  const count = () => existsSync(join(ws.sandbox.home, 'unit.count')) ? readFileSync(join(ws.sandbox.home, 'unit.count'), 'utf8').length : 0;
  const archive = (scope = 'export-two') => existsSync(path(scope, 'archive')) ? readdirSync(path(scope, 'archive')).sort() : [];
  return { ...ws, run, ok, json, fails, sprint, edit, change, finish, count, archive, path, calls: () => calls };
}

const output = (out) => `${out.stdout}${out.stderr}`;
const completed = (s, scope = 'export-two') => Boolean(s.sprint(scope).completion);
const notClosed = (s, scope = 'export-two') => { same([s.sprint(scope).activeSprint?.n, s.archive(scope).filter((name) => name.includes('checkpoint')), completed(s, scope)], [1, [], false], 'not closed'); };
const NEVER_REVIEWED = /\b(approved|was reviewed|review passed)\b/i;

function healthy(s, scope = 'export-two') {
  const doctor = s.run(['doctor', '--artifacts', '--kyro-scope', scope]);
  assert(doctor.status === 0 && !/\[FAIL\]/.test(doctor.stdout), output(doctor));
  const { inspectSprintCloseCheckpoints } = dist('commands/artifact-doctor.js');
  const previous = process.cwd();
  process.chdir(s.root);
  try { assert(inspectSprintCloseCheckpoints(scope).every((item) => item.status === 'pass'), 'checkpoints pass'); }
  finally { process.chdir(previous); }
}

// ---------------------------------------------------------------- T4.1 quick

await check('covered change: two calls from request to completed scope, one format, nobody reviewed', () => {
  const s = quick();
  const started = s.ok(START);
  same(s.count(), 0, 'start runs nothing');
  const sprint = s.sprint();
  same([sprint.activeSprint.process, sprint.activeSprint.phases[0].tasks.length, sprint.handoff.nextAction], [{ version: 2, level: 'quick' }, 1, 'execute_task'], 'contract');
  assert(started.includes('kyro quick finish --kyro-scope export-two --yes'), started);
  s.change();
  const done = output(s.finish());
  assert(completed(s), done);
  same([s.calls(), s.sprint().handoff.nextAction, s.sprint().ledger.length], [2, 'done', 1], 'calls');
  assert(/executed checks covered every criterion and nobody reviewed it/.test(done), done);
  const narrative = readFileSync(s.path('export-two', `archive/${s.archive().find((name) => name.endsWith('.md'))}`), 'utf8');
  for (const text of [started, done, narrative, output(s.run(['status', 'full', '--kyro-scope', 'export-two']))]) assert(!NEVER_REVIEWED.test(text), text);
  assert(narrative.includes('nobody reviewed it'), narrative);
  healthy(s);
  const archive = s.archive();
  const again = output(s.finish());
  assert(again.includes('already complete'), again);
  same(s.archive(), archive, 'no duplicates');
});

await check('start is idempotent, never reuses another name, and leaves the active scope alone', () => {
  const s = quick();
  write(s.root, '.agents/kyro/scopes/export-two/notes.txt', 'foreign');
  s.ok(START);
  s.ok(START);
  same(readdirSync(join(s.root, '.agents/kyro/scopes')).sort(), ['export-two', 'export-two-2'], 'suffix once');
  s.fails([...START, '--kyro-scope', 'export-two'], 'SCOPE_ALREADY_INITIALIZED');
  s.fails(['quick', 'start', '--objective', 'Other', '--criterion', 'x', '--check', 'unit:1', '--kyro-scope', 'export-two-2'], 'SCOPE_ALREADY_INITIALIZED');
  const local = () => JSON.parse(readFileSync(join(s.root, '.agents/kyro/local.json'), 'utf8')).activeScope;
  const big = quick();
  big.ok(['quick', 'start', '--objective', 'Big one', '--criterion', 'x', '--check', 'unit:1']);
  big.edit((value) => { value.activeSprint.process.level = 'standard'; }, 'big-one');
  big.ok(START);
  same(JSON.parse(readFileSync(join(big.root, '.agents/kyro/local.json'), 'utf8')).activeScope, 'big-one', 'the only open scope keeps resolving');
  big.edit((value) => { value.objective = 'untouched'; }, 'big-one');
  const before = big.sprint('big-one');
  big.change();
  big.ok(['quick', 'finish', '--yes', '--kyro-scope', 'export-two']);
  same(big.sprint('big-one'), before, 'other scope untouched');
  same(local(), null, 'a first quick change sets no active scope');
});

await check('bad input writes nothing', () => {
  const s = quick();
  const base = ['quick', 'start', '--objective', 'Export two', '--criterion', 'a'];
  for (const args of [base, [...base, '--check', 'nope:1'], [...base, '--check', 'unit:2'], [...base, '--check', 'unit:0'], [...base, '--check', 'unit:1@x.js'], [...base, '--check', 'unit:1', '--criterion', 'a'], ['quick', 'start', '--criterion', 'a', '--check', 'unit:1']]) s.fails(args, 'INVALID_INPUT');
  s.fails([...base, '--check', 'unit:1', '--kyro-scope', '../x'], 'INVALID_INPUT');
  assert(!existsSync(join(s.root, '.agents/kyro/scopes')), 'nothing written');
  const bare = quick({ map: null, trust: false });
  bare.fails(START, 'INVALID_INPUT');
});

await check('untrusted checks: start says once what to approve; nothing ever runs or closes', () => {
  const s = quick({ trust: false });
  const started = s.ok(START);
  same(started.split('kyro verify --trust').length - 1, 1, 'said once');
  assert(started.includes('unit: node -e'), started);
  s.change();
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes'], 'CHECKS_NOT_TRUSTED');
  same(s.count(), 0, 'nothing ran');
  notClosed(s);
  s.driver({ op: 'digest', approve: true });
  s.ok(['quick', 'finish', '--yes']);
  assert(completed(s), 'completes once approved');
});

await check('a failing check, a later edit, or a changed definition never closes', () => {
  const s = quick();
  s.ok(START);
  s.change('BROKEN\n');
  const before = JSON.stringify(s.sprint());
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes'], 'CHECK_FAILED');
  same(JSON.stringify(s.sprint()), before, 'unchanged');
  notClosed(s);
  // Passing evidence recorded, then the code breaks: the old pass cannot close it.
  s.change();
  s.ok(['verify', 'T1', '--kyro-scope', 'export-two']);
  s.change('BROKEN\n');
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes'], 'CHECK_FAILED');
  notClosed(s);
  s.fails(['close-sprint', '--kyro-scope', 'export-two', '--yes'], 'FINAL_VERIFICATION_REQUIRED');
  // Changed definitions void trust, for finish and for close-sprint alike.
  s.change();
  s.setMap({ ...MAP, checks: [def('unit', PASS), ...MAP.checks.slice(1)] });
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes'], 'CHECKS_NOT_TRUSTED');
  notClosed(s);
});

await check('a close-tier check that fails, or a check that edits the tree, never closes', () => {
  for (const script of ['process.exit(1)', "require('fs').appendFileSync('src/app.js','//x')"]) {
    const s = quick({ map: { ...MAP, checks: [MAP.checks[0], def('close', node(script)), MAP.checks[2]] } });
    s.ok(START);
    s.change();
    const out = s.finish();
    assert(out.status !== 0, output(out));
    notClosed(s);
  }
});

const uncoveredStart = ['quick', 'start', '--objective', 'Export two', '--criterion', 'app exports 2', '--criterion', 'docs read well', '--check', 'unit:1'];

/** Record the review from the sheet finish printed, with no further read. */
function review(s, sheet, verdict = 'approved', result = 'met') {
  const target = /Final review target: ([a-f0-9]{64})/.exec(sheet)?.[1];
  assert(target, sheet);
  const results = [...sheet.matchAll(/^ {2}\[(T1\/[^\]]+)\]/gm)].map(([, id]) => ({ id, result, reference: 'src/app.js:1' }));
  write(s.sandbox.root, 'results.json', JSON.stringify({ results }));
  return ['record-qa', '--kyro-scope', 'export-two', '--verdict', verdict, '--target', target, '--reviewer', 'independent', '--results', join(s.sandbox.root, 'results.json'), '--by', 'reviewer'];
}

await check('an uncovered criterion is named, with the next command; a final review unblocks it', () => {
  const s = quick();
  assert(s.ok(uncoveredStart).includes('No check covers criterion 2'), 'told at start');
  s.change();
  const refused = output(s.finish());
  assert(/no executed check proves T1 criterion 2 \("docs read well"\)/.test(refused) && !/criterion 1 \(/.test(refused), refused);
  assert(refused.includes('kyro record-qa --kyro-scope export-two') && refused.includes('--waive') && refused.includes('kyro quick finish --kyro-scope export-two --yes'), refused);
  notClosed(s);
  const direct = s.fails(['close-sprint', '--kyro-scope', 'export-two', '--yes'], 'FINAL_REVIEW_REQUIRED');
  assert(direct.message.includes('criterion 2'), direct.message);
  const runs = s.count();
  s.ok(review(s, refused));
  const done = output(s.finish());
  assert(completed(s) && /Review: approved \(independent review\) by reviewer/.test(done), done);
  same(s.count(), runs, 'the reviewed state is not rerun or rewritten');
  healthy(s);
});

await check('a waiver unblocks it and is never shown as a review', () => {
  const s = quick();
  s.ok(uncoveredStart);
  s.change();
  s.finish();
  s.fails(['record-qa', '--kyro-scope', 'export-two', '--waive', '--reason', 'r', '--by', 'sam'], 'CONFIRMATION_REQUIRED');
  s.ok(['record-qa', '--kyro-scope', 'export-two', '--waive', '--reason', 'docs checked by hand', '--by', 'sam', '--yes']);
  const done = output(s.finish());
  assert(completed(s) && done.includes('WAIVED, not reviewed — by sam') && !NEVER_REVIEWED.test(done), done);
  healthy(s);
});

await check('a reviewed state that then changes cannot close on the old review', () => {
  const s = quick();
  s.ok(uncoveredStart);
  s.change();
  s.ok(review(s, output(s.finish())));
  s.change('module.exports = 3;\n');
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes'], 'STALE_QA_VERDICT');
  notClosed(s);
});

await check('reported evidence, missing covers, a forged or foreign receipt never skip the reviewer', () => {
  const none = quick();
  none.ok(['quick', 'start', '--objective', 'Export two', '--criterion', 'a', '--check', 'unit']);
  none.change();
  assert(output(none.finish()).includes('criterion 1'), 'no covers');
  notClosed(none);

  const reported = quick();
  reported.ok(START);
  reported.change();
  reported.ok(['record-evidence', 'T1', '--kyro-scope', 'export-two', '--summary', 'done', '--validation', 'looked']);
  reported.ok(['close-validation', '--kyro-scope', 'export-two', '--record', '--command', 'said so']);
  const refused = reported.run(['close-sprint', '--kyro-scope', 'export-two', '--yes']);
  assert(refused.status !== 0, output(refused));
  notClosed(reported);

  const forged = quick();
  forged.ok(START);
  forged.change();
  forged.ok(['verify', 'T1', '--kyro-scope', 'export-two']);
  forged.ok(['verify', '--final', '--kyro-scope', 'export-two']);
  rmSync(join(forged.sandbox.home, '.agents/kyro/receipts'), { recursive: true, force: true });
  forged.fails(['close-sprint', '--kyro-scope', 'export-two', '--yes']);
  notClosed(forged);
  const before = forged.count();
  forged.ok(['quick', 'finish', '--kyro-scope', 'export-two', '--yes']);
  assert(forged.count() > before && completed(forged), 'receipts this machine does not know are run again');
});

await check('an unverifiable tree never skips the reviewer, and finishing still converges', () => {
  const s = quick({ git: false });
  s.ok(START);
  s.change();
  const refused = output(s.finish());
  assert(refused.includes('the code tree is unverifiable'), refused);
  notClosed(s);
  s.ok(review(s, refused));
  s.ok(['quick', 'finish', '--kyro-scope', 'export-two', '--yes']);
  assert(completed(s), 'completed after review');
});

await check('policy and a failed or missing confirmation stop finish before anything runs', () => {
  const s = quick();
  s.ok(START);
  s.change();
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two'], 'CONFIRMATION_REQUIRED');
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1, operations: { scope_complete: { level: 'blocked' } } }));
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes'], 'POLICY_BLOCKED');
  same(s.count(), 0, 'nothing ran');
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1, maker_checker: { requireSeparateChecker: true } }));
  assert(output(s.finish()).includes('requires a separate checker'), 'policy asks for a checker');
  notClosed(s);
});

await check('an ignored file argument cannot prove a criterion', () => {
  const s = quick();
  s.ok(['quick', 'start', '--objective', 'Export two', '--criterion', 'a', '--check', 'file:1@ignored/t.js']);
  write(s.root, 'ignored/t.js', '');
  assert(output(s.finish()).includes('criterion 1'), 'not proven');
  notClosed(s);
});

for (const [label, env] of [
  ...['evidence', 'stamp', 'close'].map((boundary) => [`killed after ${boundary}`, { KYRO_TEST_QUICK_KILL_AFTER: boundary }]),
  ...['checkpoint', 'snapshot', 'narrative', 'sprint', 'project'].map((boundary) => [`close interrupted after ${boundary}`, { KYRO_TEST_CLOSE_FAIL_AFTER: boundary }]),
  ...['sprint'].map((boundary) => [`completion interrupted after ${boundary}`, { KYRO_TEST_COMPLETE_FAIL_AFTER: boundary }]),
]) {
  await check(`${label}: the same command finishes, without duplicate or lost records`, () => {
    const s = quick();
    s.ok(START);
    s.change();
    const first = s.finish('export-two', [], { ...env, KYRO_TEST_LOCK_LEASE_MS: '300' });
    if (label !== 'completion interrupted after sprint') assert(first.status !== 0, `not interrupted: ${output(first)}`);
    const second = s.finish('export-two', [], { KYRO_TEST_LOCK_LEASE_MS: '300' });
    assert(second.status === 0 && completed(s), `${output(first)}\n---\n${output(second)}`);
    const sprint = s.sprint();
    same([sprint.ledger.length, sprint.activeSprint, sprint.completionHistory ?? null], [1, null, null], 'records');
    same(s.archive().length, 3, `archive ${s.archive()}`);
    const snapshot = JSON.parse(readFileSync(s.path('export-two', 'archive/sprint-001-quick.json'), 'utf8'));
    same([snapshot.phases[0].tasks[0].evidence.runs.map((run) => run.checkId), snapshot.phases[0].tasks[0].status], [['unit'], 'done'], 'evidence kept');
    healthy(s);
  });
}

await check('a killed start resumes into one scope', () => {
  const s = quick();
  const killed = s.run(START, { KYRO_TEST_QUICK_KILL_AFTER: 'scope', KYRO_TEST_LOCK_LEASE_MS: '300' });
  assert(killed.status !== 0, output(killed));
  s.ok(START, { KYRO_TEST_LOCK_LEASE_MS: '300' });
  same(readdirSync(join(s.root, '.agents/kyro/scopes')), ['export-two'], 'one scope');
  s.change();
  s.ok(['quick', 'finish', '--yes']);
});

await check('a legacy kyro.json workspace starts and finishes', () => {
  const s = quick({ layered: false });
  s.ok(START);
  s.change();
  s.ok(['quick', 'finish', '--yes']);
  assert(completed(s), 'completed');
});

// ---------------------------------------------------------------- T4.2 level choice and growth

const modes = (s, scope) => JSON.parse(s.ok(['context-pack', '--kyro-scope', scope, '--json'])).data.routing.modes;
const mode = (name) => readFileSync(join(repoRoot, 'internal/skills/sprint-forge/assets/modes', name), 'utf8');
/** The plan shape standard.md shows the agent, filled in: the prompt and the parser cannot drift apart. */
function standardPlan(s, count = 4, extra = {}) {
  const shown = JSON.parse(/`(\{"scope".*\})`/.exec(mode('standard.md'))[1]);
  const [phase] = shown.phases;
  const [task] = phase.tasks;
  const tasks = Array.from({ length: count }, (_, i) => ({
    ...task, id: `T${i + 1}`, title: `Slice ${i + 1}`, description: 'd', context: 'c', files_to_touch: ['src/app.js'],
    acceptance_criteria: [`slice ${i + 1} works`], depends_on: i ? [`T${i}`] : [], checks: [{ check: 'unit', covers: [1] }],
  }));
  const plan = { ...shown, scope: 'std-work', title: 'Standard work', objective: 'Ship it', definitionOfDone: ['suite passes'], phases: [{ ...phase, title: 'P', objective: 'o', tasks }], ...extra };
  const file = join(s.sandbox.root, 'plan.json');
  write(s.sandbox.root, 'plan.json', JSON.stringify(plan));
  return file;
}

await check('one plan call creates and starts a standard scope', () => {
  const s = quick();
  const file = standardPlan(s, 2);
  s.ok(['plan', '--from', file, '--dry-run']);
  assert(!existsSync(join(s.root, '.agents/kyro/scopes')), 'dry run writes nothing');
  s.ok(['plan', '--from', file]);
  const sprint = s.sprint('std-work');
  same([sprint.activeSprint.n, sprint.activeSprint.process, sprint.roadmap.plannedSprintCount, sprint.roadmap.sprints[0].state, sprint.handoff.nextAction, sprint.handoff.nextTaskId, sprint.successCriteria],
    [1, { version: 2, level: 'standard' }, 1, 'active', 'execute_task', 'T1', ['suite passes']], 'planned');
  same(JSON.parse(readFileSync(join(s.root, '.agents/kyro/local.json'), 'utf8')).activeScope, 'std-work', 'active scope');
  same(modes(s, 'std-work'), ['process-2.md'], 'routing');
  healthy(s, 'std-work');
  const before = s.sprint('std-work');
  s.fails(['plan', '--from', file], 'SPRINT_ALREADY_ACTIVE');
  same(s.sprint('std-work'), before, 'unchanged');
});

await check('one-call planning refuses open questions and bad plans, writing nothing; the roadmap keeps two steps', () => {
  const s = quick();
  s.fails(['plan', '--from', standardPlan(s, 2, { spec: { openQuestions: ['which db?'] } })], 'INVALID_INPUT');
  s.fails(['plan', '--from', standardPlan(s, 2, { phases: [] })], 'INVALID_INPUT');
  s.fails(['plan', '--from', standardPlan(s, 2, { definitionOfDone: [] })], 'INVALID_INPUT');
  assert(!existsSync(join(s.root, '.agents/kyro/scopes')), 'nothing written');
  const roadmap = { plannedSprintCount: 2, sprints: [{ n: 1, slug: 'a', title: 'A' }, { n: 2, slug: 'b', title: 'B' }] };
  s.ok(['plan', '--from', standardPlan(s, 2, { successCriteria: ['x'], roadmap })]);
  same([s.sprint('std-work').activeSprint, s.sprint('std-work').handoff.nextAction], [null, 'plan_sprint'], 'init only');
  const marked = quick();
  marked.ok(['plan', '--from', standardPlan(marked, 1, { objective: '[NEEDS CLARIFICATION: which]' })]);
  same(marked.sprint('std-work').handoff.nextAction, 'clarify', 'markers still gate execution');
});

await check('a 4-task standard sprint takes 11 kyro calls, scope creation and preflight included', () => {
  const s = quick();
  const scope = ['--kyro-scope', 'std-work'];
  s.ok(['capabilities', '--json']);
  s.ok(['plan', '--from', standardPlan(s)]);
  for (let task = 1; task <= 4; task += 1) {
    s.change(`module.exports = ${task + 1};\n`);
    s.ok(['verify', `T${task}`, ...scope]);
  }
  const sheet = s.ok(['verify', '--final', ...scope]);
  const results = [...sheet.matchAll(/^ {2}\[(T\d\/[^\]]+)\]/gm)].map(([, id]) => ({ id, result: 'met', reference: 'src/app.js:1' }));
  same(results.length, 4, sheet);
  write(s.sandbox.root, 'results.json', JSON.stringify({ results }));
  s.ok(['record-qa', ...scope, '--verdict', 'approved', '--target', /Final review target: ([a-f0-9]{64})/.exec(sheet)[1], '--reviewer', 'independent', '--results', join(s.sandbox.root, 'results.json'), '--by', 'reviewer']);
  s.ok(['close-sprint', ...scope, '--outcome', 'shipped', '--yes']);
  assert(s.run(['scope', 'complete', ...scope]).stdout.includes('Scope completion plan'), 'preview');
  s.ok(['scope', 'complete', ...scope, '--yes']);
  assert(completed(s, 'std-work'), 'completed');
  same(s.calls(), 11, 'calls');
  healthy(s, 'std-work');
});

await check('a quick change grows into standard, keeps everything, and then needs the final review', () => {
  const s = quick();
  s.ok(START);
  same(modes(s, 'export-two'), ['quick.md'], 'quick routing');
  assert(JSON.parse(s.ok(['context-pack', '--kyro-scope', 'export-two', '--json'])).data.cliRecipes.some((item) => item.command.includes('quick finish --kyro-scope export-two --yes')), 'quick recipe');
  s.change();
  s.ok(['verify', 'T1', '--kyro-scope', 'export-two']);
  const before = s.sprint();
  s.ok(['quick', 'grow', '--kyro-scope', 'export-two']);
  s.ok(['quick', 'grow', '--kyro-scope', 'export-two']);
  const after = s.sprint();
  same(after.activeSprint.process, { version: 2, level: 'standard' }, 'level');
  same([after.activeSprint.phases, after.successCriteria], [before.activeSprint.phases, before.successCriteria], 'task, criteria, evidence');
  same(modes(s, 'export-two'), ['process-2.md'], 'standard routing');
  s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes']);
  s.fails([...START, '--kyro-scope', 'export-two'], 'SCOPE_ALREADY_INITIALIZED');
  const sheet = s.ok(['verify', '--final', '--kyro-scope', 'export-two']);
  s.fails(['close-sprint', '--kyro-scope', 'export-two', '--yes'], 'FINAL_REVIEW_REQUIRED');
  s.ok(review(s, sheet));
  s.ok(['close-sprint', '--kyro-scope', 'export-two', '--outcome', 'shipped', '--yes']);
  s.ok(['scope', 'complete', '--kyro-scope', 'export-two', '--yes']);
  const snapshot = JSON.parse(readFileSync(s.path('export-two', 'archive/sprint-001-quick.json'), 'utf8'));
  same(snapshot.phases[0].tasks[0].evidence, before.activeSprint.phases[0].tasks[0].evidence, 'evidence archived');
  s.fails(['quick', 'grow', '--kyro-scope', 'export-two']);
  healthy(s);
});

await check('a change whose close already started cannot grow; finish still completes it', () => {
  const s = quick();
  s.ok(START);
  s.change();
  assert(s.finish('export-two', [], { KYRO_TEST_CLOSE_FAIL_AFTER: 'checkpoint' }).status !== 0, 'interrupted');
  const before = JSON.stringify(s.sprint());
  s.fails(['quick', 'grow', '--kyro-scope', 'export-two'], 'STATE_DIVERGED');
  same(JSON.stringify(s.sprint()), before, 'unchanged');
  s.ok(['quick', 'finish', '--kyro-scope', 'export-two', '--yes']);
  assert(completed(s), 'completed');
});

await check('Forge states a level with one reason, follows the user, and skips Kyro for trivial edits', () => {
  const forge = readFileSync(join(repoRoot, 'commands/forge.md'), 'utf8');
  for (const text of ['State the level and one reason; the user chooses.', 'Kyro is not needed; work without it.', 'at most 2 files', 'no public contract, permissions, money or migration', 'modes/quick.md', 'standard.md', 'roadmap']) {
    assert(forge.replace('≤2 files', 'at most 2 files').includes(text), `forge.md: ${text}`);
  }
  for (const [name, commands] of [['quick.md', ['quick start', 'quick finish', 'quick grow']], ['standard.md', ['capabilities --json', 'plan --from']]]) {
    for (const command of commands) assert(mode(name).includes(`{{KYRO_CLI}} ${command}`), `${name}: ${command}`);
  }
});

await check('the quick prompt path is smaller than the standard one, each under its own ceiling', () => {
  const sandbox = createSandbox('levels-tokens-');
  try {
    const out = runCli(['doctor', '--tokens'], { cwd: repoRoot, env: sandbox.env() }).stdout;
    const read = (name) => { const found = new RegExp(`\\[PASS\\] token budget: runtime path: kyro-forge:${name}: (\\d+)/(\\d+)`).exec(out); assert(found, `${name}: ${out}`); return [Number(found[1]), Number(found[2])]; };
    const [quickSize, quickCeiling] = read('quick');
    const [standardSize, standardCeiling] = read('standard');
    assert(quickSize < standardSize && quickCeiling < standardSize, `quick ${quickSize}/${quickCeiling}, standard ${standardSize}/${standardCeiling}`);
  } finally { sandbox.cleanup(); }
});

for (const sandbox of sandboxes) sandbox.cleanup();
if (failures.length > 0) {
  console.error(`check:levels FAILED: ${failures.length} case(s)`);
  process.exit(1);
}
console.log('check:levels OK');
