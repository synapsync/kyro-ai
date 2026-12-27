#!/usr/bin/env node
// kyro verify: trust is the security boundary (a repository can never approve its own commands), the
// receipt says what really ran on which tree, and nothing unproven is ever written as executed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repoRoot } from './lib/sandbox.mjs';
import {
  sandboxes, failures, windows, assert, same, check, write, tryLink, node, def, mapOf, start, appears, workspace, MARK, untrusted, SCOPE, PASSING, counting, lifecycle, addTask, onTerminal, finalMap, closable, validateValidationMap, validateCheckMap, windowsCommandLine, buildKyroProjectGitignore, require,
} from './lib/verify-harness.mjs';

// ---------------------------------------------------------------- T2.1 definitions

await check('v2: every closed-field violation is rejected with the field named', () => {
  const base = () => mapOf([def('unit', ['node', '-v'])]);
  const cases = [
    ['extra', (m) => { m.extra = 1; }],
    ['checks[0].shell', (m) => { m.checks[0].shell = true; }],
    ['task[0].commands', (m) => { m.task = [{ id: 'a', paths: ['src/**'], checks: ['unit'], commands: ['x'] }]; }],
    ['checks[1].id: duplicate', (m) => { m.checks.push(def('unit', ['node'])); }],
    ['checks[0].id', (m) => { m.checks[0].id = '../x'; }],
    ['fallback[0]: unknown check id "nope"', (m) => { m.fallback = ['nope']; }],
    ['close[0]: unknown check id', (m) => { m.close = ['nope']; }],
    ['integration[0]: unknown check id', (m) => { m.integration = ['npm test']; }],
    ['task[0].checks[0]: unknown check id', (m) => { m.task = [{ id: 'a', paths: ['src/**'], checks: ['nope'] }]; }],
    ['checks[0].argv', (m) => { m.checks[0].argv = []; }],
    ['checks[0].argv[0]', (m) => { m.checks[0].argv = [' ']; }],
    ['checks[0].argv', (m) => { m.checks[0].argv = 'node -v'; }],
    ['checks[0].argv', (m) => { m.checks[0].argv = ['node', 'a\u0000b']; }],
    ...[0, -1, 1.5, '5', 86_401, null].map((value) => ['checks[0].timeoutSeconds', (m) => { m.checks[0].timeoutSeconds = value; }]),
    ['checks[0].acceptsFiles', (m) => { delete m.checks[0].acceptsFiles; }],
    ['checks: required', (m) => { delete m.checks; }],
  ];
  for (const [expected, mutate] of cases) {
    const map = base();
    mutate(map);
    const issues = validateValidationMap(map);
    assert(issues.some((issue) => issue.includes(expected)), `${expected} not named in ${JSON.stringify(issues)}`);
  }
  same(validateCheckMap(base()), [], 'valid v2');
  same(validateCheckMap(JSON.parse('{"__proto__": {}, "validationVersion": 2}')).some((issue) => issue.startsWith('__proto__')), true, '__proto__ key');
});

await check('v1 maps load as before and are never executed', () => {
  const repoMap = JSON.parse(readFileSync(resolve(repoRoot, '.agents/kyro/validation.json'), 'utf-8'));
  same(repoMap.validationVersion, 1, 'this repository stays on v1');
  same(validateValidationMap(repoMap), [], 'repository map');
  const map = { validationVersion: 1, task: [{ id: 'a', paths: ['src/**'], commands: ['node -e "require(\'fs\').writeFileSync(\'executed.marker\',\'x\')"'] }], fallback: [], close: [], integration: [], integrationBoundary: null, escalate: [] };
  const ws = workspace({ map });
  const out = ws.driver({ run: ['a'], approve: true });
  same(out.error?.code, 'INVALID_INPUT', 'v1 refused');
  assert(out.error.message.includes('never executes'), out.error.message);
  assert(!ws.exists('executed.marker') && !existsSync(ws.trustFile), 'v1 executed or trusted');
});

// ---------------------------------------------------------------- T2.1 trust

await check('untrusted checks run nothing and list the exact commands and approval step', () => {
  const ws = workspace({ map: mapOf([def('unit', [...MARK]), def('other', ['rm', '-rf', 'a b', 'x\u001b[2Ky\u202e'])]) });
  const error = untrusted(ws, 'fresh clone');
  assert(error.message.includes("require('fs').writeFileSync('executed.marker','x')"), error.message);
  assert(error.message.includes('rm -rf "a b"'), error.message);
  assert(!/[\u001b\u202e]/.test(error.message), 'terminal control characters reach the human');
  assert(error.remedy.includes('kyro verify --trust') && error.remedy.includes('KYRO_TRUST_CHECKS_DIGEST'), error.remedy);
  const { digest } = ws.driver({ op: 'digest' });
  assert(!`${error.message}${error.remedy}`.includes(digest), 'the refusal must not hand out the approval value');
});

await check('a repository that ships its own trust file executes nothing', () => {
  const ws = workspace({ map: mapOf([def('unit', MARK)]) });
  const { digest } = ws.driver({ op: 'digest' });
  const store = JSON.stringify({ schemaVersion: 1, workspaces: { [require('node:fs').realpathSync(ws.root)]: { digest, approvedAt: new Date().toISOString() } } });
  for (const path of ['.agents/kyro/trust.json', '.agents/trust.json', 'trust.json', '.home/.agents/kyro/trust.json']) write(ws.root, path, store);
  write(ws.root, '.env', `KYRO_TRUST_CHECKS_DIGEST=${digest}\n`);
  write(ws.root, '.agents/kyro/project.json', JSON.stringify({ trustedChecksDigest: digest }));
  untrusted(ws, 'files in the clone');
  // HOME inside the checkout, a relative HOME, and ~/.agents linked into the clone.
  untrusted(ws, 'HOME is the checkout', { HOME: ws.root, USERPROFILE: ws.root });
  untrusted(ws, 'HOME inside the checkout', { HOME: join(ws.root, '.home'), USERPROFILE: join(ws.root, '.home') });
  untrusted(ws, 'relative HOME', { HOME: '.home', USERPROFILE: '.home' });
  if (tryLink(join(ws.root, '.home/.agents'), join(ws.sandbox.home, '.agents'), 'junction')) untrusted(ws, '~/.agents linked into the clone');
});

await check('approval is bound to the workspace and to the definitions; only then they run', () => {
  const ws = workspace({ map: mapOf([def('unit', MARK)]) });
  const approved = ws.driver({ run: ['unit'], approve: true });
  same(approved.results?.[0].outcome, 'passed', JSON.stringify(approved));
  assert(ws.exists('executed.marker'), 'trusted check did not run');
  rmSync(join(ws.root, 'executed.marker'));
  rmSync(join(ws.root, '.agents/kyro/runs'), { recursive: true });
  for (const [label, change] of [
    ['argv', (m) => m.checks[0].argv.push('--x')],
    ['timeout', (m) => { m.checks[0].timeoutSeconds = 61; }],
    ['acceptsFiles', (m) => { m.checks[0].acceptsFiles = true; }],
    ['added check', (m) => m.checks.push(def('more', ['node', '-v']))],
    ['tiers', (m) => { m.close = ['unit']; }],
  ]) {
    const map = mapOf([def('unit', [...MARK])]);
    change(map);
    ws.setMap(map);
    untrusted(ws, `changed ${label}`);
  }
  ws.setMap(mapOf([def('unit', MARK)]));
  same(ws.driver({ op: 'digest' }).trusted, true, 'restored definitions are trusted again');
  // The same definitions elsewhere (another clone) are not approved.
  const other = workspace({ map: mapOf([def('unit', MARK)]) });
  write(other.sandbox.home, '.agents/kyro/trust.json', readFileSync(ws.trustFile, 'utf-8'));
  untrusted(other, 'other workspace');
});

await check('KYRO_TRUST_CHECKS_DIGEST approves exactly the expected digest', () => {
  const ws = workspace({ map: mapOf([def('unit', node("process.stdout.write(String(process.env.KYRO_TRUST_CHECKS_DIGEST))"))]) });
  const { digest } = ws.driver({ op: 'digest' });
  const out = ws.driver({ run: ['unit'] }, { KYRO_TRUST_CHECKS_DIGEST: digest });
  same(out.results?.[0].outcome, 'passed', JSON.stringify(out));
  same(out.results[0].tail, 'undefined', 'the approval value is not passed to checks');
  const wrong = ws.driver({ run: ['unit'] }, { KYRO_TRUST_CHECKS_DIGEST: '0'.repeat(64) });
  same(wrong.error.code, 'CHECKS_NOT_TRUSTED', 'wrong digest');
});

// ---------------------------------------------------------------- T2.1 runner

await check('no shell: metacharacters arrive as literal arguments', () => {
  const hostile = 'a; touch pwned && echo $(touch pwned) `touch pwned` | cat > pwned';
  const ws = workspace({ map: mapOf([def('unit', node('process.stdout.write(process.argv[1])', hostile))]) });
  const out = ws.driver({ run: ['unit'], approve: true });
  same(out.results[0].tail, hostile, 'argument');
  assert(!ws.exists('pwned'), 'a shell interpreted the argument');
});

await check('file arguments outside the workspace are refused, symlinks included', () => {
  const ws = workspace({ map: mapOf([def('unit', MARK, { acceptsFiles: true }), def('closed', MARK)]) });
  write(ws.sandbox.root, 'outside.js', '');
  write(ws.sandbox.root, 'outdir/inner.js', '');
  write(ws.root, '-flag.js', '');
  const linked = tryLink(join(ws.sandbox.root, 'outside.js'), join(ws.root, 'link.js'), 'file');
  const linkedDir = tryLink(join(ws.sandbox.root, 'outdir'), join(ws.root, 'linkdir'), 'junction');
  ws.driver({ op: 'digest', approve: true });
  const refused = ['../outside.js', 'src/../../outside.js', join(ws.sandbox.root, 'outside.js'), '-flag.js', '--require=x', 'missing.js', 'src', '', ...(linked ? ['link.js'] : []), ...(linkedDir ? ['linkdir/inner.js'] : [])];
  for (const file of refused) {
    const out = ws.driver({ run: ['unit'], files: [file] });
    same(out.error?.code, 'INVALID_INPUT', `${JSON.stringify(file)}: ${JSON.stringify(out)}`);
  }
  same(ws.driver({ run: ['closed'], files: ['src/app.js'] }).error?.code, 'INVALID_INPUT', 'acceptsFiles false');
  assert(!ws.exists('executed.marker'), 'a refused file still ran');
  const ok = ws.driver({ run: ['unit'], files: ['src/app.js'] });
  same(ok.results[0].run.argv.at(-1), 'src/app.js', 'file appended');
});

await check('pass, fail, timeout and signal give distinct receipts with exit, duration, trees and output hash', () => {
  const output = 'out\n';
  const ws = workspace({ map: mapOf([
    def('pass', node("process.stdout.write('out\\n')")),
    def('fail', node("process.stderr.write('boom\\n'); process.exit(3)")),
    def('slow', node("setTimeout(()=>{}, 60000)"), { timeoutSeconds: 1 }),
    def('signal', node("process.kill(process.pid,'SIGTERM'); setTimeout(()=>{},5000)")),
  ]) });
  const out = ws.driver({ run: ['pass', 'fail', 'slow', ...(windows ? [] : ['signal'])], approve: true });
  const [pass, fail, slow, signal] = out.results;
  same([pass.outcome, pass.run.exitCode, pass.run.signal, pass.run.timedOut], ['passed', 0, null, false], 'pass');
  same([fail.outcome, fail.run.exitCode, fail.run.timedOut], ['failed', 3, false], 'fail');
  same([slow.outcome, slow.run.timedOut], ['timed_out', true], 'timeout');
  if (!windows) {
    same([signal.outcome, signal.run.signal, signal.run.exitCode], ['signaled', 'SIGTERM', null], 'signal');
  }
  ws.setMap(mapOf([def('absent', ['kyro-definitely-not-a-program'])]));
  same(ws.driver({ run: ['absent'], approve: true }).error?.code, 'CHECK_FAILED', 'a missing program is refused before anything runs');
  same(pass.run.outputSha256, createHash('sha256').update(output).digest('hex'), 'output hash');
  assert(/^[a-f0-9]{64}$/.test(pass.run.treeBefore) && pass.run.treeBefore === pass.run.treeAfter && !('treeChanged' in pass.run), 'tree digests');
  assert(Number.isInteger(pass.run.durationMs) && !Number.isNaN(Date.parse(pass.run.startedAt)) && pass.run.schemaVersion === 1 && pass.run.checkId === 'pass', 'receipt fields');
  for (const [result, status] of [[slow, 'status=timed_out'], ...(windows ? [] : [[signal, 'status=signaled']])]) assert(ws.readRun(result.logPath).includes(status), `log ${status}`);
});

await check('a timeout stops descendants, and a finished check leaves nothing running', async () => {
  const child = "setTimeout(()=>require('fs').writeFileSync(process.argv[1],'x'), 2500)";
  const spawner = (marker, wait) => node(`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child)},'${marker}'],{stdio:'inherit'}).unref(); ${wait}`);
  const ws = workspace({ map: mapOf([
    def('slow', spawner('late-timeout.marker', 'setTimeout(()=>{},60000)'), { timeoutSeconds: 1 }),
    def('quick', spawner('late-exit.marker', '')),
  ]) });
  const out = ws.driver({ run: ['slow', ...(windows ? [] : ['quick'])], approve: true });
  same(out.results[0].outcome, 'timed_out', 'timeout');
  assert(out.results[0].run.durationMs < 15_000, 'the timeout waited for descendants');
  await new Promise((done) => setTimeout(done, 3_500));
  assert(!ws.exists('late-timeout.marker'), 'a descendant survived the timeout');
  if (!windows) assert(!ws.exists('late-exit.marker'), 'a background process outlived its check');
});

await check('output stays in the gitignored runs directory and is bounded', () => {
  const ws = workspace({ map: mapOf([
    def('secret', node("console.log('SECRET-' + 'TOKEN-123')")),
    def('huge', node("const b=Buffer.alloc(1<<20,'a'); for(let i=0;i<12;i++) process.stdout.write(b); process.stdout.write('\\nTHE-END\\n')")),
  ]) });
  const before = ws.git('status', '--porcelain', '--untracked-files=all');
  const out = ws.driver({ run: ['secret', 'huge'], approve: true });
  const [secret, huge] = out.results;
  assert(secret.logPath.startsWith('.agents/kyro/runs/') && ws.readRun(secret.logPath).includes('SECRET-TOKEN-123'), 'log content');
  assert(!JSON.stringify(secret.run).includes('SECRET-TOKEN-123'), 'raw output in the receipt');
  same(ws.git('status', '--porcelain', '--untracked-files=all'), before, 'git sees run logs');
  assert(statSync(join(ws.root, huge.logPath)).size < 6 * 1024 * 1024, 'stored output unbounded');
  assert(ws.readRun(huge.logPath).includes('output truncated') && ws.readRun(huge.logPath).includes('THE-END'), 'truncation keeps the end');
  assert(huge.tail.length <= 4_000 && huge.tail.endsWith('THE-END'), 'terminal tail');
  // Without the project .gitignore (no sync yet) the directory still ignores itself.
  rmSync(join(ws.root, '.agents/kyro/.gitignore'));
  assert(!ws.git('status', '--porcelain', '--untracked-files=all').includes('runs/'), 'runs visible without sync');
  assert(buildKyroProjectGitignore('local.json\n').split('\n').includes('/runs/'), 'sync adds the entry');
});

await check('a symlinked runs directory is refused before anything runs', () => {
  const ws = workspace({ map: mapOf([def('unit', MARK)]) });
  const elsewhere = join(ws.sandbox.root, 'elsewhere');
  mkdirSync(elsewhere);
  if (!tryLink(elsewhere, join(ws.root, '.agents/kyro/runs'), 'junction')) return;
  const out = ws.driver({ run: ['unit'], approve: true });
  same(out.error?.code, 'INVALID_INPUT', JSON.stringify(out));
  assert(!ws.exists('executed.marker') && readdirSync(elsewhere).length === 0, 'ran or wrote through the link');
});

await check('Windows .cmd command lines refuse what cannot be quoted', () => {
  same(windowsCommandLine('C:\\Program Files\\npm.cmd', ['test', 'a b', 'x&y', '']), '""C:\\Program Files\\npm.cmd" "test" "a b" "x&y" """', 'quoting');
  for (const bad of ['a"b', '%PATH%', 'x!y', 'a\nb', 'dir\\']) {
    let code = null;
    try { windowsCommandLine('npm.cmd', [bad]); } catch (error) { code = error.code; }
    same(code, 'INVALID_INPUT', JSON.stringify(bad));
  }
  if (!windows) return;
  const ws = workspace({ map: mapOf([def('shim', ['.\\shim.cmd', 'a b', 'x&y'])]) });
  write(ws.root, 'shim.cmd', '@echo off\r\necho %1 %2\r\n');
  const out = ws.driver({ run: ['shim'], approve: true });
  same(out.results[0].tail, '"a b" "x&y"', JSON.stringify(out));
});

// ---------------------------------------------------------------- T2.2 kyro verify <task>




await check('one verify call stores receipts, marks the task done and prints the next task', () => {
  const ws = lifecycle();
  addTask(ws, 'T-next');
  const result = ws.verify('--file', 'src/app.js');
  same(result.status, 0, `${result.stdout}${result.stderr}`);
  const task = ws.task(ws.taskId);
  same(task.status, 'done', 'status');
  same(task.verdict, null, '7.x review rules still apply');
  same(task.evidence.runs.map((run) => [run.checkId, run.exitCode, run.timedOut]), [['unit', 0, false]], 'receipts');
  same(task.evidence.files_changed, ['src/app.js'], 'files');
  assert(result.stdout.includes('Next task (T-next'), result.stdout);
  ws.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('a failed, timed-out or signaled check exits non-zero, shows the tail and leaves sprint.json byte-identical', () => {
  const cases = [
    ['CHECK_FAILED', node("console.log('BROKEN-' + 'HERE'); process.exit(1)"), 60],
    ['CHECK_TIMEOUT', node("console.log('BROKEN-' + 'HERE'); setTimeout(()=>{},60000)"), 2],
    ...(windows ? [] : [['CHECK_FAILED', node("console.log('BROKEN-' + 'HERE'); setTimeout(()=>process.kill(process.pid,'SIGKILL'),100)"), 60]]),
  ];
  for (const [code, argv, timeoutSeconds] of cases) {
    // A passing check before the failing one must not be recorded either.
    const ws = lifecycle({ map: mapOf([def('first', PASSING), def('unit', argv, { timeoutSeconds })], { fallback: ['first', 'unit'] }) });
    const before = ws.bytes();
    const result = ws.verify();
    assert(result.status !== 0 && result.stderr.includes(code) && result.stderr.includes('BROKEN-HERE'), `${code}: ${result.status} ${result.stdout}${result.stderr}`);
    same(ws.bytes(), before, `${code}: sprint.json`);
    const envelope = ws.json(['verify', ws.taskId, ...SCOPE]);
    same([envelope.status !== 0, envelope.error.code, envelope.error.message.includes('BROKEN-HERE')], [true, code, true], 'JSON');
    same(ws.bytes(), before, `${code}: sprint.json after JSON`);
  }
});

await check('a passing receipt is reused for the same check, arguments and tree, and never after a change', () => {
  const ws = lifecycle({ map: mapOf([def('unit', counting('unit'), { acceptsFiles: true })]) });
  addTask(ws, 'T-same');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 1, 'first run');
  const recorded = ws.bytes();
  const again = ws.verify();
  same([again.status, ws.count(), ws.bytes() === recorded], [0, 1, true], `repeat: ${again.stdout}`);
  ws.ok(['verify', 'T-same', ...SCOPE]);
  same(ws.count(), 1, 'same tree, other task');
  same(ws.task('T-same').evidence.runs, ws.task(ws.taskId).evidence.runs, 'same receipt');
  ws.commitAll('commit only');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 1, 'a commit does not change the tree');
  // Different arguments run again.
  addTask(ws, 'T-files', { checks: [{ check: 'unit', files: ['src/app.js'] }] });
  ws.ok(['verify', 'T-files', ...SCOPE]);
  same(ws.count(), 2, 'other arguments');
  write(ws.root, 'src/app.js', 'module.exports = 2;\n');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 3, 'source change');
  write(ws.root, 'src/untracked.js', '1\n');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 4, 'untracked file');
  // A changed definition (re-approved) runs again on the same tree.
  ws.setMap(mapOf([def('unit', counting('unit'), { acceptsFiles: true, timeoutSeconds: 61 })]));
  ws.commitAll('map');
  ws.driver({ op: 'digest', approve: true });
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 5, 'changed definition');
});

await check('a file argument the tree does not cover is never reused', () => {
  const ws = lifecycle({ map: mapOf([def('unit', counting('unit'), { acceptsFiles: true })]) });
  write(ws.root, 'ignored/case.js', '1\n');
  ws.edit((sprint) => { sprint.activeSprint.phases[0].tasks[0].checks = [{ check: 'unit', files: ['ignored/case.js'] }]; });
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 2, 'gitignored file argument');
});

await check('a check that edits the tree is marked treeChanged and never reused', () => {
  const ws = lifecycle({ map: mapOf([def('unit', node("require('fs').appendFileSync('src/app.js','// x\\n')"))]) });
  const first = ws.verify();
  same(first.status, 0, first.stderr);
  assert(first.stdout.includes('treeChanged'), first.stdout);
  const [run] = ws.task(ws.taskId).evidence.runs;
  assert(run.treeChanged === true && run.treeBefore !== run.treeAfter, JSON.stringify(run));
  assert(ws.ok(['status', ...SCOPE]).includes(`${ws.taskId} executed (treeChanged)`), 'status');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(readFileSync(join(ws.root, 'src/app.js'), 'utf-8').split('// x').length - 1, 2, 'ran again');
});

await check('without git the tree is unverifiable, shown as such and never reused', () => {
  const ws = lifecycle({ git: false });
  const first = ws.verify();
  same(first.status, 0, `${first.stdout}${first.stderr}`);
  assert(first.stdout.includes('unverifiable'), first.stdout);
  same([ws.task(ws.taskId).evidence.runs[0].treeBefore, ws.task(ws.taskId).evidence.runs[0].treeAfter], [null, null], 'trees');
  assert(ws.ok(['status', ...SCOPE]).includes(`${ws.taskId} executed (tree unverifiable)`), 'status');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 2, 'reuse without a tree');
});

await check('untrusted checks and v1 maps leave the scope untouched', () => {
  const ws = lifecycle({ trust: false });
  const before = ws.bytes();
  const refused = ws.verify();
  assert(refused.status !== 0 && refused.stderr.includes('CHECKS_NOT_TRUSTED'), refused.stderr);
  same([ws.count(), ws.bytes() === before], [0, true], 'untrusted');
  same(ws.run(['verify', ws.taskId, ...SCOPE, '--yes']).status !== 0, true, 'no flag approves');
  same(ws.run(['verify', ws.taskId, ...SCOPE], {}, { input: 'yes\ny\n' }).status !== 0, true, 'no piped approval');
  same([ws.count(), ws.bytes() === before], [0, true], 'still untouched');
});

await check('status, context-pack and JSON label evidence executed or reported', () => {
  const ws = lifecycle();
  ws.ok(['record-evidence', ws.taskId, ...SCOPE, '--summary', 's', '--validation', 'npm test']);
  assert(ws.ok(['status', ...SCOPE]).includes(`Evidence: ${ws.taskId} reported`), 'status text');
  same(ws.json(['status', ...SCOPE]).data.evidence, [{ taskId: ws.taskId, proof: 'reported' }], 'status json');
  same(ws.json(['context-pack', ...SCOPE, '--task', ws.taskId]).data.evidence, [{ taskId: ws.taskId, proof: 'reported' }], 'pack json');
  assert(ws.ok(['context-pack', ...SCOPE]).includes(`Evidence: ${ws.taskId} reported`), 'pack text');
  const envelope = ws.json(['verify', ws.taskId, ...SCOPE]);
  same([envelope.ok, envelope.data.proof, envelope.data.tree], [true, 'executed', 'recorded'], JSON.stringify(envelope));
  same(ws.json(['status', ...SCOPE]).data.evidence, [{ taskId: ws.taskId, proof: 'executed', tree: 'recorded' }], 'executed');
  same(ws.json(['record-evidence', ws.taskId, ...SCOPE, '--summary', 's', '--validation', 'v']).data.proof, 'reported', 'record-evidence replaces receipts');
  same(ws.task(ws.taskId).evidence.runs, undefined, 'receipts gone');
  // Hand-written look-alikes are never executed proof.
  ws.edit((sprint) => { sprint.activeSprint.phases[0].tasks[0].evidence.runs = 'all passed'; });
  same(ws.json(['status', ...SCOPE]).data.evidence[0].proof, 'reported', 'text runs');
  ws.edit((sprint) => { sprint.activeSprint.phases[0].tasks[0].evidence.runs = [{ checkId: 'unit', exitCode: 0 }]; });
  same(ws.json(['status', ...SCOPE]).data.evidence[0].proof, 'reported', 'partial receipt');
  const reviewed = ws.run(['review', ws.taskId, ...SCOPE, '--verdict', 'pass', '--yes']);
  assert(reviewed.status !== 0 && `${reviewed.stdout}${reviewed.stderr}`.includes('evidence.runs[0]'), `the checker names a partial receipt: ${reviewed.stdout}${reviewed.stderr}`);
});

await check('task.checks selects, plan writes it and rejects malformed entries', () => {
  const ws = lifecycle({ map: mapOf([def('unit', counting('unit')), def('other', counting('other'))]) });
  ws.edit((sprint) => { sprint.activeSprint.phases[0].tasks[0].checks = [{ check: 'other', covers: [1] }]; });
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same([ws.count('unit'), ws.count('other')], [0, 1], 'selection');
  for (const checks of [[{ check: 'nope' }], [{ check: 'unit', covers: [99] }], [{ check: 'unit', cmd: 'x' }], []]) {
    ws.edit((sprint) => { sprint.activeSprint.phases[0].tasks[0].checks = checks; });
    const before = ws.bytes();
    const result = ws.verify();
    assert(result.status !== 0, `${JSON.stringify(checks)} accepted`);
    same([ws.bytes() === before, ws.count('unit')], [true, 0], JSON.stringify(checks));
  }
  const planned = workspace({ fixture: 'route-plan-sprint' });
  const file = join(planned.sandbox.root, 'plan.json');
  const current = JSON.parse(readFileSync(join(planned.root, '.agents/kyro/scopes/demo/sprint.json'), 'utf-8'));
  const next = current.roadmap.sprints.find((sprint) => sprint.state !== 'closed');
  const plan = (checks) => writeFileSync(file, JSON.stringify({ sprint: { n: next.n, slug: next.slug, title: 't', objective: 'o' }, definitionOfDone: ['d'], phases: [{ id: 'P1', title: 't', objective: 'o', tasks: [{ id: 'T9.1', title: 't', description: 'd', context: 'c', acceptance_criteria: ['a'], checks }] }] }));
  plan([{ check: 'unit', covers: [2] }]);
  same(planned.run(['plan', '--from', file, ...SCOPE]).status !== 0, true, 'covers out of range');
  plan([{ check: 'unit', covers: [1] }]);
  const result = planned.run(['plan', '--from', file, ...SCOPE]);
  same(result.status, 0, result.stderr);
  const stored = JSON.parse(readFileSync(join(planned.root, '.agents/kyro/scopes/demo/sprint.json'), 'utf-8'));
  same(stored.activeSprint.phases[0].tasks[0].checks, [{ check: 'unit', covers: [1] }], 'stored');
});

await check('a task or definition changed during the run is refused', async () => {
  for (const [what, mutate] of [
    ['task', (ws) => ws.edit((sprint) => { sprint.activeSprint.phases[0].tasks[0].title = 'changed'; })],
    ['definitions', (ws) => ws.setMap(mapOf([def('unit', PASSING)]))],
  ]) {
    const ws = lifecycle({ map: mapOf([def('unit', node("const fs=require('fs'),p=require('path').join(require('os').homedir(),'go'); fs.writeFileSync(p+'.started',''); const t=setInterval(()=>{ if(fs.existsSync(p)) clearInterval(t) },20)"))]) });
    const running = start(ws, ['verify', ws.taskId, ...SCOPE]);
    await appears(join(ws.sandbox.home, 'go.started'));
    mutate(ws);
    const after = ws.bytes();
    writeFileSync(join(ws.sandbox.home, 'go'), '');
    const result = await running;
    assert(result.status !== 0 && result.stderr.includes('STATE_DIVERGED'), `${what}: ${result.stdout}${result.stderr}`);
    same(ws.bytes(), after, `${what}: sprint.json`);
  }
});

await check('two concurrent writers never lose or mix a result', async () => {
  // Each check waits until both are running, so both reads happen before either write.
  const rendezvous = (name, other) => node(`const fs=require('fs'),d=require('os').homedir(),j=require('path').join; fs.writeFileSync(j(d,'${name}'),''); console.log('${name}'); const t=setInterval(()=>{ if(fs.existsSync(j(d,'${other}'))) clearInterval(t) },20)`);
  const ws = lifecycle({ map: mapOf([def('a', rendezvous('a', 'b')), def('b', rendezvous('b', 'a'))]) });
  ws.edit((sprint) => { sprint.activeSprint.phases[0].tasks[0].checks = [{ check: 'a' }]; });
  addTask(ws, 'T-b', { checks: [{ check: 'b' }] });
  const results = await Promise.all([start(ws, ['verify', ws.taskId, ...SCOPE]), start(ws, ['verify', 'T-b', ...SCOPE])]);
  for (const result of results) same(result.status, 0, result.stderr);
  same([ws.task(ws.taskId).evidence.runs.map((run) => run.checkId), ws.task('T-b').evidence.runs.map((run) => run.checkId)], [['a'], ['b']], 'both kept');
  // Same task twice: one wins, the other is refused; the stored receipt is one of them.
  rmSync(join(ws.sandbox.home, 'a'));
  rmSync(join(ws.sandbox.home, 'b'));
  write(ws.root, 'src/app.js', 'module.exports = 3;\n');
  addTask(ws, 'T-race', { checks: [{ check: 'a' }] });
  addTask(ws, 'T-pair', { checks: [{ check: 'b' }] });
  const both = await Promise.all([start(ws, ['verify', 'T-race', ...SCOPE]), start(ws, ['record-evidence', 'T-race', ...SCOPE, '--summary', 'manual', '--validation', 'v']), start(ws, ['verify', 'T-pair', ...SCOPE])]);
  same([both[1].status, both[2].status], [0, 0], both[1].stderr + both[2].stderr);
  const evidence = ws.task('T-race').evidence;
  if (both[0].status === 0) assert(evidence.runs?.length === 1 || evidence.summary === 'manual', 'mixed result');
  else assert(both[0].stderr.includes('STATE_DIVERGED') && evidence.summary === 'manual' && evidence.runs === undefined, both[0].stderr);
});

// ---------------------------------------------------------------- T2.3 --init, --trust, --final

await check('--init proposes checks from project files, runs nothing and never overwrites', () => {
  const ws = workspace();
  write(ws.root, 'package.json', JSON.stringify({ scripts: { test: 'node --test', typecheck: 'tsc --noEmit', check: 'node -e 1', build: 'tsc', start: 'node .' } }));
  write(ws.root, 'Cargo.toml', '');
  const result = ws.run(['verify', '--init']);
  same(result.status, 0, result.stderr);
  const map = JSON.parse(readFileSync(join(ws.root, '.agents/kyro/validation.json'), 'utf-8'));
  same(validateCheckMap(map), [], 'proposal is valid');
  same(map.checks.map((item) => item.id), ['typecheck', 'test', 'build', 'check', 'test-files', 'cargo-test'], 'checks');
  same([map.fallback, map.close, map.integration], [['typecheck', 'test', 'cargo-test'], ['typecheck', 'build'], ['check']], 'tiers');
  assert(!existsSync(ws.trustFile) && ws.runs().length === 0, 'init approved or ran something');
  for (const existing of ['{"validationVersion":1}', 'not json']) {
    write(ws.root, '.agents/kyro/validation.json', existing);
    const again = ws.run(['verify', '--init']);
    assert(again.status !== 0 && again.stderr.includes('never overwrites'), again.stderr);
    same(readFileSync(join(ws.root, '.agents/kyro/validation.json'), 'utf-8'), existing, 'untouched');
  }
  const linked = workspace();
  write(linked.root, 'go.mod', 'module x\n');
  if (tryLink(join(linked.sandbox.root, 'target.json'), join(linked.root, '.agents/kyro/validation.json'), 'file')) {
    assert(linked.run(['verify', '--init']).status !== 0 && !existsSync(join(linked.sandbox.root, 'target.json')), 'wrote through a link');
  }
  const empty = workspace();
  assert(empty.run(['verify', '--init']).status !== 0 && !empty.exists('.agents/kyro/validation.json'), 'an empty map was written');
});


await check('--trust refuses without a terminal: pipes, --json and the test override approve nothing', () => {
  const ws = workspace({ map: mapOf([def('unit', MARK)]) });
  const { digest } = ws.driver({ op: 'digest' });
  for (const [args, env] of [[['verify', '--trust'], {}], [['verify', '--trust'], { KYRO_TEST_ASSUME_TTY: '1' }], [['verify', '--trust', '--json'], { KYRO_TEST_ASSUME_TTY: '1' }]]) {
    const result = ws.run(args, env, { input: 'yes\n' });
    const output = `${result.stdout}${result.stderr}`;
    assert(result.status !== 0 && output.includes('CHECKS_NOT_TRUSTED') && output.includes('KYRO_TRUST_CHECKS_DIGEST'), output);
    assert(!output.includes(digest), 'the digest is shown only on a terminal');
    assert(!existsSync(ws.trustFile), `${args.join(' ')}: approved`);
  }
  for (const args of [['--trust', '--yes'], ['--trust', '--confirm'], ['--trust', '-y'], ['--trust', 'T1'], ['--trust', '--final']]) {
    assert(ws.run(['verify', ...args]).status !== 0 && !existsSync(ws.trustFile), args.join(' '));
  }
});

if (process.platform === 'linux' && spawnSync('script', ['-qec', 'true', '/dev/null']).status === 0) {
  await check('--trust on a terminal shows the exact commands and records only a typed yes', async () => {
    const ws = workspace({ map: mapOf([def('unit', ['node', '-e', '1'])]) });
    for (const answer of ['n\n', '\n', 'y\n', '\u0004']) {
      const refused = await onTerminal(ws, ['verify', '--trust'], answer);
      assert(refused.status !== 0 && !existsSync(ws.trustFile), `${JSON.stringify(answer)}: ${refused.output}`);
    }
    const approved = await onTerminal(ws, ['verify', '--trust'], 'yes\n');
    same(approved.status, 0, approved.output);
    assert(approved.output.includes('unit: node -e 1') && approved.output.includes(ws.driver({ op: 'digest' }).digest), approved.output);
    same(ws.driver({ run: ['unit'] }).results[0].outcome, 'passed', 'approved checks run');
  });
} else console.log('SKIP --trust on a terminal (needs util-linux script on Linux)');



await check('--final runs the close and integration tiers and stamps its own results', () => {
  const ws = closable();
  const result = ws.run(['verify', '--final', ...SCOPE]);
  same(result.status, 0, `${result.stdout}${result.stderr}`);
  same(ws.stamp().runs.map((run) => [run.checkId, run.exitCode]), [['close', 0], ['all', 0]], 'runs');
  same(ws.stamp().integrationStatus, 'ran', 'integration');
  same([ws.status().status, ws.status().proof], ['valid', 'executed'], 'view');
  assert(ws.ok(['context-pack', ...SCOPE]).includes('[executed]'), 'pack label');
  ws.ok(['close-validation', ...SCOPE, '--record', '--command', 'claimed']);
  same(ws.status().proof, 'reported', 'a recorded stamp is only reported');
});

await check('--final writes no stamp on failure or when a check edits the tree', () => {
  for (const [label, argv] of [['failure', node('process.exit(1)')], ['edit', node("require('fs').appendFileSync('src/app.js','//x\\n')")]]) {
    const ws = closable({ map: finalMap(PASSING, argv) });
    const before = ws.bytes();
    const result = ws.run(['verify', '--final', ...SCOPE]);
    assert(result.status !== 0 && result.stderr.includes('CHECK_FAILED'), `${label}: ${result.stdout}${result.stderr}`);
    assert(!existsSync(ws.stampPath), `${label}: stamp written`);
    same(ws.bytes(), before, `${label}: sprint.json`);
  }
  // A valid stamp does not survive a failed final run on the same tree; a stale one keeps blocking.
  const ws = closable();
  ws.ok(['close-validation', ...SCOPE, '--record', '--command', 'earlier']);
  ws.setMap(finalMap(node('process.exit(1)')));
  ws.driver({ op: 'digest', approve: true });
  assert(ws.run(['verify', '--final', ...SCOPE]).status !== 0, 'final failed');
  same(ws.status().status, 'missing', 'valid stamp withdrawn');
  ws.ok(['close-validation', ...SCOPE, '--record', '--command', 'earlier']);
  write(ws.root, 'src/app.js', 'changed\n');
  assert(ws.run(['verify', '--final', ...SCOPE]).status !== 0, 'final failed again');
  same(ws.status().status, 'stale', 'stale stamp kept');
  same(ws.close().error.code, 'STALE_CLOSE_VALIDATION', 'still blocks close');
});

await check('after --final a source change stales the close and a commit alone does not', () => {
  const ws = closable();
  write(ws.root, 'src/feature.js', 'uncommitted and verified\n');
  ws.ok(['verify', '--final', ...SCOPE]);
  ws.commitAll('commit the verified work');
  same(ws.status().status, 'valid', 'commit only');
  write(ws.root, 'src/feature.js', 'edited\n');
  same(ws.status().status, 'stale', 'edit');
  const refused = ws.close();
  same(refused.error.code, 'STALE_CLOSE_VALIDATION', JSON.stringify(refused));
  assert(refused.error.remedy.includes('kyro verify --final'), refused.error.remedy);
  ws.commitAll('commit the edit');
  same(ws.status().status, 'stale', 'committed edit');
  ws.ok(['verify', '--final', ...SCOPE]);
  const closed = ws.close();
  same(closed.status, 0, JSON.stringify(closed));
  const archive = join(ws.root, '.agents/kyro/scopes/demo/archive');
  const checkpoint = JSON.parse(readFileSync(join(archive, readdirSync(archive).find((name) => name.endsWith('.checkpoint.json') || name.includes('checkpoint'))), 'utf-8'));
  same(checkpoint.close.verification.runs.map((run) => run.checkId), ['close', 'all'], 'frozen receipts');
  ws.ok(['doctor', '--artifacts', ...SCOPE]);
});

await check('--final refuses without checks, approval or a verifiable tree', () => {
  const none = lifecycle({ map: mapOf([def('unit', PASSING)]) });
  assert(none.run(['verify', '--final', ...SCOPE]).status !== 0, 'empty tiers');
  const untrustedWs = lifecycle({ map: finalMap(), trust: false });
  assert(untrustedWs.run(['verify', '--final', ...SCOPE]).stderr.includes('CHECKS_NOT_TRUSTED'), 'trust');
  const bare = lifecycle({ map: finalMap(), git: false });
  const result = bare.run(['verify', '--final', ...SCOPE]);
  assert(result.status !== 0 && result.stderr.includes('GIT_UNAVAILABLE') && result.stdout.includes('passed'), `${result.stdout}${result.stderr}`);
  assert(!bare.exists('.agents/kyro/scopes/demo/close-validation.json'), 'stamp without a tree');
});

// Hostile cases: forged records, hostile text on screen, lookup and lifecycle edges.
await import('./lib/verify-hardening.mjs');

for (const sandbox of sandboxes) sandbox.cleanup();
if (failures.length > 0) {
  console.error(`check:verify — ${failures.length} failure(s): ${failures.join('; ')}`);
  process.exit(1);
}
console.log('check:verify OK');
