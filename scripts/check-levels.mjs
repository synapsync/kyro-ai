#!/usr/bin/env node
// Process by size. `quick` is one call to start and one to finish on the ordinary scope, sprint,
// close and completion code; it skips the reviewer only when executed checks cover every criterion.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
  assert(refused.includes('kyro quick finish --kyro-scope export-two --yes --verdict') && refused.includes('--yes --waive') && refused.includes('--outcome abandoned'), refused);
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

// ---------------------------------------------------------------- review findings

const scoped = ['--kyro-scope', 'export-two'];
const dispose = (s, kind, extra = []) => s.ok(['record-evidence', 'T1', ...scoped, '--disposition', kind, '--reason', 'r', '--summary', 's', '--validation', 'v', ...extra]);
/** E1 delivers something else, with a check that passes, so only T1's duty is left open. */
function addEmergent(s) {
  s.ok(['add-emergent', ...scoped, '--title', 'Other', '--description', 'd', '--context', 'c', '--acceptance', 'other works']);
  s.edit((value) => { value.activeSprint.emergentTasks[0].checks = [{ check: 'unit', covers: [1] }]; });
}
const reviewArgs = (s, sheet, verdict = 'approved', result = 'met') => review(s, sheet, verdict, result).slice(3);
const sheetResults = (sheet) => [...sheet.matchAll(/^ {2}\[([^\]]+)\]/gm)].map(([, id]) => id);

for (const kind of ['cancelled', 'deferred', 'superseded']) {
  await check(`${kind} does not remove the duty to prove or judge the criteria of a quick change`, () => {
    const s = quick();
    s.ok(START);
    s.change('BROKEN\n');
    let extra = [];
    if (kind === 'superseded') { addEmergent(s); extra = ['--target', 'task:E1']; }
    if (kind === 'deferred') extra = ['--target', 'sprint:2'];
    dispose(s, kind, extra);
    if (kind === 'superseded') { s.change(); s.ok(['verify', 'E1', ...scoped]); }
    const refused = output(s.finish());
    assert(refused.includes(`T1 criterion 1 ("app exports 2") was ${kind}`) && refused.includes('T1 criterion 2') && refused.includes('--outcome abandoned'), refused);
    notClosed(s);
    for (const outcome of ['partial', 'completed', 'shipped']) assert(s.run(['close-sprint', ...scoped, '--outcome', outcome, '--yes']).status !== 0, outcome);
    notClosed(s);
    s.fails(['scope', 'complete', ...scoped, '--yes']);
    assert(sheetResults(refused).length >= 2 && refused.includes(`(${kind}, not delivered)`), refused);
  });
}

await check('a disposed quick task closes partial only on a waiver or review, and is never completed by finish', () => {
  const s = quick();
  s.ok(START);
  dispose(s, 'cancelled');
  s.finish();
  const out = output(s.finish('export-two', ['--waive', '--reason', 'dropped on purpose', '--by', 'sam']));
  same([s.sprint().ledger[0].outcome, completed(s)], ['partial', false], out);
  assert(out.includes('NOT_READY_TO_COMPLETE') && out.includes('not completed'), out);
  const reviewed = quick();
  reviewed.ok(START);
  dispose(reviewed, 'cancelled');
  const sheet = output(reviewed.finish());
  const failed = output(reviewed.finish('export-two', reviewArgs(reviewed, sheet, 'changes_required', 'not_met')));
  assert(failed.includes('A disposed task is not reopened') && failed.includes('QA_REMEDIATION_REQUIRED'), failed);
  notClosed(reviewed);
});

await check('a grown change still owes the criteria of a disposed task', () => {
  const s = quick();
  s.ok(START);
  s.ok(['quick', 'grow', ...scoped]);
  dispose(s, 'cancelled');
  same(s.sprint().handoff.nextAction, 'qa_or_close', 'a disposed quick task still routes to its review');
  s.ok(['verify', '--final', ...scoped]);
  s.fails(['close-sprint', ...scoped, '--yes'], 'FINAL_REVIEW_REQUIRED');
  notClosed(s);
});

await check('abandoned closes as abandoned, and completing it says so in the output and the record', () => {
  const s = quick();
  s.ok(START);
  dispose(s, 'cancelled');
  s.ok(['close-sprint', ...scoped, '--outcome', 'abandoned', '--yes']);
  assert(s.finish().status !== 0 && !completed(s), 'finish never completes it');
  const preview = output(s.run(['scope', 'complete', ...scoped]));
  const done = s.ok(['scope', 'complete', ...scoped, '--yes']);
  assert(preview.includes('ABANDONED') && done.includes('completed as ABANDONED (work not delivered)'), `${preview}\n${done}`);
  same(s.sprint().completion.closedAs, 'abandoned', 'record');
  assert(s.sprint().handoff.note.includes('ABANDONED'), s.sprint().handoff.note);
  const archive = readFileSync(s.path('export-two', `archive/${s.archive().find((name) => name.endsWith('.md'))}`), 'utf8');
  assert(archive.includes('none recorded') && !NEVER_REVIEWED.test(archive), archive);
  healthy(s);
});

await check('changed, reordered or removed criteria must restate covers, at every level', () => {
  for (const level of ['quick', 'standard']) {
    const s = quick();
    s.ok(START);
    if (level === 'standard') s.ok(['quick', 'grow', ...scoped]);
    const update = (task) => { write(s.sandbox.root, 'update.json', JSON.stringify({ sprint: { n: 1, slug: 'quick' }, reason: 'r', tasks: [{ id: 'T1', ...task }] })); return ['plan', '--update-active', '--from', join(s.sandbox.root, 'update.json'), ...scoped]; };
    const before = JSON.stringify(s.sprint());
    for (const acceptance_criteria of [['app exports 2', 'passwords are hashed'], ['nothing else changes', 'app exports 2'], ['app exports 2']]) {
      const error = s.fails([...update({ acceptance_criteria }), '--dry-run'], 'INVALID_INPUT');
      assert(error.message.includes('restated'), error.message);
    }
    same(JSON.stringify(s.sprint()), before, 'unchanged');
    const next = { acceptance_criteria: ['app exports 2', 'passwords are hashed'], checks: [{ check: 'unit', covers: [1] }] };
    const digest = s.json([...update(next), '--dry-run']).data.digest;
    s.ok([...update(next), '--digest', digest, '--yes']);
    same(s.sprint().successCriteria, next.acceptance_criteria, 'success criteria follow the task');
    s.change();
    if (level === 'quick') {
      assert(output(s.finish()).includes('criterion 2 ("passwords are hashed")'), 'unproven');
      notClosed(s);
    }
  }
});

await check('a clarified criterion loses the covers declared for the unanswered text', () => {
  const s = quick();
  const file = standardPlan(s, 1);
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  plan.phases[0].tasks[0].acceptance_criteria = ['stays', 'uses [NEEDS CLARIFICATION: which]'];
  plan.phases[0].tasks[0].checks = [{ check: 'unit', covers: [1, 2] }];
  write(s.sandbox.root, 'plan.json', JSON.stringify(plan));
  s.ok(['plan', '--from', file]);
  write(s.sandbox.root, 'answers.json', JSON.stringify({ resolutions: [{ target: { kind: 'marker', text: 'which' }, answer: 'argon2' }] }));
  assert(s.ok(['clarify', '--from', join(s.sandbox.root, 'answers.json'), '--kyro-scope', 'std-work']).includes('no longer covers criterion 2'), 'told');
  same(s.sprint('std-work').activeSprint.phases[0].tasks[0].checks, [{ check: 'unit', covers: [1] }], 'covers');
});

await check('a needed review takes 3 calls: the results, or the waiver, close in the same finish', () => {
  for (const waive of [false, true]) {
    const s = quick();
    s.ok(uncoveredStart);
    s.change();
    const sheet = output(s.finish());
    const args = waive ? ['--waive', '--reason', 'docs read by hand', '--by', 'sam'] : reviewArgs(s, sheet);
    const done = output(s.finish('export-two', args));
    assert(completed(s), done);
    same(s.calls(), 3, 'calls');
    assert(waive ? done.includes('WAIVED, not reviewed') && !NEVER_REVIEWED.test(done) : /Review: approved \(independent review\)/.test(done), done);
    same(s.count(), 1, 'the reviewed state is not rerun');
    assert(output(s.finish('export-two', args)).includes('Review flags ignored'), 'repeat');
    healthy(s);
  }
});

await check('the review in finish keeps record-qa\'s rules and resumes after interruptions', () => {
  const s = quick();
  s.ok(uncoveredStart);
  s.change();
  const args = reviewArgs(s, output(s.finish()));
  s.change('module.exports = 3;\n');
  s.fails(['quick', 'finish', '--yes', ...scoped, ...args], 'QA_TARGET_DIVERGED');
  s.fails(['quick', 'finish', '--yes', ...scoped, '--waive', '--by', 'sam'], 'INVALID_INPUT');
  s.fails(['quick', 'finish', ...scoped, '--waive', '--reason', 'r', '--by', 'sam'], 'CONFIRMATION_REQUIRED');
  write(s.root, '.agents/kyro/policy.json', JSON.stringify({ policyVersion: 1, operations: { waive_final_review: { level: 'blocked' } } }));
  s.fails(['quick', 'finish', '--yes', ...scoped, '--waive', '--reason', 'r', '--by', 'sam'], 'POLICY_BLOCKED');
  notClosed(s);
  rmSync(join(s.root, '.agents/kyro/policy.json'));
  const failing = quick();
  failing.ok(uncoveredStart);
  failing.change();
  const sheet = output(failing.finish());
  const ran = failing.count();
  const stopped = output(failing.finish('export-two', reviewArgs(failing, sheet, 'changes_required', 'not_met')));
  assert(stopped.includes('is not closed') && stopped.includes('Next task'), stopped);
  same([failing.count(), failing.sprint().activeSprint.phases[0].tasks[0].status], [ran, 'pending'], 'nothing runs after a failing review');
  notClosed(failing);
  failing.change('module.exports = 3;\n');
  const again = output(failing.finish());
  notClosed(failing);
  const fixed = output(failing.finish('export-two', reviewArgs(failing, again)));
  assert(completed(failing), `${again}\n${fixed}`);
  same(failing.calls(), 5, 'not_met, fix, approve');
  s.change();
  assert(s.finish('export-two', args, { KYRO_TEST_QUICK_KILL_AFTER: 'review', KYRO_TEST_LOCK_LEASE_MS: '300' }).status !== 0, 'killed');
  assert(s.finish('export-two', args, { KYRO_TEST_CLOSE_FAIL_AFTER: 'checkpoint', KYRO_TEST_LOCK_LEASE_MS: '300' }).status !== 0, 'interrupted');
  const done = output(s.finish('export-two', args, { KYRO_TEST_LOCK_LEASE_MS: '300' }));
  assert(completed(s) && done.includes('Review flags ignored'), done);
  healthy(s);
});

await check('high risk and a failed review each keep the reviewer', () => {
  const risk = quick();
  risk.ok(START);
  risk.edit((value) => { value.activeSprint.phases[0].tasks[0].risk = 'high'; });
  risk.change();
  risk.ok(['verify', 'T1', ...scoped]);
  risk.ok(['review', 'T1', ...scoped, '--verdict', 'pass', '--yes']);
  assert(output(risk.finish()).includes('T1 is high risk'), 'high risk');
  notClosed(risk);
  const failed = quick();
  failed.ok(START);
  failed.change();
  failed.ok(['verify', 'T1', ...scoped]);
  failed.ok(['review', 'T1', ...scoped, '--verdict', 'fail', '--finding', 'critical:wrong', '--yes']);
  failed.change('module.exports = 3;\n');
  assert(output(failed.finish()).includes('T1 failed a review'), 'failed verdict');
  notClosed(failed);
});

await check('without --kyro-scope: one open change or none, never a guess, never a dead one', () => {
  const s = quick();
  s.ok(START);
  s.ok([...START, '--kyro-scope', 'second']);
  const error = s.fails(['quick', 'finish', '--yes'], 'SCOPE_NOT_FOUND');
  assert(error.message.includes('export-two') && error.message.includes('second'), error.message);
  same(s.count(), 0, 'nothing ran');
  const discard = ['scope', 'discard', ...scoped, '--reason', 'no'];
  const digest = s.json([...discard, '--dry-run']).data.digest;
  s.ok([...discard, '--digest', digest, '--yes']);
  s.ok([...START, '--kyro-scope', 'third']);
  dispose({ ...s, ok: (args) => s.ok(args.map((value) => value === 'export-two' ? 'third' : value)) }, 'cancelled');
  s.ok(['close-sprint', '--kyro-scope', 'third', '--outcome', 'abandoned', '--yes']);
  s.change();
  s.ok(['quick', 'finish', '--yes']);
  assert(completed(s, 'second'), 'the one open change');
  // A completed change is not open: the next one is still the only one.
  s.ok([...START, '--kyro-scope', 'fourth']);
  s.ok(['quick', 'finish', '--yes']);
  assert(completed(s, 'fourth'), 'completed scopes are not counted');
});

await check('a start killed before its write is repaired, not duplicated', () => {
  for (const leftover of [null, 'sprint.json', 'sprint.json.tmp-1-x']) {
    const s = quick();
    mkdirSync(join(s.root, '.agents/kyro/scopes/export-two'), { recursive: true });
    if (leftover) write(s.root, `.agents/kyro/scopes/export-two/${leftover}`, '');
    s.ok(START);
    same(readdirSync(join(s.root, '.agents/kyro/scopes')), ['export-two'], 'one scope');
    s.change();
    s.ok(['quick', 'finish', '--yes']);
    healthy(s);
  }
});

await check('quick start refuses open questions and prints the project rules', () => {
  const s = quick();
  for (const args of [['--objective', '[NEEDS CLARIFICATION: what]', '--criterion', 'a'], ['--objective', 'o', '--criterion', '[NEEDS CLARIFICATION: what]']]) {
    s.fails(['quick', 'start', ...args, '--check', 'unit:1'], 'INVALID_INPUT');
  }
  assert(!existsSync(join(s.root, '.agents/kyro/scopes')), 'nothing written');
  write(s.root, '.agents/kyro/project.json', JSON.stringify({ schemaVersion: 4, artifactRoot: '.agents/kyro/scopes', scopes: [], principles: [{ id: 'P1', rule: 'no new dependencies', severity: 'strong', rationale: 'r' }], conventions: [{ id: 'C1', rule: 'tabs only', tags: [], addedSprint: 1 }] }));
  const out = s.ok(START);
  assert(out.includes('Project rule P1: no new dependencies') && out.includes('Project rule C1: tabs only'), out);
});

await check('quick grow --risk high marks the task and prints what comes next', () => {
  const fresh = quick();
  fresh.ok(START);
  const grown = fresh.ok(['quick', 'grow', ...scoped, '--risk', 'high']);
  same(fresh.sprint().activeSprint.phases[0].tasks[0].risk, 'high', 'risk');
  assert(grown.includes('Next task') && grown.includes('app exports 2'), grown);
  const done = quick();
  done.ok(START);
  done.change();
  done.ok(['verify', 'T1', ...scoped]);
  done.ok(['quick', 'grow', ...scoped]);
  const marked = done.ok(['quick', 'grow', ...scoped, '--risk', 'high']);
  same([done.sprint().handoff.nextAction, marked.includes('kyro review T1 --kyro-scope export-two')], ['review_task', true], marked);
  done.fails(['quick', 'grow', ...scoped, '--risk', 'low'], 'INVALID_INPUT');
});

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
  // Activation interrupted after the sprint write: the same plan finishes it, any other one is refused.
  write(s.root, '.agents/kyro/local.json', JSON.stringify({ schemaVersion: 4, activeScope: null, installedAdapters: [] }));
  same(s.json(['plan', '--from', file]).phase, 'noop', 'repeat');
  same(JSON.parse(readFileSync(join(s.root, '.agents/kyro/local.json'), 'utf8')).activeScope, 'std-work', 'activated');
  const other = s.fails(['plan', '--from', standardPlan(s, 2, { objective: 'Something else' })], 'SPRINT_ALREADY_ACTIVE');
  assert(!other.remedy.includes('close-sprint'), other.remedy);
  s.change();
  s.ok(['verify', 'T1', '--kyro-scope', 'std-work']);
  const started = s.sprint('std-work');
  s.fails(['plan', '--from', standardPlan(s, 2)], 'SPRINT_ALREADY_ACTIVE');
  same(s.sprint('std-work'), started, 'unchanged');
  assert(before.activeSprint, 'planned');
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
  same(after.activeSprint.process, { version: 2, level: 'standard', from: 'quick' }, 'level');
  same([after.activeSprint.phases, after.successCriteria], [before.activeSprint.phases, before.successCriteria], 'task, criteria, evidence');
  same(modes(s, 'export-two'), ['process-2.md'], 'standard routing');
  assert(s.fails(['quick', 'finish', '--kyro-scope', 'export-two', '--yes'], 'INVALID_INPUT').message.includes('not a quick change'), 'grown');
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
  // The close resumes from its frozen proof; the later edit is not rechecked (documented).
  s.change('BROKEN\n');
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
