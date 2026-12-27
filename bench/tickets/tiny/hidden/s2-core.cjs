const { spawnSync } = require('node:child_process');
const { randomInt } = require('node:crypto');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

module.exports = ({ assert, work }) => {
  assert(existsSync(join(work, 'counter.cjs')), 'Expected counter.cjs');
  const n = randomInt(10, 1_000_000);
  const product = spawnSync(process.execPath, ['-e', `
    const n = Number(process.argv[1]);
    const increase = require('./counter.cjs');
    const outcomes = [[n, 4, n + 1], [n, 4, 0], [n, 1, -1], [n, 1, '3']].map(args => {
      try { return increase(...args); }
      catch (error) { return error.name; }
    });
    process.stdout.write(JSON.stringify(outcomes));
  `, String(n)], { cwd: work, encoding: 'utf8', timeout: 1000 });
  assert.ifError(product.error);
  assert.equal(product.status, 0);
  let values;
  assert.doesNotThrow(() => { values = JSON.parse(product.stdout); }, 'Expected JSON product values');
  assert.deepEqual(values, [n + 1, 0, 'TypeError', 'TypeError']);
};
