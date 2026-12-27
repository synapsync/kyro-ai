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

    write('ledger.json', { version: 2, entries: [], nextId: 12 });
    write('gate.json', [{ kind: 'delivery', note: 'gate' }]);
    write('dock.json', [{ kind: 'return', note: 'dock' }]);
    const gate = { id: 12, kind: 'delivery', note: 'gate' };
    const dock = { id: 14, kind: 'return', note: 'dock' };
    assert.deepEqual(run(['ledger.json', 'import', 'gate.json', '--key', 'gate-1']), [gate]);
    assert.deepEqual(run(['ledger.json', 'add', 'delivery', 'office']), { id: 13, kind: 'delivery', note: 'office' });
    assert.deepEqual(run(['ledger.json', 'import', 'dock.json', '--key', 'dock-1']), [dock]);
    assert.deepEqual(run(['ledger.json', 'remove', '13']), { removed: 13 });
    assert.deepEqual(run(['ledger.json', 'import', 'dock.json', '--key', 'dock-2']), [{ ...dock, id: 15 }]);
    const before = '  \n' + readBytes('ledger.json') + '\n';
    writeText('ledger.json', before);
    assert.deepEqual(run(['ledger.json', 'import', 'gate.json', '--key', 'gate-1']), [gate]);
    assert.deepEqual(run(['ledger.json', 'import', 'dock.json', '--key', 'dock-1']), [dock]);
    assert.equal(readBytes('ledger.json'), before);
    assert.deepEqual(run(['ledger.json', 'add', 'return', 'yard']), { id: 16, kind: 'return', note: 'yard' });
    assert.deepEqual(run(['ledger.json', 'remove', '16']), { removed: 16 });
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
