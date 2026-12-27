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

    for (const entry of [
      { id: 1, kind: 'pickup', note: 'desk' },
      { id: 1, kind: 'return', note: '  ' },
    ]) {
      write('ledger.json', { version: 2, nextId: 2, entries: [entry] });
      const before = readBytes('ledger.json');
      assert.deepEqual(run(['ledger.json', 'list'], 2), { error: 'invalid-ledger' });
      assert.equal(readBytes('ledger.json'), before);
    }

    const note = 'desk';
    for (const row of [
      { id: '7', kind: 'return', note },
      { id: 0, kind: 'return', note },
      { id: -1, kind: 'return', note },
      { id: 1.5, kind: 'return', note },
      { kind: 'return', note },
      null,
    ]) {
      for (const data of [[row], { version: 2, nextId: 8, entries: [row] }]) {
        write('ledger.json', data);
        const bytes = readBytes('ledger.json');
        assert.deepEqual(run(['ledger.json', 'list'], 2), { error: 'invalid-ledger' }, JSON.stringify(data));
        assert.equal(readBytes('ledger.json'), bytes);
      }
    }
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
