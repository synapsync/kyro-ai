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

    write('stock.json', [
      { sku: 'A', bin: 'B', onHand: 5, reserved: 0, held: false, expires: null },
      { sku: 'Z', bin: '1', onHand: 3, reserved: 0, held: false, expires: '2027-01-02' },
      { sku: 'Z', bin: '2', onHand: 4, reserved: 2, held: false, expires: '2027-01-02' },
    ]);
    write('order.json', [{ sku: 'Z', quantity: 3 }, { sku: 'A', quantity: 1 }, { sku: 'Z', quantity: 2 }]);
    assert.deepEqual(run(['pick', 'stock.json', 'order.json']), [
      { sku: 'Z', bin: '1', quantity: 3 }, { sku: 'Z', bin: '2', quantity: 2 }, { sku: 'A', bin: 'B', quantity: 1 },
    ]);

    write('stock.json', [
      { sku: '3', bin: 'C', onHand: 3, reserved: 0, held: false, expires: null },
      { sku: '20', bin: 'D', onHand: 3, reserved: 0, held: false, expires: null },
    ]);
    write('order.json', [{ sku: '20', quantity: 1 }, { sku: '3', quantity: 1 }]);
    assert.deepEqual(run(['pick', 'stock.json', 'order.json']),
      [{ sku: '20', bin: 'D', quantity: 1 }, { sku: '3', bin: 'C', quantity: 1 }]);
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
