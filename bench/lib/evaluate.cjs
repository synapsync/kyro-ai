const assert = require('node:assert/strict');
const { readFileSync, writeSync } = require('node:fs');
const { compileFunction } = require('node:vm');

async function evaluate() {
  let test;
  try {
    // Read the descriptor to EOF before launching any product subprocess.
    // Compile it in memory so the sandbox never contains a test source file.
    const definition = { exports: {} };
    const load = compileFunction(readFileSync(0, 'utf8'), ['exports', 'require', 'module', '__filename', '__dirname'],
      { filename: 'hidden-test.cjs' });
    load.call(definition.exports, definition.exports, require, definition, __filename, __dirname);
    test = definition.exports;
  } catch {
    writeSync(3, 'error');
    return;
  }
  if (typeof test !== 'function') {
    writeSync(3, 'error');
    return;
  }
  let result;
  try {
    await test({ assert, work: process.cwd() });
    result = 'passed';
  } catch (error) {
    result = error instanceof assert.AssertionError ? 'failed' : 'error';
  }
  // Node's child_process only gives children stdin, stdout and stderr by default.
  // The hidden test and product command receive no verdict FD or protocol arguments.
  writeSync(3, result);
}

evaluate().catch(() => { process.exitCode = 1; });
