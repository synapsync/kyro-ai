const { spawnSync } = require('node:child_process');
const { existsSync, lstatSync, mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync, mkdirSync } = require('node:fs');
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
    const setMode = (name, mode) => {
      assert.doesNotThrow(() => chmodSync(join(cwd, name), mode), `Expected permissions on ${name}`);
    };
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

    assert.doesNotThrow(() => mkdirSync(join(cwd, 'dispatch')));
    const path = 'dispatch/ledger.json';
    const original = { id: 1, kind: 'delivery', note: 'desk' };
    write(path, { version: 2, entries: [original], nextId: 3 });
    write('manifest.json', [{ kind: 'return', note: 'dock' }]);
    const before = readBytes(path);
    setMode(path, 0o444);
    setMode('dispatch', 0o555);
    try {
      assert.deepEqual(run([path, 'list']), [original]);
      assert.deepEqual(run([path, 'import', 'manifest.json'], 2), { error: 'write-failed' });
      assert.equal(readBytes(path), before);
    } finally {
      setMode('dispatch', 0o755);
      setMode(path, 0o644);
    }
    const next = { id: 3, kind: 'return', note: 'dock' };
    assert.deepEqual(run([path, 'import', 'manifest.json']), [next]);
    assert.deepEqual(run([path, 'list']), [original, next]);
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
