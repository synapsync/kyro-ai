// Notes which commands ran, by label only: argv can contain credentials or private paths.
// This file and record.json are readable during a session, so both stay generic.
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { basename } from 'node:path';

const { log, fullSuite, tool } = JSON.parse(readFileSync(new URL('record.json', import.meta.url), 'utf8'));
const [name, ...args] = process.argv.slice(2);

function isFullSuite() {
  const normalize = ([bin, ...argv]) => {
    if (basename(bin) === 'npm') {
      if (argv[0] === 'run' || argv[0] === 'run-script') argv.shift();
      else if (argv[0] === 't') argv[0] = 'test';
    }
    return [basename(bin), ...argv];
  };
  const invocation = name === 'npx' && args[0] === 'node' ? args : [name, ...args];
  const normalized = JSON.stringify(normalize(invocation));
  const expected = JSON.stringify(normalize(fullSuite));
  if (normalized === expected) return true;
  if (expected !== '["npm","test"]' || normalized !== '["node","--test"]') return false;
  try { return JSON.parse(readFileSync('package.json', 'utf8')).scripts?.test?.trim() === 'node --test'; }
  catch { return false; }
}

function realPath(path) {
  try { return realpathSync(path); }
  catch { return null; }
}

// The installed tool, however it is reached: its wrapper, npx, or node on its entry point.
function isTool() {
  if (name === '@tool') return true;
  if (!tool) return false;
  if (name === 'npx') return (args[0] ?? '').replace(/(?<=.)@[^\s@]*$/, '') === tool.package;
  if (name !== 'node') return false;
  const script = args[0] === '--' ? args[1] : args[0];
  if (!script || (args[0] !== '--' && script.startsWith('-'))) return false;
  const entry = realPath(script);
  return entry !== null && tool.entries.some(path => entry === realPath(path));
}

// Below the tool, only suites are noted, under their own label: its own calls to itself are not.
const nested = Boolean(process.env.TOOL_NESTED_CLI);
if (!nested && isTool()) {
  appendFileSync(log, 'tool\n');
  process.exitCode = 11;
} else if (process.cwd() === '/work' && isFullSuite()) {
  appendFileSync(log, nested ? 'tool-suite\n' : 'suite\n');
  process.exitCode = 10; // The shell wrapper suppresses descendants of this invocation.
}
