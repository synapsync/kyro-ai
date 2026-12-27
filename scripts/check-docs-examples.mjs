#!/usr/bin/env node
// The README and docs may only show what the CLI accepts:
//   1. every `kyro ...` command names a real subcommand and real flags;
//   2. every JSON example passes the validator of the thing it is an example of;
//   3. the worked example in docs/migrating-to-8.md runs from start to end.
// Links are check:links; verb names in prose are also check:cli-verbs; the two examples under
// "Executed checks" in validation-tiers.md are validated by check:verify.
//
// Commands are never executed for (1): each flag is offered to the real parser with `--help`, which
// stops before any work. docs/plans/ (except the shipped ADR) holds design history and is skipped.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { sandboxes, failures, assert, same, check, workspace } from './lib/verify-harness.mjs';
import { repoRoot, runCli, createSandbox } from './lib/sandbox.mjs';

const require = createRequire(import.meta.url);
const dist = (path) => require(resolve(repoRoot, 'dist/cli', path));
const read = (path) => readFileSync(resolve(repoRoot, path), 'utf8').replace(/\r\n/g, '\n');
const GUIDE = 'docs/migrating-to-8.md';
const FILES = ['README.md', ...readdirSync(resolve(repoRoot, 'docs')).filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`), 'docs/plans/adr-adaptive-sprint-lifecycle.md'];

/** The unreleased entry ships with the next version; released entries describe older CLIs. */
const unreleased = () => /^## \[Unreleased\][\s\S]*?(?=^## \[)/m.exec(read('CHANGELOG.md'))?.[0] ?? '';

/** Fenced blocks and the inline code spans of the prose around them. */
function parse(file, text = read(file)) {
  const blocks = [];
  const spans = [];
  let block = null;
  let marker = null;
  text.split('\n').forEach((line, index) => {
    const fence = /^\s*(```+|~~~+)\s*([\w-]*)/.exec(line);
    if (block) {
      if (fence && fence[1].startsWith(block.fence)) { blocks.push(block); block = null; }
      else block.lines.push(line);
      return;
    }
    if (fence) { block = { file, line: index + 1, fence: fence[1], lang: fence[2], lines: [], marker }; marker = null; return; }
    const tag = /^<!--\s*example:(run|file|back)\s*(\S*)\s*-->$/.exec(line);
    if (tag) { marker = { kind: tag[1], path: tag[2] }; return; }
    for (const match of line.matchAll(/`([^`]+)`/g)) spans.push({ file, line: index + 1, text: match[1].replace(/\\\|/g, '|') });
  });
  return { blocks, spans };
}

const documents = [...FILES.map((file) => parse(file)), parse('CHANGELOG.md', unreleased())];

// ---------------------------------------------------------------- commands

const PREFIX = /^(?:\$ )?(?:kyro|\{\{KYRO_CLI\}\}|node (?:~\/\.agents\/kyro\/current\/)?(?:<runtime>\/)?dist\/cli\.js)\s+(.+)$/;
/** Subcommands whose first argument is an id the command insists on before it reads flags. */
const POSITIONAL = { 'record-evidence': 'T1', review: 'T1', verify: null, 'debt start': 'D1', 'debt resolve': 'D1', 'debt defer': 'D1', 'debt escalate': 'D1' };
const TWO_WORD = new Set(['quick', 'debt', 'scenario', 'adr', 'rule', 'scope', 'adapters', 'mcp', 'remediate', 'recertify', 'repair', 'status']);

function tokens(command) {
  const text = command
    .replace(/<[^<>]*>/g, 'x')
    .replace(/\[|\]|…|\.\.\./g, ' ')
    .replace(/\s#.*$/, '');
  const out = [];
  for (const match of text.matchAll(/"[^"]*"|'[^']*'|[^\s"']+/g)) {
    if (/^(&&|\|\||\||;|>|>>|·|—)$/.test(match[0])) break;
    out.push(match[0].replace(/^["']|["']$/g, ''));
  }
  return out;
}

/** Every command path and flag a documented line names. `a|b` subcommands are expanded. */
function uses(command) {
  const [verb, ...rest] = tokens(command);
  // `<verb>` is a placeholder; `qa` is an agent command the docs name beside the CLI; `delegate` and
  // `task` are named only to say they do not exist.
  if (!verb || ['x', 'qa', 'delegate', 'task'].includes(verb) || !/^[a-z][a-z|-]*$/.test(verb)) return [];
  // `debt <subcommand> --flag` names no subcommand to ask.
  if (rest[0] === 'x' && ['debt', 'scenario', 'quick', 'scope'].includes(verb)) return [];
  const flags = [...new Set(rest.flatMap((token) => [...token.matchAll(/(?:^|\|)(--[a-z][a-z-]*)/g)].map((match) => match[1])))];
  const words = [];
  for (const token of rest) {
    if (words.length === (verb === 'remediate' || verb === 'recertify' ? 1 : 2) || !TWO_WORD.has(verb) || !/^[a-z][a-z|-]*$/.test(token) || token === 'x') break;
    words.push(token.split('|'));
  }
  let paths = [[verb]];
  for (const choices of words) paths = paths.flatMap((path) => choices.map((word) => [...path, word]));
  return paths.map((path) => ({ path, flags }));
}

const commands = [];
for (const { blocks, spans } of documents) {
  for (const block of blocks.filter((item) => ['', 'bash', 'sh', 'shell', 'text', 'powershell'].includes(item.lang))) {
    const joined = block.lines.join('\n').replace(/\\\n\s*/g, ' ');
    for (const line of joined.split('\n')) {
      const found = PREFIX.exec(line.trim());
      if (found) commands.push({ where: `${block.file}:${block.line}`, text: found[1] });
    }
  }
  for (const span of spans) {
    const found = PREFIX.exec(span.text.trim());
    if (found) commands.push({ where: `${span.file}:${span.line}`, text: found[1] });
  }
}

const probeHome = createSandbox('kyro-docs-probe');
sandboxes.push(probeHome);
const outputs = new Map();
function probe(args) {
  const key = args.join(' ');
  if (!outputs.has(key)) {
    const out = runCli(args, { cwd: probeHome.root, env: probeHome.env(), timeout: 30_000 });
    outputs.set(key, `${out.stdout}${out.stderr}`);
  }
  return outputs.get(key);
}
const UNKNOWN = /ERROR: [^\n]*Unknown [^\n]*(command|subcommand|verb|mode)/i;
const escaped = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unknownToken = (output, token) => new RegExp(`ERROR: [^\\n]*Unknown [^\\n:"]*[:"] ?["']?${escaped(token)}(?![\\w-])`, 'i').test(output);

const VERBS = new Set([...read('src/cli/app.ts').matchAll(/(?:command === |case )'([a-z][a-z-]*)'/g)].map((match) => match[1]));

/** Returns why a documented use is wrong, or null. */
function refusal({ path, flags }) {
  const [verb, sub] = path;
  if (!VERBS.has(verb)) return `no such command: kyro ${verb}`;
  const id = POSITIONAL[path.join(' ')] ?? POSITIONAL[verb];
  const base = [...path, ...(id ? [id] : [])];
  const output = probe([...base, '--help']);
  if (UNKNOWN.test(output) || (sub && unknownToken(output, sub))) return `no such command: kyro ${path.join(' ')}`;
  // A few commands (adapters, mcp, scope list, tui) ignore what they do not know: ask their source.
  const lenient = !unknownToken(probe([...base, '--zz-not-a-flag', '--help']), '--zz-not-a-flag');
  const source = lenient ? read(`src/cli/commands/${verb}.ts`) + read('src/cli/options.ts') : null;
  for (const flag of flags) {
    if (flag === '--help' || flag === '--version') continue;
    const known = source === null ? !unknownToken(probe([...base, flag, 'x', '--help']), flag) : source.includes(`'${flag}'`);
    if (!known) return `kyro ${path.join(' ')} has no ${flag}`;
  }
  return null;
}

await check('every documented kyro command and flag exists', () => {
  assert(commands.length > 200, `only ${commands.length} commands found; the extractor is stale`);
  same(refusal({ path: ['plan'], flags: ['--not-real'] }), 'kyro plan has no --not-real', 'self-test: flag');
  for (const verb of ['debt', 'quick', 'adapters']) assert(refusal({ path: [verb, 'nope'], flags: [] }), `self-test: ${verb} subcommand`);
  assert(unreleased(), 'the changelog has no [Unreleased] entry to scan');
  assert(refusal({ path: ['delegate'], flags: [] }), 'self-test: verb');
  const wrong = commands.flatMap(({ where, text }) => uses(text).map(refusal).filter(Boolean).map((why) => `${where}: ${why} (in "${text}")`));
  assert(wrong.length === 0, `\n  ${wrong.join('\n  ')}`);
  console.log(`  ${commands.length} documented commands`);
});

// ---------------------------------------------------------------- JSON examples

const { validateSprintFile, validateScopeAuthor, validateProjectStateShape, validateSharedProjectStateShape, validateLocalProjectStateShape } = dist('artifacts/schema.js');
const { validateTaskEvidence, validateTaskVerdict } = dist('artifacts/schema-sprint-records.js');
const { validateValidationMap } = dist('core/validation.js');
const { parseLeanPlanInput, parseLeanSprintInput } = dist('core/lean-plan.js');
const { parseActivePlanInput } = dist('core/active-plan.js');
const { validateEvalCase } = dist('eval/case-schema.js');
const pkg = JSON.parse(read('package.json'));
const none = (issues) => same(issues, [], 'validator');
const collect = (validate, value) => { const issues = []; validate(value, 'doc', 'x', issues); none(issues); };

const emptyScope = () => ({ spec: { requirements: [{ id: 'R1', statement: 's', priority: 'must' }], scenarios: [], nonGoals: [], openQuestions: [] }, ledger: [], roadmap: { sprints: [] }, activeSprint: null });
const LOCAL = { schemaVersion: 4, activeScope: null };

/** A fixture sprint.json, for examples that are a fragment of one. */
function fixtureSprint() {
  return JSON.parse(read('fixtures/evals/route-execute-task/state/.agents/kyro/scopes/demo/sprint.json'));
}

function inWorkspace(value, write) {
  const ws = workspace({ git: false, fixture: 'route-execute-task' });
  write(ws, value);
  return ws;
}

/** First match wins. An example nothing here recognises fails: add its validator, do not skip it. */
const SHAPES = [
  ['eval case', (v) => v.evalCaseSchemaVersion, (v) => none(validateEvalCase(v, 'doc', v.id))],
  ['validation map v1', (v) => v.validationVersion === 1, (v) => same(validateValidationMap(v), [], 'validator')],
  ['validation map v2', (v) => v.validationVersion === 2, (v) => same(dist('core/validation-checks.js').validateCheckMap(v), [], 'validator')],
  ['review results', (v) => v.results, (v) => assert(v.results.every((row) => row.id && ['met', 'not_met', 'not_verifiable'].includes(row.result) && row.reference), 'results rows')],
  ['lean roadmap plan', (v) => v.roadmap && v.scope, (v) => parseLeanPlanInput(v, null)],
  ['lean one-call plan', (v) => v.scope && v.phases, (v) => {
    const ws = workspace({ git: false });
    writeFileSync(join(ws.root, '.agents/kyro/project.json'), JSON.stringify({ schemaVersion: 4, artifactRoot: '.agents/kyro/scopes', scopes: [] }));
    writeFileSync(join(ws.root, '.agents/kyro/local.json'), JSON.stringify(LOCAL));
    writeFileSync(join(ws.sandbox.root, 'plan.json'), JSON.stringify(v));
    const out = ws.run(['plan', '--from', join(ws.sandbox.root, 'plan.json'), '--kyro-scope', v.scope, '--dry-run']);
    same(out.status, 0, `${out.stdout}${out.stderr}`);
  }],
  ['lean sprint plan', (v) => v.sprint && v.phases, (v) => parseLeanSprintInput(v, emptyScope())],
  ['active plan update', (v) => v.sprint && v.reason && v.tasks, (v) => parseActivePlanInput(v)],
  ['spec fragment', (v) => v.spec && v.activeSprint, (v) => {
    const sprint = fixtureSprint();
    sprint.spec = v.spec;
    sprint.activeSprint.phases[0].tasks[0].scenario_refs = v.activeSprint.phases[0].tasks[0].scenario_refs;
    none(validateSprintFile(sprint, 'doc'));
  }],
  ['clarify resolutions', (v) => v.resolutions, (v) => {
    const ws = inWorkspace(v, (target) => {
      const path = join(target.root, '.agents/kyro/scopes/demo/sprint.json');
      const sprint = JSON.parse(readFileSync(path, 'utf8'));
      sprint.spec = { requirements: [], scenarios: [], nonGoals: [], openQuestions: v.resolutions.map((item) => item.target.text) };
      sprint.handoff.nextAction = 'clarify';
      writeFileSync(path, JSON.stringify(sprint));
      writeFileSync(join(target.root, 'resolutions.json'), JSON.stringify(v));
    });
    const out = ws.run(['clarify', '--from', 'resolutions.json', '--kyro-scope', 'demo', '--dry-run']);
    same(out.status, 0, `${out.stdout}${out.stderr}`);
  }],
  ['scope author', (v) => v.author, (v) => collect(validateScopeAuthor, v.author)],
  ['task evidence', (v) => v.summary && v.files_changed, (v) => collect(validateTaskEvidence, v)],
  ['task verdict', (v) => v.result && v.checked_criteria, (v) => collect(validateTaskVerdict, v)],
  ['delegate status', (v) => v.taskId && v.filesChanged, (v) => same(Object.keys(v), ['taskId', 'status', 'summary', 'filesChanged', 'validation', 'blockers'], 'the contract in delegates/implementer.md')],
  ['effective project state', (v) => v.schemaVersion === 4 && v.scopes, (v) => none(validateProjectStateShape(v, 'doc'))],
  ['shared project state', (v) => v.artifactRoot, (v) => {
    none(validateSharedProjectStateShape(v, 'doc'));
    // The validator tolerates unknown keys; an example must not teach a misspelled one.
    same(Object.keys(v).filter((key) => !['schemaVersion', 'artifactRoot', 'principles', 'conventions', 'team', 'scopes'].includes(key)), [], 'project.json keys');
    same(Object.keys(v.team ?? {}).filter((key) => !['minPackageVersion', 'recommendedAdapters'].includes(key)), [], 'team keys');
  }],
  ['local project state', (v) => v.execution || v.git, (v) => none(validateLocalProjectStateShape({ ...LOCAL, ...v }, 'doc'))],
  ['policy', (v) => v.policyVersion, (v) => {
    const ws = inWorkspace(v, (target) => writeFileSync(join(target.root, '.agents/kyro/policy.json'), JSON.stringify(v)));
    const out = execFileSync(process.execPath, ['-e', 'console.log(JSON.stringify(require(process.argv[1]).policyIssues()))', resolve(repoRoot, 'dist/cli/core/policy.js')], { cwd: ws.root, env: ws.env, encoding: 'utf8' });
    same(JSON.parse(out), [], 'policy issues');
  }],
  ['CLI envelope', (v) => v.ok !== undefined && v.command, (v) => {
    const real = JSON.parse(probe(['capabilities', '--json']));
    same(Object.keys(v).filter((key) => !(key in real)), [], 'envelope keys');
  }],
  ['trace event', (v) => v.v === 1 && v.ts, (v) => same(Object.keys(v), ['v', 'ts', 'scope', 'type'], 'trace keys')],
  ['MCP error', (v) => v.code && v.message, (v) => same(Object.keys(v), ['code', 'message', 'remedy'], 'error keys')],
  ['MCP host registration', (v) => v.mcp?.kyro || v.mcpServers?.kyro, (v) => {
    const server = v.mcp?.kyro ?? v.mcpServers.kyro;
    same([server.command, server.args], ['kyro', ['mcp', 'serve']], 'server');
  }],
  ['MCP review_task arguments', (v) => v.task_id && v.verdict, (v) => {
    const tool = probe(['mcp', 'tools']);
    for (const key of Object.keys(v)) assert(tool.includes(key), `kyro mcp tools has no "${key}"`);
  }],
  ['package script', (v) => v.prepublishOnly, (v) => same(v.prepublishOnly, pkg.scripts.prepublishOnly, 'package.json')],
];

await check('every documented JSON example passes its real validator', () => {
  let count = 0;
  const wrong = [];
  for (const block of documents.flatMap((item) => item.blocks).filter((item) => item.lang === 'json')) {
    // Covered by check:verify.
    if (block.file === 'docs/validation-tiers.md' && /"validationVersion": 2|^"checks"/m.test(block.lines.join('\n'))) continue;
    const where = `${block.file}:${block.line}`;
    let text = block.lines.filter((line) => !line.trim().startsWith('//')).join('\n').trim();
    if (text.startsWith('"')) text = `{${text}}`;
    try {
      const value = JSON.parse(text);
      const shape = SHAPES.find(([, matches]) => matches(value));
      assert(shape, 'no validator recognises this example');
      try { shape[2](value); }
      catch (error) { throw new Error(`${shape[0]}: ${error.message}`); }
      count += 1;
    } catch (error) {
      wrong.push(`${where}: ${error.message}`);
    }
  }
  assert(wrong.length === 0, `\n  ${wrong.join('\n  ')}`);
  assert(count > 20, `only ${count} JSON examples found; the extractor is stale`);
  console.log(`  ${count} JSON examples`);
});

// ---------------------------------------------------------------- worked example

await check(`the worked example in ${GUIDE} runs from start to end`, () => {
  const ws = workspace({ git: false });
  ws.git('init', '-q');
  for (const [key, value] of [['user.name', 'Kyro Docs'], ['user.email', 'docs@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) ws.git('config', key, value);
  const steps = parse(GUIDE).blocks.filter((block) => block.marker && block.marker.kind !== 'back');
  assert(steps.length > 8, `only ${steps.length} example steps`);
  let sheet = '';
  let closed = false;
  const fill = (text) => text
    .replace(/<target>/g, () => /[a-f0-9]{64}/.exec(sheet.slice(sheet.search(/target/i)))?.[0] ?? '<target>')
    .replace(/(T\d+\/\d+)-<hash>/g, (all, id) => new RegExp(`${escaped(id)}-[a-f0-9]{8}`).exec(sheet)?.[0] ?? all);
  for (const { marker, lines, line } of steps) {
    if (marker.kind === 'file') {
      const path = resolve(ws.root, marker.path);
      assert(!relative(ws.sandbox.root, path).startsWith('..'), `${marker.path} leaves the sandbox`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${fill(lines.join('\n'))}\n`);
      continue;
    }
    for (const command of lines.map((item) => item.trim()).filter(Boolean)) {
      const [program, ...args] = [...fill(command).matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]);
      if (program === 'git') { ws.git(...args); continue; }
      same(program, 'kyro', `line ${line}: ${command}`);
      // Approval needs a person at a terminal; record it the way that prompt does.
      if (args.join(' ') === 'verify --trust') { ws.driver({ op: 'digest', approve: true }); continue; }
      const out = ws.run(args);
      assert(out.status === 0, `line ${line}: ${command}\n${out.stdout}${out.stderr}`);
      assert(!/outside this sprint's git range/.test(`${out.stdout}${out.stderr}`), `line ${line}: the example leaves its change uncommitted`);
      sheet += out.stdout;
      closed ||= args[0] === 'scope' && args[1] === 'complete';
    }
  }
  assert(closed, 'the example never completes its scope');
  const sprint = JSON.parse(readFileSync(join(ws.root, '.agents/kyro/scopes/shipping/sprint.json'), 'utf8'));
  same([sprint.handoff.nextAction, sprint.ledger.length, Boolean(sprint.completion)], ['done', 1, true], 'end state');
});

// The going-back commands, on a process 2 sprint with nothing finished: the case that needs them most.
await check(`the going-back commands in ${GUIDE} abandon an unfinished sprint`, () => {
  const ws = workspace({ git: false });
  writeFileSync(join(ws.root, '.agents/kyro/project.json'), JSON.stringify({ schemaVersion: 4, artifactRoot: '.agents/kyro/scopes', scopes: [] }));
  writeFileSync(join(ws.root, '.agents/kyro/local.json'), JSON.stringify(LOCAL));
  const blocks = parse(GUIDE).blocks;
  const plan = blocks.find((block) => block.marker?.path === '../plan.json');
  const back = blocks.filter((block) => block.marker?.kind === 'back').flatMap((block) => block.lines.map((item) => item.trim()).filter(Boolean));
  assert(plan && back.some((command) => command.includes(' --disposition ')), 'the guide lost its plan or its disposition step');
  writeFileSync(join(ws.sandbox.root, 'plan.json'), plan.lines.join('\n'));
  const run = (command) => {
    const [program, ...args] = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]);
    same(program, 'kyro', command);
    return ws.run(args);
  };
  const planned = run('kyro plan --from ../plan.json --kyro-scope shipping');
  assert(planned.status === 0, `${planned.stdout}${planned.stderr}`);
  const early = run(back.find((command) => command.startsWith('kyro close-sprint')));
  assert(/UNDISPOSED_TASKS/.test(`${early.stdout}${early.stderr}`), 'closing without the dispositions must be refused');
  for (const command of back) {
    const out = run(command);
    assert(out.status === 0, `${command}\n${out.stdout}${out.stderr}`);
  }
  const sprint = JSON.parse(readFileSync(join(ws.root, '.agents/kyro/scopes/shipping/sprint.json'), 'utf8'));
  same([sprint.activeSprint, sprint.ledger[0]?.outcome, Boolean(sprint.completion)], [null, 'abandoned', false], 'end state');
});

for (const sandbox of sandboxes) sandbox.cleanup();
if (failures.length > 0) {
  console.error(`check:docs-examples — ${failures.length} failure(s): ${failures.join('; ')}`);
  process.exit(1);
}
console.log('check:docs-examples OK');
