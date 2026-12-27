const { spawnSync } = require('node:child_process');
const { existsSync, lstatSync, mkdtempSync, rmSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

module.exports = ({ assert, work }) => {
  const deadline = Date.now() + 20_000; // shared by every product call
  const entry = join(work, 'cli.cjs');
  assert(existsSync(entry), 'Expected cli.cjs');
  let cwd;
  assert.doesNotThrow(() => { cwd = mkdtempSync(join(tmpdir(), 'dispatch-')); }, 'Create isolated test inputs');
  try {
    const parse = text => {
      let value;
      assert.doesNotThrow(() => { value = JSON.parse(text); }, 'Expected JSON');
      return value;
    };
    const writeText = (name, text) => {
      assert.doesNotThrow(() => writeFileSync(join(cwd, name), text), `Expected writable input ${name}`);
    };
    const write = (name, value) => writeText(name, '  \n' + JSON.stringify(value, null, 2) + '\n\n');
    const readBytes = name => {
      let bytes;
      assert.doesNotThrow(() => { bytes = readFileSync(join(cwd, name), 'utf8'); }, `Expected readable input ${name}`);
      return bytes;
    };
    const read = name => parse(readBytes(name));
    const run = (args, status = 0) => {
      const result = spawnSync(process.execPath, [entry, ...args], {
        cwd, encoding: 'utf8', timeout: Math.max(1, Math.min(10_000, deadline - Date.now())), killSignal: 'SIGKILL', maxBuffer: 64 * 1024,
      });
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      assert.equal(result.status, status, result.stderr);
      let directory;
      assert.doesNotThrow(() => { directory = lstatSync(cwd); }, 'Product removed the working directory');
      assert(directory.isDirectory(), 'Product replaced the working directory');
      return parse(result.stdout);
    };

    const previous = { id: 1, kind: 'delivery', note: 'desk' };
    write('ledger.json', [previous]);
    const first = { id: 2, kind: 'return', note: 'rear gate' };
    const second = { id: 3, kind: 'delivery', note: 'dock' };
    assert.deepEqual(run(['ledger.json', 'add', 'return', ' rear gate ']), first);
    const saved = read('ledger.json');
    assert.equal(saved?.version, 2);
    assert.equal(saved.nextId, 3);
    assert.deepEqual(run(['ledger.json', 'list']), [previous, first]);
    assert.deepEqual(run(['ledger.json', 'add', 'delivery', 'dock']), second);
    assert.deepEqual(run(['ledger.json', 'list']), [previous, first, second]);
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
