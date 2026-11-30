import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { readManifest } from '../state';
import { AGENT_SKILLS_ROOT, ARTIFACT_ROOT, COMMAND_NAMES, KYRO_COMMANDS_ROOT, KYRO_ROOT } from '../constants';
import { resolveManagedPath, readPackageText } from '../fs';
import { readPackageVersion } from '../help';
import { resolveKyroInvocation } from '../invocation';
import type { KyroCommandName, OperationPlan } from '../types';

// Full skills (not command stubs) projected verbatim into each agent skill root, so external
// hosts (Codex, OpenCode, ...) get the strict executor without loading the whole plugin.
export const PROJECTED_FULL_SKILLS = ['kyro-sprint-executor'] as const;
export type ProjectedFullSkillName = (typeof PROJECTED_FULL_SKILLS)[number];

export function addCommandSkillProjection(plan: OperationPlan[]): void {
  addCommandSkillProjectionToRoot(plan, AGENT_SKILLS_ROOT);
}

export function addCommandSkillProjectionToRoot(plan: OperationPlan[], skillsRoot: string): void {
  const previous = skillsRoot === AGENT_SKILLS_ROOT ? readManifest() : null;
  for (const command of COMMAND_NAMES) {
    const path = getCommandSkillPathForRoot(command, skillsRoot);
    if (plan.some((operation) => operation.path === path)) {
      continue;
    }
    plan.push({
      action: 'write',
      path,
      ...(skillsRoot === AGENT_SKILLS_ROOT ? { guard: 'canonical-skill' as const, allowExistingManagedSkill: previous?.managedFiles.includes(path) === true } : {}),
      content: buildCommandSkill(command),
    });
  }
  for (const skill of PROJECTED_FULL_SKILLS) {
    const path = getFullSkillPathForRoot(skill, skillsRoot);
    if (plan.some((operation) => operation.path === path)) {
      continue;
    }
    plan.push({
      action: 'write',
      path,
      ...(skillsRoot === AGENT_SKILLS_ROOT ? { guard: 'canonical-skill' as const, allowExistingManagedSkill: previous?.managedFiles.includes(path) === true } : {}),
      content: buildFullSkill(skill),
    });
  }
}

export function buildCommandSkillManagedFiles(): string[] {
  return buildCommandSkillManagedFilesForRoot(AGENT_SKILLS_ROOT);
}

export function buildCommandSkillManagedFilesForRoot(skillsRoot: string): string[] {
  return [
    ...COMMAND_NAMES.map((command) => getCommandSkillPathForRoot(command, skillsRoot)),
    ...PROJECTED_FULL_SKILLS.map((skill) => getFullSkillPathForRoot(skill, skillsRoot)),
  ];
}

export function getFullSkillPath(skill: ProjectedFullSkillName): string {
  return getFullSkillPathForRoot(skill, AGENT_SKILLS_ROOT);
}

export function getFullSkillPathForRoot(skill: ProjectedFullSkillName, skillsRoot: string): string {
  return `${skillsRoot}/${skill}/SKILL.md`;
}

/**
 * Projects a packaged full skill: substitutes {{KYRO_CLI}} with the durable invocation and pins
 * runtimeVersion in the frontmatter so checkSkillRuntimeSkew covers it like the command stubs.
 */
export function buildFullSkill(skill: ProjectedFullSkillName): string {
  const source = readPackageText(`internal/skills/${skill}/SKILL.md`);
  const cli = resolveKyroInvocation().raw;
  const substituted = source.replaceAll('{{KYRO_CLI}}', cli);
  const packageVersion = readPackageVersion();
  return substituted.replace(/^(  version: "[^"\n]+")$/m, `$1\n  runtimeVersion: "${packageVersion}"`);
}

export function getCommandSkillPath(command: KyroCommandName): string {
  return getCommandSkillPathForRoot(command, AGENT_SKILLS_ROOT);
}

export function getCommandSkillPathForRoot(command: KyroCommandName, skillsRoot: string): string {
  return `${skillsRoot}/kyro-${command}/SKILL.md`;
}

/**
 * Projected host skill stub. Pins runtimeVersion so doctor can detect skill/runtime skew
 * (post-mortem #2 F2) and prints the durable CLI invocation so agents never rediscover it.
 */
export function buildCommandSkill(command: KyroCommandName): string {
  const title = getCommandTitle(command);
  const description = getCommandDescription(command);
  const packageVersion = readPackageVersion();
  const cli = resolveKyroInvocation().raw;
  return [
    '---',
    `name: kyro-${command}`,
    `description: ${JSON.stringify(description)}`,
    'license: Apache-2.0',
    'metadata:',
    '  author: synapsync',
    '  version: "1.0"',
    `  runtimeVersion: "${packageVersion}"`,
    '  scope: [root]',
    '---',
    '',
    `# ${title}`,
    '',
    `Command stub. Read \`${KYRO_COMMANDS_ROOT}/${command}.md\`, then load only the files that router requests.`,
    '',
    `Runtime package: ${packageVersion}`,
    `Runtime: \`${KYRO_ROOT}/\``,
    `CLI: \`${cli}\``,
    `Artifacts: \`${ARTIFACT_ROOT}/{scope}/\``,
    '',
    'Always use this projected runtime as the Kyro source of truth.',
    '',
    ...getCommandWorkflowHint(command),
    `Install/update Kyro: run \`npm install -g kyro-ai\`, then \`kyro install\` from the project root; use \`kyro update\` for upgrades. The projected runtime at \`${KYRO_ROOT}\` cannot install or sync package assets.`,
    '',
    'Do not ask the user to restate this workflow in natural language.',
    '',
  ].join('\n');
}

/** Command-specific CLI hint, so a stub never carries verbs its router has no use for. */
function getCommandWorkflowHint(command: KyroCommandName): string[] {
  switch (command) {
    case 'forge':
      return [
        'CLI workflow (CLI line above): `status`, `context-pack`, `doctor --artifacts`, `analyze`, `close-validation`, `scenario add|link`, `record-evidence`, `review`, `record-qa`, `repair`, `close-sprint`, `plan --from`, `scope complete`.',
        'Finished-scope completion is Forge-owned (`scope complete`); obsolete-scope retirement belongs only to `kyro-scope-retire`.',
        'Testing rule: during each task, run ONLY the focused test files for the code you changed — NEVER run the full test suite per task. Run the full suite ONCE at sprint close (close-validation --record) and reuse a valid closeStamp in QA.',
      ];
    case 'status':
      return ['CLI workflow: invoke via the CLI line above: `status [brief|full|debt] --kyro-scope <scope>`, `debt`.'];
    case 'qa':
      return ['CLI workflow (strictly read-only): invoke via the CLI line above: `context-pack --kyro-scope <scope> --json`, `close-validation --kyro-scope <scope> --json`, `doctor --artifacts --kyro-scope <scope>`. Never mutate files or `sprint.json`; only `record-qa`, with user consent. When invoked inside an active kyro-forge cycle, continue qa-or-close after printing the report.'];
    case 'idea':
      return [`Pre-scope workflow: follow \`${KYRO_COMMANDS_ROOT}/idea.md\` and \`seedbed\` to mature the brief before \`kyro-forge\` bootstrap.`];
    case 'task-context':
      return ['CLI workflow (read-only): invoke via the CLI line above: `context-pack --kyro-scope <scope> [--task <id>] --json`, `status --kyro-scope <scope>`.'];
    case 'scope-retire':
      return ['CLI workflow (human-gated): invoke via the CLI line above: `scope retire --kyro-scope <scope> --reason "<reason>"` (preview first; apply with `--digest <sha256> --yes` only after fresh human approval). Not for finished scopes (`kyro-forge` owns `scope complete`).'];
  }
}

/** Normalize Windows line endings before comparing projected skill bodies. */
export function normalizeEol(body: string): string {
  return body.replaceAll('\r\n', '\n');
}

/** Extract metadata.runtimeVersion from a projected skill stub body (null if absent/unparseable). */
export function parseSkillRuntimeVersion(skillMarkdown: string): string | null {
  const match = skillMarkdown.match(/^\s*runtimeVersion:\s*["']?([^"'#\n]+?)["']?\s*$/m);
  if (!match) return null;
  const value = match[1]?.trim();
  return value ? value : null;
}

export function getCommandDescription(command: KyroCommandName): string {
  if (command === 'forge') return 'Route Kyro sprint work: plan, execute, review, close a sprint, or complete a finished scope. Not for obsolete or superseded scopes.';
  if (command === 'status') return 'Show Kyro project status through the installed workspace harness';
  if (command === 'idea') return 'Mature a rough or mature idea into an evidence-grounded, execution-ready pre-scope plan (optional)';
  if (command === 'qa') return 'Certify a scope\'s implementation and planning against its full specification (independent audit)';
  if (command === 'scope-retire') return 'Permanently retire an obsolete, superseded, or discarded Kyro scope. Irreversible. Not for finished work.';
  return 'Generate a fresh-context prompt for continuing Kyro work';
}

function getCommandTitle(command: KyroCommandName): string {
  if (command === 'task-context') return 'Kyro Task Context';
  if (command === 'idea') return 'Kyro Idea';
  if (command === 'qa') return 'Kyro QA';
  if (command === 'scope-retire') return 'Kyro Scope Retire';
  return `Kyro ${command.slice(0, 1).toUpperCase()}${command.slice(1)}`;
}

/** Refuse foreign canonical leaves and symlinked parents before publishing any stub. */
export function assertSafeCanonicalSkillWrite(path: string, allowExisting: boolean): void {
  const target = resolveManagedPath(path);
  const fail = (unsafe: string): never => { throw new Error(`Unsafe canonical skill target: ${unsafe}. Move the foreign path aside before running kyro install.`); };
  if (!buildCommandSkillManagedFiles().includes(path)) fail(target);
  for (let parent = dirname(target); parent !== homedir(); parent = dirname(parent)) {
    if (dirname(parent) === parent) fail(parent);
    try { if (!lstatSync(parent).isDirectory()) fail(parent); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.nlink !== 1 || !allowExisting) fail(target);
    const body = normalizeEol(readFileSync(target, 'utf8'));
    const name = dirname(target).split(/[\\/]/).at(-1);
    if (!body.includes(`name: ${name}\n`) || !parseSkillRuntimeVersion(body)) fail(target);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
