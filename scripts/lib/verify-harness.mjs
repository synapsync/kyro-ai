// Shared workspaces and helpers for check:verify.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createSandbox, repoRoot, runCli } from './sandbox.mjs';

const require = createRequire(import.meta.url);
const dist = (path) => require(resolve(repoRoot, 'dist/cli', path));
const { validateValidationMap } = dist('core/validation.js');
const { validateCheckMap } = dist('core/validation-checks.js');
const { windowsCommandLine } = dist('core/check-runner.js');
const { buildKyroProjectGitignore } = dist('install-plan.js');

const sandboxes = [];
const failures = [];
const windows = process.platform === 'win32';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function same(actual, expected, label) {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}: ${error instanceof Error ? error.stack : String(error)}`);
  }
}

function write(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Creating symlinks needs privileges on some Windows hosts; those cases are skipped there. */
function tryLink(target, path, type) {
  try { symlinkSync(target, path, type); return true; }
  catch (error) { if (windows) return false; throw error; }
}

const node = (script, ...rest) => ['node', '-e', script, ...rest];
const def = (id, argv, extra = {}) => ({ id, argv, timeoutSeconds: 60, acceptsFiles: false, ...extra });
const mapOf = (checks, extra = {}) => ({ validationVersion: 2, checks, task: [], fallback: checks.length ? [checks[0].id] : [], close: [], integration: [], integrationBoundary: null, escalate: [], ...extra });

// Loads dist modules the way a command does: cwd is the workspace, HOME is the sandbox.
const DRIVER = `
const dist = process.argv[2];
const spec = JSON.parse(process.argv[3]);
const { loadChecks } = require(dist + '/core/validation-checks.js');
const trust = require(dist + '/core/check-trust.js');
const runner = require(dist + '/core/check-runner.js');
(async () => {
  const loaded = loadChecks();
  if (spec.approve) trust.recordTrust(loaded);
  if (spec.op === 'digest') return { digest: loaded.digest, trusted: trust.isTrusted(loaded) };
  trust.assertTrusted(loaded);
  const results = [];
  for (const id of spec.run ?? []) {
    const found = loaded.map.checks.find((item) => item.id === id);
    results.push(await runner.runCheck(runner.prepareCheck(found, spec.files ?? [])));
  }
  return { digest: loaded.digest, results };
})().then((value) => console.log(JSON.stringify(value)), (error) => console.log(JSON.stringify({ error: { code: error.code, message: error.message, remedy: error.remedy } })));
`;

/** Run the CLI without blocking, for tests that act while a check is running. */
function start(ws, args) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [resolve(repoRoot, 'dist/cli.js'), ...args], { cwd: ws.root, env: ws.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => done({ status, stdout, stderr }));
  });
}

async function appears(path, milliseconds = 30_000) {
  const deadline = Date.now() + milliseconds;
  while (!existsSync(path)) {
    assert(Date.now() < deadline, `never appeared: ${path}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

/** Isolated workspace repository, separate from the sandbox HOME. */
function workspace({ git = true, map, fixture = null } = {}) {
  const sandbox = createSandbox('kyro-verify');
  sandboxes.push(sandbox);
  const root = join(sandbox.root, 'repo');
  mkdirSync(root, { recursive: true });
  if (fixture) require('node:fs').cpSync(resolve(repoRoot, `fixtures/evals/${fixture}/state`), root, { recursive: true });
  write(root, '.agents/kyro/.gitignore', buildKyroProjectGitignore(null));
  write(root, 'src/app.js', 'module.exports = 1;\n');
  write(root, '.gitignore', 'ignored/\n');
  if (map) write(root, '.agents/kyro/validation.json', JSON.stringify(map, null, 2));
  const gitConfig = join(sandbox.root, 'empty-gitconfig');
  writeFileSync(gitConfig, '');
  const env = sandbox.env({ GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: sandbox.root });
  delete env.KYRO_TRUST_CHECKS_DIGEST;
  delete env.KYRO_TEST_ASSUME_TTY;
  const gitIn = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf-8' });
  const commitAll = (message) => { gitIn('add', '-A'); gitIn('commit', '-qm', message); };
  if (git) {
    gitIn('init', '-q');
    for (const [key, value] of [['user.name', 'Kyro Test'], ['user.email', 'kyro-test@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', join(sandbox.root, 'no-hooks')]]) gitIn('config', key, value);
    commitAll('baseline');
  }
  const driverPath = join(sandbox.root, 'driver.cjs');
  writeFileSync(driverPath, DRIVER);
  const driver = (spec, extraEnv = {}) => {
    const result = spawnSync(process.execPath, [driverPath, resolve(repoRoot, 'dist/cli'), JSON.stringify(spec)], { cwd: root, env: { ...env, ...extraEnv }, encoding: 'utf-8', maxBuffer: 32 * 1024 * 1024 });
    try { return JSON.parse(result.stdout); } catch { throw new Error(`driver returned no JSON: ${result.stdout}${result.stderr}`); }
  };
  const run = (args, extraEnv = {}, options = {}) => runCli(args, { cwd: root, env: { ...env, ...extraEnv }, ...options });
  const setMap = (next) => write(root, '.agents/kyro/validation.json', JSON.stringify(next, null, 2));
  const trustFile = join(sandbox.home, '.agents/kyro/trust.json');
  const runs = () => existsSync(join(root, '.agents/kyro/runs')) ? readdirSync(join(root, '.agents/kyro/runs')).filter((name) => name.endsWith('.log')) : [];
  const readRun = (path) => readFileSync(join(root, path), 'utf-8');
  return { sandbox, root, env, driver, run, git: gitIn, commitAll, setMap, trustFile, runs, readRun, exists: (path) => existsSync(join(root, path)) };
}

const MARK = node("require('fs').writeFileSync('executed.marker','x')");

function untrusted(ws, label, extraEnv) {
  const out = ws.driver({ run: ['unit'] }, extraEnv);
  same(out.error?.code, 'CHECKS_NOT_TRUSTED', `${label}: code (${JSON.stringify(out)})`);
  assert(!ws.exists('executed.marker'), `${label}: the check ran`);
  same(ws.runs(), [], `${label}: run logs`);
  return out.error;
}

const SCOPE = ['--kyro-scope', 'demo'];

const PASSING = node('process.exit(0)');

// Fails only when the marker file says so, so a failure can be produced without touching definitions.
const counting = (name) => node(`require('fs').appendFileSync(require('path').join(require('os').homedir(),'${name}.count'),'x')`);

/** A planned one-task scope (fixture route-execute-task) with a trusted map. */
function lifecycle({ map = mapOf([def('unit', counting('unit'))]), trust = true, ...options } = {}) {
  const ws = workspace({ map, fixture: 'route-execute-task', ...options });
  const sprintPath = join(ws.root, '.agents/kyro/scopes/demo/sprint.json');
  const sprint = () => JSON.parse(readFileSync(sprintPath, 'utf-8'));
  const task = (id) => sprint().activeSprint.phases.flatMap((phase) => phase.tasks).concat(sprint().activeSprint.emergentTasks).find((item) => item.id === id);
  const taskId = sprint().activeSprint.phases[0].tasks[0].id;
  const edit = (mutate) => { const value = sprint(); mutate(value); writeFileSync(sprintPath, `${JSON.stringify(value, null, 2)}\n`); };
  if (trust) ws.driver({ op: 'digest', approve: true });
  const verify = (...extra) => ws.run(['verify', taskId, ...SCOPE, ...extra]);
  const ok = (args) => { const result = ws.run(args); assert(result.status === 0, `${args.join(' ')}: ${result.stdout}${result.stderr}`); return result.stdout; };
  const json = (args, env) => { const result = ws.run([...args, '--json'], env); try { return { status: result.status, ...JSON.parse(result.stdout) }; } catch { throw new Error(`${args.join(' ')}: ${result.stdout}${result.stderr}`); } };
  const count = (name = 'unit') => existsSync(join(ws.sandbox.home, `${name}.count`)) ? readFileSync(join(ws.sandbox.home, `${name}.count`), 'utf-8').length : 0;
  return { ...ws, sprintPath, sprint, task, taskId, edit, verify, ok, json, count, bytes: () => readFileSync(sprintPath, 'utf-8') };
}

/** Add a second, independent task so reuse and concurrency have somewhere to go. */
function addTask(ws, id, extra = {}) {
  ws.edit((sprint) => {
    const first = sprint.activeSprint.phases[0].tasks[0];
    sprint.activeSprint.phases[0].tasks.push({ ...first, id, depends_on: [], status: 'pending', evidence: null, verdict: null, ...extra });
  });
}

/** A real pseudo-terminal through util-linux `script`; the answer is typed once the prompt shows. */
function onTerminal(ws, args, answer) {
  return new Promise((done) => {
    const command = [process.execPath, resolve(repoRoot, 'dist/cli.js'), ...args].map((part) => `'${part}'`).join(' ');
    const child = spawn('script', ['-qec', command, '/dev/null'], { cwd: ws.root, env: ws.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    let answered = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (!answered && output.includes('to approve: ')) { answered = true; child.stdin.write(answer); }
    });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (status) => { clearTimeout(timer); done({ status, output }); });
  });
}

const finalMap = (close = PASSING, integration = PASSING) => mapOf([def('unit', PASSING), def('close', close), def('all', integration)], { close: ['close'], integration: ['all'] });

/** A scope with every task verified and reviewed, ready for the close stamp. */
function closable(options = {}) {
  const ws = lifecycle({ map: finalMap(), ...options });
  ws.ok(['verify', ws.taskId, ...SCOPE]);
  ws.ok(['review', ws.taskId, ...SCOPE, '--verdict', 'pass', '--yes']);
  ws.commitAll('work');
  const stampPath = join(ws.root, '.agents/kyro/scopes/demo/close-validation.json');
  const stamp = () => JSON.parse(readFileSync(stampPath, 'utf-8'));
  const status = () => ws.json(['close-validation', ...SCOPE]).data;
  const close = () => ws.json(['close-sprint', ...SCOPE, '--outcome', 'shipped', '--yes']);
  return { ...ws, stampPath, stamp, status, close };
}

const FAILING = node('process.exit(1)');

export {
  dist, sandboxes, failures, windows, assert, same, check, write, tryLink, node, def, mapOf, start, appears, workspace, MARK, untrusted, SCOPE, PASSING, counting, lifecycle, addTask, onTerminal, finalMap, closable, FAILING, validateValidationMap, validateCheckMap, windowsCommandLine, buildKyroProjectGitignore, require,
};
