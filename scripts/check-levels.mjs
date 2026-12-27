#!/usr/bin/env node
// Process by size: `standard` (one-call plan, process 2) and `roadmap` (two-step init + plan).
// `quick` was withdrawn from 8.0 per benchmark rule R1; Forge recommends working without Kyro for small changes.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sandboxes, failures, assert, same, check, write, workspace, def, mapOf, node, dist } from './lib/verify-harness.mjs';
import { repoRoot, runCli, createSandbox } from './lib/sandbox.mjs';

const PASS = node('process.exit(0)');
const UNIT = node("process.exit(require('fs').readFileSync('src/app.js','utf8').includes('BROKEN')?1:0)");
const MAP = mapOf([def('unit', UNIT), def('close', PASS), def('file', node('process.exit(0)'), { acceptsFiles: true })], { close: ['close'] });

/** A workspace with Kyro initialized, no scope, and a trusted map. */
function wsInit({ map = MAP, trust = true, git = true } = {}) {
  const ws = workspace({ map, git });
  write(ws.root, '.agents/kyro/project.json', JSON.stringify({ schemaVersion: 4, artifactRoot: '.agents/kyro/scopes', scopes: [] }));
  write(ws.root, '.agents/kyro/local.json', JSON.stringify({ schemaVersion: 4, activeScope: null, installedAdapters: [] }));
  if (git) { ws.git('add', '-A'); ws.git('commit', '-qm', 'kyro', '--allow-empty'); }
  if (trust) ws.driver({ op: 'digest', approve: true });
  let calls = 0;
  const run = (args, env) => { calls += 1; return ws.run(args, env); };
  const ok = (args, env) => { const out = run(args, env); assert(out.status === 0, `${args.join(' ')}: ${out.stdout}${out.stderr}`); return out.stdout; };
  const json = (args, env) => { const out = run([...args, '--json'], env); try { return { status: out.status, ...JSON.parse(out.stdout) }; } catch { throw new Error(`${args.join(' ')}: ${out.stdout}${out.stderr}`); } };
  const fails = (args, code, env) => { const out = json(args, env); assert(out.status !== 0, `${args.join(' ')} should fail: ${JSON.stringify(out)}`); if (code) same(out.error.code, code, `${args.join(' ')}: ${out.error.message}`); return out.error; };
  const path = (scope, file = 'sprint.json') => join(ws.root, '.agents/kyro/scopes', scope, file);
  const sprint = (scope = 'std-work') => JSON.parse(readFileSync(path(scope), 'utf8'));
  const change = (text = 'module.exports = 2;\n') => write(ws.root, 'src/app.js', text);
  const archive = (scope = 'std-work') => existsSync(path(scope, 'archive')) ? readdirSync(path(scope, 'archive')).sort() : [];
  return { ...ws, run, ok, json, fails, sprint, change, archive, path, calls: () => calls };
}

const output = (out) => `${out.stdout}${out.stderr}`;
const completed = (s, scope = 'std-work') => Boolean(s.sprint(scope).completion);
const modes = (s, scope) => JSON.parse(s.ok(['context-pack', '--kyro-scope', scope, '--json'])).data.routing.modes;
const mode = (name) => readFileSync(join(repoRoot, 'internal/skills/sprint-forge/assets/modes', name), 'utf8');

function healthy(s, scope = 'std-work') {
  const doctor = s.run(['doctor', '--artifacts', '--kyro-scope', scope]);
  assert(doctor.status === 0 && !/\[FAIL\]/.test(doctor.stdout), output(doctor));
  const { inspectSprintCloseCheckpoints } = dist('commands/artifact-doctor.js');
  const previous = process.cwd();
  process.chdir(s.root);
  try { assert(inspectSprintCloseCheckpoints(scope).every((item) => item.status === 'pass'), 'checkpoints pass'); }
  finally { process.chdir(previous); }
}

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

await check('kyro quick is withdrawn and returns UNKNOWN_COMMAND', () => {
  const s = wsInit();
  s.fails(['quick', 'start', '--objective', 'x', '--criterion', 'y'], 'UNKNOWN_COMMAND');
  assert(!existsSync(join(s.root, '.agents/kyro/scopes')), 'nothing written');
});

await check('changed, reordered or removed criteria must restate covers', () => {
  const s = wsInit();
  const file = standardPlan(s, 1);
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  plan.phases[0].tasks[0].acceptance_criteria = ['app exports 2', 'nothing else changes'];
  plan.phases[0].tasks[0].checks = [{ check: 'unit', covers: [1, 2] }];
  write(s.sandbox.root, 'plan.json', JSON.stringify(plan));
  s.ok(['plan', '--from', file]);
  const scoped = ['--kyro-scope', 'std-work'];
  const update = (task) => { write(s.sandbox.root, 'update.json', JSON.stringify({ sprint: { n: 1, slug: 'std-work' }, reason: 'r', tasks: [{ id: 'T1', ...task }] })); return ['plan', '--update-active', '--from', join(s.sandbox.root, 'update.json'), ...scoped]; };
  const before = JSON.stringify(s.sprint());
  for (const acceptance_criteria of [['app exports 2', 'passwords are hashed'], ['nothing else changes', 'app exports 2'], ['app exports 2']]) {
    const error = s.fails([...update({ acceptance_criteria }), '--dry-run'], 'INVALID_INPUT');
    assert(error.message.includes('restated'), error.message);
  }
  same(JSON.stringify(s.sprint()), before, 'unchanged');
  const next = { acceptance_criteria: ['app exports 2', 'passwords are hashed'], checks: [{ check: 'unit', covers: [1] }] };
  const digest = s.json([...update(next), '--dry-run']).data.digest;
  s.ok([...update(next), '--digest', digest, '--yes']);
  same(s.sprint().activeSprint.phases[0].tasks[0].acceptance_criteria, next.acceptance_criteria, 'criteria updated');
});

await check('a clarified criterion loses the covers declared for the unanswered text', () => {
  const s = wsInit();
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

await check('abandoned closes as abandoned, and completing it says so in the output and the record', () => {
  const s = wsInit();
  s.ok(['plan', '--from', standardPlan(s, 1)]);
  const scoped = ['--kyro-scope', 'std-work'];
  s.ok(['record-evidence', 'T1', ...scoped, '--disposition', 'cancelled', '--reason', 'r', '--summary', 's', '--validation', 'v']);
  s.ok(['close-sprint', ...scoped, '--outcome', 'abandoned', '--yes']);
  const preview = output(s.run(['scope', 'complete', ...scoped]));
  const done = s.ok(['scope', 'complete', ...scoped, '--yes']);
  assert(preview.includes('ABANDONED') && done.includes('completed as ABANDONED (work not delivered)'), `${preview}\n${done}`);
  same(s.sprint().completion.closedAs, 'abandoned', 'record');
  assert(s.sprint().handoff.note.includes('ABANDONED'), s.sprint().handoff.note);
  const archive = readFileSync(s.path('std-work', `archive/${s.archive().find((name) => name.endsWith('.md'))}`), 'utf8');
  assert(archive.includes('none recorded') && !/\b(approved|was reviewed|review passed)\b/i.test(archive), archive);
  healthy(s);
});

await check('one plan call creates and starts a standard scope', () => {
  const s = wsInit();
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
  const s = wsInit();
  s.fails(['plan', '--from', standardPlan(s, 2, { spec: { openQuestions: ['which db?'] } })], 'INVALID_INPUT');
  s.fails(['plan', '--from', standardPlan(s, 2, { phases: [] })], 'INVALID_INPUT');
  s.fails(['plan', '--from', standardPlan(s, 2, { definitionOfDone: [] })], 'INVALID_INPUT');
  assert(!existsSync(join(s.root, '.agents/kyro/scopes')), 'nothing written');
  const roadmap = { plannedSprintCount: 2, sprints: [{ n: 1, slug: 'a', title: 'A' }, { n: 2, slug: 'b', title: 'B' }] };
  s.ok(['plan', '--from', standardPlan(s, 2, { successCriteria: ['x'], roadmap })]);
  same([s.sprint('std-work').activeSprint, s.sprint('std-work').handoff.nextAction], [null, 'plan_sprint'], 'init only');
  const marked = wsInit();
  marked.ok(['plan', '--from', standardPlan(marked, 1, { objective: '[NEEDS CLARIFICATION: which]' })]);
  same(marked.sprint('std-work').handoff.nextAction, 'clarify', 'markers still gate execution');
});

await check('a 4-task standard sprint takes 11 kyro calls, scope creation and preflight included', () => {
  const s = wsInit();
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

await check('Forge states a level with one reason, skips Kyro for small changes, and offers standard and roadmap', () => {
  const forge = readFileSync(join(repoRoot, 'commands/forge.md'), 'utf8');
  for (const text of ['State the level and one reason; the user chooses.', 'Kyro is not needed; work without it.', '≤2 files', 'no public contract, permissions, money or migration', 'standard.md', 'roadmap']) {
    assert(forge.includes(text), `forge.md: ${text}`);
  }
  assert(!forge.includes('quick.md') && !forge.includes('`quick`'), 'quick removed from forge.md');
  for (const command of ['capabilities --json', 'plan --from']) {
    assert(mode('standard.md').includes(`{{KYRO_CLI}} ${command}`), `standard.md: ${command}`);
  }
});

await check('the standard prompt path fits under its ceiling', () => {
  const sandbox = createSandbox('levels-tokens-');
  try {
    const out = runCli(['doctor', '--tokens'], { cwd: repoRoot, env: sandbox.env() }).stdout;
    const found = /\[PASS\] token budget: runtime path: kyro-forge:standard: (\d+)\/(\d+)/.exec(out);
    assert(found, `standard: ${out}`);
    assert(!out.includes('kyro-forge:quick'), 'quick path removed from token audit');
    assert(Number(found[1]) <= Number(found[2]), `standard ${found[1]}/${found[2]}`);
  } finally { sandbox.cleanup(); }
});

for (const sandbox of sandboxes) sandbox.cleanup();
if (failures.length > 0) {
  console.error(`check:levels FAILED: ${failures.length} case(s)`);
  process.exit(1);
}
console.log('check:levels OK');
