#!/usr/bin/env node
// Packs the candidate from a temporary copy of HEAD under its release version, without changing the
// version in the repository:  node bench/pack-candidate.mjs --version 8.0.0-rc.1 --out DIR
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { digest, insist } from './lib/common.mjs';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function run(bin, args, cwd, input) {
  const result = spawnSync(bin, args, { cwd, input, maxBuffer: 256 * 1024 * 1024, timeout: 600_000 });
  insist(!result.error && result.status === 0, `${bin} ${args[0]} failed while packing the candidate`);
  return result.stdout;
}

export function packCandidate({ version, out, commit = 'HEAD' }) {
  insist(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? ''), 'Provide --version X.Y.Z[-pre]');
  insist(out, 'Provide --out DIR');
  const sourceCommit = run('git', ['rev-parse', '--verify', `${commit}^{commit}`], repository).toString().trim();
  const root = mkdtempSync(join(tmpdir(), 'candidate-'));
  try {
    const copy = join(root, 'source');
    mkdirSync(copy);
    run('tar', ['-x', '-C', copy], root, run('git', ['archive', '--format=tar', sourceCommit], repository));
    const edit = (file, change) => {
      const value = JSON.parse(readFileSync(join(copy, file), 'utf8'));
      change(value);
      writeFileSync(join(copy, file), `${JSON.stringify(value, null, 2)}\n`);
    };
    edit('package.json', pkg => { pkg.version = version; pkg.candidateSourceCommit = sourceCommit; });
    edit('package-lock.json', lock => { lock.version = version; lock.packages[''].version = version; });
    const workflow = readFileSync(join(copy, 'WORKFLOW.yaml'), 'utf8');
    insist(/^version: .*$/m.test(workflow), 'WORKFLOW.yaml has no version line');
    writeFileSync(join(copy, 'WORKFLOW.yaml'), workflow.replace(/^version: .*$/m, `version: "${version}"`));
    run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], copy);
    run('npm', ['run', 'build'], copy);
    mkdirSync(resolve(out), { recursive: true });
    const name = run('npm', ['pack', '--ignore-scripts', '--pack-destination', root], copy).toString().trim().split('\n').at(-1);
    const bytes = readFileSync(join(root, name));
    const tarball = join(resolve(out), `kyro-ai-${version}-${sourceCommit.slice(0, 7)}.tgz`);
    writeFileSync(`${tarball}.partial`, bytes);
    renameSync(`${tarball}.partial`, tarball);
    return { tarball, sha256: digest(bytes), version, sourceCommit };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = {};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    insist(['--version', '--out', '--commit'].includes(args[i]) && args[i + 1], 'Usage: --version X --out DIR [--commit REF]');
    options[args[i].slice(2)] = args[i + 1];
  }
  console.log(JSON.stringify(packCandidate(options)));
}
