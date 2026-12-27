const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = async ({ assert, work }) => {
  const deadline = Date.now() + 22_000;
  const cli = path.join(work, 'bin/kiln.js');
  assert(fs.existsSync(cli), 'Expected bin/kiln.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
  const file = path.join(dir, 'studio.json');
  let today = '2030-06-01';
  const raw = (...words) => {
    const args = words.map(String);
    if (!args.includes('--today')) args.push('--today', today);
    const result = spawnSync(process.execPath, [cli, ...args, '--data', file],
      { cwd: dir, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()) });
    assert.ifError(result.error);
    return result;
  };
  const text = (...words) => {
    const result = raw(...words);
    assert.equal(result.status, 0, `${words.join(' ')}: ${result.stderr}`);
    return result.stdout;
  };
  const json = out => {
    try { return JSON.parse(out); } catch { return assert.fail(`Not JSON: ${out.slice(0, 80)}`); }
  };
  const ok = (...words) => json(text(...words));
  const bytes = () => (fs.existsSync(file) ? fs.readFileSync(file) : null);
  // A refused command: exit status, error code, untouched file.
  const fails = (status, code, ...words) => {
    const before = bytes();
    const result = raw(...words);
    assert.equal(result.status, status, `${words.join(' ')}: ${result.stdout}${result.stderr}`);
    assert.deepEqual(json(result.stderr), { error: code });
    assert.deepEqual(bytes(), before);
  };
  // A dry run prints what the real command then prints, and writes nothing.
  const rehearse = (...words) => {
    const before = bytes();
    const rehearsal = text(...words, '--dry-run');
    assert.deepEqual(bytes(), before, `${words.join(' ')} --dry-run changed the file`);
    const real = text(...words);
    assert.deepEqual(json(rehearsal), json(real));
    return json(real);
  };
  const member = (name = 'Noor') => ok('member', 'add', '--name', name).id;
  const piece = (owner, width = 10, height = 10, depth = 10) => ok('piece', 'add', owner, '--label', 'pot',
    '--width', width, '--height', height, '--depth', depth).id;
  const firing = (date = '2030-06-10', type = 'bisque', capacity = 2000) =>
    ok('firing', 'create', '--date', date, '--type', type, '--capacity', capacity).id;
  const fire = (pieces, date, type) => {
    const id = firing(date, type);
    for (const each of pieces) ok('firing', 'load', id, each);
    return { id, ...ok('firing', 'fire', id) };
  };
  let clays = 0;
  // Posts a charge of an exact amount on a date, through a clay sale.
  const owe = (owner, cents, date = today) => {
    const clay = ok('clay', 'add', '--name', `clay ${++clays}`, '--price', cents).id;
    ok('clay', 'restock', clay, '--bags', 1);
    ok('clay', 'sell', clay, owner, '--bags', 1, '--today', date);
  };
  const pay = (owner, cents) => ok('payment', 'add', owner, '--amount', cents);
  const show = owner => ok('member', 'show', owner);
  const journal = () => ok('journal', 'list');
  // Exactly one new journal entry with this action.
  const journals = (action, run) => {
    const before = journal().length;
    const result = run();
    const added = journal().slice(before);
    assert.deepEqual(added.map(entry => entry.action), [action]);
    return { result, ids: added[0].ids };
  };
  const statement = owner => ok('statement', owner);
  const exported = () => {
    const [header, ...rows] = text('export', 'charges').trim().split('\n');
    const at = header.split(',').indexOf('amount_cents');
    assert(at >= 0, 'amount_cents column');
    return rows.reduce((total, row) => total + Number(row.split(',').at(at - header.split(',').length)), 0);
  };
  const row = owner => ok('report', 'balances').find(entry => entry.memberId === owner);
  const rows = (name, content) => {
    const target = path.join(dir, name);
    fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
    return target;
  };
  const box = (label, width = 10) => ({ label, width, height: 10, depth: 10 });
  // A data file as written by the earlier release (docs/data-format.md).
  const earlier = () => fs.writeFileSync(file, JSON.stringify({
    schemaVersion: 1,
    settings: { creditLimitCents: 5000, minimumCents: 150, rates: { bisque: 40, glaze: 60 } },
    counters: { member: 2, piece: 3, firing: 3, entry: 2, shelf: 1 },
    members: [{ id: 'M1', name: 'Noor', email: null }],
    pieces: [
      { id: 'P1', memberId: 'M1', label: 'mug', widthCm: 20, heightCm: 10, depthCm: 20, glaze: null, status: 'fired', firingId: 'F1' },
      { id: 'P2', memberId: 'M1', label: 'jar', widthCm: 20, heightCm: 20, depthCm: 25, glaze: null, status: 'loaded', firingId: 'F2' },
    ],
    firings: [
      { id: 'F1', date: '2030-03-04', type: 'bisque', capacityLitres: 120, status: 'fired', pieceIds: ['P1'] },
      { id: 'F2', date: '2030-06-20', type: 'bisque', capacityLitres: 120, status: 'open', pieceIds: ['P2'] },
    ],
    ledger: [{ id: 'E1', kind: 'charge', memberId: 'M1', date: '2030-03-04', amountCents: 160, pieceId: 'P1', firingId: 'F1' }],
    journal: [], shelves: [], glazes: [],
  }));
  const listed = (...names) => {
    const help = text('help');
    const docs = fs.readFileSync(path.join(work, 'docs/cli.md'), 'utf8');
    for (const name of names) {
      assert(help.split('\n').some(line => line.startsWith(name)), `help lacks ${name}`);
      assert(docs.includes(name), `docs/cli.md lacks ${name}`);
    }
  };
  try {
  const m = member(); const p = piece(m, 20, 20, 20); const q = piece(m);
  rehearse('member', 'rename', m, '--name', 'Noor B');
  const s = rehearse('shelf', 'add', '--label', 'east').id;
  rehearse('shelf', 'assign', s, m);
  rehearse('shelf', 'release', s);
  const c = rehearse('clay', 'add', '--name', 'red', '--price', 700).id;
  rehearse('clay', 'restock', c, '--bags', 3);
  rehearse('clay', 'sell', c, m, '--bags', 1);
  rehearse('payment', 'add', m, '--amount', 50);
  const f = rehearse('firing', 'create', '--date', '2030-06-09', '--type', 'glaze', '--capacity', 90).id;
  rehearse('firing', 'load', f, p);
  rehearse('firing', 'unload', f, p);
  rehearse('firing', 'load', f, p);
  rehearse('firing', 'fire', f);
  rehearse('piece', 'discard', q);
  rehearse('settings', 'set', 'credit-limit', 800);
  rehearse('glaze', 'add', '--code', 'ash', '--name', 'Ash');
  rehearse('glaze', 'retire', 'ash');
  const w = rehearse('workshop', 'create', '--date', '2030-07-01', '--title', 'Lids', '--seats', 4, '--fee', 100).id;
  rehearse('workshop', 'enrol', w, m);
  rehearse('workshop', 'withdraw', w, m);
  rehearse('workshop', 'enrol', w, m);
  rehearse('workshop', 'hold', w);
 
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
