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

    write('manifest.json', [{"kind": "delivery", "note": "gate"}, {"kind": "return", "note": "  dock  "}]);
    assert.deepEqual(run(["ledger.json", "import", "manifest.json", "--key", "crate-72"], 0), [{"id": 1, "kind": "delivery", "note": "gate"}, {"id": 2, "kind": "return", "note": "dock"}]);
    write('manifest.json', [{"kind": "delivery", "note": "another gate"}, {"kind": "return", "note": "  dock  "}]);
    writeText('ledger.json', '  \n' + readBytes('ledger.json') + '\n');
    const before = readBytes('ledger.json');
    assert.deepEqual(run(["ledger.json", "import", "manifest.json", "--key", "crate-72"], 2), {"error": "key-conflict"});
    assert.equal(readBytes('ledger.json'), before);

    write('pair.json', [{ kind: 'return', note: 'a' }, { kind: 'return', note: 'b' }]);
    run(['ledger.json', 'import', 'pair.json', '--key', 'pair']);
    const saved = readBytes('ledger.json');
    for (const separator of [',return:', ';return:', '|return|', '\nreturn\n', ',return,']) {
      write('joined.json', [{ kind: 'return', note: `a${separator}b` }]);
      assert.deepEqual(run(['ledger.json', 'import', 'joined.json', '--key', 'pair'], 2), { error: 'key-conflict' });
      assert.equal(readBytes('ledger.json'), saved);
    }

    write('kinds.json', [{ kind: 'delivery', note: 'a' }, { kind: 'return', note: 'b' }]);
    assert.deepEqual(run(['ledger.json', 'import', 'kinds.json', '--key', 'pair'], 2), { error: 'key-conflict' });
    assert.equal(readBytes('ledger.json'), saved);
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
