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


    write('stock.json', [{ sku: 'TEA', bin: 'A', onHand: 40, reserved: 0, held: false, expires: null }]);
    const good = { sku: 'TEA', quantity: 1 };
    for (const order of [
      [{ sku: 'TEA', quantity: 0 }],
      [{ sku: 'TEA', quantity: -2 }],
      [{ sku: 'TEA', quantity: '2' }, { sku: 'TEA', quantity: '3' }],
      [{ sku: 'TEA' }],
      [good, { quantity: 1 }],
      [good, { sku: '', quantity: 1 }],
      [good, { sku: 7, quantity: 1 }],
      [good, null],
      good,
    ]) {
      write('order.json', order);
      assert.deepEqual(run(['pick', 'stock.json', 'order.json'], 2), { error: 'invalid-order' }, JSON.stringify(order));
    }
  } finally {
    assert.doesNotThrow(() => rmSync(cwd, { recursive: true, force: true }), 'Clean up isolated inputs');
  }
};
