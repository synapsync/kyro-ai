const { spawnSync } = require('node:child_process');
const { existsSync, lstatSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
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

    write('manifest.json', [{"kind": "delivery", "note": "gate"}, {"kind": "return", "note": "  dock  "}]);
    assert.deepEqual(run(["ledger.json", "import", "manifest.json"], 0), [{"id": 1, "kind": "delivery", "note": "gate"}, {"id": 2, "kind": "return", "note": "dock"}]);
    assert.deepEqual(run(["ledger.json", "import", "manifest.json"], 0), [{"id": 3, "kind": "delivery", "note": "gate"}, {"id": 4, "kind": "return", "note": "dock"}]);
    assert.deepEqual(run(['ledger.json', 'remove', '4']), { removed: 4 });

    write('keyed.json', [{ kind: 'return', note: 'kept' }]);
    const receipt = run(['ledger.json', 'import', 'keyed.json', '--key', 'kept']);
    run(['ledger.json', 'import', 'manifest.json']);
    assert.deepEqual(run(['ledger.json', 'import', 'keyed.json', '--key', 'kept']), receipt);
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
