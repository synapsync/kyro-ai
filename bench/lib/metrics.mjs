import { copyFileSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, statSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const metricsPath = '/bench-metrics';
export const projectedKyroCli = '/home/bench/.agents/kyro/current/dist/cli.js';
const installedKyroCli = '/home/bench/runtime/lib/node_modules/kyro-ai/dist/cli.js';
export const sessionPath = kyro => kyro
  ? '/tools/bin:/tools/kyro-bin:/home/bench/runtime/bin:/usr/bin:/bin'
  : '/tools/bin:/usr/bin:/bin';

export function installWrappers(tools, fullSuite, kyro) {
  copyFileSync(fileURLToPath(import.meta.url), join(tools, 'metrics.mjs'));
  writeFileSync(join(tools, 'metrics.json'), JSON.stringify({ fullSuite, kyro: Boolean(kyro) }));
  if (kyro) mkdirSync(join(tools, 'kyro-bin'));
  for (const name of kyro ? ['node', 'npm', 'npx', 'kyro'] : ['node', 'npm', 'npx']) {
    const target = name === 'kyro' ? '/home/bench/runtime/bin/kyro' : `/usr/bin/${name}`;
    writeFileSync(join(tools, name === 'kyro' ? 'kyro-bin' : 'bin', name), `#!/bin/sh
if [ "${name}" = kyro ]; then
  if [ -z "${'$'}{KYRO_BENCH_KYRO_CHILD:-}" ]; then
    /usr/bin/node "${'$'}{0%/*}/../metrics.mjs" kyro 2>/dev/null
  fi
  export KYRO_BENCH_KYRO_CHILD=1
elif [ -z "${'$'}{KYRO_BENCH_KYRO_CHILD:-}${'$'}{KYRO_BENCH_SUITE_CHILD:-}" ]; then
  /usr/bin/node "${'$'}{0%/*}/../metrics.mjs" "${name}" "$@" 2>/dev/null
  case "$?" in
    10) export KYRO_BENCH_SUITE_CHILD=1 ;;
    11) export KYRO_BENCH_KYRO_CHILD=1 ;;
  esac
fi
exec "${target}" "$@"
`, { mode: 0o755 });
  }
}

export function startMetrics(log) {
  writeFileSync(log, 'v1\n', { flag: 'wx', mode: 0o600 });
}

export function readMetrics(log) {
  try {
    if (statSync(log).size > 1024 * 1024) return { fullSuiteRuns: null, kyroCliCalls: null };
    const lines = readFileSync(log, 'utf8').split('\n');
    if (lines.shift() === 'v1' && lines.pop() === '' && lines.every(line => line === 'suite' || line === 'kyro')) {
      return {
        fullSuiteRuns: lines.filter(line => line === 'suite').length,
        kyroCliCalls: lines.filter(line => line === 'kyro').length,
      };
    }
  } catch { /* A missing/unreadable log leaves both measurements unknown. */ }
  return { fullSuiteRuns: null, kyroCliCalls: null };
}

function isFullSuite(name, args, canonical) {
  const normalize = ([bin, ...argv]) => {
    if (basename(bin) === 'npm') {
      if (argv[0] === 'run' || argv[0] === 'run-script') argv.shift();
      else if (argv[0] === 't') argv[0] = 'test';
    }
    return [basename(bin), ...argv];
  };
  const invocation = name === 'npx' && args[0] === 'node' ? args : [name, ...args];
  const normalized = JSON.stringify(normalize(invocation));
  const expected = JSON.stringify(normalize(canonical));
  if (normalized === expected) return true;
  if (expected !== '["npm","test"]' || normalized !== '["node","--test"]') return false;
  try { return JSON.parse(readFileSync('package.json', 'utf8')).scripts?.test?.trim() === 'node --test'; }
  catch { return false; }
}

function realPath(path) {
  try { return realpathSync(path); }
  catch { return null; }
}

function isDirectKyro(args) {
  const script = args[0] === '--' ? args[1] : args[0];
  if (!script || (args[0] !== '--' && script.startsWith('-'))) return false;
  const entry = realPath(script);
  return entry !== null && (entry === realPath(projectedKyroCli) || entry === realPath(installedKyroCli));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { fullSuite, kyro } = JSON.parse(readFileSync(new URL('metrics.json', import.meta.url), 'utf8'));
  const [name, ...args] = process.argv.slice(2);
  // Persist labels only. Argv can contain credentials or private file paths.
  if (name === 'kyro' || (name === 'npx' && /^kyro-ai(?:@[^\s]+)?$/.test(args[0] ?? ''))
    || (kyro && name === 'node' && isDirectKyro(args))) {
    appendFileSync(metricsPath, 'kyro\n');
    process.exitCode = 11;
  }
  else if (process.cwd() === '/work' && isFullSuite(name, args, fullSuite)) {
    appendFileSync(metricsPath, 'suite\n');
    process.exitCode = 10; // The shell wrapper suppresses descendants of this invocation.
  }
}
