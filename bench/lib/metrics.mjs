import { copyFileSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandboxHome } from './common.mjs';
import { sandboxNodeBin } from './sandbox.mjs';

export const metricsPath = '/var/log/usage.log';
export const projectedKyroCli = `${sandboxHome}/.agents/kyro/current/dist/cli.js`;
const installedKyroCli = `${sandboxHome}/runtime/lib/node_modules/kyro-ai/dist/cli.js`;
const basePath = () => sandboxNodeBin === '/usr/bin' ? '/usr/bin:/bin' : `${sandboxNodeBin}:/usr/bin:/bin`;
export const sessionPath = kyro => kyro
  ? `/tools/bin:/tools/kyro-bin:${sandboxHome}/runtime/bin:${basePath()}`
  : `/tools/bin:${basePath()}`;

// Everything written into tools is readable by the agent: nothing there may name
// the experiment, and only an arm that installs Kyro may mention Kyro.
export function installWrappers(tools, fullSuite, kyro) {
  copyFileSync(fileURLToPath(new URL('./record.mjs', import.meta.url)), join(tools, 'record.mjs'));
  writeFileSync(join(tools, 'record.json'), JSON.stringify({ log: metricsPath, fullSuite,
    tool: kyro ? { package: 'kyro-ai', entries: [projectedKyroCli, installedKyroCli] } : null }));
  const wrapper = (directory, name, body) => writeFileSync(join(tools, directory, name),
    `#!/bin/sh\n${body}`, { mode: 0o755 });
  const record = `${sandboxNodeBin}/node "\${0%/*}/../record.mjs"`;
  for (const name of ['node', 'npm', 'npx']) {
    wrapper('bin', name, `if [ -z "\${TOOL_NESTED_SUITE:-}" ]; then
  ${record} ${name} "$@" 2>/dev/null
  case "$?" in
    10) export TOOL_NESTED_SUITE=1 ;;
    11) export TOOL_NESTED_CLI=1 ;;
  esac
fi
exec ${sandboxNodeBin}/${name} "$@"
`);
  }
  if (!kyro) return;
  mkdirSync(join(tools, 'kyro-bin'));
  wrapper('kyro-bin', 'kyro', `if [ -z "\${TOOL_NESTED_CLI:-}" ]; then
  ${record} @tool 2>/dev/null
fi
export TOOL_NESTED_CLI=1
exec ${sandboxHome}/runtime/bin/kyro "$@"
`);
}

export function startMetrics(log) {
  writeFileSync(log, 'v1\n', { flag: 'wx', mode: 0o600 });
}

const unknown = { fullSuiteRuns: null, agentFullSuiteRuns: null, kyroFullSuiteRuns: null, kyroCliCalls: null };

// `fullSuiteRuns` is the total: suites the agent started plus suites Kyro started for it.
export function readMetrics(log) {
  try {
    if (statSync(log).size > 1024 * 1024) return { ...unknown };
    const lines = readFileSync(log, 'utf8').split('\n');
    if (lines.shift() === 'v1' && lines.pop() === '' && lines.every(line => ['suite', 'tool', 'tool-suite'].includes(line))) {
      const count = label => lines.filter(line => line === label).length;
      return {
        fullSuiteRuns: count('suite') + count('tool-suite'),
        agentFullSuiteRuns: count('suite'),
        kyroFullSuiteRuns: count('tool-suite'),
        kyroCliCalls: count('tool'),
      };
    }
  } catch { /* A missing/unreadable log leaves every measurement unknown. */ }
  return { ...unknown };
}
