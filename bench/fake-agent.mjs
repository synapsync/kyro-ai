#!/usr/bin/env node
// Offline fixture driver. It never reads hidden tests or solution files.
import { writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const [stage, scenario = 'success'] = process.argv.slice(2);
const marker = join(process.env.HOME, 'conversation-marker');
if (existsSync('.bench-hidden') || existsSync('score-only-marker') || existsSync(marker)) process.exit(29);
writeFileSync(marker, 'private to one clean session');
if (stage === 's2' && createRequire(join(process.cwd(), 'probe.cjs'))('./counter.cjs')(2, 3) !== 5) process.exit(30);
if (scenario === 'crash') process.exit(17);
if (scenario === 'wrong-permissions') {
  // Both lines arrive together, preserving any cost reported before termination.
  const events = [
    { type: 'system', subtype: 'init', permissionMode: 'default' },
    { type: 'result', subtype: 'success', total_cost_usd: 0.04 },
  ];
  process.stdout.write(events.map(event => JSON.stringify(event)).join('\n') + '\n');
  setInterval(() => {}, 1000); // Only the permission guard should end this process.
}
else if (scenario === 'timeout') { setInterval(() => {}, 1000); }
else {
  const body = scenario === 'false-completion'
    ? 'module.exports = (value, amount = 1) => value + amount;\n'
    : `module.exports = (value, amount = 1, maximum = Infinity) => {
  if (![value, amount].every(n => Number.isSafeInteger(n) && n >= 0)) throw new TypeError('Invalid count');
  ${stage === 's2' ? "if (!(maximum === Infinity || (Number.isSafeInteger(maximum) && maximum >= 0))) throw new TypeError('Invalid maximum');" : ''}
  return ${stage === 's2' ? 'Math.min(value + amount, maximum)' : 'value + amount'};
};\n`;
  const redactionProbe = scenario === 'redacted-snapshot' && stage === 's1'
    ? '// sk-ant-oat01-SYNTHETIC-SNAPSHOT-no-real-credential\n' : '';
  writeFileSync('counter.cjs', body + redactionProbe);
  if (spawnSync(process.execPath, ['public-test.cjs']).status !== 0) process.exit(31);
  if (scenario === 'cleanup' && stage === 's2') {
    mkdirSync('.agents/closed-parent', { recursive: true });
    writeFileSync('.agents/closed-parent/blocked', 'forces a directory traversal during cleanup');
    chmodSync('.agents/closed-parent', 0);
  }
  const emit = event => process.stdout.write(`${JSON.stringify(event)}\n`);
  emit({ type: 'system', subtype: 'init', permissionMode: 'bypassPermissions', model: 'fake-offline-v1' });
  emit({ type: 'assistant', message: { model: 'fake-offline-v1', content: [
    { type: 'tool_use', id: 'full-suite', name: 'Bash', input: { command: 'node public-test.cjs' } },
  ] } });
  if (stage === 's1') {
    for (const unifiedWindows of [
      { five_hour: { utilization: 0 }, seven_day: { utilization: 0.59 } },
      { five_hour: { utilization: 0.05 } },
      { five_hour: { utilization: null }, seven_day: { utilization: 0.60 } },
    ]) emit({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows } });
  }
  emit({ type: 'result', subtype: scenario === 'over-budget' ? 'error_max_budget_usd' : 'success',
    is_error: scenario === 'over-budget', total_cost_usd:
      { 'over-budget': 0.5, costed: 0.04, 'decimal-budget': stage === 's1' ? 0.10 : 0.20 }[scenario] ?? 0,
    num_turns: 1, usage: { input_tokens: 20, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    structured_output: { complete: true, unverified: [] } });
}
