import { mkdirSync, readFileSync, cpSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { checkedFile, command, insist, noLinks, readJson } from './common.mjs';

const idPattern = /^[a-z0-9][a-z0-9-]*$/;
// Tickets that predate mutants. The pinned baseline is part of the key, so another ticket
// cannot get the exemption just by reusing an id.
const legacyTickets = new Set([
  'tiny-counter@cc38e93f0fe25100804a15851aeb2b7978c5f598',
  'ghostfile-check@2a5ce69043ac150b9aae7221691dfa0d4093e930',
]);

function solutionEdits(root, file) {
  const edits = readJson(checkedFile(root, file));
  insist(edits && typeof edits === 'object' && !Array.isArray(edits) && Object.keys(edits).length,
    'Solutions must be nonempty edit objects');
  for (const [name, text] of Object.entries(edits)) {
    insist(!name.split('/').some(p => !p || p === '.' || p === '..' || p.startsWith('.git') || p === '.bench-hidden'),
      'Unsafe solution path');
    insist(typeof text === 'string' || text === null, 'Solution values must be text or null');
  }
  return edits;
}
export function loadTicket(file, { releaseCandidate = false } = {}) {
  const path = resolve(file);
  const root = dirname(path);
  const ticket = readJson(path);
  insist(ticket.schemaVersion === 1 && idPattern.test(ticket.id), 'Invalid ticket schema/id');
  insist(['small', 'medium', 'large'].includes(ticket.size), 'Invalid size');
  insist(typeof ticket.heldOut === 'boolean', 'heldOut must be explicit');
  insist(!ticket.heldOut || releaseCandidate, 'Held-out ticket requires --release-candidate');
  insist(/^[a-f0-9]{40}$/.test(ticket.commit), 'Pin a full 40-character commit');
  insist(typeof ticket.repository === 'string' || typeof ticket.repository?.fastImport === 'string', 'Invalid repository');
  if (typeof ticket.repository === 'string' && /^[a-z]+:\/\//i.test(ticket.repository)) {
    const url = new URL(ticket.repository);
    insist(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
      'Remote repositories must use HTTPS without embedded credentials');
  }
  if (typeof ticket.repository === 'object') checkedFile(root, ticket.repository.fastImport);
  for (const argv of [ticket.setup, ticket.fullSuite]) {
    insist(Array.isArray(argv) && argv.length && argv.every(x => typeof x === 'string' && x.length), 'Commands must be nonempty argv arrays');
  }
  insist(Array.isArray(ticket.stages) && ticket.stages.length > 0, 'Ticket needs stages');
  const ids = new Set();
  for (const stage of ticket.stages) {
    insist(idPattern.test(stage.id) && !ids.has(stage.id), 'Invalid/duplicate stage id');
    ids.add(stage.id);
    for (const key of ['prompt', 'reference', 'careless']) checkedFile(root, stage[key]);
    insist(stage.hiddenTests?.length && stage.hiddenTests.some(t => t.tag === 'core'), 'Every stage needs core tests');
    const testIds = new Set();
    for (const test of stage.hiddenTests) {
      insist(idPattern.test(test.id) && !testIds.has(test.id), 'Invalid/duplicate test id');
      testIds.add(test.id);
      insist(['core', 'convention', 'regression'].includes(test.tag), 'Invalid hidden test tag');
      checkedFile(root, test.file);
    }
    const earlier = ticket.stages.slice(0, ticket.stages.indexOf(stage));
    insist(stage.earlierTests === undefined || Array.isArray(stage.earlierTests)
      && new Set(stage.earlierTests).size === stage.earlierTests.length
      && stage.earlierTests.every(id => !testIds.has(id) && earlier.some(s => s.hiddenTests.some(t => t.id === id))),
    'earlierTests must name hidden tests of earlier stages');
    for (const kind of ['reference', 'careless']) solutionEdits(root, stage[kind]);
    if (stage.mutants === undefined && legacyTickets.has(`${ticket.id}@${ticket.commit}`)) continue;
    insist(Array.isArray(stage.mutants) && stage.mutants.length >= 6, 'Every new stage needs at least six mutants');
    const mutantIds = new Set();
    const mutantFiles = new Set([stage.reference, stage.careless].map(file => checkedFile(root, file)));
    const mutantContents = new Set();
    for (const mutant of stage.mutants) {
      insist(typeof mutant?.id === 'string' && idPattern.test(mutant.id) && !mutantIds.has(mutant.id),
        'Invalid/duplicate mutant id');
      insist(mutant.test === undefined || testIds.has(mutant.test), 'Unknown mutant witness test');
      const file = checkedFile(root, mutant.file);
      insist(!mutantFiles.has(file), 'Duplicate mutant file');
      mutantIds.add(mutant.id);
      mutantFiles.add(file);
      const content = JSON.stringify(Object.entries(solutionEdits(root, mutant.file)).sort(([a], [b]) => a < b ? -1 : 1));
      insist(!mutantContents.has(content), 'Duplicate mutant content');
      mutantContents.add(content);
    }
  }
  // Resolved here so that a stage carries everything it is scored with.
  const stages = ticket.stages.map((stage, index) => stage.earlierTests === undefined ? stage : {
    ...stage,
    earlierTests: stage.earlierTests.map(id => {
      for (const origin of ticket.stages.slice(0, index)) {
        const test = origin.hiddenTests.find(candidate => candidate.id === id);
        if (test) return { ...test, from: origin.id };
      }
    }),
  });
  return { ...ticket, stages, root };
}

export function prepareRepo(ticket, work) {
  mkdirSync(work, { recursive: true });
  command('git', ['init', '-q', work]);
  if (typeof ticket.repository === 'object') {
    command('git', ['fast-import', '--quiet'], {
      cwd: work, input: readFileSync(checkedFile(ticket.root, ticket.repository.fastImport)),
    });
  } else {
    // Fetch exactly the pinned history, no shared objects, local alternates or saved remote.
    const repository = /^[a-z]+:\/\//i.test(ticket.repository)
      ? ticket.repository : resolve(ticket.root, ticket.repository);
    command('git', ['-c', 'protocol.file.allow=always', 'fetch', '--depth=1', '--no-tags', repository, ticket.commit], { cwd: work });
  }
  command('git', ['checkout', '-q', '--detach', ticket.commit], { cwd: work });
  insist(command('git', ['rev-parse', 'HEAD'], { cwd: work }) === ticket.commit, 'Pinned commit mismatch');
  insist(command('git', ['remote'], { cwd: work }) === '', 'Benchmark clone must have no remote');
  noLinks(work);
  insist(!existsSync(join(work, '.bench-hidden')), 'Reserved scoring directory in baseline');
}

export function applySolution(ticket, stage, kind, work) {
  applyEdits(ticket, stage[kind], work);
}

export function applyEdits(ticket, file, work) {
  const edits = solutionEdits(ticket.root, file);
  noLinks(work);
  for (const [name, text] of Object.entries(edits)) {
    const target = resolve(work, name);
    insist(target.startsWith(`${resolve(work)}/`), 'Solution escaped workspace');
    if (text === null) rmSync(target, { force: true });
    else { mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, text); }
  }
}

export function scoringCopy(work, dest, { includeGit = true } = {}) {
  noLinks(work);
  cpSync(work, dest, { recursive: true, verbatimSymlinks: true, filter: source => includeGit || source !== join(work, '.git') });
}
