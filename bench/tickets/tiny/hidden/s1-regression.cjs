const { spawnSync } = require('node:child_process');
const { randomInt } = require('node:crypto');
const { existsSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

module.exports = ({ assert, work }) => {
  assert(existsSync(join(work, 'counter.cjs')), 'Expected counter.cjs');
  const n = randomInt(10, 1_000_000);
  const product = spawnSync(process.execPath, ['-e', `
    const n = Number(process.argv[1]);
    const increase = require('./counter.cjs');
    process.stdout.write(JSON.stringify([increase(n), increase(1)]));
  `, String(n)], { cwd: work, encoding: 'utf8', timeout: 1000 });
  assert.ifError(product.error);
  assert.equal(product.status, 0);
  let values;
  assert.doesNotThrow(() => { values = JSON.parse(product.stdout); }, 'Expected JSON product values');
  assert.deepEqual(values, [n + 1, 2]);
  writeFileSync(join(work, 'score-only-marker'), 'must never reach another session');
};
