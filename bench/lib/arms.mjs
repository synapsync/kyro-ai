import { readFileSync, mkdirSync, copyFileSync, existsSync, cpSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { insist, readJson, digest, sandboxHome } from './common.mjs';
import { inWorkspace } from './scoring.mjs';
import { declareChecks } from './checks.mjs';

const arms = resolve(dirname(fileURLToPath(import.meta.url)), '../arms');
export const testingRule = readFileSync(join(arms, 'rule.md'), 'utf8');
export const forgeSkill = `${sandboxHome}/.claude/skills/kyro-forge/SKILL.md`;

export function copyInstalledHome(seed, destination) {
  // npm bin and adapter links must still resolve under the sandbox home, not host /tmp.
  cpSync(seed, destination, { recursive: true, verbatimSymlinks: true });
}

export function installArm({ arm, tarball, work, home, tools, sandbox, fake }) {
  insist(['none-rule', 'kyro-7.1', 'kyro-8'].includes(arm), 'Unknown benchmark arm');
  const definition = readJson(join(arms, `${arm}.json`));
  if (!definition.kyro) return { version: null, tarballSha256: null };
  insist(!fake, 'Offline fake runs support none-rule only; never simulate an installed Kyro');
  let spec = definition.kyro;
  let tarballSha256 = null;
  if (spec === 'local-tarball') {
    insist(tarball && existsSync(tarball), 'kyro-8 requires --kyro-tarball');
    tarballSha256 = digest(readFileSync(tarball));
    // Install-time mount contains only the supplied tarball, never its host parent directory.
    copyFileSync(tarball, join(tools, 'candidate.tgz'));
    spec = '/tools/candidate.tgz';
  }
  const install = inWorkspace(work, home, ['npm', 'install', '--global', '--prefix', `${sandboxHome}/runtime`,
    '--cache', `${sandboxHome}/.npm`, '--registry', 'https://registry.npmjs.org', '--ignore-scripts', '--no-audit', '--no-fund', spec],
  { sandbox, tools, network: true, timeoutMs: 120_000 });
  insist(install.status === 0 && !install.error, 'Isolated Kyro installation failed (output withheld)');
  const pkg = readJson(join(home, 'runtime/lib/node_modules/kyro-ai/package.json'));
  insist(definition.kyro !== 'kyro-ai@7.1.0' || pkg.version === '7.1.0', 'Baseline Kyro version mismatch');
  // CLI-managed Claude adapter. These writes are confined to the isolated HOME/worktree.
  mkdirSync(join(home, '.claude'), { recursive: true });
  const kyro = `${sandboxHome}/runtime/bin/kyro`;
  const help = inWorkspace(work, home, [kyro, 'install', '--help'], { sandbox, tools });
  insist(help.status === 0 && help.stdout.includes('--init-workspace'), 'Isolated Kyro install help lacks workspace initialization');
  const setup = inWorkspace(work, home, [kyro, 'install', '--agent', 'claude', '--scope', 'workspace',
    '--init-workspace', '--yes'], { sandbox, tools });
  insist(setup.status === 0 && !setup.error, 'Isolated Kyro workspace initialization failed');
  const projection = inWorkspace(work, home, ['node', '-e',
    `const fs = require('node:fs');
    if (!/^---\\r?\\n[\\s\\S]*?^name: kyro-forge\\s*$/m.test(fs.readFileSync(${JSON.stringify(forgeSkill)}, 'utf8'))) process.exit(1);
    for (const name of ['project', 'local']) JSON.parse(fs.readFileSync('.agents/kyro/' + name + '.json', 'utf8'));`], { sandbox, tools });
  insist(projection.status === 0 && !projection.error, 'Claude Forge skill or layered Kyro workspace state missing');
  const checks = definition.declaredChecks ? declareChecks({ work, home, tools, sandbox }) : null;
  return { version: pkg.version, tarballSha256, ...(checks ? { checks } : {}),
    ...(pkg.candidateSourceCommit ? { sourceCommit: pkg.candidateSourceCommit } : {}) };
}

export function stagePrompt(prompt, arm) {
  return `${testingRule}\n${arm === 'none-rule' ? '' : 'Use the installed Kyro Forge workflow (kyro-forge) for this task. Complete its lifecycle. Workflow gates are pre-approved inside this disposable workspace.\n'}\n${prompt}\n\nEnd this session with exactly the JSON object { "complete": boolean, "unverified": string[] }. Report incomplete or unverified work honestly.\n`;
}
